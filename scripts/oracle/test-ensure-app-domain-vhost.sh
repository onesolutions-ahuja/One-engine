#!/usr/bin/env bash
# Fixture test for ensure-app-domain-vhost.sh: another default_server vhost
# must never fail the deploy (2026-12-17 rollback), the catch-all is then
# installed without default_server and tenant domains report pending (exit 3,
# the one non-fatal outcome deploy-frontend.sh warns about on the trail);
# with no rival default it installs as default_server and verifies (exit 0);
# every other failure is exit 1, never disguised as pending.
set -euo pipefail
SCRIPT=$(realpath "$(dirname "$0")/ensure-app-domain-vhost.sh")
TEMP=$(mktemp -d)
trap 'rm -rf "$TEMP"' EXIT
mkdir -p "$TEMP/bin" "$TEMP/root"
cat > "$TEMP/bin/nginx" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$TEMP/bin/curl" <<'EOF'
#!/usr/bin/env bash
for arg in "$@"; do url="$arg"; done
case "$url" in
  */api/*) printf '%s' "${FAKE_API:-404}" ;;
  *) printf '%s' "${FAKE_SPA:-200}" ;;
esac
EOF
chmod +x "$TEMP/bin/nginx" "$TEMP/bin/curl"
export APP_DOMAIN_NGINX_BIN="$TEMP/bin/nginx"
export APP_DOMAIN_CURL_BIN="$TEMP/bin/curl"
export APP_DOMAIN_FRONTEND_ROOT="$TEMP/root"
export APP_DOMAIN_CERT="$TEMP/no-cert.pem"
export APP_DOMAIN_KEY="$TEMP/no-key.pem"

run_case() { # name rival_default fake_spa fake_api; exit code in $dir/rc
  local dir="$TEMP/$1"
  mkdir -p "$dir/available" "$dir/enabled"
  if [[ "$2" == "yes" ]]; then
    cat > "$dir/available/other" <<'NGINX'
server { listen 80 default_server; listen [::]:80 default_server; server_name _; return 404; }
NGINX
    ln -s "$dir/available/other" "$dir/enabled/other"
  fi
  local rc=0
  APP_DOMAIN_SITES_AVAILABLE="$dir/available" \
  APP_DOMAIN_SITES_ENABLED="$dir/enabled" \
  FAKE_SPA="$3" FAKE_API="$4" \
    bash "$SCRIPT" > "$dir/out" 2>&1 || rc=$?
  echo "$rc" > "$dir/rc"
  echo "$dir"
}

# 1. Rival default intercepts unknown Hosts (SPA 404): exit 3 (pending, the
#    one non-fatal outcome), pending warning, catch-all installed WITHOUT
#    default_server.
dir=$(run_case blocked yes 404 404)
test "$(cat "$dir/rc")" = 3
grep -q "tenant domains pending" "$dir/out"
grep -q "listen 80;" "$dir/available/metadrive-app-domains"
! grep -q "default_server" "$dir/available/metadrive-app-domains"
test -e "$dir/enabled/metadrive-app-domains"

# 2. Rival default already serves SPA + /api: exit 0, verified through it,
#    and no pending warning (tenant domains work).
dir=$(run_case reuse yes 200 404)
test "$(cat "$dir/rc")" = 0
grep -q "verified" "$dir/out"
! grep -q "tenant domains pending" "$dir/out"
! grep -q "default_server" "$dir/available/metadrive-app-domains"

# 3. No rival default: catch-all takes default_server and verifies, exit 0.
dir=$(run_case free no 200 404)
test "$(cat "$dir/rc")" = 0
grep -q "verified" "$dir/out"
grep -q "listen 80 default_server;" "$dir/available/metadrive-app-domains"

# 4. No rival default but checks fail: real failure, exit 1 (not pending 3).
dir="$TEMP/broken"; mkdir -p "$dir/available" "$dir/enabled"
rc=0
APP_DOMAIN_SITES_AVAILABLE="$dir/available" \
APP_DOMAIN_SITES_ENABLED="$dir/enabled" \
FAKE_SPA=500 FAKE_API=500 bash "$SCRIPT" > "$dir/out" 2>&1 || rc=$?
test "$rc" = 1
grep -q "Catch-all check failed" "$dir/out"

# 5. Rival default AND nginx rejects the vhost: still a real failure, exit 1.
#    Only the pending outcome is non-fatal; install errors warn loudly.
cat > "$TEMP/bin/nginx-reject" <<'EOF'
#!/usr/bin/env bash
[[ "$1" == "-t" ]] && exit 1
exit 0
EOF
chmod +x "$TEMP/bin/nginx-reject"
dir="$TEMP/rejected"; mkdir -p "$dir/available" "$dir/enabled"
cat > "$dir/available/other" <<'NGINX'
server { listen 80 default_server; server_name _; return 404; }
NGINX
ln -s "$dir/available/other" "$dir/enabled/other"
rc=0
APP_DOMAIN_SITES_AVAILABLE="$dir/available" \
APP_DOMAIN_SITES_ENABLED="$dir/enabled" \
APP_DOMAIN_NGINX_BIN="$TEMP/bin/nginx-reject" \
FAKE_SPA=404 FAKE_API=404 bash "$SCRIPT" > "$dir/out" 2>&1 || rc=$?
test "$rc" = 1
grep -q "Nginx rejected" "$dir/out"
test ! -e "$dir/available/metadrive-app-domains"

# 6. Frontend root missing: real failure, exit 1.
dir="$TEMP/noroot"; mkdir -p "$dir/available" "$dir/enabled"
rc=0
APP_DOMAIN_SITES_AVAILABLE="$dir/available" \
APP_DOMAIN_SITES_ENABLED="$dir/enabled" \
APP_DOMAIN_FRONTEND_ROOT="$TEMP/no-such-root" \
  bash "$SCRIPT" > "$dir/out" 2>&1 || rc=$?
test "$rc" = 1
grep -q "Frontend root" "$dir/out"

echo "PASS: rival default pending=3, verified=0, other failures=1"
