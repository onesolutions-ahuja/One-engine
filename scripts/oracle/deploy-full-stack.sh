#!/usr/bin/env bash
# Orchestrate the existing Oracle API and frontend deployers as one recovery unit.
set -Eeuo pipefail
[[ "${EUID}" == 0 ]] || { echo "Root deployment helper required" >&2; exit 1; }
# Coordinate deployments initiated by the existing Actions runner and the
# authenticated OCI operations broker. The API helper retains its own lock.
exec 8>/run/lock/metadrive-full-stack.lock
flock -n 8 || { echo "Another full-stack deployment is in progress" >&2; exit 75; }
SOURCE="${1:?absolute repository checkout required}"
SHA="${2:?commit SHA required}"
[[ "$SOURCE" = /* && "$SHA" =~ ^[a-f0-9]{40}$ ]] || exit 1
API=metadrive-api.service
WORKER=metadrive-worker.service
FRONT=/var/www/metadrive-frontend/current
API_OVERRIDE=/etc/systemd/system/metadrive-api.service.d/90-oracle-actions.conf
WORKER_OVERRIDE=/etc/systemd/system/metadrive-worker.service.d/90-oracle-actions.conf
OLD_API_RELEASE="$(systemctl show "$API" -p WorkingDirectory --value)"
OLD_WORKER_RELEASE="$(systemctl show "$WORKER" -p WorkingDirectory --value)"
[[ -d "$OLD_API_RELEASE" && -d "$OLD_WORKER_RELEASE" ]] || exit 1
backup_dir="$(mktemp -d /var/tmp/metadrive-rollback.XXXXXXXX)"
chmod 700 "$backup_dir"
if [[ -f "$API_OVERRIDE" ]]; then cp -p "$API_OVERRIDE" "$backup_dir/api"; fi
if [[ -f "$WORKER_OVERRIDE" ]]; then cp -p "$WORKER_OVERRIDE" "$backup_dir/worker"; fi
if [[ -L "$FRONT" ]]; then readlink "$FRONT" > "$backup_dir/frontend-target"; fi
API_ACTIVATED=0
FRONT_STARTED=0
# The direct OCI deployer may request safe milestones. This fixed root-owned
# trail never includes database contents, credentials or arbitrary shell output.
report_oci_progress() {
  [[ "${METADRIVE_OCI_DEPLOY_MONITOR:-}" == 1 ]] || return 0
  local trail=/var/lib/metadrive/oci-deployment/trail
  [[ -f "$trail" && $(stat -c %u "$trail") == 0 ]] || return 0
  printf '%s deploying — %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >> "$trail"
}
rollback() {
  local rc=$?
  trap - ERR
  report_oci_progress 'Deployment failed; restoring previous API and frontend release' || true
  echo "Combined Oracle deployment failed; restoring previous service release and frontend pointer." >&2
  if [[ "$API_ACTIVATED" == 1 ]]; then
    if [[ -f "$backup_dir/api" ]]; then cp -p "$backup_dir/api" "$API_OVERRIDE"; else rm -f "$API_OVERRIDE"; fi
    if [[ -f "$backup_dir/worker" ]]; then cp -p "$backup_dir/worker" "$WORKER_OVERRIDE"; else rm -f "$WORKER_OVERRIDE"; fi
    systemctl daemon-reload
    systemctl restart "$API" || true
    systemctl restart "$WORKER" || true
  fi
  if [[ "$FRONT_STARTED" == 1 && -f "$backup_dir/frontend-target" ]]; then
    ln -sfn "$(cat "$backup_dir/frontend-target")" /var/www/metadrive-frontend/.next
    mv -Tf /var/www/metadrive-frontend/.next "$FRONT"
    nginx -t && systemctl reload nginx || true
  fi
  exit "$rc"
}
trap rollback ERR
# Back up first, before API migrations or frontend changes. The DB is never
# automatically restored: only an authorised recovery plan may restore SQL.
report_oci_progress 'Backing up production SQL'
bash "$SOURCE/scripts/oracle/backup-production-sql.sh"
report_oci_progress 'SQL backup complete; deploying API and worker'
bash "$SOURCE/scripts/oracle/deploy-api.sh" "$SOURCE" "$SHA"
API_ACTIVATED=1
report_oci_progress 'API and worker activated; applying data changes'
# Execute tenant migrations from the immutable release, not the runner checkout:
# the unprivileged metadrive user cannot reliably read /home/ubuntu.
api_release="$(systemctl show "$API" -p WorkingDirectory --value)"
worker_release="$(systemctl show "$WORKER" -p WorkingDirectory --value)"
[[ "$api_release" == "/opt/metadrive/releases/gh-$SHA" && "$worker_release" == "$api_release" ]] ||
  { echo "Active services do not match the requested release" >&2; exit 1; }
# Cart fields are seeded by the new API; finish one-time data and metadata retirement.
bash "$SOURCE/scripts/oracle/apply-cart-session-retirement.sh" "$api_release"
report_oci_progress 'Database updates complete; verifying release alignment'
# Never publish the SQL-backed Page Builder frontend unless the API and
# worker have been activated from this exact immutable release. A protected
# endpoint returning HTTP 401 cannot prove that it exists, so do not mistake
# unauthenticated HTTP responses for API readiness.
api_release="$(systemctl show "$API" -p WorkingDirectory --value)"
worker_release="$(systemctl show "$WORKER" -p WorkingDirectory --value)"
[[ "$api_release" == "/opt/metadrive/releases/gh-$SHA" ]] ||
  { echo "API release mismatch; frontend publication blocked" >&2; exit 1; }
[[ "$worker_release" == "/opt/metadrive/releases/gh-$SHA" ]] ||
  { echo "Worker release mismatch; frontend publication blocked" >&2; exit 1; }
grep -q "api/metadata/builder-ribbon"   "$api_release/apps/server/dist-system/system-support/server.js" ||
  { echo "SQL-backed builder ribbon API missing from active server release" >&2; exit 1; }
FRONT_STARTED=1
report_oci_progress 'Deploying frontend'
bash "$SOURCE/scripts/oracle/deploy-frontend.sh" "$SOURCE/apps/web/dist" "$SHA"
report_oci_progress 'Frontend published; checking API, worker and nginx'
systemctl is-active --quiet "$API"
systemctl is-active --quiet "$WORKER"
systemctl is-active --quiet nginx.service
nginx -t
trap - ERR
report_oci_progress 'Full stack deployed; local health checks passed'
echo "Full stack deployed and local health checks passed at $SHA"
# The GO server (published GO apps) is a program of its own: build it from this
# release and restart it, where it is installed. A new one that does not answer
# is put back; this never undoes the deploy.
update_go_server() {
  local program=/opt/metadrive/go-runtime port attempt built stamp kind own
  systemctl cat metadrive-go.service >/dev/null 2>&1 || return 0
  report_oci_progress 'Updating the GO app server'
  export PATH="/usr/local/go/bin:$PATH" HOME="${HOME:-/root}"
  # The time of the commit: a till takes this program only when it is newer than its own.
  built="$(git -c safe.directory='*' -C "$SOURCE" show -s --format=%ct "$SHA" 2>/dev/null || date +%s)"
  stamp="-X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.builtAt=$built"
  # Tills are Intel computers and this server is ARM: the program for the other
  # kind is built beside it (go-runtime-<os>-<arch>), and each till takes its own.
  # Without it the tills only keep what they have, so it never stops the update.
  own="$(go env GOARCH)"
  for kind in linux-amd64 linux-arm64 windows-amd64; do
    [[ "$kind" == "linux-$own" ]] && continue
    if (cd "$api_release/apps/go-runtime" &&
      GOCACHE=/var/cache/metadrive-go GOPATH=/var/cache/metadrive-go/path CGO_ENABLED=0 GOOS="${kind%-*}" GOARCH="${kind#*-}" \
        nice -n 10 go build -trimpath -ldflags "-s -w $stamp" -o "$program-$kind.new" ./cmd/go-runtime); then
      chown metadrive:metadrive "$program-$kind.new"
      mv -f "$program-$kind.new" "$program-$kind"
    else
      rm -f "$program-$kind.new"
      echo "Till program for $kind not built; those tills keep the one they have" >&2
    fi
  done
  if ! (cd "$api_release/apps/go-runtime" &&
    GOCACHE=/var/cache/metadrive-go GOPATH=/var/cache/metadrive-go/path \
      nice -n 10 go build -ldflags "$stamp" -o "$program.new" ./cmd/go-runtime); then
    rm -f "$program.new"
    echo "GO app server not updated: it did not build (deploy itself succeeded)" >&2
    return 0
  fi
  chown metadrive:metadrive "$program.new"
  cp -p "$program" "$program.old"
  mv -f "$program.new" "$program"
  systemctl restart metadrive-go.service || true
  port="$(systemctl show metadrive-go.service -p Environment --value | tr ' ' '\n' | sed -n 's/^PORT=//p' | tail -n 1)"
  for attempt in $(seq 1 60); do
    if curl --silent --max-time 3 "http://127.0.0.1:${port:-8090}/api/go/host?host=localhost" >/dev/null; then
      report_oci_progress 'GO app server updated'
      echo "GO app server updated to $SHA"
      return 0
    fi
    sleep 1
  done
  mv -f "$program.old" "$program"
  systemctl restart metadrive-go.service || true
  report_oci_progress 'GO app server kept its previous version: the new one did not answer'
  echo "GO app server kept its previous version (deploy itself succeeded)" >&2
}
update_go_server
# Keep the read-only operations helper (deploy_status/logs) in step with the
# release, only after a fully healthy deploy. Atomic replace; a failure here
# never undoes the deploy. The deploy runner itself is not self-updated.
# Same for the deploy runner (what install-oci-deploy-control.sh installs), so
# server tooling follows git without a manual SSH step. mv swaps the inode, so
# the runner executing this deploy keeps reading its old copy safely.
refresh_tool() {
  local source_file=$1 target=$2 label=$3
  local staged
  staged="$(dirname "$target")/.$(basename "$target").new"
  if [[ -f "$source_file" ]] && bash -n "$source_file" &&
    install -o root -g root -m 0755 "$source_file" "$staged" && mv -f "$staged" "$target"; then
    echo "$label updated from $SHA"
  else
    rm -f "$staged"
    echo "$label not updated (deploy itself succeeded)" >&2
  fi
}
refresh_tool "$SOURCE/scripts/oracle/metadrive-mcp-operations" /usr/local/sbin/metadrive-mcp-operations "Operations helper"
refresh_tool "$SOURCE/scripts/oracle/metadrive-oci-deploy-latest" /usr/local/libexec/metadrive-oci-deploy-latest "Deploy runner"
# Run by hand only: sudo metadrive-remove-tenants <slug> ... (asks first, takes a backup).
refresh_tool "$SOURCE/scripts/oracle/remove-tenants.sh" /usr/local/sbin/metadrive-remove-tenants "Tenant removal tool"
# The mail and deploy broker (Python): a new one starts with the next connection.
broker=/usr/local/libexec/metadrive-mcp-broker.py
if [[ -f "$broker" ]] && python3 -I -c 'import ast,sys; ast.parse(open(sys.argv[1]).read())' "$SOURCE/scripts/oracle/metadrive-mcp-broker.py" &&
  install -o root -g root -m 0755 "$SOURCE/scripts/oracle/metadrive-mcp-broker.py" "$broker.new" && mv -f "$broker.new" "$broker"; then
  echo "Operations broker updated from $SHA"
else
  rm -f "$broker.new"
  echo "Operations broker not updated (deploy itself succeeded)" >&2
fi
# Keep backup_dir and previous releases for audited recovery.
