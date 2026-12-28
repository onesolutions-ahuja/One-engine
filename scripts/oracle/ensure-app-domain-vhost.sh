#!/usr/bin/env bash
# Publish on domain: accept tenant domains (Cloudflare for SaaS custom hostnames)
# on this Oracle origin. Cloudflare sends tenant-domain traffic to the fallback
# origin with the tenant's Host header; this catch-all vhost serves the same SPA
# and /api as unesolutions.co.uk, preserving Host so the API can enforce the
# domain -> tenant + app + allow-all-tenants rules. The unesolutions.co.uk vhost
# is untouched (exact server_name wins over this catch-all).
# Idempotent, with Nginx validation and immediate rollback on failed checks.
# Run as root on the Oracle server. See docs/publish-on-domain.md.
#
# Another vhost already holding default_server on a port must NOT fail the
# deploy (2026-12-17: it rolled back a whole full-stack deploy). Two defaults
# on one socket fail nginx -t, and unknown Hosts go to that existing default,
# so on a blocked port this catch-all is installed WITHOUT default_server
# (harmless: server_name _ only) and tenant domains stay pending on that port
# until the other default_server flag is removed and this script re-runs
# (every frontend deploy re-runs it). If the existing default already serves
# the SPA + /api for unknown Hosts, the checks below pass and tenant domains
# work through it as-is.
#
# Exit codes, so the deploy can surface the outcome instead of swallowing it:
#   0  tenant domains verified (through this catch-all or the existing default)
#   3  ONLY the rival-default case: tenant domains pending, main deploy is
#      unaffected — deploy-frontend.sh turns this into a warning on the
#      deploy trail and in its success line, never a silent success
#   1  anything else failed (nginx rejected the vhost, checks failed with no
#      rival default, root/frontend missing): a real failure, warned loudly
set -Eeuo pipefail
# Env overrides exist for the shell test (test-ensure-app-domain-vhost.sh);
# production uses every default below.
sites_available="${APP_DOMAIN_SITES_AVAILABLE:-/etc/nginx/sites-available}"
sites_enabled="${APP_DOMAIN_SITES_ENABLED:-/etc/nginx/sites-enabled}"
root_dir="${APP_DOMAIN_FRONTEND_ROOT:-/var/www/metadrive-frontend/current}"
cert="${APP_DOMAIN_CERT:-/etc/letsencrypt/live/unesolutions.co.uk/fullchain.pem}"
key="${APP_DOMAIN_KEY:-/etc/letsencrypt/live/unesolutions.co.uk/privkey.pem}"
nginx_bin="${APP_DOMAIN_NGINX_BIN:-nginx}"
curl_bin="${APP_DOMAIN_CURL_BIN:-curl}"
if [[ -z "${APP_DOMAIN_SITES_AVAILABLE:-}" && "${EUID}" != 0 ]]; then
  echo "Must execute as root" >&2; exit 1
fi
site="$sites_available/metadrive-app-domains"
enabled="$sites_enabled/metadrive-app-domains"
test -d "$root_dir" || { echo "Frontend root $root_dir missing; deploy the frontend first" >&2; exit 1; }
mkdir -p "$sites_available" "$sites_enabled"
# Is another enabled vhost (not ours) already default_server on this port?
other_default() {
  grep -RqsE "listen[^;]*[: ]$1([ ;]|$)[^;]*default_server" \
    --exclude=metadrive-app-domains "$sites_enabled/" 2>/dev/null
}
# Our own product domains are named, so they reach the app even while another
# vhost is the default for unknown hosts (an exact name wins over the default).
own_domains=" quidtill.co.uk www.quidtill.co.uk"
blocked=""
http_default=" default_server"
if other_default 80; then http_default=""; blocked="80"; fi
# HTTPS catch-all only when the platform certificate exists (Cloudflare talks to
# the fallback origin; tenant certificates live on Cloudflare, not here).
https_block=""
if [[ -f "$cert" && -f "$key" ]]; then
  https_default=" default_server"
  if other_default 443; then https_default=""; blocked="${blocked:+$blocked }443"; fi
  https_block="    listen 443 ssl$https_default;
    listen [::]:443 ssl$https_default;
    ssl_certificate $cert;
    ssl_certificate_key $key;"
