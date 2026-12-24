# GO Publish — first live deploy (OCI)

One command on the server. Safe to re-run. Current app untouched
except one API restart (health-checked).

Production model: Publish GO writes one folder per app version. The browser
runs the same TS app as the normal Publish; the shared Go server runs its
data and buttons from the JSON package in that folder.

```
/opt/metadrive/go-publish/tenants/<tenant>/apps/<app>/
  current.json          the live version (rollback = write an older number)
  versions/<n>/         the newest 10 are kept
    web/                what the browser opens (index.html, app.<hash>.js/.css)
    source/             the plain TS app
    actions.json        button -> Go action
    ui, functions, data, permissions, manifest .json   what the Go server runs
```

**After this update, press Publish GO once for every GO app.** Versions
published before it hold a Flutter app, which is no longer served.

Which server answers: records, totals, buttons, the till and live changes go
to Go (`/api/go/ui`); sign-in, users, pictures, PDFs, messages, flows and
guest links stay on Node (`/api`). One sign-in works on both.

## Run it (Windows)

Open PowerShell, SSH in with your usual key/host:

```powershell
ssh ubuntu@<server>
```

On the server:

```bash
cd ~/One-engine        # your checkout; git pull first if needed
bash scripts/go-publish/install.sh --dry-run   # prints only, changes nothing
sudo bash scripts/go-publish/install.sh
```

What it does:

1. Installs Go if missing, low priority.
2. Creates `/opt/metadrive/go-publish`, sets `GO_PUBLISH_ROOT` for the
   Node API via a systemd override
   (`/etc/systemd/system/metadrive-api.service.d/95-go-publish.conf`).
3. Builds `apps/go-runtime`, runs it as `metadrive-go.service`
   (auto-restart, port 8090), adds nginx `location /api/go/` →
   `127.0.0.1:8090`. Everything else keeps routing as today.
4. Restarts the API once and health-checks it.
5. Removes Flutter (`/opt/flutter`) and its build caches, which nothing uses.

## Check

```bash
systemctl status metadrive-go --no-pager
curl -s "http://127.0.0.1:8090/api/go/host?host=localhost"
```

Then in App Studio: PublishGO once, open the publish report — build
status should go queued → building → built, and the app switcher
should show "<App> (GO)" beside the current app.

## Rollback (= exactly today)

```bash
sudo systemctl disable --now metadrive-go
sudo rm /etc/systemd/system/metadrive-api.service.d/95-go-publish.conf
sudo systemctl daemon-reload
sudo systemctl restart metadrive-api
```

Optional: remove the `location /api/go/` block from
`/etc/nginx/sites-available/metadrive-frontend`, then
`sudo nginx -t && sudo nginx -s reload`. Leaving it is harmless —
nothing answers on 8090, current routes are unaffected.
