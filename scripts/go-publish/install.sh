#!/usr/bin/env bash
# GO Publish first live deploy, one command. Safe to re-run.
#   sudo bash scripts/go-publish/install.sh [--dry-run]
# Matches the existing OCI setup: metadrive-api.service, releases in
# /opt/metadrive/releases, env in /etc/metadrive/production.env, nginx
# in front. Current app is untouched except one API restart to pick up
# GO_PUBLISH_ROOT (health-checked; rollback in docs/go-publish/DEPLOY.md).
# Production model: shared Go server interprets the JSON package;
# generated Go is a publish-time compile proof only.
set -Eeuo pipefail

DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1
[[ $# -le 1 ]] || { echo "usage: install.sh [--dry-run]" >&2; exit 2; }

GO_VERSION="${GO_VERSION:-1.24.5}"
GO_PORT="${GO_PORT:-8090}"
PUBLISH_ROOT="${GO_PUBLISH_ROOT:-/opt/metadrive/go-publish}"
SERVICE=metadrive-go.service
API_SERVICE=metadrive-api.service
API_OVERRIDE=/etc/systemd/system/metadrive-api.service.d/95-go-publish.conf
ENV_FILE=/etc/metadrive/production.env
NGINX_SITE=/etc/nginx/sites-available/metadrive-frontend
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/../.." && pwd)"

run() { # run <description> <command...>
  local description="$1"; shift
  if [[ "$DRY_RUN" == 1 ]]; then echo "would: $description: $*"; return 0; fi
  echo "==> $description"
  "$@"
}
low() { nice -n 10 ionice -c 3 "$@"; } # live traffic first

# --- checks -------------------------------------------------------------
ARCH="$(uname -m)"
case "$ARCH" in
  aarch64|arm64) GO_ARCH=arm64 ;;
  x86_64) GO_ARCH=amd64 ;;
  *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac
if [[ "$DRY_RUN" == 0 ]]; then
  [[ "$(id -u)" == 0 ]] || { echo "Run with sudo (or --dry-run)." >&2; exit 1; }
  test -f "$ENV_FILE" || { echo "Missing $ENV_FILE" >&2; exit 1; }
  systemctl is-active --quiet "$API_SERVICE" \
    || { echo "$API_SERVICE is not active; refusing." >&2; exit 1; }
fi
# Build from the live release when there is one, else this checkout.
RELEASE="$REPO"
if command -v systemctl >/dev/null 2>&1; then
  LIVE="$(systemctl show "$API_SERVICE" -p WorkingDirectory --value 2>/dev/null || true)"
  [[ -n "$LIVE" && -d "$LIVE/apps/go-runtime" ]] && RELEASE="$LIVE"
fi
echo "arch=$ARCH release=$RELEASE publish_root=$PUBLISH_ROOT go_port=$GO_PORT dry_run=$DRY_RUN"

# --- 1. Go + Flutter if missing, low priority ---------------------------
if command -v go >/dev/null 2>&1 || [[ -x /usr/local/go/bin/go ]]; then
  echo "go: already installed ($(go version 2>/dev/null || /usr/local/go/bin/go version))"
else
  run "download Go $GO_VERSION ($GO_ARCH)" low curl -fsSL \
    "https://go.dev/dl/go${GO_VERSION}.linux-${GO_ARCH}.tar.gz" -o /tmp/go.tar.gz
  run "install Go to /usr/local/go" low tar -C /usr/local -xzf /tmp/go.tar.gz
  run "link go into /usr/local/bin" ln -sf /usr/local/go/bin/go /usr/local/bin/go
fi
export PATH="/usr/local/go/bin:/opt/flutter/bin:$PATH"

if [[ -x /opt/flutter/bin/flutter ]]; then
  echo "flutter: already installed"
else
  # Ignore root git config: it may rewrite https://github.com to SSH.
  run "clone Flutter stable to /opt/flutter" low env GIT_CONFIG_GLOBAL=/dev/null \
    GIT_CONFIG_NOSYSTEM=1 git clone --depth 1 \
    -b stable https://github.com/flutter/flutter.git /opt/flutter
  run "link flutter/dart into /usr/local/bin" ln -sf /opt/flutter/bin/flutter /usr/local/bin/flutter
  run "link dart into /usr/local/bin" ln -sf /opt/flutter/bin/dart /usr/local/bin/dart
