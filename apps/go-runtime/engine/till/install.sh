# shellcheck shell=bash disable=SC2154
# Quidtill till app. The platform made this file for one till (the lines above).
#
#   curl -fsSL <link from Named Devices> | sudo bash      set the till up (one time; the link works once)
#   sudo quidtill claude                                  let Claude check and fix this till
#   sudo quidtill undo                                    put the normal desktop back
#   quidtill help                                         every command
#
# What it sets up: the till's own database (PostgreSQL), the till's own server
# (it keeps the database in step with the platform and works with no internet),
# the Quidtill window, the Quidtill logo while Linux starts, and switches off
# what a till never uses. Updates come by themselves (App Studio > Updates).
set -euo pipefail

ELECTRON_VERSION=45.8.2
KIOSK=quidtill
CARE=tillcare
HELPER=tillhelp
PROGRAMS=/usr/lib/quidtill
NET_SOCKET=/run/quidtill-net/socket
OPT=/opt/quidtill
LIB=/usr/local/lib/quidtill
STATE=/var/lib/quidtill
ETC=/etc/quidtill
THEME=/usr/share/plymouth/themes/quidtill
XORG_SNIP=/etc/X11/xorg.conf.d/90-quidtill.conf
PORT=8090

# Things a till never uses. Nothing is removed: each is switched off and `undo` switches it back on.
# Kept on purpose: network, Wi-Fi, Bluetooth, USB, sound, printing (cups), clock sync, firewall, SSH.
OFF_LIST="
ModemManager.service|mobile modems; it also grabs serial ports that printers, drawers and scales use
brltty.service|braille displays; it also grabs USB-serial adapters
brltty-udev.service|braille displays
cups-browsed.service|searching for other people's printers (printing itself stays on)
whoopsie.service|crash reports to Ubuntu
apport.service|crash pop-ups
kerneloops.service|crash reports
motd-news.timer|news shown at login
ua-timer.timer|Ubuntu Pro adverts
packagekit.service|software-store updates in the background
fwupd-refresh.timer|firmware checks
geoclue.service|location
snapd.service|snap store updates in the background
apt-daily.timer|updates during trading (moved to 04:00)
apt-daily-upgrade.timer|updates during trading (moved to 04:00)
NetworkManager-wait-online.service|waiting for the internet before starting
systemd-networkd-wait-online.service|waiting for the internet before starting
"
SLEEP_LIST="sleep.target suspend.target hibernate.target hybrid-sleep.target"

say(){ printf '\n\033[1m%s\033[0m\n' "$*"; }
ok(){ printf '  ok    %s\n' "$*"; }
bad(){ printf '  FIX   %s\n' "$*"; }
note(){ printf '        %s\n' "$*"; }
die(){ printf '\nStopped: %s\n' "$*" >&2; exit 1; }
root(){ [ "$(id -u)" = 0 ] || die "put sudo in front: sudo quidtill ${1:-}"; }
unit_exists(){ [ -n "$(systemctl list-unit-files --no-legend "$1" 2>/dev/null)" ]; }
os_ok(){
  [ -r /etc/os-release ] || return 1
  # shellcheck disable=SC1091
  . /etc/os-release
  case " ${ID:-} ${ID_LIKE:-} " in *" debian "*|*" ubuntu "*) ;; *) return 1;; esac
  command -v apt-get >/dev/null && command -v systemctl >/dev/null
}
envval(){ sed -n "s/^$1=//p" "$ETC/till.env" 2>/dev/null | head -1 | sed "s/^'\(.*\)'$/\1/"; }

