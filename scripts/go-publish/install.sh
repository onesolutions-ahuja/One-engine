#!/usr/bin/env bash
# GO Publish first live deploy, one command. Safe to re-run.
#   sudo bash scripts/go-publish/install.sh [--dry-run]
# Matches the existing OCI setup: metadrive-api.service, releases in
# /opt/metadrive/releases, env in /etc/metadrive/production.env, nginx
# in front. Current app is untouched except one API restart to pick up
# GO_PUBLISH_ROOT (health-checked; rollback in docs/go-publish/DEPLOY.md).
# Production model: shared Go server interprets the JSON package;
# the browser runs the same TS app the normal publish makes.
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

# --- 1. Go if missing, low priority ---------------------------
if command -v go >/dev/null 2>&1 || [[ -x /usr/local/go/bin/go ]]; then
  echo "go: already installed ($(go version 2>/dev/null || /usr/local/go/bin/go version))"
else
  run "download Go $GO_VERSION ($GO_ARCH)" low curl -fsSL \
    "https://go.dev/dl/go${GO_VERSION}.linux-${GO_ARCH}.tar.gz" -o /tmp/go.tar.gz
  run "install Go to /usr/local/go" low tar -C /usr/local -xzf /tmp/go.tar.gz
  run "link go into /usr/local/bin" ln -sf /usr/local/go/bin/go /usr/local/bin/go
fi
export PATH="/usr/local/go/bin:$PATH"

# --- 2. Publish root + env for the Node server --------------------------
run "create publish root" install -d -o metadrive -g metadrive -m 0750 "$PUBLISH_ROOT"
# systemd override, not production.env: removing this one file is the
# rollback.
if [[ "$DRY_RUN" == 1 ]]; then
  echo "would: write $API_OVERRIDE (GO_PUBLISH_ROOT=$PUBLISH_ROOT)"
else
  mkdir -p "$(dirname "$API_OVERRIDE")"
  cat > "$API_OVERRIDE" <<EOF
[Service]
Environment=GO_PUBLISH_ROOT=$PUBLISH_ROOT
# The API runs with ProtectSystem=strict: /opt is read-only unless listed.
ReadWritePaths=$PUBLISH_ROOT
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
            # Live changes are one long answer: passed on at once.
            "        proxy_http_version 1.1;\n"
            "        proxy_buffering off;\n"
            "        proxy_read_timeout 90s;\n"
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

# --- 6. Flutter is no longer used by the server -------------------------
# Last, when everything above works. Only what older versions of this script
# put there; the Go toolchain and the published apps stay.
for link in /usr/local/bin/flutter /usr/local/bin/dart; do
  if [[ -L "$link" && "$(readlink "$link")" == /opt/flutter/* ]]; then
    run "remove $link" rm -f "$link"
  fi
done
for folder in /opt/flutter /opt/metadrive/go-build-home; do
  if [[ -d "$folder" ]]; then run "remove $folder" rm -rf "$folder"; fi
done

echo "Done. Next: PublishGO once in App Studio, then check the report build status."
echo "Rollback: sudo systemctl disable --now $SERVICE && sudo rm $API_OVERRIDE && sudo systemctl daemon-reload && sudo systemctl restart $API_SERVICE"