fi
# Flutter's first run needs unzip to extract the Dart SDK.
if ! command -v unzip >/dev/null 2>&1; then
  run "install unzip" env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l \
    apt-get install -y unzip
fi
# Flutter runs as metadrive and checks the current folder; the owner's home
# is not readable by metadrive, so run it from a neutral folder.
cd /tmp
# Publish builds run as metadrive, so it must own Flutter and its cache.
# Always run (cheap when done) so a pre-existing install is fixed too.
run "own flutter" chown -R metadrive:metadrive /opt/flutter
run "flutter first-run setup (web)" low runuser -u metadrive -- \
  env HOME=/opt/metadrive /opt/flutter/bin/flutter config --enable-web
run "flutter precache web" low runuser -u metadrive -- \
  env HOME=/opt/metadrive /opt/flutter/bin/flutter precache --web

# --- 2. Publish root + env for the Node server --------------------------
run "create publish root" install -d -o metadrive -g metadrive -m 0750 "$PUBLISH_ROOT"
BUILD_HOME=/opt/metadrive/go-build-home
run "create build cache folder" install -d -o metadrive -g metadrive -m 0750 "$BUILD_HOME"
# systemd override, not production.env: removing this one file is the
# rollback. PATH so publish builds find go/flutter/dart.
if [[ "$DRY_RUN" == 1 ]]; then
  echo "would: write $API_OVERRIDE (GO_PUBLISH_ROOT=$PUBLISH_ROOT, PATH+=go/flutter)"
else
  mkdir -p "$(dirname "$API_OVERRIDE")"
  cat > "$API_OVERRIDE" <<EOF
[Service]
Environment=GO_PUBLISH_ROOT=$PUBLISH_ROOT
Environment=PATH=/usr/local/go/bin:/opt/flutter/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# The API runs with ProtectSystem=strict: /opt is read-only unless listed.
# Publish writes the app folder and runs Go/Flutter builds, which need
# their caches writable. Build caches live in one folder of their own.
Environment=GOCACHE=$BUILD_HOME/go-cache
Environment=GOPATH=$BUILD_HOME/go
Environment=PUB_CACHE=$BUILD_HOME/pub-cache
Environment=FLUTTER_SUPPRESS_ANALYTICS=true
Environment=GO_PUBLISH_BUILD_HOME=$BUILD_HOME
# Build starts 90s after publish so the publish reply is never starved.
Environment=GO_PUBLISH_BUILD_DELAY_MS=90000
ReadWritePaths=$PUBLISH_ROOT /opt/flutter $BUILD_HOME
EOF
  echo "==> wrote $API_OVERRIDE"
fi

# --- 3. Build + run the shared Go server --------------------------------
run "build go-runtime" low bash -c \
  "cd '$RELEASE/apps/go-runtime' && go build -o /opt/metadrive/go-runtime ./cmd/go-runtime"
run "own go-runtime binary" chown metadrive:metadrive /opt/metadrive/go-runtime
# PORT in production.env is the Node API port; override it after
# EnvironmentFile. DATABASE_URL may be METADRIVE_DATABASE_URL there.
if [[ "$DRY_RUN" == 1 ]]; then
  echo "would: write /etc/systemd/system/$SERVICE (port $GO_PORT, auto-restart)"
else
  cat > "/etc/systemd/system/$SERVICE" <<EOF
[Unit]
Description=GO Publish shared Go server (interprets JSON packages)
After=network.target $API_SERVICE

[Service]
User=metadrive
Group=metadrive
EnvironmentFile=$ENV_FILE
Environment=GO_ENV=production
Environment=GO_PUBLISH_ROOT=$PUBLISH_ROOT
Environment=PORT=$GO_PORT
ExecStart=/bin/sh -c 'DATABASE_URL="\${DATABASE_URL:-\$METADRIVE_DATABASE_URL}" PORT=$GO_PORT exec /opt/metadrive/go-runtime'
Restart=always
RestartSec=3
Nice=5

[Install]
WantedBy=multi-user.target
EOF
  echo "==> wrote /etc/systemd/system/$SERVICE"
