#!/usr/bin/env bash
# Turn on the spam filter, virus scan and wrong-password blocking on the mail server,
# and install the mail admin operations. Run once on the server, as root, from the repository:
#   sudo bash scripts/oracle/apply-mail-protection.sh
# Mail is not touched. If the new settings do not start, the old ones are put back.
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo' >&2; exit 1; }
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source_dir="$here/../../infra/mail/docker-mailserver"
container=metadrive-docker-mailserver
label() { docker inspect -f "{{index .Config.Labels \"com.docker.compose.project.$1\"}}" "$container"; }
[[ $(docker inspect -f '{{.State.Running}}' "$container") == true ]] || { echo 'The mail server is not running; nothing changed' >&2; exit 1; }
live=$(label working_dir)
[[ "$live" = /* && -f "$live/compose.yaml" && -f "$live/mailserver.env" ]] || { echo 'Mail server folder not found; nothing changed' >&2; exit 1; }
config=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/tmp/docker-mailserver"}}{{.Source}}{{end}}{{end}}' "$container")
[[ "$config" = /* && -d "$config" ]] || { echo 'Mail server config folder not found; nothing changed' >&2; exit 1; }

backup="$live/before-mail-protection-$(date +%Y%m%d%H%M%S)"
install -d -m 0700 "$backup"
cp -p "$live/compose.yaml" "$live/mailserver.env" "$backup/"
[[ ! -f "$config/fail2ban-jail.cf" ]] || cp -p "$config/fail2ban-jail.cf" "$backup/"

# Change only the protection settings, so anything set by hand on the server (such as the relay) stays.
managed='^(ENABLE_(RSPAMD|AMAVIS|SPAMASSASSIN|OPENDKIM|OPENDMARC|POLICYD_SPF|CLAMAV|FAIL2BAN)|RSPAMD_LEARN|RSPAMD_GREYLISTING|MOVE_SPAM_TO_JUNK)='
# Read before anything is written: when run from the live folder both files are the same one.
wanted=$(grep -E "$managed" "$source_dir/mailserver.env")
free_mb=$(awk '/^MemAvailable:/{print int($2/1024)}' /proc/meminfo)
if (( free_mb < 2500 )); then
  wanted=$(sed 's/^ENABLE_CLAMAV=1$/ENABLE_CLAMAV=0/' <<<"$wanted")
  echo "Only ${free_mb} MB of memory is free: the virus scan stays off (it needs about 2 GB)."
fi
{ grep -Ev "$managed" "$backup/mailserver.env"; printf '%s\n' "$wanted"; } > "$live/mailserver.env.new"
chmod --reference="$backup/mailserver.env" "$live/mailserver.env.new"
mv "$live/mailserver.env.new" "$live/mailserver.env"
if ! grep -q 'NET_ADMIN' "$live/compose.yaml"; then
  sed -i "s/^\( *\)container_name: $container\$/&\n\1cap_add:\n\1  - NET_ADMIN/" "$live/compose.yaml"
fi
[[ -f "$backup/fail2ban-jail.cf" ]] || install -m 0644 "$source_dir/config/fail2ban-jail.cf" "$config/fail2ban-jail.cf"

compose() { docker compose --project-directory "$live" -p "$project" -f "$live/compose.yaml" up -d; }
project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$container")
answers() { timeout 5 bash -c "exec 3<>/dev/tcp/127.0.0.1/$1" 2>/dev/null; }
healthy() {
  for _ in $(seq 1 60); do
    if answers 993 && answers 587 && answers 25 && docker exec "$container" doveadm user '*' >/dev/null 2>&1; then return 0; fi
    sleep 5
  done
  return 1
}
restore() {
  echo 'The new settings did not start. Putting the old ones back.' >&2
  cp -p "$backup/compose.yaml" "$backup/mailserver.env" "$live/"
  [[ -f "$backup/fail2ban-jail.cf" ]] || rm -f "$config/fail2ban-jail.cf"
  compose; healthy || echo 'The mail server still does not answer: check docker logs' >&2
  exit 1
}
compose || restore
healthy || restore
bash "$here/install-mcp-broker.sh"
echo "Done. Spam filter and wrong-password blocking are on; virus scan: $(grep -q '^ENABLE_CLAMAV=1' "$live/mailserver.env" && echo on || echo off)."
echo "Old settings are kept in $backup"
