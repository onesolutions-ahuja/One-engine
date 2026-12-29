#!/usr/bin/env bash
# Turns the backups on. Safe to run again. Formats ONLY an empty, unmounted 50 GB disk.
set -Eeuo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
M=/mnt/metadrive-backups
echo "1/6 Tools"; command -v rsync >/dev/null || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq rsync >/dev/null; }
echo "2/6 Backup disk"
if ! mountpoint -q "$M"; then
  dev="$(blkid -L mdbackups || true)"
  if [[ -z "$dev" ]]; then
    mapfile -t found < <(lsblk -dnbo NAME,SIZE,TYPE | awk '$3=="disk" && $2==53687091200 {print "/dev/"$1}')
    ((${#found[@]} == 1)) || { echo "Expected one 50 GB disk, found ${#found[@]}. Nothing was formatted." >&2; exit 1; }
    dev="${found[0]}"
    [[ "$(lsblk -nro NAME "$dev" | wc -l)" == 1 && -z "$(blkid -p "$dev" || true)" && -z "$(lsblk -nro MOUNTPOINT "$dev" | tr -d ' \n')" ]] ||
      { echo "$dev is not empty. Nothing was formatted." >&2; exit 1; }
    mkfs.ext4 -q -m 0 -L mdbackups "$dev"
  fi
  mkdir -p "$M"
  grep -q 'LABEL=mdbackups' /etc/fstab || echo "LABEL=mdbackups $M ext4 defaults,noatime,nofail 0 2" >> /etc/fstab
  mount "$M"
fi
mountpoint -q "$M"
echo "3/6 Oracle 20 GB box"
export HOME=/root
t="$(mktemp)"; echo test > "$t"
o() { /usr/local/bin/oci os object "$@" --auth instance_principal --region uk-london-1 --bucket-name one-engine-backups; }
if o put --file "$t" --name check/test.txt --force >/dev/null 2>"$t.err" && o delete --object-name check/test.txt --force >/dev/null 2>>"$t.err"; then echo "   can save and delete"
else echo "   The 20 GB box refused:" >&2; tail -5 "$t.err" >&2; rm -f "$t" "$t.err"; exit 1; fi
rm -f "$t" "$t.err"
echo "4/6 Database settings (no restart)"
q() { (cd / && runuser -u postgres -- psql -XAtqc "$1"); }
[[ "$(q 'show wal_level')" != minimal && "$(q 'show max_wal_senders')" -ge 3 && "$(q 'show max_replication_slots')" -ge 1 ]] ||
  { echo "The database needs a settings change and a restart first. Nothing was turned on." >&2; exit 1; }
# If the change stream ever stops, it may hold at most 10 GB on the server's disk.
q "alter system set max_slot_wal_keep_size='10GB'"; q "select pg_reload_conf()" >/dev/null
echo "5/6 Services"
install -m 0755 "$here/metadrive-backup" /usr/local/sbin/metadrive-backup
install -m 0600 "$here/RESTORE.md" "$M/RESTORE.md"
unit() { cat > "/etc/systemd/system/$1"; }
unit metadrive-backup-stream.service <<U
[Unit]
Description=MetaDrive: copy every database change to the backup disk
After=postgresql.service
RequiresMountsFor=$M
StartLimitIntervalSec=0
[Service]
ExecStart=/usr/local/sbin/metadrive-backup stream
Restart=always
RestartSec=10
[Install]
WantedBy=multi-user.target
U
for j in "tick:MetaDrive backup every 5 minutes:*:0/5:4min" "nightly:MetaDrive full backup each night:*-*-* 00\:40\:00 Europe/London:90min"; do
  n="${j%%:*}"; r="${j#*:}"; d="${r%%:*}"; r="${r#*:}"; lim="${r##*:}"; cal="${r%:*}"; cal="${cal//\\:/:}"
  unit "metadrive-backup-$n.service" <<U
[Unit]
Description=$d
RequiresMountsFor=$M
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/metadrive-backup $n
TimeoutStartSec=$lim
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
U
  unit "metadrive-backup-$n.timer" <<U
[Unit]
Description=$d
[Timer]
OnCalendar=$cal
Persistent=true
AccuracySec=10s
[Install]
WantedBy=timers.target
U
done
systemctl daemon-reload
systemctl enable -q --now metadrive-backup-stream.service; systemctl restart metadrive-backup-stream.service; sleep 5
echo "6/6 First full backup (a few minutes)"
/usr/local/sbin/metadrive-backup nightly
/usr/local/sbin/metadrive-backup tick
systemctl enable -q --now metadrive-backup-tick.timer metadrive-backup-nightly.timer
echo; echo "=== RESULT"; /usr/local/sbin/metadrive-backup status
systemctl list-timers --no-pager 'metadrive-backup*' | head -4
