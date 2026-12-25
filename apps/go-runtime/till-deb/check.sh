#!/usr/bin/env bash
# Installs a till file on this computer as a till would and looks whether it
# works. For a throwaway computer only (the build's own): it takes the screen
# over. There is no monitor there, so X runs without one (Xvfb).
#   sudo apps/go-runtime/till-deb/check.sh <file.deb> <folder for pictures>
set -euo pipefail
[ "${CI:-}" = true ] || { echo "only on a throwaway computer" >&2; exit 1; }
deb=$(readlink -f "$1") pictures=$2
mkdir -p "$pictures"; pictures=$(readlink -f "$pictures")
failed=0
here=$(cd "$(dirname "$0")" && pwd)
git config --global --add safe.directory "*" || true
check(){ local what=$1; shift; if "$@" >/tmp/check.out 2>&1; then echo "ok    $what"; else echo "FAIL  $what"; tail -5 /tmp/check.out; failed=1; fi; }
within(){ local seconds=$1; shift; for _ in $(seq "$seconds"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; "$@"; }
status(){ curl -fsS -m 3 http://127.0.0.1:8090/api/go/till-sync/status; }

# Never the real platform: the till shows it has no internet.
export QUIDTILL_PLATFORM=http://127.0.0.1:9 DEBIAN_FRONTEND=noninteractive
mkdir -p /etc/systemd/system/quidtill.service.d
cat >/etc/systemd/system/quidtill.service.d/check.conf <<'U'
[Service]
ExecStart=
ExecStart=/bin/bash -c 'rm -f /tmp/.X0-lock; Xvfb :0 -screen 0 1366x768x24 -nolisten tcp & export DISPLAY=:0; sleep 2; exec /usr/local/lib/quidtill/session'
U
# What an earlier way of installing left behind.
printf '#!/bin/bash\n# Quidtill till app. old\n' >/usr/local/bin/quidtill
mkdir -p /var/lib/quidtill/apps/tenants/unknown
apt-get update -qq
apt-get install -y -qq xvfb imagemagick xdotool x11-utils >/dev/null
apt-get install -y "$deb" | tail -25
systemctl start quidtill.service

check "the till's server answers" within 60 status
check "it has no key yet, so it shows a pairing screen" bash -c "curl -fsS http://127.0.0.1:8090/api/go/till-sync/status | jq -e '.paired==false'"
check "the till window is open" within 60 pgrep -u quidtill -f /opt/quidtill/electron/quidtill
check "the old command is gone" test ! -e /usr/local/bin/quidtill
check "the stray folder is gone" test ! -e /var/lib/quidtill/apps/tenants/unknown
check "Device settings may run its commands" sudo -u quidtill sudo -n /usr/bin/quidtill device time
check "and nothing else" bash -c '! sudo -u quidtill sudo -n /usr/bin/quidtill undo'
check "Device settings answers the till" bash -c "curl -fsS -H 'X-Till: 1' http://127.0.0.1:8090/till-local/time | jq -e .zone"
check "brightness can be set" bash -c "curl -fsS -H 'X-Till: 1' -H 'Content-Type: application/json' -d '{\"percent\":70}' http://127.0.0.1:8090/till-local/screen "
started_with(){ local image; for image in /boot/initrd.img-*; do lsinitramfs "$image" 2>/dev/null || lsinitrd "$image"; done | grep "themes/quidtill/$1"; }
check "the logo is in the start files" started_with logo.png
check "and its script" started_with quidtill.script
check "remote help runs" within 20 systemctl is-active rustdesk.service
check "remote help has a number and this till's password" within 120 test -s /etc/quidtill/remote.json
check "the pairing screen shows them" bash -c "curl -fsS http://127.0.0.1:8090/api/go/till-sync/status | jq -e '(.remoteId|length>=6) and (.remotePassword|length==10)'"
check "only the till may read them" test "$(stat -c '%U:%G %a' /etc/quidtill/remote.json 2>/dev/null)" = "root:quidtill 640"
check "remote help takes that password only" bash -c "timeout 20 rustdesk --option verification-method | grep -x use-permanent-password && timeout 20 rustdesk --option approve-mode | grep -x password"
before=$(jq -r .id /etc/quidtill/remote.json 2>/dev/null || true)
picture(){ sleep "$2"; sudo -u quidtill DISPLAY=:0 import -window root "$PWD/$1.png" 2>/dev/null || DISPLAY=:0 import -window root "/tmp/$1.png" || true; [ -s "/tmp/$1.png" ] && cp "/tmp/$1.png" "$pictures/$1.png" || true; }
cd /tmp
picture pairing 8
# A touch on "Device settings", as a person would.
sudo -u quidtill DISPLAY=:0 xdotool mousemove 683 668 click 1 || true
windows(){ sudo -u quidtill DISPLAY=:0 xwininfo -root -tree 2>&1 | grep -v 'no name' | head -30; }
echo "--- on the screen"; windows; identify /tmp/pairing.png /tmp/settings.png 2>&1 || true
ps -u quidtill -o pid,etimes,args | cut -c1-160 || true
echo "--- why it stops"
journalctl -k -n 400 --no-pager | grep -iE 'quidtill|segfault|trap|apparmor.*(DENIED|quidtill)' | tail -8 || true
coredumpctl info --no-pager 2>/dev/null | grep -vE '^ *(Module|Boot|Machine)' | head -45 || true
systemctl stop quidtill.service; (sudo -u quidtill Xvfb :0 -screen 0 1366x768x24 -nolisten tcp >/dev/null 2>&1 &) ; sleep 2
echo "--- by hand"; fc-list | wc -l; ls -ld /dev/shm /run/user/1002 /home/quidtill /home/quidtill/.config 2>&1; df -h /dev/shm | tail -1; ls -l /opt/quidtill/electron/chrome-sandbox
try(){ local what=$1; shift; rm -f /tmp/try.log; ( sudo -u quidtill -H env DISPLAY=:0 "$@" >/tmp/try.log 2>&1 ) & sleep 7; if pgrep -u quidtill -f 'type=renderer' >/dev/null; then echo "RUNS  $what"; else echo "stops $what"; fi; grep -v '^$' /tmp/try.log | cut -c1-220 | head -6 || true; pkill -u quidtill -f electron/quidtill || true; sleep 1; }
E=/opt/quidtill/electron/quidtill
mkdir -p /tmp/blank && printf '{"name":"b","main":"m.js"}' >/tmp/blank/package.json && printf "const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{console.log('ready');new BrowserWindow().loadURL('about:blank');});" >/tmp/blank/m.js; chmod -R a+rX /tmp/blank
try "as it is" $E --enable-logging=stderr
try "no sandbox" $E --no-sandbox --enable-logging=stderr
try "x11 named" $E --ozone-platform=x11 --enable-logging=stderr
try "in memory of its own" $E --disable-dev-shm-usage
try "with a session bus" dbus-run-session $E
apt-get install -y -qq fonts-dejavu-core gsettings-desktop-schemas adwaita-icon-theme libgl1-mesa-dri upower >/dev/null 2>&1 || true
try "with fonts and themes" $E --enable-logging=stderr
mv /opt/quidtill/electron/resources/app /tmp/app-keep; cp -r /tmp/blank /opt/quidtill/electron/resources/app
try "an empty window" $E --enable-logging=stderr
rm -rf /opt/quidtill/electron/resources/app; mv /tmp/app-keep /opt/quidtill/electron/resources/app
pkill Xvfb || true; systemctl start quidtill.service; sleep 6
on_screen(){ sudo -u quidtill DISPLAY=:0 xdotool search --onlyvisible --name "^$1\$"; }
check "a touch on Device settings opens it" within 15 on_screen "Device settings"
picture settings 3
sudo -u quidtill DISPLAY=:0 xdotool mousemove 145 722 click 1 || true # Back to the till
sleep 2
check "Back to the till closes it" bash -c '! sudo -u quidtill DISPLAY=:0 xdotool search --onlyvisible --name "^Device settings\$"'
check "and the till is still there" on_screen Quidtill
systemctl restart rustdesk.service quidtill.service quidtill-server.service
check "after a restart remote help is back with the same number" within 90 bash -c "timeout 10 rustdesk --get-id | grep -x '$before'"
check "the till window is back" within 60 pgrep -u quidtill -f /opt/quidtill/electron/quidtill
quidtill doctor || true
echo "--- window"; tail -20 /home/quidtill/window.log 2>/dev/null || true
echo "--- services"; journalctl -u quidtill-server -u quidtill -u rustdesk -u quidtill-remote -n 60 --no-pager || true
loginctl --no-pager || true
exit "$failed"
