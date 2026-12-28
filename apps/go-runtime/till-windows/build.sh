#!/usr/bin/env bash
# Builds Quidtill-Setup.exe: the one file for every Windows till. Copy it to a
# pendrive, open it on the till, answer one question; the till then shows a
# code to type in Named Devices. It is made on Windows (Git Bash, Go, NSIS and
# Visual Studio's build tools, all on GitHub's own Windows computers):
#   apps/go-runtime/till-windows/build.sh [version] [out-dir]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
runtime=$(cd "$here/.." && pwd)
version=${1:-1.0.0}
out=${2:-$PWD}
mkdir -p "$out"; out=$(cd "$out" && pwd)
electron=$(sed -n 's/^ELECTRON_VERSION=//p' "$runtime/engine/till/install.sh")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root=$work/root
mkdir -p "$root/till/electron" "$work/pg" "$work/rcedit"

# With no key nobody could ever help this till, so there is no such file (only the build's own test of a change makes one).
grep -q '^ssh-ed25519 ' "$runtime/tillline/support.keys" || [ "${NO_SUPPORT_KEY:-}" = test ] || { echo "no key in tillline/support.keys: nobody could help this till" >&2; exit 1; }

fetch(){ # <name in sources.txt> <file>
  local address sum
  read -r _ address sum < <(grep "^$1 " "$here/sources.txt")
  curl -fsSL --retry 3 -o "$2" "$address"
  echo "$sum *$2" | sha256sum -c --quiet
}

# The time of its commit: a till never goes back to an older program.
built=$(git -C "$runtime" log -1 --format=%ct 2>/dev/null || date +%s)
export CGO_ENABLED=0 GOOS=windows GOARCH=amd64
(cd "$runtime"
 go build -trimpath -ldflags "-s -w -X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.builtAt=$built" -o "$root/till/go-runtime.exe" ./cmd/go-runtime
 go build -trimpath -ldflags "-s -w" -o "$root/quidtill.exe" ./cmd/quidtill-windows
 go build -trimpath -ldflags "-s -w -H windowsgui" -o "$root/QuidtillService.exe" ./cmd/quidtill-windows)

# Help from afar: the private network, from its makers' own code (Go checks it against the public list of checksums).
. "$runtime/till-deb/tailscale.version"
mkdir -p "$root/net"
for name in tailscaled tailscale; do
  (cd "$work" && GOTOOLCHAIN=auto GOBIN=$(cygpath -w "$root/net") go install -trimpath \
    -ldflags "-s -w -X tailscale.com/version.shortStamp=$TAILSCALE_VERSION -X tailscale.com/version.longStamp=$TAILSCALE_VERSION" "tailscale.com/cmd/$name@v$TAILSCALE_VERSION")
done

# The till's window.
curl -fsSL --retry 3 -o "$work/electron.zip" "https://github.com/electron/electron/releases/download/v$electron/electron-v$electron-win32-x64.zip"
curl -fsSL --retry 3 -o "$work/sums" "https://github.com/electron/electron/releases/download/v$electron/SHASUMS256.txt"
grep -q "^$(sha256sum "$work/electron.zip" | cut -d' ' -f1) .*electron-v$electron-win32-x64.zip" "$work/sums" || { echo "Electron $electron has another checksum" >&2; exit 1; }
/c/Windows/System32/tar.exe -xf "$(cygpath -w "$work/electron.zip")" -C "$(cygpath -w "$root/till/electron")"
mv "$root/till/electron/electron.exe" "$root/till/electron/Quidtill.exe"
rm -f "$root/till/electron/resources/default_app.asar"
mkdir -p "$root/till/electron/resources/app"
cp "$runtime"/engine/till/app/{main.js,keyboard.js,package.json} "$root/till/electron/resources/app/"
fetch rcedit "$work/rcedit.tgz"
tar -xzf "$work/rcedit.tgz" -C "$work/rcedit"
"$work/rcedit/package/bin/rcedit-x64.exe" "$(cygpath -w "$root/till/electron/Quidtill.exe")" --set-icon "$(cygpath -w "$here/quidtill.ico")" \
  --set-version-string ProductName Quidtill --set-version-string FileDescription Quidtill

# The till's own database, without what a till does not use.
fetch postgres "$work/pg.tgz"
tar -xzf "$work/pg.tgz" -C "$work/pg"
mv "$work/pg/package/native" "$root/pg"
cp "$work/pg/package/LICENSE.md" "$root/pg/LICENSE.md"
rm -rf "$root/pg/share/locale" "$root"/pg/bin/wx*.dll "$root/pg/bin/testplug.dll" "$root"/pg/lib/*.lib "$root/pg/pg-symlinks.json"
# Microsoft's C runtime, which PostgreSQL needs and a fresh Windows does not have.
crt=$(ls -d "/c/Program Files"*"/Microsoft Visual Studio"/*/*/VC/Redist/MSVC/14.*/x64/Microsoft.VC14*.CRT | sort -V | tail -1)
cp "$crt"/{vcruntime140.dll,vcruntime140_1.dll,msvcp140.dll} "$root/pg/bin/"

cp "$here/quidtill.ico" "$root/"
number=$(echo "$version" | grep -oE '^[0-9]+(\.[0-9]+){0,2}').0
MSYS2_ARG_CONV_EXCL='*' makensis -V2 -NOCD "-DVERSION=$version" "-DNUMBER=$number" "-DROOT=$(cygpath -w "$root")" "-DHERE=$(cygpath -w "$here")" \
  "-DOUT=$(cygpath -w "$out/Quidtill-Setup.exe")" "$(cygpath -w "$here/setup.nsi")"
ls -l "$out/Quidtill-Setup.exe"
