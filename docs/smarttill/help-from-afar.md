# Help for a till from afar

The shop does nothing: no code, no password, no terminal. RustDesk is gone.

A till has two ways in, each running by itself beside the till app:

1. **Private network** (Tailscale): SSH to the till from any network.
2. **Help line**: the same SSH through our platform, when the private network does not work.

Both end at the till's own SSH, which opens only with a support key. The shop's network and the internet cannot reach it.
A till may be Linux or Windows: the same help code or key, the same `tillhelp` and the same commands open both.
(On Windows the terminal is PowerShell, and a new till file is `Quidtill-Setup.exe`.)
If Linux freezes, the till restarts by itself. A till that is off or has no internet cannot be reached.

## Set up once

1. **Support key**, on the computer you help from: `ssh-keygen -t ed25519 -N "" -f ~/.ssh/quidtill`.
   Put the line in `quidtill.pub` into `apps/go-runtime/tillline/support.keys`. Never share the file `quidtill`:
   whoever has it is administrator of every till. Lost or stolen: take its line out, deploy the platform, and update the tills.
2. **Private network** (may wait; the help line works without it). In Tailscale:
   - Access controls: tills may be reached, and may reach nothing themselves:
     ```json
     {"tagOwners": {"tag:till": ["autogroup:admin"]},
      "grants": [{"src": ["autogroup:admin"], "dst": ["tag:till"], "ip": ["tcp:2222"]}]}
     ```
   - Settings, OAuth clients: one with only "Auth Keys: write" for `tag:till`. Put it in the platform's
     `production.env` as `TILL_TAILSCALE_ID` and `TILL_TAILSCALE_SECRET`, and restart the Go server.
   - Install Tailscale on your own computer.
3. **tillhelp**: from the "Till app file" run on GitHub (artifact `tillhelp`).

A till with an older file needs the new `quidtill.deb` put on it once. After that updates can go in from afar.

## Use

`tillhelp list`, then `check`, `logs`, `photo`, `view`, `open`, `restart` or `update` with the till's name (`tillhelp help`).
While someone watches the live screen, the till shows "Remote help is connected".
Each help-line connection is written in the security log. A blocked till cannot be reached by the help line.
