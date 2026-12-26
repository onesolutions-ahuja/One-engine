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
# The build's computer sends every user's settings to its own user's folder (XDG_CONFIG_HOME); a till does not.
grep XDG_ /etc/environment || true
sed -i '/^XDG_/d' /etc/environment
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
# Help from afar. This computer gets a key of its own, as if it came in the file.
ssh-keygen -q -t ed25519 -N '' -f /tmp/helper
help(){ ssh -i "${KEY:-/tmp/helper}" -p 2222 -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "${WHO:-tillhelp}@${AT:-127.0.0.1}" "$@"; }
check "without a key in the list nobody gets in" bash -c "! ssh -i /tmp/helper -p 2222 -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null tillhelp@127.0.0.1 true"
for _ in 1 2 3 4 5 6; do help true 2>/dev/null || true; done # wrong tries do not shut help out
cat /tmp/helper.pub >>/etc/quidtill/support.keys
check "with the key help gets in, with all rights and no password" test "$(help sudo -n id -u)" = 0
check "only as the helper" test "$(WHO=quidtill help id -u 2>/dev/null)" = ""
check "not from the shop's network, even with the key" test "$(AT=$(hostname -I | cut -d' ' -f1) help id -u 2>/dev/null)" = ""
check "no password is asked for" bash -c "ssh -p 2222 -o PreferredAuthentications=password,keyboard-interactive -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null tillhelp@127.0.0.1 true </dev/null 2>&1 | grep 'Permission denied (publickey)'"
# A help code: this computer plays the platform, which says yes to one key only.
ssh-keygen -q -t ed25519 -N '' -f /tmp/coded
cat >/tmp/platform.py <<PY
import http.server, json
yes = " ".join(open("/tmp/coded.pub").read().split()[:2])
class Platform(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/api/go/till-line/key":
            self.send_error(404); return
        asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])) or b"{}")
        body = json.dumps({"allowed": self.path == "/api/go/till-line/key" and self.headers["Authorization"] == "Till T" and asked.get("key") == yes}).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 9), Platform).serve_forever()
PY
printf '{"token":"T","app":"x"}' >/tmp/till.key; install -o quidtill -m 600 /tmp/till.key /var/lib/quidtill/till.key.test
check "with no platform a help code opens nothing" bash -c "! ssh -i /tmp/coded -p 2222 -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null tillhelp@127.0.0.1 true"
mv /var/lib/quidtill/till.key.test /var/lib/quidtill/till.key
python3 /tmp/platform.py & playing=$!
sleep 1
check "a help code the platform knows opens the till" test "$(KEY=/tmp/coded help sudo -n id -u)" = 0
kill "$playing" 2>/dev/null || true
check "and when it has ended it opens nothing" test "$(KEY=/tmp/coded help id -u 2>/dev/null)" = ""
rm -f /var/lib/quidtill/till.key
check "a tap says so when there is no touch panel" bash -c "/usr/lib/quidtill/till-touch 0.5 0.5 2>&1 | grep 'no touch panel'"
check "the help line runs" within 20 systemctl is-active quidtill-line.service
check "the private network runs, and waits to be linked" within 30 bash -c "/usr/lib/quidtill/tailscale --socket=/run/quidtill-net/socket status --json | jq -e '.BackendState==\"NeedsLogin\"'"
check "joining waits quietly" systemctl is-active quidtill-join.service
check "RustDesk is not there" bash -c '! test -e /usr/bin/rustdesk && ! systemctl is-active rustdesk.service'
help sudo quidtill photo >/tmp/photo.png || true
check "help sees the screen" bash -c "identify /tmp/photo.png | grep PNG"
cp /tmp/photo.png "$pictures/photo.png" 2>/dev/null || true
help sudo quidtill view >/tmp/view.log 2>&1 & viewing=$!
check "and live" within 15 bash -c 'exec 3<>/dev/tcp/127.0.0.1/5900; head -c 3 <&3 | grep RFB'
kill "$viewing" 2>/dev/null || true; pkill x11vnc || true
systemctl kill -s KILL quidtill-server.service quidtill.service || true
check "with the till's programs just crashed help still gets in" test "$(help sudo -n id -u)" = 0
systemctl kill -s KILL quidtill-ssh.service quidtill-line.service || true
check "crashed itself, it is back" within 20 help true
check "a frozen till restarts by itself" bash -c "systemd-analyze cat-config systemd/system.conf | grep RuntimeWatchdogSec=60s"
picture(){ sleep "$2"; sudo -u quidtill DISPLAY=:0 import -window root "$PWD/$1.png" 2>/dev/null || DISPLAY=:0 import -window root "/tmp/$1.png" || true; [ -s "/tmp/$1.png" ] && cp "/tmp/$1.png" "$pictures/$1.png" || true; }
cd /tmp
picture pairing 8
# A touch on "Device settings", as a person would.
sudo -u quidtill DISPLAY=:0 xdotool mousemove 683 668 click 1 || true
windows(){ sudo -u quidtill DISPLAY=:0 xwininfo -root -tree 2>&1 | grep -v 'no name' | head -30; }
check "touch is kept on the cashier's screen" within 10 pgrep -u quidtill -f /usr/local/lib/quidtill/touch
echo "--- on the screen"; windows; identify /tmp/pairing.png /tmp/settings.png 2>&1 || true
ps -u quidtill -o pid,etimes,args | cut -c1-160 || true
on_screen(){ sudo -u quidtill DISPLAY=:0 xdotool search --onlyvisible --name "^$1\$"; }
check "a touch on Device settings opens it" within 15 on_screen "Device settings"
picture settings 3
sudo -u quidtill DISPLAY=:0 xdotool mousemove 145 722 click 1 || true # Back to the till
sleep 2
check "Back to the till closes it" bash -c '! sudo -u quidtill DISPLAY=:0 xdotool search --onlyvisible --name "^Device settings\$"'
check "and the till is still there" on_screen Quidtill
systemctl restart quidtill-ssh.service quidtill-line.service quidtill.service quidtill-server.service
check "after a restart help still gets in" within 30 help true
check "the till window is back" within 60 pgrep -u quidtill -f /opt/quidtill/electron/quidtill
help sudo quidtill take-update <"$deb" || true
check "a new till file goes in from afar" within 180 bash -c "journalctl -u quidtill-take-update --no-pager | grep -i 'quidtill is installed\|Restart the till'"
check "and the till is back" within 60 status
cat /tmp/helper.pub >>/etc/quidtill/support.keys
check "and so is help" within 30 help true
quidtill doctor || true
echo "--- window"; tail -20 /home/quidtill/window.log 2>/dev/null || true
echo "--- help"; journalctl -u quidtill-ssh -n 60 --no-pager || true
echo "--- services"; journalctl -u quidtill-server -u quidtill -u quidtill-ssh -u quidtill-line -u quidtill-net -u quidtill-join -n 60 --no-pager || true
loginctl --no-pager || true
exit "$failed"