# ---------------------------------------------------------------- install
step_packages(){
  say "1/7 Programs"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xserver-xorg xserver-xorg-legacy xinit xauth x11-xserver-utils xinput openbox \
    unclutter-xfixes plymouth plymouth-themes libpam-systemd dbus-user-session curl ca-certificates unzip jq \
    postgresql unattended-upgrades x11vnc tmux sudo \
    libnss3 libgbm1 libgtk-3-0 libxss1 libasound2t64 libdrm2 libxkbcommon0 libxshmfence1 libcups2 libsecret-1-0 >/dev/null 2>&1 ||
  apt-get install -y -qq --no-install-recommends xserver-xorg xserver-xorg-legacy xinit xauth x11-xserver-utils xinput openbox \
    unclutter-xfixes plymouth plymouth-themes libpam-systemd dbus-user-session curl ca-certificates unzip jq \
    postgresql unattended-upgrades x11vnc tmux sudo \
    libnss3 libgbm1 libgtk-3-0 libxss1 libasound2 libdrm2 libxkbcommon0 libxshmfence1 libcups2 libsecret-1-0 >/dev/null
  ok "programs in place"
}
step_user(){
  id "$KIOSK" >/dev/null 2>&1 || useradd -m -s /bin/bash -c "Quidtill till" "$KIOSK"
  passwd -l "$KIOSK" >/dev/null
  local g
  for g in video audio input render dialout lp plugdev bluetooth; do getent group "$g" >/dev/null && usermod -aG "$g" "$KIOSK"; done
  mkdir -p "$OPT" "$LIB" "$STATE/apps" "$ETC"
}
step_database(){
  say "2/7 The till's own database"
  systemctl enable --now postgresql >/dev/null 2>&1 || true
  local conf
  conf=$(sudo -u postgres psql -tAc 'SHOW config_file' 2>/dev/null) || die "PostgreSQL did not start"
  # Small and quick on a till: enough memory for the shop's products and two years of sales.
  cat >"$(dirname "$conf")/conf.d/90-quidtill.conf" <<'P'
listen_addresses = ''
shared_buffers = 256MB
effective_cache_size = 768MB
work_mem = 8MB
maintenance_work_mem = 128MB
synchronous_commit = on
max_connections = 40
P
  systemctl restart postgresql
  sudo -u postgres psql -qtAc "SELECT 1 FROM pg_roles WHERE rolname='$KIOSK'" | grep -q 1 ||
    sudo -u postgres psql -qc "CREATE ROLE $KIOSK LOGIN SUPERUSER"
  sudo -u postgres psql -qtAc "SELECT 1 FROM pg_database WHERE datname='$KIOSK'" | grep -q 1 ||
    sudo -u postgres createdb -O "$KIOSK" "$KIOSK"
  ok "database ready (only this till can reach it)"
}
step_server(){
  say "3/7 The till's own server"
  if [ "${MODE:-}" = deb ]; then server_env_and_unit; return; fi
  local arch
  case "$(uname -m)" in x86_64) arch=amd64;; aarch64) arch=arm64;; *) die "this kind of computer ($(uname -m)) is not supported";; esac
  local answer
  answer=$(curl -fsS -m 60 -H "Authorization: Till $TOKEN" -H 'Content-Type: application/json' \
    -d "{\"os\":\"linux\",\"arch\":\"$arch\"}" "$PLATFORM/api/go/till-sync/apps") || die "the platform did not answer. Check the internet and run the link again."
  [ "$(printf '%s' "$answer" | jq -r '.runtime.sha256 // empty')" != "" ] || die "the platform runs on a different kind of computer than this till ($arch). Tell Claude."
  if [ ! -x "$OPT/go-runtime" ] || [ "$(sha256sum "$OPT/go-runtime" | cut -d' ' -f1)" != "$(printf '%s' "$answer" | jq -r .runtime.sha256)" ]; then
    curl -fsS -m 600 -H "Authorization: Till $TOKEN" -H 'Content-Type: application/json' -d '{"runtime":true}' \
      -o "$OPT/go-runtime.new" "$PLATFORM/api/go/till-sync/file" || die "the till's server could not be downloaded. Run the link again."
    [ "$(sha256sum "$OPT/go-runtime.new" | cut -d' ' -f1)" = "$(printf '%s' "$answer" | jq -r .runtime.sha256)" ] || die "the download was damaged. Run the link again."
    chmod 755 "$OPT/go-runtime.new"; mv "$OPT/go-runtime.new" "$OPT/go-runtime"
  fi
  # The key goes where a paired till keeps it.
  mkdir -p "$STATE"
  printf '{"token":"%s","app":"%s"}' "$TOKEN" "$TILL_APP" >"$STATE/till.key"
  chown "$KIOSK:$KIOSK" "$STATE/till.key"; chmod 600 "$STATE/till.key"
  server_env_and_unit
  local n=0
  until curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$PORT/healthz"; do
    n=$((n+1)); [ "$n" -lt 60 ] || die "the till's server did not start. Run: sudo quidtill logs"
    sleep 1
  done
  ok "server running"
  say "   First copy of the shop (products, prices, people). Big shops take a few minutes."
  n=0
  until [ "$(curl -fsS -m 3 "http://127.0.0.1:$PORT/api/go/till-sync/status" | jq -r .ready 2>/dev/null)" = true ]; do
    n=$((n+1)); [ $((n % 15)) -ne 0 ] || note "still copying..."
    [ "$n" -lt 1800 ] || die "the first copy did not finish. Run: sudo quidtill logs"
    sleep 2
  done
  ok "the shop is on this till"
}
# The server's settings and its service. A till with no key yet shows a pairing code.
server_env_and_unit(){
  [ -s "$ETC/till.env" ] && grep -q '^TILL_PLATFORM=' "$ETC/till.env" && PLATFORM=$(envval TILL_PLATFORM)
  cat >"$ETC/till.env" <<ENV
TILL_PLATFORM='$PLATFORM'
TILL_TOKEN_FILE='$STATE/till.key'
TILL_VERSION='$(dpkg-query -W -f '${Version}' quidtill 2>/dev/null || true)'
DATABASE_URL='postgres:///$KIOSK?host=/var/run/postgresql'
GO_PUBLISH_ROOT='$STATE/apps'
PORT='$PORT'
GO_ENV=production
ENV
  chown root:"$KIOSK" "$ETC/till.env"; chmod 640 "$ETC/till.env"
  # The server replaces itself when it updates, so it owns its folder.
  chown -R "$KIOSK:$KIOSK" "$OPT" "$STATE"
  cat >/etc/systemd/system/quidtill-server.service <<UNIT
[Unit]
Description=Quidtill till server (own database, works with no internet)
After=postgresql.service network.target
Wants=postgresql.service
StartLimitIntervalSec=0

[Service]
User=$KIOSK
EnvironmentFile=$ETC/till.env
ExecStart=$OPT/go-runtime
Restart=always
RestartSec=2
Nice=-5

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable quidtill-server.service >/dev/null 2>&1
  systemctl restart quidtill-server.service
}
step_window(){
  say "4/7 The Quidtill window"
  local arch=x64
  [ "$(uname -m)" = aarch64 ] && arch=arm64
  if [ "${MODE:-}" != deb ] && [ "$(cat "$OPT/electron/version" 2>/dev/null)" != "$ELECTRON_VERSION" ]; then
    local zip; zip=$(mktemp --suffix=.zip)
    curl -fsSL -m 900 -o "$zip" "https://github.com/electron/electron/releases/download/v$ELECTRON_VERSION/electron-v$ELECTRON_VERSION-linux-$arch.zip" ||
      die "the window program could not be downloaded. Run the link again."
    rm -rf "$OPT/electron.new"; mkdir -p "$OPT/electron.new"; unzip -q "$zip" -d "$OPT/electron.new"; rm -f "$zip"
    rm -rf "$OPT/electron"; mv "$OPT/electron.new" "$OPT/electron"
  fi
  if [ "${MODE:-}" != deb ]; then
    mkdir -p "$OPT/electron/resources/app"
    app_main_js | base64 -d >"$OPT/electron/resources/app/main.js"
    app_keyboard_js | base64 -d >"$OPT/electron/resources/app/keyboard.js"
    app_package_json | base64 -d >"$OPT/electron/resources/app/package.json"
    mv -f "$OPT/electron/electron" "$OPT/electron/quidtill" 2>/dev/null || true
    logo_png | base64 -d >"$LIB/logo.png"
  else
    cp "$OPT/logo.png" "$LIB/logo.png"
  fi
  chown -R "$KIOSK:$KIOSK" "$OPT"
  # The window program's own sandbox needs this one file to belong to root.
  chown root:root "$OPT/electron/chrome-sandbox"; chmod 4755 "$OPT/electron/chrome-sandbox"

  cat >"$LIB/session" <<SESSION
#!/bin/bash
# Runs as the till user inside the till's own screen. Opens the window again if it ever closes.
xset s off; xset s noblank; xset -dpms
xsetroot -solid white
unclutter --timeout 2 --fork 2>/dev/null
openbox --config-file $LIB/openbox.xml &
$LIB/brightness 2>/dev/null
$LIB/touch &
while true; do
  $OPT/electron/quidtill --class=Quidtill 2>>"\$HOME/window.log" || true
  sleep 1
done
SESSION
  chmod 755 "$LIB/session"
  # Device settings > Screen: monitors without a light of their own that Linux can reach.
  cat >"$LIB/brightness" <<'BRIGHT'
#!/bin/bash
percent=$(tr -dc 0-9 <"$HOME/.brightness" 2>/dev/null)
[ -n "$percent" ] && [ "$percent" -ge 30 ] && [ "$percent" -le 100 ] || exit 0
level=$(printf '%d.%02d' $((percent / 100)) $((percent % 100)))
screens=$(xrandr | awk '/ connected/{print $1}'); [ -n "$screens" ] || exit 1
for screen in $screens; do xrandr --output "$screen" --brightness "$level" || exit 1; done
BRIGHT
  chmod 755 "$LIB/brightness"
  # With two screens Linux spreads one touch panel over both: a tap on the right of the cashier's
  # screen (the PIN keys) landed on the customer's. Touch belongs to the cashier's screen only.
  # Looked at again when a screen or a panel is plugged in.
  cat >"$LIB/touch" <<'TOUCH'
#!/bin/bash
map(){
  local main id
  main=$(xrandr --current | awk '/ connected primary/{print $1; exit}')
  if [ -z "$main" ]; then
    main=$(xrandr --current | awk '/ connected/{print $1; exit}')
    [ -n "$main" ] && xrandr --output "$main" --primary
  fi
  [ -n "$main" ] || return 0
  for id in $(xinput list | sed -n '/slave *pointer/s/.*id=\([0-9]*\).*/\1/p'); do
    if xinput list "$id" 2>/dev/null | grep -q XITouchClass; then
      xinput map-to-output "$id" "$main" && echo "touch: $(xinput list --name-only "$id") is on $main"
    fi
  done
}
seen=""
while true; do
  now=$(xinput list 2>/dev/null; xrandr --current 2>/dev/null | grep ' connected')
  if [ "$now" != "$seen" ]; then map; seen=$now; fi
  [ "${1:-}" = once ] && exit 0
  sleep 5
done
TOUCH
  chmod 755 "$LIB/touch"
  # No menus, no window keys: Alt+F4, Alt+Tab and right-click on the background do nothing.
  cat >"$LIB/openbox.xml" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
 <keyboard></keyboard>
 <mouse><context name="Client"><mousebind button="Left" action="Press"><action name="Focus"/><action name="Raise"/></mousebind></context></mouse>
 <applications><application type="normal"><decor>no</decor></application></applications>
</openbox_config>
XML
  # Device settings: the till's own user may run that one list of commands, nothing else.
  local rights; rights=$(mktemp)
  printf '%s ALL=(root) NOPASSWD: %s device *\n' "$KIOSK" /usr/bin/quidtill "$KIOSK" /usr/local/bin/quidtill >"$rights"
  visudo -cqf "$rights" || die "could not set the rights for Device settings"
  install -m 440 "$rights" /etc/sudoers.d/quidtill-device; rm -f "$rights"
  # USB receipt printers and serial adapters: the till user may open them.
  cat >/etc/udev/rules.d/90-quidtill.rules <<'R'
SUBSYSTEM=="usb", ENV{DEVTYPE}=="usb_device", MODE="0660", GROUP="plugdev"
KERNEL=="ttyUSB*|ttyACM*", MODE="0660", GROUP="dialout"
R
  udevadm control --reload-rules 2>/dev/null || true
  mkdir -p /etc/X11/xorg.conf.d
  cat >"$XORG_SNIP" <<'X'
Section "ServerFlags"
  Option "DontZap" "true"
  Option "BlankTime" "0"
  Option "StandbyTime" "0"
  Option "SuspendTime" "0"
  Option "OffTime" "0"
EndSection
X
  [ -e "$STATE/Xwrapper.config" ] || cp /etc/X11/Xwrapper.config "$STATE/Xwrapper.config" 2>/dev/null || true
  printf 'allowed_users=anybody\nneeds_root_rights=yes\n' >/etc/X11/Xwrapper.config
  cat >/etc/systemd/system/quidtill.service <<UNIT
[Unit]
Description=Quidtill till window
After=systemd-user-sessions.service plymouth-quit.service getty@tty1.service quidtill-server.service
Wants=quidtill-server.service
Conflicts=getty@tty1.service
StartLimitIntervalSec=0

[Service]
User=$KIOSK
WorkingDirectory=~
PAMName=login
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
Environment=XDG_SESSION_TYPE=x11 XDG_SEAT=seat0 XDG_VTNR=1
ExecStartPre=+-/usr/bin/plymouth quit --retain-splash
ExecStart=/usr/bin/startx $LIB/session -- /usr/bin/X :0 vt1 -keeptty -nolisten tcp -background none
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
  ok "window ready"
}
step_logo(){
  say "5/7 Quidtill logo while Linux starts"
  mkdir -p "$THEME"
  cp "$LIB/logo.png" "$THEME/logo.png"
  cat >"$THEME/quidtill.plymouth" <<P
[Plymouth Theme]
Name=Quidtill
Description=Quidtill logo while the till starts
ModuleName=script

[script]
ImageDir=$THEME
ScriptFile=$THEME/quidtill.script
P
  cat >"$THEME/quidtill.script" <<'P'
Window.SetBackgroundTopColor(1, 1, 1);
Window.SetBackgroundBottomColor(1, 1, 1);
logo.original = Image("logo.png");
width = Window.GetWidth() * 0.6;
if (width > 720) width = 720;
logo.image = logo.original.Scale(width, width * logo.original.GetHeight() / logo.original.GetWidth());
logo.sprite = Sprite(logo.image);
logo.sprite.SetX(Window.GetX() + Window.GetWidth() / 2 - logo.image.GetWidth() / 2);
logo.sprite.SetY(Window.GetY() + Window.GetHeight() / 2 - logo.image.GetHeight() / 2);
P
  if [ ! -e "$STATE/plymouth" ]; then readlink -f /usr/share/plymouth/themes/default.plymouth >"$STATE/plymouth" 2>/dev/null || true; fi
  if [ -e /etc/alternatives/default.plymouth ]; then
    update-alternatives --install /usr/share/plymouth/themes/default.plymouth default.plymouth "$THEME/quidtill.plymouth" 200 >/dev/null
    update-alternatives --set default.plymouth "$THEME/quidtill.plymouth" >/dev/null
  elif command -v plymouth-set-default-theme >/dev/null; then plymouth-set-default-theme quidtill
  fi
  # Newer Ubuntu makes its start files with dracut, which reads the logo's name here. No wait before it shows.
  mkdir -p /etc/plymouth
  [ -e "$STATE/plymouthd.conf" ] || cp /etc/plymouth/plymouthd.conf "$STATE/plymouthd.conf" 2>/dev/null || : >"$STATE/plymouthd.conf"
  printf '[Daemon]\nTheme=quidtill\nShowDelay=0\n' >/etc/plymouth/plymouthd.conf
  if [ -d /etc/default ] && command -v update-grub >/dev/null; then
    mkdir -p /etc/default/grub.d
    # After a power cut Ubuntu would otherwise wait 30 seconds at a menu.
    cat >/etc/default/grub.d/99-quidtill.cfg <<'G'
GRUB_TIMEOUT_STYLE=hidden
GRUB_TIMEOUT=1
GRUB_RECORDFAIL_TIMEOUT=1
GRUB_CMDLINE_LINUX_DEFAULT="$GRUB_CMDLINE_LINUX_DEFAULT quiet splash loglevel=3 vt.global_cursor_default=0"
G
    update-grub >/dev/null 2>&1 || bad "start menu not updated (the till still works)"
  fi
  start_files || bad "start picture not updated (the till still works)"
  ok "logo set"
}
start_files(){
  if command -v update-initramfs >/dev/null; then update-initramfs -u >/dev/null 2>&1
  elif command -v dracut >/dev/null; then dracut --force --regenerate-all >/dev/null 2>&1
  fi
}
step_extras_off(){
  say "6/7 Extras off"
  [ -e "$STATE/units" ] || : >"$STATE/units"
  local u why
  while IFS='|' read -r u why; do
    [ -n "$u" ] && unit_exists "$u" || continue
    case "$(systemctl is-enabled "$u" 2>/dev/null || true)" in masked|disabled) continue;; esac
    grep -qxF "$u" "$STATE/units" || echo "$u" >>"$STATE/units"
    systemctl stop "$u" 2>/dev/null || true
    systemctl disable "$u" >/dev/null 2>&1 || true
    systemctl mask "$u" >/dev/null 2>&1 || true
    ok "$u - $why"
  done <<<"$OFF_LIST"
  # shellcheck disable=SC2086
  systemctl mask $SLEEP_LIST ctrl-alt-del.target >/dev/null 2>&1 || true
  ok "sleep and Ctrl+Alt+Del"
  # Linux security updates stay on, at night; the till never restarts by itself.
  cat >/etc/systemd/system/quidtill-os-update.service <<'UNIT'
