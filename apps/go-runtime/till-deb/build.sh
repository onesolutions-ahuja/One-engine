#!/usr/bin/env bash
# Builds quidtill_<version>_amd64.deb: the one file for every till. Copy it to a
# pendrive, tap it on the till and press Install; after a restart the till shows
# a code to type in Named Devices. Run from anywhere:
#   apps/go-runtime/till-deb/build.sh [version] [out-dir]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
runtime=$(cd "$here/.." && pwd)
version=${1:-$(date -u +%Y.%m.%d%H%M)}
out=${2:-$PWD}
electron=$(sed -n 's/^ELECTRON_VERSION=//p' "$runtime/engine/till/install.sh")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root=$work/root
mkdir -p "$root/opt/quidtill" "$root/usr/bin" "$root/DEBIAN"

# The time of its commit: a till never goes back to an older program.
built=$(git -C "$runtime" log -1 --format=%ct 2>/dev/null || date +%s)
(cd "$runtime" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build ${GO_BUILD_FLAGS:-} -trimpath \
  -ldflags "-s -w -X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.builtAt=$built" -o "$root/opt/quidtill/go-runtime" ./cmd/go-runtime)

zip=${ELECTRON_ZIP:-$work/electron.zip}
[ -s "$zip" ] || curl -fsSL -o "$zip" "https://github.com/electron/electron/releases/download/v$electron/electron-v$electron-linux-x64.zip"
mkdir -p "$root/opt/quidtill/electron"
unzip -q "$zip" -d "$root/opt/quidtill/electron"
mv "$root/opt/quidtill/electron/electron" "$root/opt/quidtill/electron/quidtill"
mkdir -p "$root/opt/quidtill/electron/resources/app"
cp "$runtime/engine/till/app/main.js" "$runtime/engine/till/app/keyboard.js" "$runtime/engine/till/app/package.json" "$root/opt/quidtill/electron/resources/app/"
cp "$runtime/engine/till/logo.png" "$root/opt/quidtill/logo.png"

# Help from afar: the help line, the private network and the keys that open the till.
# With no key nobody could ever get in, so there is no such file (only the build's own test of a change makes one).
keys=$runtime/tillline/support.keys
grep -q '^ssh-ed25519 ' "$keys" || [ "${NO_SUPPORT_KEY:-}" = test ] || { echo "no key in tillline/support.keys: nobody could help this till" >&2; exit 1; }
help=$root/usr/lib/quidtill
mkdir -p "$help"
install -m 644 "$keys" "$help/support.keys"
(cd "$runtime" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o "$help/" ./cmd/till-line ./cmd/till-touch)
. "$here/tailscale.version"
tailscale=${TAILSCALE_TGZ:-$work/tailscale.tgz}
[ -s "$tailscale" ] || curl -fsSL -o "$tailscale" "https://pkgs.tailscale.com/stable/tailscale_${TAILSCALE_VERSION}_amd64.tgz"
sum=$(sha256sum "$tailscale" | cut -d' ' -f1)
[ "$sum" = "$TAILSCALE_SHA256" ] || { echo "Tailscale $TAILSCALE_VERSION has another checksum: $sum" >&2; exit 1; }
tar -xzf "$tailscale" -C "$help" --strip-components=1 --no-same-owner --wildcards '*/tailscale' '*/tailscaled'
chmod 755 "$help/tailscale" "$help/tailscaled"

{ printf '#!/usr/bin/env bash\nPLATFORM=${QUIDTILL_PLATFORM:-https://unesolutions.co.uk}\n'; cat "$runtime/engine/till/install.sh"; } >"$root/usr/bin/quidtill"
chmod 755 "$root/usr/bin/quidtill"

size=$(du -sk "$root" | cut -f1)
cat >"$root/DEBIAN/control" <<C
Package: quidtill
Version: $version
Architecture: amd64
Maintainer: Une Solutions <support@unesolutions.co.uk>
Installed-Size: $size
Section: misc
Priority: optional
Depends: postgresql, xserver-xorg, xserver-xorg-legacy, xinit, xauth, x11-xserver-utils, xinput, openbox, unclutter-xfixes | unclutter, plymouth, plymouth-themes, curl, ca-certificates, jq, sudo, unattended-upgrades, x11vnc, tmux, openssh-server, imagemagick, libnotify-bin, libnss3, libgbm1, libgtk-3-0t64 | libgtk-3-0, libxss1, libasound2t64 | libasound2, libdrm2, libxkbcommon0, libxshmfence1, libcups2t64 | libcups2, libsecret-1-0
Recommends: network-manager, bluez, cups-client
Description: Quidtill till app
 The Quidtill till: its own database and server (it sells with no internet),
 the Quidtill window, the Quidtill logo while Linux starts, and nothing else a
 till does not use. Help from afar is inside. After installing, restart; the till shows a code to type in
 Named Devices. Removing this app puts the normal desktop back.
C
cat >"$root/DEBIAN/postinst" <<'P'
#!/bin/sh
set -e
if [ "$1" = configure ]; then /usr/bin/quidtill install-deb; fi
exit 0
P
cat >"$root/DEBIAN/prerm" <<'P'
#!/bin/sh
set -e
if [ "$1" = remove ]; then /usr/bin/quidtill undo || true; fi
exit 0
P
chmod 755 "$root/DEBIAN/postinst" "$root/DEBIAN/prerm"
mkdir -p "$out"
dpkg-deb --build --root-owner-group -Zxz "$root" "$out/quidtill_${version}_amd64.deb" >/dev/null
echo "$out/quidtill_${version}_amd64.deb"