fi
# No warning yet: if the existing default already serves the app, the checks
# below verify tenant domains through it and there is nothing to warn about.
# The pending warning is printed (and exit 3 returned) only when they do not.
new="$(mktemp)"
trap 'rm -f "$new"' EXIT
cat > "$new" <<NGINX
# Managed by ensure-app-domain-vhost.sh — tenant app domains via Cloudflare for SaaS.
server {
    listen 80$http_default;
    listen [::]:80$http_default;
$https_block
    server_name _$own_domains;
    root $root_dir;
    index index.html;
    location ^~ /api/ {
        client_max_body_size 8m;
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 5s;
        proxy_read_timeout 60s;
    }
    location /assets/ {
        try_files \$uri =404;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    location / {
        try_files \$uri \$uri/ /index.html;
        add_header Cache-Control "no-cache";
    }
}
NGINX
if [[ -f "$site" ]] && cmp -s "$new" "$site" && [[ -e "$enabled" ]]; then
  echo "App-domain catch-all vhost already configured"
else
  backup=""
  if [[ -f "$site" ]]; then
    backup="$(mktemp "$sites_available/.metadrive-app-domains.XXXXXXXX")"
    cp -p "$site" "$backup"
  fi
  had_enabled=0; [[ -e "$enabled" ]] && had_enabled=1
  if [[ "${EUID}" == 0 ]]; then
    install -o root -g root -m 0644 "$new" "$site"
  else
    install -m 0644 "$new" "$site"
  fi
  ln -sfn "$site" "$enabled"
  if ! "$nginx_bin" -t; then
    echo "Nginx rejected the app-domain vhost; rolling back" >&2
    if [[ -n "$backup" ]]; then cp -p "$backup" "$site"; else rm -f "$site"; fi
    [[ "$had_enabled" == 1 ]] || rm -f "$enabled"
    "$nginx_bin" -t >/dev/null 2>&1 && "$nginx_bin" -s reload || true
    [[ -n "$backup" ]] && rm -f "$backup"
    exit 1
  fi
  "$nginx_bin" -s reload
  [[ -n "$backup" ]] && rm -f "$backup"
  echo "App-domain catch-all vhost installed"
fi
# Prove an unknown tenant Host gets the SPA and the API (404 = no app on that
# domain yet, which is the correct answer for an unregistered host). When
# another default_server intercepts unknown Hosts and does not serve the app,
# that is a pending tenant-domain setup step, not a deploy failure.
spa="$("$curl_bin" --noproxy '*' --silent --max-time 8 -o /dev/null -w '%{http_code}' \
  -H 'Host: app-domain-check.invalid' http://127.0.0.1/ || echo 000)"
api="$("$curl_bin" --noproxy '*' --silent --max-time 8 -o /dev/null -w '%{http_code}' \
  -H 'Host: app-domain-check.invalid' http://127.0.0.1/api/auth/app-domain || echo 000)"
if [[ "$spa" == "200" && "$api" == "404" ]]; then
  if [[ -n "$blocked" ]]; then
    echo "App-domain catch-all verified through the existing default_server" \
      "vhost on port(s) $blocked (SPA + /api, Host preserved)."
  else
    echo "App-domain catch-all vhost verified (SPA + /api, Host preserved)."
  fi
elif [[ -n "$blocked" ]]; then
  echo "WARNING: tenant domains pending: unknown Host gets SPA HTTP $spa," \
    "API HTTP $api (want 200/404) because another default_server vhost on" \
    "port(s) $blocked intercepts it. Remove default_server from that vhost" \
    "and redeploy to enable tenant domains. Main site unaffected." >&2
  # The one non-fatal outcome: pending, not failed (see exit codes above).
  exit 3
else
  echo "Catch-all check failed: SPA HTTP $spa, API HTTP $api (want 200/404)" >&2
  exit 1
fi