fi
run "systemd daemon-reload" systemctl daemon-reload
run "enable $SERVICE" systemctl enable "$SERVICE"
# restart, not enable --now: --now leaves an already-running old binary.
run "restart $SERVICE" systemctl restart "$SERVICE"
if [[ "$DRY_RUN" == 0 ]]; then
  systemctl restart "$SERVICE"
  for attempt in $(seq 1 15); do
    curl --silent --max-time 3 "http://127.0.0.1:${GO_PORT}/api/go/host?host=localhost" \
      >/dev/null && break
    [[ "$attempt" == 15 ]] && { echo "Go server did not answer on $GO_PORT" >&2
      systemctl status "$SERVICE" --no-pager >&2 || true; exit 1; }
    sleep 1
  done
  echo "go server: answering on 127.0.0.1:$GO_PORT"
fi

# --- 4. Reverse proxy: /api/go/ and /<app>_go/ -> Go server ------------
# Added inside every server block that has the catch-all "location / {"
# (so both http and https servers route), only where missing.
if [[ -f "$NGINX_SITE" ]]; then
  if [[ "$DRY_RUN" == 1 ]]; then
    echo "would: add /api/go/ and /<app>_go/ locations -> 127.0.0.1:$GO_PORT in $NGINX_SITE, nginx -t, reload"
  else
    BACKUP="$(mktemp /etc/nginx/sites-available/.metadrive-frontend.XXXXXXXX)"
    cp "$NGINX_SITE" "$BACKUP"
    python3 - "$NGINX_SITE" "$GO_PORT" <<'PY2'
import re, sys
path, port = sys.argv[1], sys.argv[2]
text = open(path).read()
def block(location):
    return (f"    location {location} {{\n"
            f"        proxy_pass http://127.0.0.1:{port};\n"
            "        proxy_set_header Host $host;\n"
            "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n"
            "        proxy_set_header X-Forwarded-Proto $scheme;\n"
            "    }\n")
wanted = [("location /api/go/", block("/api/go/")),
          ("_go(/|$)", block("~ ^/[A-Za-z][A-Za-z0-9_]*_go(/|$)"))]
parts = re.split(r"(?m)^(?=server\s*\{)", text)
changed = False
for i, part in enumerate(parts):
    if not re.search(r"(?m)^\s*location / \{", part):
        continue
    for marker, add in wanted:
        if marker not in part:
            # Before the server's first location, so no earlier regex
            # (e.g. static *.js caching) can catch /<app>_go/ files.
            part = re.sub(r"(?m)^(\s*location )", lambda m: add + m.group(1), part, count=1)
            changed = True
    parts[i] = part
if not changed:
    print("nginx: GO routes already present")
    sys.exit(0)
open(path, "w").write("".join(parts))
PY2
    if nginx -t; then
      nginx -s reload
      echo "nginx: /api/go/ and /<app>_go/ -> 127.0.0.1:$GO_PORT (backup $BACKUP)"
    else
      cp "$BACKUP" "$NGINX_SITE"
      echo "nginx rejected the routes; restored $NGINX_SITE" >&2
      exit 1
    fi
  fi
else
  echo "nginx: $NGINX_SITE not found; route /api/go/ and /<app>_go/ to 127.0.0.1:$GO_PORT manually" >&2
fi

# --- 5. Restart Node API once for GO_PUBLISH_ROOT, health-check ---------
run "daemon-reload for API override" systemctl daemon-reload
run "restart $API_SERVICE" systemctl restart "$API_SERVICE"
if [[ "$DRY_RUN" == 0 ]]; then
  API_PORT="$(sed -nE 's/^[[:space:]]*PORT="?([0-9]{1,5})"?[[:space:]]*$/\1/p' "$ENV_FILE" | head -n 1)"
  API_PORT="${API_PORT:-10000}"
  for attempt in $(seq 1 90); do
    curl --silent --fail --max-time 3 "http://127.0.0.1:${API_PORT}/api/health" \
      | grep -q '"status":"ok"' && break
    [[ "$attempt" == 90 ]] && { echo "API health failed after restart" >&2; exit 1; }
    sleep 2
  done
  echo "api: healthy on 127.0.0.1:$API_PORT with GO_PUBLISH_ROOT=$PUBLISH_ROOT"
fi

echo "Done. Next: PublishGO once in App Studio, then check the report build status."
echo "Rollback: sudo systemctl disable --now $SERVICE && sudo rm $API_OVERRIDE && sudo systemctl daemon-reload && sudo systemctl restart $API_SERVICE"
