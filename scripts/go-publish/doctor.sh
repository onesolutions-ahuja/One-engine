#!/usr/bin/env bash
# GO Publish doctor: collects everything needed to diagnose a GO app in one
# run. Read-only: changes nothing. Prints no secrets (no tokens, no env).
# Usage: sudo bash doctor.sh [app_api]   (default quidtill)
APP="${1:-quidtill}"
ROOT=/opt/metadrive/go-publish
section() { printf '\n===== %s =====\n' "$1"; }

section "services"
for s in metadrive-api metadrive-go nginx; do
  printf '%-16s %s\n' "$s" "$(systemctl is-active "$s" 2>&1)"
done
systemctl show metadrive-api -p WorkingDirectory --value
ls -l --time-style=+%F_%H:%M /opt/metadrive/go-runtime 2>&1 | awk '{print "go binary:", $6}'

section "published GO apps"
for pointer in "$ROOT"/tenants/*/apps/*/current.json; do
  [[ -f "$pointer" ]] || continue
  echo "$pointer"; cat "$pointer"; echo
  dir="$(dirname "$pointer")"
  ver="$(sed -n 's/.*"version":\([0-9]*\).*/\1/p' "$pointer")"
  vdir="$dir/versions/$ver"
  for f in manifest ui data functions permissions; do
    printf '  %-12s %s bytes\n' "$f.json" "$(stat -c %s "$vdir/$f.json" 2>/dev/null || echo MISSING)"
  done
  printf '  web build    %s\n' "$( [[ -f "$vdir/web/build/web/index.html" ]] && echo ok || echo MISSING)"
  printf '  build report %s\n' "$(ls "$vdir" | grep -i -m1 report || echo none)"
done

section "go server log (errors/warnings, last 40)"
journalctl -u metadrive-go -n 400 --no-pager 2>/dev/null \
  | grep -iE "error|warn|panic|fail|denied|refused" | tail -40

section "api log (go-publish related, last 30)"
journalctl -u metadrive-api -n 2000 --no-pager 2>/dev/null \
  | grep -iE "go-publish|publish-go|/api/go|goPublish|build" | tail -30 | cut -c1-300

section "browser requests to GO (status codes, last 60)"
for log in /var/log/nginx/access.log /var/log/nginx/*access*.log; do
  [[ -f "$log" ]] || continue
  grep -hE "_go/|/api/go/|/api/auth/refresh|/api/go-publish/" "$log" 2>/dev/null
done | tail -60 | awk '{
  # ip - - [time] "METHOD PATH PROTO" STATUS BYTES ...
  match($0, /"[A-Z]+ [^"]*"/); req=substr($0, RSTART+1, RLENGTH-2)
  split(substr($0, RSTART+RLENGTH), rest, " ")
  sub(/\?.*/, "", req); print rest[1], rest[2], req
}'

section "nginx errors (last 20)"
tail -n 200 /var/log/nginx/error.log 2>/dev/null | grep -vi "conflicting server name" | tail -20 | cut -c1-300

section "direct checks against the Go server"
TENANT="$(ls "$ROOT/tenants" 2>/dev/null | head -1)"
curl -s -o /dev/null -w "web /${APP}_go/        %{http_code}\n" \
  -H "Cookie: go_tenant=$TENANT" "http://127.0.0.1:8090/${APP}_go/"
curl -s -o /dev/null -w "host lookup           %{http_code}\n" "http://127.0.0.1:8090/api/go/host"
curl -s -w "\n" -o /tmp/go-doctor-data.txt -w "data without login    %{http_code}\n" \
  -X POST -H "Content-Type: application/json" -d '{}' \
  "http://127.0.0.1:8090/api/go/apps/${APP}/pages/login/data"
head -c 300 /tmp/go-doctor-data.txt; echo
rm -f /tmp/go-doctor-data.txt

section "done"
echo "Paste everything above."