[Unit]
Description=Quidtill nightly Linux security updates
[Service]
Type=oneshot
Nice=19
IOSchedulingClass=idle
ExecStart=/usr/bin/apt-get update -qq
ExecStart=/usr/bin/unattended-upgrade
UNIT
  cat >/etc/systemd/system/quidtill-os-update.timer <<'UNIT'
[Unit]
Description=Quidtill nightly Linux security updates
[Timer]
OnCalendar=*-*-* 04:00
RandomizedDelaySec=20m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  printf 'Unattended-Upgrade::Automatic-Reboot "false";\n' >/etc/apt/apt.conf.d/90-quidtill
  systemctl enable quidtill-os-update.timer >/dev/null 2>&1
  ok "Linux security updates at 04:00"
}
step_start_at_boot(){
  say "7/7 The till opens when it is switched on"
  [ -e "$STATE/target" ] || systemctl get-default >"$STATE/target"
  systemctl set-default multi-user.target >/dev/null 2>&1
  systemctl enable quidtill.service >/dev/null 2>&1
  # The everyday commands, without the till's key (that stays in $STATE/till.key only).
  if [ "${MODE:-}" != deb ] && [ "$(readlink -f "$0")" != /usr/local/bin/quidtill ]; then
    sed '/^# >>> this till$/,/^# <<< this till$/d' "$0" >/usr/local/bin/quidtill; chmod 755 /usr/local/bin/quidtill
  fi
  ok "the desktop is kept but no longer starts"
}
# ---------------------------------------------------------------- help from afar
# The shop does nothing for it. The till has an SSH of its own (port 2222) that
# only a key in support.keys opens, or a help code: made in Named Devices by the shop's manager, for
# this till only, for a day. The till asks the platform about it at each sign-in. No password anywhere. Two ways lead
# to it, each a service of its own beside the till's server and window:
#   quidtill-net   the private network (Tailscale); it joins by itself once the till is linked
#   quidtill-line  the help line through the platform, for when the private network does not work
# From the shop's own network or the internet nobody gets in, not even with the key.
step_help(){
  [ -x "$PROGRAMS/till-line" ] || return 0 # set up with the install link: only quidtill.deb brings these
  say "Help from afar"
  id "$HELPER" >/dev/null 2>&1 || useradd -m -s /bin/bash -c "Quidtill help" "$HELPER"
  usermod -p '*' "$HELPER" # no password exists
  usermod -aG systemd-journal "$HELPER"
  # Always the file's own list: a key taken out of it stops working with the next file.
  install -m 644 "$PROGRAMS/support.keys" "$ETC/support.keys"
  grep -q '^ssh-ed25519 ' "$ETC/support.keys" || bad "there is no support key in this file: nobody can get in to help"
  local s; s=$(mktemp)
  printf '%s ALL=(ALL) NOPASSWD: ALL\n' "$HELPER" >"$s"
  visudo -cqf "$s" || die "could not set the rights for help"
  install -m 440 "$s" /etc/sudoers.d/quidtill-help; rm -f "$s"
  [ -s "$ETC/ssh_host_key" ] || ssh-keygen -q -t ed25519 -N '' -C quidtill -f "$ETC/ssh_host_key"
  cat >"$ETC/sshd.conf" <<S
Port 2222
HostKey $ETC/ssh_host_key
PidFile none
AuthorizedKeysFile $ETC/support.keys
AuthorizedKeysCommand $PROGRAMS/till-line allow %t %k
AuthorizedKeysCommandUser $KIOSK
AuthenticationMethods publickey
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
UsePAM yes
AllowUsers $HELPER@127.0.0.1 $HELPER@100.64.0.0/10 $HELPER@fd7a:115c:a1e0::/48
AllowAgentForwarding no
AllowTcpForwarding local
PermitOpen 127.0.0.1:5900
GatewayPorts no
X11Forwarding no
PrintMotd no
ClientAliveInterval 30
Subsystem sftp internal-sftp
S
  # Newer SSH shuts an address out for a while after wrong tries. Every call by the help line comes
  # from this computer itself, so one wrong try would shut help out. Only a key opens it anyway.
  mkdir -p /run/sshd
  if /usr/sbin/sshd -t -o PerSourcePenalties=no -f "$ETC/sshd.conf" 2>/dev/null; then echo 'PerSourcePenalties no' >>"$ETC/sshd.conf"; fi
  cat >/etc/systemd/system/quidtill-ssh.service <<UNIT
[Unit]
Description=Quidtill help: SSH, with a support key only
After=network.target
StartLimitIntervalSec=0

[Service]
RuntimeDirectory=sshd
RuntimeDirectoryMode=0755
RuntimeDirectoryPreserve=yes
ExecStart=/usr/sbin/sshd -D -f $ETC/sshd.conf
KillMode=process
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
  cat >/etc/systemd/system/quidtill-line.service <<UNIT
[Unit]
Description=Quidtill help line through the platform
After=network.target quidtill-ssh.service
StartLimitIntervalSec=0

[Service]
User=$KIOSK
EnvironmentFile=$ETC/till.env
ExecStart=$PROGRAMS/till-line
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT
  local services="quidtill-ssh.service quidtill-line.service" u
  if unit_exists tailscaled.service && tailscale status >/dev/null 2>&1; then
    note "this till is on a private network of its own already (Tailscale): it is kept"
  else
    cat >/etc/systemd/system/quidtill-net.service <<UNIT
[Unit]
Description=Quidtill help: the private network (Tailscale)
After=network.target
StartLimitIntervalSec=0

[Service]
RuntimeDirectory=quidtill-net
StateDirectory=quidtill-net
StateDirectoryMode=0700
ExecStart=$PROGRAMS/tailscaled --state=/var/lib/quidtill-net/state --socket=$NET_SOCKET --tun=quidtill0 --port=0 --no-logs-no-support
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
    cat >/etc/systemd/system/quidtill-join.service <<'UNIT'
[Unit]
Description=Quidtill help: joins the private network by itself
After=quidtill-net.service
StartLimitIntervalSec=0

[Service]
ExecStart=/usr/bin/quidtill net-join
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
UNIT
    services="$services quidtill-net.service quidtill-join.service"
  fi
  systemctl daemon-reload
  # shellcheck disable=SC2086
  systemctl enable $services >/dev/null 2>&1
  # shellcheck disable=SC2086
  systemctl restart $services || true
  # Linux's own SSH lets people in with a password. It goes only when the till's own works.
  if grep -q '^ssh-ed25519 ' "$ETC/support.keys" && systemctl is-active -q quidtill-ssh.service; then
    for u in ssh.socket ssh.service; do
      unit_exists "$u" || continue
      case "$(systemctl is-enabled "$u" 2>/dev/null || true)" in masked) continue;; esac
      grep -qxF "$u" "$STATE/units" 2>/dev/null || echo "$u" >>"$STATE/units"
      systemctl disable --now "$u" >/dev/null 2>&1 || true
      systemctl mask "$u" >/dev/null 2>&1 || true
    done
    # Linux's own takes the folder both need (/run/sshd) away as it stops: a new start makes it again.
    systemctl restart quidtill-ssh.service || true
  fi
  ok "help from afar is on: only with a support key, and with nothing to do in the shop"
}
net(){ "$PROGRAMS/tailscale" --socket="$NET_SOCKET" "$@"; }
net_state(){ timeout 20 "$PROGRAMS/tailscale" --socket="$NET_SOCKET" status --json 2>/dev/null | jq -r '.BackendState // empty' 2>/dev/null || true; }
# The till asks the platform for a key that works once, and joins with it.
cmd_net_join(){
  root net-join
  local token answer key name tag keyfile
  while true; do
    if [ "$(net_state)" = Running ]; then sleep 600; continue; fi
    token=$(jq -r '.token // empty' "$STATE/till.key" 2>/dev/null || true)
    if [ -z "$token" ]; then sleep 20; continue; fi # not linked yet
    # Joined before and only starting: it needs no new key.
    sleep 15
    if [ "$(net_state)" = Running ]; then continue; fi
    # By a file, so that no key shows in the list of programs.
    answer=$(printf 'header = "Authorization: Till %s"\n' "$token" | curl -fsS -m 60 -K - -H 'Content-Type: application/json' -d '{}' "$(envval TILL_PLATFORM)/api/go/till-sync/net" 2>/dev/null || true)
    key=$(printf '%s' "$answer" | jq -r '.key // empty' 2>/dev/null || true)
    name=$(printf '%s' "$answer" | jq -r '.name // empty' 2>/dev/null || true)
    tag=$(printf '%s' "$answer" | jq -r '.tag // empty' 2>/dev/null || true)
    if [ -z "$key" ]; then sleep 300; continue; fi # not set up on the platform, or no internet
    keyfile=$(mktemp); printf '%s' "$key" >"$keyfile"
    if net up --reset --timeout=60s --auth-key="file:$keyfile" --hostname="$name" --advertise-tags="$tag" --accept-dns=false --accept-routes=false; then
      ok "on the private network as $name"
    else
      bad "could not join the private network; it tries again"
    fi
    rm -f "$keyfile"
    sleep 120
  done
}
# The screen, live, for as long as someone looks; the till itself says so at the top of the screen.
# Only this computer can reach it: the picture goes through the helper's SSH.
cmd_view(){
  root view
  exec sudo -u "$KIOSK" x11vnc -display :0 -auth "/home/$KIOSK/.Xauthority" -localhost -no6 -rfbport 5900 -nopw -once -timeout 300 -noxdamage -quiet
}
cmd_photo(){ root photo; sudo -u "$KIOSK" DISPLAY=:0 XAUTHORITY="/home/$KIOSK/.Xauthority" import -window root png:-; }
# A tap as a finger makes it, at a place in the photo. The touch panel is the cashier's screen.
cmd_tap(){
  root tap
  [[ "${1:-}" =~ ^[0-9]{1,5}$ && "${2:-}" =~ ^[0-9]{1,5}$ ]] || die "quidtill tap <x> <y>, in dots"
  local size
  size=$(sudo -u "$KIOSK" DISPLAY=:0 XAUTHORITY="/home/$KIOSK/.Xauthority" xrandr --current | awk '/ connected primary/{p=$4} / connected/&&!f{f=($3=="primary"?$4:$3)} END{print p?p:f}')
  [[ "$size" =~ ^([0-9]+)x([0-9]+)\+([0-9]+)\+([0-9]+)$ ]] || die "the till's screen was not found"
  local wide=${BASH_REMATCH[1]} high=${BASH_REMATCH[2]} left=${BASH_REMATCH[3]} top=${BASH_REMATCH[4]}
  [ "$1" -ge "$left" ] && [ "$1" -lt $((left + wide)) ] && [ "$2" -ge "$top" ] && [ "$2" -lt $((top + high)) ] || die "that place is not on the cashier's screen"
  "$PROGRAMS/till-touch" "$(awk -v a="$1" -v b="$left" -v c="$wide" 'BEGIN{printf "%.5f",(a-b+.5)/c}')" "$(awk -v a="$2" -v b="$top" -v c="$high" 'BEGIN{printf "%.5f",(a-b+.5)/c}')"
}
# A new till file, sent by the helper. It goes in by itself: the line it came by may drop meanwhile.
cmd_take_update(){
  root take-update
  local file=$STATE/update.deb
  (umask 077; cat >"$file.part")
  [ "$(dpkg-deb -f "$file.part" Package 2>/dev/null)" = quidtill ] || { rm -f "$file.part"; die "that is not a till file"; }
  mv -f "$file.part" "$file"
  chown root:root "$file"
  systemctl reset-failed quidtill-take-update.service >/dev/null 2>&1 || true
  systemd-run --quiet --collect --unit=quidtill-take-update --setenv=DEBIAN_FRONTEND=noninteractive \
    apt-get install -y --reinstall --allow-downgrades "$file"
  ok "the new file is being put in (see: journalctl -u quidtill-take-update). When the shop is closed: sudo quidtill reboot"
}
# A till that froze is no use to anyone: Linux restarts it, never for anything less.
step_unfreeze(){
  mkdir -p /etc/systemd/system.conf.d
  printf '[Manager]\nRuntimeWatchdogSec=60s\nRebootWatchdogSec=5min\n' >/etc/systemd/system.conf.d/90-quidtill.conf
  printf 'kernel.panic = 15\n' >/etc/sysctl.d/90-quidtill.conf
  sysctl -q -p /etc/sysctl.d/90-quidtill.conf >/dev/null 2>&1 || true
  # A computer with no watchdog of its own: Linux's stand-in.
  if [ ! -e /dev/watchdog ] || [ -e /etc/modules-load.d/quidtill.conf ]; then echo softdog >/etc/modules-load.d/quidtill.conf; fi
  ok "a frozen till restarts by itself"
}
# What earlier tries left behind.
step_tidy(){
  if [ "${MODE:-}" = deb ] && [ -f /usr/local/bin/quidtill ]; then
    rm -f /usr/local/bin/quidtill; ok "removed the old command in /usr/local/bin"
  fi
  if [ -d "$STATE/apps/tenants/unknown" ]; then rm -rf "$STATE/apps/tenants/unknown"; ok "removed a stray folder"; fi
  # RustDesk came with older till files. It stops a minute from now: this file may be going in through it.
  if [ -e /etc/systemd/system/rustdesk.service ]; then
    systemctl disable rustdesk.service quidtill-remote.service >/dev/null 2>&1 || true
    rm -f /etc/systemd/system/rustdesk.service /etc/systemd/system/quidtill-remote.service
    systemd-run --quiet --collect --on-active=60 systemctl stop quidtill-remote.service rustdesk.service >/dev/null 2>&1 || true
    ok "removed RustDesk"
  fi
  rm -f "$ETC/remote.json" "$ETC/remote.pass"; rm -rf /root/.config/rustdesk "/home/$KIOSK/.config/rustdesk"
  # The screen that `quidtill remote` offered all day; `quidtill view` offers it only while someone looks.
  if [ -e /etc/systemd/system/quidtill-screen.service ]; then
    systemctl disable --now quidtill-screen.service >/dev/null 2>&1 || true
    rm -f /etc/systemd/system/quidtill-screen.service "$LIB/screen" "$STATE/vnc.pass"
  fi
}
# From quidtill.deb (its postinst): the programs came with the package and
# the till links itself with a code on its screen, so nothing is asked here.
cmd_install_deb(){
  root install-deb
  MODE=deb
  PLATFORM=${PLATFORM:-https://unesolutions.co.uk}
  step_user; step_database; step_server; step_window; step_logo; step_extras_off; step_start_at_boot; step_help; step_unfreeze; step_tidy
  systemctl daemon-reload
  # Tell whoever is at the screen to restart (App Center shows no text).
  local who
  for who in $(loginctl list-users --no-legend 2>/dev/null | awk '{print $2}'); do
    sudo -u "$who" DISPLAY=:0 DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u "$who")/bus" \
      notify-send -u critical "Quidtill is installed" "Restart the till. It then shows a code: type it in Named Devices on your computer." 2>/dev/null || true
  done
  ok "installed. Restart the till; it then shows a code for Named Devices."
}
cmd_install(){
  root install
  os_ok || die "this Linux is not Debian, Ubuntu or Mint. Tell Claude what 'cat /etc/os-release' shows."
  step_packages; step_user; step_database; step_server; step_window; step_logo; step_extras_off; step_start_at_boot
  systemctl daemon-reload
  say "Done"
  note "Restart the till now:   sudo reboot"
}

