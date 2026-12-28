#!/usr/bin/env bash
# Installs Quidtill-Setup.exe on this computer as a till would and looks
# whether it works. For a throwaway Windows computer only (the build's own).
#   apps/go-runtime/till-windows/check.sh <Quidtill-Setup.exe> <folder for pictures>
set -u
[ "${CI:-}" = true ] || { echo "only on a throwaway computer" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
setup=$(readlink -f "$1") pictures=$2
mkdir -p "$pictures"; pictures=$(readlink -f "$pictures")
own="/c/Program Files/Quidtill" kept=/c/ProgramData/Quidtill
quidtill="$own/quidtill.exe"
tmp=$(mktemp -d)
failed=0
check(){ local what=$1; shift; if "$@" >"$tmp/out" 2>&1; then echo "ok    $what"; else echo "FAIL  $what"; tail -5 "$tmp/out"; failed=1; fi; }
not(){ ! "$@"; }
within(){ local seconds=$1; shift; for _ in $(seq "$seconds"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; "$@"; }
status(){ curl -fsS -m 3 http://127.0.0.1:8090/api/go/till-sync/status; }
unpaired(){ status | jq -e '.paired==false'; }
settings(){ curl -fsS -m 60 -H 'X-Till: 1' "http://127.0.0.1:8090/till-local/$1" | tee /dev/stderr | jq -e "$2"; }
ps_(){ powershell.exe -NoProfile -Command "$1" | tr -d '\r'; }
running(){ ps_ "@(Get-Process '$1' -ErrorAction SilentlyContinue).Count" | grep -qv '^0$'; }
owner(){ ps_ "(Get-CimInstance Win32_Process -Filter \"Name='$1'\" | Select-Object -First 1 | Invoke-CimMethod -MethodName GetOwner).User"; }
reg_(){ ps_ "(Get-ItemProperty '$1' -ErrorAction SilentlyContinue).'$2'"; }
is(){ [ "$1" = "$2" ] || { echo "it is: $1"; return 1; }; }
install_(){ MSYS2_ARG_CONV_EXCL='*' "$setup" /S "$@"; }
uninstall_(){ MSYS2_ARG_CONV_EXCL='*' "$own/Uninstall.exe" /S; }
png(){ file "$1" | grep 'PNG image'; }
picture(){ if "$quidtill" photo >"$tmp/shot.png" 2>"$tmp/photo"; then cp "$tmp/shot.png" "$pictures/$1.png"; [ -z "${PICTURES_IN_LOG:-}" ] || echo "PICTURE $1 $(base64 -w 0 "$tmp/shot.png")"; else cat "$tmp/photo"; fi; }
# Never the real platform: the till shows it has no internet.
export QUIDTILL_PLATFORM=http://127.0.0.1:9

echo "--- this computer: $(ps_ '(Get-CimInstance Win32_OperatingSystem).Caption; $env:USERNAME; (Get-Process -Id $PID).SessionId' | tr '\n' ' ')"
began=$(date +%s)
check "it installs without a question" install_ /TILLONLY=off
echo "      in $(($(date +%s)-began)) seconds"
check "the till's server answers" within 60 status
check "it has no key yet" unpaired
check "the till window opened" within 60 running Quidtill
check "the server runs as an account without rights" is "$(owner go-runtime.exe)" "LOCAL SERVICE"
check "and so does the database" is "$(owner postgres.exe)" "LOCAL SERVICE"
opens(){ icacls "$(cygpath -w "$kept/$1")" | grep -iE "$2"; }
check "the shop's people cannot open the till's files" not opens db 'Users|Everyone'
check "nor its keys" not opens control 'Users|Everyone|LOCAL SERVICE'
outside(){ netstat -an | tr -d '\r' | grep LISTENING | grep -E '(0\.0\.0\.0|\[::\]):(8090|5488) '; }
check "only this computer reaches the till" not outside
check "Device settings: the clock" settings time .zone
check "Device settings: the time zones" settings zones '.zones|length>50'
check "Device settings: Wi-Fi" settings wifi .
check "Device settings: Bluetooth" settings bluetooth .
check "Device settings: printers" settings printers .
check "Device settings: this till" settings about .leave
check "another page cannot use Device settings" not curl -fsS -m 10 http://127.0.0.1:8090/till-local/time
# The app's window covers the whole screen, the taskbar too.
cat >"$tmp/covers.ps1" <<'P'
Add-Type -AssemblyName System.Windows.Forms
Add-Type 'using System;using System.Runtime.InteropServices;public class R{[StructLayout(LayoutKind.Sequential)]public struct B{public int L,T,R,D;}
[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr w,out B b);}'
$b=New-Object R+B;$s=[Windows.Forms.Screen]::PrimaryScreen.Bounds
$w=(Get-Process Quidtill | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1).MainWindowHandle
[void][R]::GetWindowRect($w,[ref]$b)
"window $($b.L) $($b.T) $($b.R) $($b.D), screen $($s.Width) $($s.Height)"
if($b.L -le 0 -and $b.T -le 0 -and $b.R -ge $s.Width -and $b.D -ge $s.Height){'covers'}
P
covers(){ powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$tmp/covers.ps1")" | tr -d '\r' | tee /dev/stderr | grep -qx covers; }
check "the app is full screen" within 20 covers
sleep 5; picture pairing
check "a picture of the screen" png "$pictures/pairing.png"
"$quidtill" status; "$quidtill" doctor

# A tap on "Device settings", as a person would: in thousandths of the screen.
tap(){ local size; size=($(file "$pictures/pairing.png" | sed -E 's/.* ([0-9]+) x ([0-9]+).*/\1 \2/')); "$quidtill" tap "$((size[0]*$1/1000))" "$((size[1]*$2/1000))"; }
# The names of all windows that show.
cat >"$tmp/windows.ps1" <<'P'
Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class W{public delegate bool F(IntPtr w,IntPtr l);
[DllImport("user32.dll")]public static extern bool EnumWindows(F f,IntPtr l);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr w);
[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr w,StringBuilder s,int n);}'
$names=New-Object Collections.ArrayList
[void][W]::EnumWindows({param($w,$l) if([W]::IsWindowVisible($w)){$s=New-Object Text.StringBuilder 200;[void][W]::GetWindowText($w,$s,200);if($s.Length){[void]$names.Add($s.ToString())}};$true},0)
$names
P
shows(){ powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$tmp/windows.ps1")" | tr -d '\r' | tee /dev/stderr | grep -qx "$1"; }
check "a tap goes to the screen" tap 500 838
check "and opens Device settings" within 10 shows "Device settings"
sleep 2; picture settings
# The normal PC app: closed is closed, its icon opens it, and it does not start by itself.
closes(){ ps_ "(Get-Process Quidtill | Where-Object MainWindowHandle -ne 0).CloseMainWindow()"; within 15 not running Quidtill && sleep 6 && not running Quidtill; }
check "closing the window closes it" closes
check "it does not open by itself at sign-in" is "$(reg_ 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' Quidtill)" ""
check "and the till goes on behind it" status
"$own/QuidtillService.exe" session & # its icon
check "its icon opens it" within 30 running Quidtill
check "full screen again" within 20 covers
again(){ "$own/QuidtillService.exe" session; is "$(ps_ "@(Get-Process QuidtillService | Where-Object SessionId -ne 0).Count")" 1; }
check "a second time it only comes to the front" again

# Help from afar. This computer's own copy knows a key made here, as if it came in the file.
ssh-keygen -q -t ed25519 -N '' -C helper -f "$tmp/helper"
ssh-keygen -q -t ed25519 -N '' -C coded -f "$tmp/coded"
sshport(){ sed 's/.*://' "$kept/control/ssh"; }
help(){ ssh -i "${KEY:-$tmp/helper}" -p "$(sshport)" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "${WHO:-tillhelp}@127.0.0.1" "$@"; }
says(){ local wanted=$1; shift; help "$@" </dev/null | tee /dev/stderr | grep "$wanted"; }
check "without a known key nobody gets in" not help sudo quidtill status
"$quidtill" stop-all
(cd "$here/.." && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui -X 'github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline.testKeys=$(cat "$tmp/helper.pub")'" -o "$own/QuidtillService.exe" ./cmd/quidtill-windows)
sc.exe start Quidtill >/dev/null
check "stopped and started, the till is back" within 60 status
check "with the key help gets in" says 'Service: running' 'sudo quidtill status; sudo quidtill doctor'
check "with all rights" is "$(help 'sudo -n whoami' </dev/null | tr -d '\r')" 'nt authority\system'
check "help uses PowerShell for the rest" is "$(help 'Get-ChildItem "C:\Program Files\Quidtill" | Select-Object -ExpandProperty Name' </dev/null | tr -d '\r' | grep -c exe)" 3
check "only as the helper" is "$(WHO=administrator help whoami </dev/null 2>/dev/null)" ""
password(){ ssh -p "$(sshport)" -o PreferredAuthentications=password,keyboard-interactive -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null tillhelp@127.0.0.1 true </dev/null 2>&1 | grep 'Permission denied (publickey)'; }
check "no password is asked for" password
# A help code: this computer plays the platform, which says yes to one key only.
cat >"$tmp/platform.js" <<'JS'
const {createServer} = require('node:http'), yes = require('node:fs').readFileSync(process.argv[2], 'utf8').split(/\s+/).slice(0, 2).join(' ');
createServer(async (request, answer) => {
  let body = ''; for await (const part of request) body += part;
  if (request.method !== 'POST' || request.url !== '/api/go/till-line/key') { answer.writeHead(404); answer.end(); return; }
  answer.end(JSON.stringify({allowed: request.headers.authorization === 'Till T' && JSON.parse(body).key === yes}));
}).listen(9, '127.0.0.1');
JS
check "with no platform a help code opens nothing" is "$(KEY=$tmp/coded help whoami </dev/null 2>/dev/null)" ""
printf '{"token":"T","app":"x"}' >"$kept/key/till.key"
node "$(cygpath -w "$tmp/platform.js")" "$(cygpath -w "$tmp/coded.pub")" & playing=$!
within 30 curl -s -o /dev/null http://127.0.0.1:9/
check "a help code the platform knows opens the till" is "$(KEY=$tmp/coded help whoami </dev/null | tr -d '\r')" 'nt authority\system'
kill "$playing" 2>/dev/null; sleep 1
check "and when it has ended it opens nothing" is "$(KEY=$tmp/coded help whoami </dev/null 2>/dev/null)" ""
mv "$kept/key/till.key" "$tmp/till.key"
help sudo quidtill photo </dev/null >"$tmp/photo.png"
check "help sees the screen" png "$tmp/photo.png"
# And live, with the same ssh line as `tillhelp view`: a small viewer reads the whole screen and looks for the logo's yellow.
cat >"$tmp/viewer.js" <<'JS'
const {connect} = require('node:net'), {createInflate} = require('node:zlib'), port = +process.argv[2];
const line = connect(port, '127.0.0.1'), waits = []; let held = Buffer.alloc(0);
const turn = () => { while (waits.length && held.length >= waits[0].n) { const {n, done} = waits.shift(); done(held.subarray(0, n)); held = held.subarray(n); } };
line.on('data', (data) => { held = Buffer.concat([held, data]); turn(); });
line.on('error', (error) => { console.error(error.message); process.exit(1); });
line.on('close', () => { console.error('closed'); process.exit(1); });
const read = (n) => new Promise((done) => { waits.push({n, done}); turn(); });
setTimeout(() => { console.error('too slow'); process.exit(1); }, 40000);
(async () => {
  await read(12); line.write('RFB 003.008\n'); await read(2); line.write(Buffer.from([1])); await read(4); line.write(Buffer.from([1]));
  const head = await read(24), wide = head.readUInt16BE(0), high = head.readUInt16BE(2); await read(head.readUInt32BE(20));
  line.write(Buffer.from([2, 0, 0, 1, 0, 0, 0, 16]));
  const ask = Buffer.alloc(10); ask[0] = 3; ask.writeUInt16BE(wide, 6); ask.writeUInt16BE(high, 8); line.write(ask);
  const count = (await read(4)).readUInt16BE(2), unpack = createInflate(), parts = [], out = []; let bytes = 0;
  unpack.on('data', (data) => out.push(data));
  for (let at = 0; at < count; at++) {
    const part = await read(16), size = part.readUInt32BE(12); bytes += size;
    parts.push(part.readUInt16BE(4) * part.readUInt16BE(6));
    await new Promise(async (done) => unpack.write(await read(size), done));
  }
  await new Promise((done) => setTimeout(done, 500));
  const all = Buffer.concat(out); let at = 0, dots = 0, yellow = 0;
  const seen = (from, times) => { dots += times; if (all[from + 2] > 240 && all[from + 1] > 180 && all[from + 1] < 215 && all[from] < 80) yellow += times; };
  for (const size of parts) { if (all[at++] === 1) { seen(at, size); at += 3; } else for (let dot = 0; dot < size; dot++, at += 3) seen(at, 1); }
  console.log(wide + 'x' + high + ', ' + bytes + ' bytes, yellow ' + yellow);
  process.exit(dots === wide * high && at === all.length && yellow > dots / 200 ? 0 : 1);
})();
JS
tunnel(){ ssh -i "$tmp/helper" -p "$(sshport)" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ExitOnForwardFailure=yes "$@"; }
tunnel -tt -L 127.0.0.1:5901:127.0.0.1:5900 tillhelp@127.0.0.1 "sudo quidtill view" >"$tmp/view" 2>&1 </dev/null & viewing=$!
check "live too" bash -c "for _ in 1 2 3 4 5 6 7 8 9 10; do grep -q ready '$tmp/view' && break; sleep 1; done; node '$(cygpath -w "$tmp/viewer.js")' 5901 | tee /dev/stderr | grep yellow"
within 10 not kill -0 "$viewing" 2>/dev/null
check "and it ends when nobody looks" not kill -0 "$viewing"
tunnel -N -L 127.0.0.1:5902:127.0.0.1:8090 tillhelp@127.0.0.1 >/dev/null 2>&1 & other=$!
sleep 2; check "only the screen comes through it" not curl -fsS -m 5 http://127.0.0.1:5902/healthz
kill "$other" 2>/dev/null
check "a real terminal" bash -c "$(declare -f tunnel sshport); tmp='$tmp' kept='$kept'; tunnel -tt tillhelp@127.0.0.1 'whoami; [Console]::WindowWidth' </dev/null | tee /dev/stderr | grep 'nt authority.system'"
check "help comes in where the private network brings it" is "$(sshport)" 2222
netstate(){ MSYS2_ARG_CONV_EXCL='*' "$own/net/tailscale.exe" '--socket=\\.\pipe\ProtectedPrefix\Administrators\Quidtill\tailscaled' status --json | jq -e '.BackendState=="NeedsLogin"'; }
check "the private network runs, and waits to be linked" within 30 netstate

# Everything the till is made of crashes.
ps_ "Stop-Process -Force -Name go-runtime,postgres,Quidtill,QuidtillService -ErrorAction SilentlyContinue"
check "crashed, the till comes back by itself" within 60 status
check "and help" within 30 help whoami
"$own/QuidtillService.exe" session & # as when the person signs in
check "and its window" within 60 running Quidtill

# A new file from afar.
sent(){ help sudo quidtill take-update <"$setup" | tee /dev/stderr | grep 'being put in'; }
wrong(){ echo no | "$quidtill" take-update; }
check "a new till file goes in from afar" sent
check "anything else does not" not wrong
sleep 10
check "and it is finished" within 240 not running Quidtill-Setup
check "and the till is back" within 90 status
check "with its window" within 60 running Quidtill

# A computer that is only a till.
logon='HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
signs(){ echo "$(reg_ "$logon" AutoAdminLogon)/$(reg_ "$logon" DefaultUserName)"; }
before=$(signs)
check "it becomes only a till" "$quidtill" till-only on
check "Windows signs in as the till" is "$(signs)" 1/quidtill
check "its password is not in the open" is "$(reg_ "$logon" DefaultPassword)" ""
check "the till's account is an ordinary one" is "$(ps_ '@(@((Get-LocalGroupMember -SID S-1-5-32-544).Name) -match "quidtill").Count')" 0
# A real sign-in of the till's account, over this computer's own remote desktop: its whole desktop is the till window.
cat >"$tmp/signin.ps1" <<'P'
$password = 'Check-' + [guid]::NewGuid().ToString('N')
Set-LocalUser quidtill -Password (ConvertTo-SecureString $password -AsPlainText -Force)
Add-LocalGroupMember -SID S-1-5-32-555 -Member quidtill -ErrorAction SilentlyContinue
Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server' fDenyTSConnections 0
Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' UserAuthentication 0
Start-Service TermService
cmdkey /generic:TERMSRV/127.0.0.2 /user:quidtill /pass:$password | Out-Null
New-Item 'HKCU:\Software\Microsoft\Terminal Server Client' -Force | Set-ItemProperty -Name AuthenticationLevelOverride -Value 0
Start-Process mstsc.exe '/v:127.0.0.2 /w:1024 /h:700'
P
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$tmp/signin.ps1")"
theirs(){ ps_ "Get-CimInstance Win32_Process -Filter \"Name='$1'\" | Where-Object { (Invoke-CimMethod -InputObject \$_ -MethodName GetOwner).User -eq 'quidtill' } | Select-Object -ExpandProperty Name -First 1" | grep -i "$1"; }
check "signed in, the till window opens" within 120 theirs Quidtill.exe
check "and there is no Windows desktop" not theirs explorer.exe
sleep 10; picture only-a-till
ps_ 'Get-CimInstance Win32_Process | Where-Object SessionId -gt 1 | Select-Object SessionId,Name | Format-Table -AutoSize | Out-String'
ps_ "quser; Stop-Process -Force -Name mstsc -ErrorAction SilentlyContinue; Get-CimInstance Win32_Process -Filter \"Name='winlogon.exe'\" | Where-Object SessionId -gt 2 | ForEach-Object { logoff \$_.SessionId }" 2>&1 | tail -5
sleep 8
check "and back to Windows as it was" "$quidtill" till-only off
check "with the sign-in it had" is "$(signs)" "$before"
check "and no account left behind" is "$(ps_ '(Get-LocalUser quidtill -ErrorAction SilentlyContinue).Name')" ""

check "it can be removed" uninstall_
check "all of it is gone" within 60 not test -e "$own/quidtill.exe"
check "the service too" not sc.exe query Quidtill
check "but not the shop's sales" test -e "$kept/db/PG_VERSION"
check "it can come back" install_ /TILLONLY=on
check "with the same sales" within 60 status

for name in service server database; do echo "--- $name.log"; tail -40 "$kept/logs/$name.log"; done
exit "$failed"
