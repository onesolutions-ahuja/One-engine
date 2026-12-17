#!/usr/bin/env bash
# Publish on domain: accept tenant domains (Cloudflare for SaaS custom hostnames)
# on this Oracle origin. Cloudflare sends tenant-domain traffic to the fallback
# origin with the tenant's Host header; this catch-all vhost serves the same SPA
# and /api as unesolutions.co.uk, preserving Host so the API can enforce the
# domain -> tenant + app + allow-all-tenants rules. The unesolutions.co.uk vhost
# is untouched (exact server_name wins over this catch-all).
# Idempotent, with Nginx validation and immediate rollback on failed checks.
# Run as root on the Oracle server. See docs/publish-on-domain.md.
set -Eeuo pipefail
[[ "${EUID}" == 0 ]] || { echo "Must execute as root" >&2; exit 1; }
site=/etc/nginx/sites-available/metadrive-app-domains
enabled=/etc/nginx/sites-enabled/metadrive-app-domains
root_dir=/var/www/metadrive-frontend/current
test -d "$root_dir" || { echo "Frontend root $root_dir missing; deploy the frontend first" >&2; exit 1; }
# Refuse to fight another explicit default server: two defaults fail nginx -t.
if grep -RqsE 'listen[^;]*default_server' /etc/nginx/sites-enabled/ \
   && ! grep -qs 'metadrive-app-domains' "$enabled" 2>/dev/null; then
  echo "Another default_server vhost exists; not adding the app-domain catch-all" >&2
  exit 1
fi
# HTTPS catch-all only when the platform certificate exists (Cloudflare talks to
# the fallback origin; tenant certificates live on Cloudflare, not here).
cert=/etc/letsencrypt/live/unesolutions.co.uk/fullchain.pem
key=/etc/letsencrypt/live/unesolutions.co.uk/privkey.pem
https_block=""
if [[ -f "$cert" && -f "$key" ]]; then
  https_block="    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    ssl_certificate $cert;
    ssl_certificate_key $key;"
fi
new="$(mktemp)"
trap 'rm -f "$new"' EXIT
cat > "$new" <<NGINX
# Managed by ensure-app-domain-vhost.sh — tenant app domains via Cloudflare for SaaS.
server {
    listen 80 default_server;
    listen [::]:80 default_server;
$https_block
    server_name _;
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
    backup="$(mktemp /etc/nginx/sites-available/.metadrive-app-domains.XXXXXXXX)"
    cp -p "$site" "$backup"
  fi
  had_enabled=0; [[ -e "$enabled" ]] && had_enabled=1
  install -o root -g root -m 0644 "$new" "$site"
  ln -sfn "$site" "$enabled"
  if ! nginx -t; then
    echo "Nginx rejected the app-domain vhost; rolling back" >&2
    if [[ -n "$backup" ]]; then cp -p "$backup" "$site"; else rm -f "$site"; fi
    [[ "$had_enabled" == 1 ]] || rm -f "$enabled"
    nginx -t >/dev/null 2>&1 && nginx -s reload || true
    [[ -n "$backup" ]] && rm -f "$backup"
    exit 1
  fi
  nginx -s reload
  [[ -n "$backup" ]] && rm -f "$backup"
  echo "App-domain catch-all vhost installed"
fi
# Prove an unknown tenant Host gets the SPA and the API (404 = no app on that
# domain yet, which is the correct answer for an unregistered host).
code="$(curl --noproxy '*' --silent --max-time 8 -o /dev/null -w '%{http_code}' \
  -H 'Host: app-domain-check.invalid' http://127.0.0.1/ || echo 000)"
[[ "$code" == "200" ]] || { echo "Catch-all SPA check failed: HTTP $code" >&2; exit 1; }
code="$(curl --noproxy '*' --silent --max-time 8 -o /dev/null -w '%{http_code}' \
  -H 'Host: app-domain-check.invalid' http://127.0.0.1/api/auth/app-domain || echo 000)"
[[ "$code" == "404" ]] || { echo "Catch-all API check failed: HTTP $code (want 404)" >&2; exit 1; }
echo "App-domain catch-all vhost verified (SPA + /api, Host preserved)."