# ---------------------------------------------------------------- Claude on the till
# Claude gets its own Linux user. Its only root rights are the fixed quidtill commands below.
cmd_claude(){
  root claude
  id "$CARE" >/dev/null 2>&1 || useradd -m -s /bin/bash -c "Till care" "$CARE"
  passwd -l "$CARE" >/dev/null; usermod -aG systemd-journal "$CARE"
  local s c; s=$(mktemp)
  for c in status doctor logs restart screenshot reboot; do printf '%s ALL=(root) NOPASSWD: %s '"$c"'\n' "$CARE" /usr/bin/quidtill "$CARE" /usr/local/bin/quidtill; done >"$s"
  visudo -cqf "$s" || die "could not set Claude's rights"
  install -m 440 "$s" /etc/sudoers.d/quidtill; rm -f "$s"
  local home=/home/$CARE work=/home/$CARE/till; mkdir -p "$work"
  cat >"$work/CLAUDE.md" <<'M'
# This is a live shop till
- Start with `sudo quidtill status` and `sudo quidtill doctor`; `sudo quidtill logs` shows the last lines.
- Fixes you may run: `sudo quidtill restart` (reopens the till), `sudo quidtill reboot`. Ask the owner first: a sale may be open.
- `sudo quidtill screenshot` saves the screen to /home/tillcare/till/screen.png. It can show customer details: delete it after.
- Never read /etc/quidtill/till.env (it holds the till's key) or the till's database.
- You have no other root rights. If something needs them, tell the owner the exact command to run.
- The app is the One-engine platform's Publish GO app; this till runs its own server and database for it.
M
  chown -R "$CARE:$CARE" "$work"
  if [ ! -x "$home/.local/bin/claude" ]; then
    say "Installing Claude Code"
    sudo -u "$CARE" -H bash -c 'cd && curl -fsSL https://claude.ai/install.sh | bash'
  fi
  if [ ! -e "$STATE/claude-ready" ]; then
    say "First time only: sign Claude in"
    note "1. Claude opens now. Sign in, answer its questions, then type /exit"
    note "2. It then asks to trust the folder and to enable Remote Control. Answer y to both."
    note "3. When it shows a link, it works. Press Ctrl+C and this carries on by itself."
    read -rp "  Press Enter to start " _ </dev/tty
    sudo -u "$CARE" -H bash -c 'cd ~/till && ~/.local/bin/claude' </dev/tty || true
    trap : INT
    sudo -u "$CARE" -H bash -c 'cd ~/till && ~/.local/bin/claude remote-control --name "Quidtill till"' </dev/tty || true
    trap - INT
    local a; read -rp "  Did it show a link? (y/n) " a </dev/tty; [ "$a" = y ] || die "Claude is not connected yet. Run: sudo quidtill claude"
    touch "$STATE/claude-ready"
  fi
  cat >/etc/systemd/system/quidtill-claude.service <<UNIT
[Unit]
Description=Claude for this till
After=network-online.target
[Service]
Type=forking
User=$CARE
WorkingDirectory=$work
ExecStart=/usr/bin/tmux -L till new-session -d -s claude '$home/.local/bin/claude remote-control --name "Quidtill till"'
ExecStop=/usr/bin/tmux -L till kill-server
Restart=always
RestartSec=30
[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload; systemctl enable quidtill-claude.service >/dev/null 2>&1; systemctl restart quidtill-claude.service
  ok "open claude.ai/code or the Claude app and pick 'Quidtill till'"
}

# ---------------------------------------------------------------- everyday
till_status(){ curl -fsS -m 3 "http://127.0.0.1:$PORT/api/go/till-sync/status" 2>/dev/null; }
cmd_status(){
  local s; s=$(till_status || true)
  say "Till"
  note "Window: $(systemctl is-active quidtill.service 2>/dev/null || true)   Server: $(systemctl is-active quidtill-server.service 2>/dev/null || true)   Database: $(systemctl is-active postgresql 2>/dev/null || true)"
  if [ -n "$s" ]; then
    note "Internet: $(printf '%s' "$s" | jq -r 'if .online then "yes" else "no" end')   Blocked: $(printf '%s' "$s" | jq -r .blocked)   Last sync: $(printf '%s' "$s" | jq -r '.lastSync // "never"')"
    note "Sales waiting to send: $(printf '%s' "$s" | jq -r .waiting)   Refused by the platform: $(printf '%s' "$s" | jq -r .attention)   New version waiting: $(printf '%s' "$s" | jq -r .newVersions)"
  else
    note "the till's server does not answer"
  fi
  note "On since: $(uptime -s)   Free disk: $(df -h / | awk 'NR==2{print $4}')   Free memory: $(free -h | awk '/^Mem/{print $7}')"
  if [ -e /var/run/reboot-required ]; then note "A Linux update wants a restart: sudo quidtill reboot (when the shop is closed)"; fi
}
cmd_doctor(){
  root doctor
  say "Checks"
  if systemctl is-active -q quidtill-server.service; then ok "till server is running"; else bad "till server is not running: sudo quidtill restart"; fi
  if [ -x "$PROGRAMS/till-line" ]; then
    if systemctl is-active -q quidtill-ssh.service && grep -q '^ssh-ed25519 ' "$ETC/support.keys"; then ok "help can get in"; else bad "help cannot get in: sudo systemctl restart quidtill-ssh"; fi
    if systemctl is-active -q quidtill-line.service; then ok "help line is running"; else bad "help line is not running: sudo systemctl restart quidtill-line"; fi
    if unit_exists quidtill-net.service; then
      if [ "$(net_state)" = Running ]; then ok "on the private network"; else note "not on the private network (the help line still works)"; fi
    fi
  fi
  if systemctl is-active -q postgresql; then ok "database is running"; else bad "database is not running: sudo systemctl restart postgresql"; fi
  if pgrep -u "$KIOSK" -f "$OPT/electron/quidtill" >/dev/null; then ok "till window is open"; else bad "till window is not open: sudo quidtill restart"; fi
  if ip route | grep -q '^default'; then ok "network connected"; else bad "no network: check the cable or Wi-Fi (the till still sells)"; fi
  # As the till's own programs: IPv4 first. Some shop lines drop IPv6 now and then.
  if curl -4 -fsS -m 10 -o /dev/null "$(envval TILL_PLATFORM)/api/go/till-sync/status" 2>/dev/null ||
    curl -fsS -m 10 -o /dev/null "$(envval TILL_PLATFORM)/api/go/till-sync/status"; then ok "platform answers"; else bad "platform does not answer (the till still sells)"; fi
  if [ "$(till_status | jq -r .blocked 2>/dev/null)" = true ]; then bad "this till is blocked in Named Devices"; fi
  if [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = yes ]; then ok "clock is right"; else bad "clock not synced (a wrong clock breaks sign-in)"; fi
  local use; use=$(df --output=pcent / | tail -1 | tr -dc 0-9)
  if [ "$use" -lt 90 ]; then ok "disk ${use}% full"; else bad "disk ${use}% full"; fi
  local failed; failed=$(systemctl --failed --no-legend --plain | awk '{print $1}' | tr '\n' ' ')
  if [ -z "$failed" ]; then ok "no failed services"; else bad "failed: $failed"; fi
}
cmd_logs(){ root logs; journalctl -u quidtill-server -u quidtill -u postgresql -u NetworkManager -n 150 --no-pager; }
cmd_restart(){ root restart; systemctl restart quidtill-server.service quidtill.service; ok "till reopened"; }
cmd_reboot(){ root reboot; systemctl reboot; }
cmd_screenshot(){
  root screenshot
  command -v import >/dev/null || apt-get install -y -qq imagemagick >/dev/null
  sudo -u "$KIOSK" DISPLAY=:0 XAUTHORITY="/home/$KIOSK/.Xauthority" import -window root /tmp/quidtill-screen.png
  local to=/home/$CARE/till/screen.png
  if [ -d "/home/$CARE/till" ]; then install -o "$CARE" -m 600 /tmp/quidtill-screen.png "$to"; else to=/root/quidtill-screen.png; mv /tmp/quidtill-screen.png "$to"; fi
  rm -f /tmp/quidtill-screen.png; ok "saved $to"
}
# ---------------------------------------------------------------- Device settings
# The till window's Device settings screen (tilldevice.go) runs these through sudo:
# one fixed list, every value checked again here. Names and passwords come in by
# standard input, not as arguments.
cmd_device(){
  root device
  local what=${1:-} value=${2:-} name="" password="" old
  export LC_ALL=C
  on_off(){ case "$value" in on|off) ;; *) die "on or off";; esac; }
  address(){ [[ "$value" =~ ^([0-9A-F]{2}:){5}[0-9A-F]{2}$ ]] || die "unknown device"; }
  case "$what" in
    wifi)
      [ "$value" = yes ] || value=auto
      command -v nmcli >/dev/null || return 0
      echo '[radio]'; nmcli radio wifi || true
      echo '[cards]'; nmcli -t -f DEVICE,TYPE,STATE dev status || true
      echo '[saved]'; nmcli -t -f TYPE,NAME con show || true
      echo '[networks]'; nmcli -t -f IN-USE,SIGNAL,SECURITY,SSID dev wifi list --rescan "$value" 2>/dev/null || true;;
    wifi-power) on_off; nmcli radio wifi "$value";;
    wifi-join)
      IFS= read -r name; IFS= read -r password || true
      [ -n "$name" ] || die "choose a network"
      if [ -n "$password" ]; then
        # A new password replaces the saved one; when it is wrong nothing half-made stays.
        nmcli con delete id "$name" >/dev/null 2>&1 || true
        local hidden=()
        nmcli -t -f SSID dev wifi list 2>/dev/null | grep -xF "$(printf '%s' "$name" | sed 's/[\\:]/\\&/g')" >/dev/null || hidden=(hidden yes)
        nmcli -w 45 dev wifi connect "$name" password "$password" "${hidden[@]}" || { nmcli con delete id "$name" >/dev/null 2>&1 || true; exit 1; }
      elif nmcli -t -f NAME con show | grep -xF "$(printf '%s' "$name" | sed 's/[\\:]/\\&/g')" >/dev/null; then nmcli -w 45 con up id "$name"
      else nmcli -w 45 dev wifi connect "$name"; fi;;
    wifi-forget) IFS= read -r name; [ -n "$name" ] || die "choose a network"
      [ "$(nmcli -g connection.type con show id "$name" 2>/dev/null)" = 802-11-wireless ] || die "that network is not saved"
      nmcli con delete id "$name";;
    bluetooth)
      command -v bluetoothctl >/dev/null || return 0
      echo '[show]'; timeout 8 bluetoothctl show 2>/dev/null || true
      if [ "$value" = yes ]; then timeout 20 bluetoothctl --timeout 10 scan on >/dev/null 2>&1 || true; fi
      echo '[all]'; timeout 8 bluetoothctl devices 2>/dev/null || true
      echo '[paired]'; timeout 8 bluetoothctl devices Paired 2>/dev/null || true
      echo '[connected]'; timeout 8 bluetoothctl devices Connected 2>/dev/null || true;;
    bluetooth-power) on_off; [ "$value" = off ] || rfkill unblock bluetooth 2>/dev/null || true; timeout 10 bluetoothctl power "$value";;
    bluetooth-pair) address
      timeout 45 bluetoothctl --agent NoInputNoOutput --timeout 40 pair "$value" >/dev/null 2>&1 || true
      timeout 8 bluetoothctl devices Paired | grep -F "$value" >/dev/null || die "it did not pair. Put the device in pairing mode and try again"
      timeout 10 bluetoothctl trust "$value" >/dev/null 2>&1 || true
      timeout 20 bluetoothctl connect "$value" >/dev/null 2>&1 || true;;
    bluetooth-connect) address; timeout 25 bluetoothctl connect "$value" >/dev/null 2>&1 || die "it did not connect. Is it switched on and near?";;
    bluetooth-forget) address; timeout 10 bluetoothctl remove "$value" >/dev/null;;
    backlight)
      [[ "$value" =~ ^[0-9]{2,3}$ ]] && [ "$value" -ge 30 ] && [ "$value" -le 100 ] || die "30 to 100"
      old=$(ls -d /sys/class/backlight/* 2>/dev/null | head -1); [ -n "$old" ] || die "this screen has no light Linux can reach"
      echo $(( $(cat "$old/max_brightness") * value / 100 )) >"$old/brightness";;
    time) timedatectl show;;
    zones) timedatectl list-timezones;;
    zone) [[ "$value" =~ ^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+){0,2}$ ]] || die "unknown time zone"; timedatectl set-timezone "$value"
      # The till's server keeps the zone it started with: updates and receipts would go by the old one.
      systemctl restart --no-block quidtill-server.service;;
    clock-auto) on_off; timedatectl set-ntp "$([ "$value" = on ] && echo true || echo false)";;
    clock) [[ "$value" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}\ [0-9]{2}:[0-9]{2}$ ]] || die "unknown date"; timedatectl set-time "$value:00";;
    restart-till) systemctl restart --no-block quidtill-server.service quidtill.service;;
    restart) systemctl reboot;;
    shutdown) systemctl poweroff;;
    *) die "unknown setting";;
  esac
}
cmd_undo(){
  root undo
  if [ "$(net_state)" = Running ]; then net logout >/dev/null 2>&1 || true; fi
  systemctl disable --now quidtill-line.service quidtill-join.service quidtill-net.service >/dev/null 2>&1 || true
  systemctl disable quidtill-ssh.service >/dev/null 2>&1 || true
  systemctl stop --no-block quidtill-ssh.service >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/quidtill-{line,join,net,ssh}.service /etc/sudoers.d/quidtill-device /etc/sudoers.d/quidtill-help "$ETC/support.keys"
  rm -f /etc/systemd/system.conf.d/90-quidtill.conf /etc/sysctl.d/90-quidtill.conf /etc/modules-load.d/quidtill.conf
  systemctl disable --now quidtill.service quidtill-server.service quidtill-claude.service quidtill-os-update.timer >/dev/null 2>&1 || true
  systemctl set-default "$(cat "$STATE/target" 2>/dev/null || echo graphical.target)" >/dev/null 2>&1
  local u
  while read -r u; do [ -n "$u" ] && { systemctl unmask "$u" >/dev/null 2>&1; systemctl enable "$u" >/dev/null 2>&1 || true; }; done <"$STATE/units" 2>/dev/null || true
  # shellcheck disable=SC2086
  systemctl unmask $SLEEP_LIST ctrl-alt-del.target >/dev/null 2>&1 || true
  if [ -s "$STATE/plymouth" ] && [ -e /etc/alternatives/default.plymouth ]; then update-alternatives --set default.plymouth "$(cat "$STATE/plymouth")" >/dev/null 2>&1 || true; fi
  rm -f /etc/default/grub.d/99-quidtill.cfg "$XORG_SNIP" /etc/apt/apt.conf.d/90-quidtill
  [ -e "$STATE/Xwrapper.config" ] && cp "$STATE/Xwrapper.config" /etc/X11/Xwrapper.config
  command -v update-grub >/dev/null && update-grub >/dev/null 2>&1 || true
  if [ -e "$STATE/plymouthd.conf" ]; then cp "$STATE/plymouthd.conf" /etc/plymouth/plymouthd.conf; fi
  start_files || true
  ok "the normal desktop is back after a restart. The till's database and sales are kept in PostgreSQL (database '$KIOSK')."
}
cmd_help(){
  cat <<'H'
quidtill status       how the till is (internet, sales waiting, versions)
sudo quidtill doctor  check everything
sudo quidtill logs    last lines of the till's programs
sudo quidtill restart reopen the till
sudo quidtill tap x y a tap on the touch screen, at a place in that picture
sudo quidtill photo   a picture of the screen, to standard output
sudo quidtill view    the screen, live, on 127.0.0.1:5900 (for help from afar)
sudo quidtill claude  let Claude check and fix this till
sudo quidtill undo    put the normal desktop back (removing the Quidtill app does it too)
H
}

case "${1:-install}" in
  install) shift || true; cmd_install "$@";;
  install-deb) cmd_install_deb;;
  device) shift; cmd_device "$@";;
  net-join) cmd_net_join;; view) cmd_view;; photo) cmd_photo;; tap) shift; cmd_tap "$@";; take-update) cmd_take_update;; claude) cmd_claude;;
  status) cmd_status;; doctor) cmd_doctor;; logs) cmd_logs;; restart) cmd_restart;; reboot) cmd_reboot;;
  screenshot) cmd_screenshot;; undo) cmd_undo;; help|-h|--help) cmd_help;;
  *) cmd_help; exit 1;;
esac
