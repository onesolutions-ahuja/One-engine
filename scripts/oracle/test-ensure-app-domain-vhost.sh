#!/usr/bin/env bash
# Fixture test for ensure-app-domain-vhost.sh: another default_server vhost
# must never fail the deploy (2026-12-17 rollback), the catch-all is then
# installed without default_server and tenant domains report pending; with
# no rival default it installs as default_server and verifies.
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

run_case() { # name rival_default fake_spa fake_api
  local dir="$TEMP/$1"
  mkdir -p "$dir/available" "$dir/enabled"
  if [[ "$2" == "yes" ]]; then
    cat > "$dir/available/other" <<'NGINX'
server { listen 80 default_server; listen [::]:80 default_server; server_name _; return 404; }
NGINX
    ln -s "$dir/available/other" "$dir/enabled/other"
  fi
  APP_DOMAIN_SITES_AVAILABLE="$dir/available" \
  APP_DOMAIN_SITES_ENABLED="$dir/enabled" \
  FAKE_SPA="$3" FAKE_API="$4" \
    bash "$SCRIPT" > "$dir/out" 2>&1
  echo "$dir"
}

# 1. Rival default intercepts unknown Hosts (SPA 404): exit 0, pending
#    warning, catch-all installed WITHOUT default_server.
dir=$(run_case blocked yes 404 404)
grep -q "tenant domains pending" "$dir/out"
grep -q "listen 80;" "$dir/available/metadrive-app-domains"
! grep -q "default_server" "$dir/available/metadrive-app-domains"
test -e "$dir/enabled/metadrive-app-domains"

# 2. Rival default already serves SPA + /api: exit 0, verified through it.
dir=$(run_case reuse yes 200 404)
grep -q "verified" "$dir/out"
! grep -q "default_server" "$dir/available/metadrive-app-domains"

# 3. No rival default: catch-all takes default_server and verifies.
dir=$(run_case free no 200 404)
grep -q "verified" "$dir/out"
grep -q "listen 80 default_server;" "$dir/available/metadrive-app-domains"

# 4. No rival default but checks fail: real failure, exit 1.
dir="$TEMP/broken"; mkdir -p "$dir/available" "$dir/enabled"
if APP_DOMAIN_SITES_AVAILABLE="$dir/available" \
   APP_DOMAIN_SITES_ENABLED="$dir/enabled" \
   FAKE_SPA=500 FAKE_API=500 bash "$SCRIPT" > "$dir/out" 2>&1; then
  echo "FAIL: broken catch-all with no rival default must exit 1" >&2
  exit 1
fi
grep -q "Catch-all check failed" "$dir/out"

echo "PASS: rival default_server never fails deploy; pending/reuse/free cases correct"
