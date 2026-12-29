# GO Publish — first live deploy (OCI)

One command on the server. Safe to re-run. Current app untouched
except one API restart (health-checked).

Production model: Publish GO writes one folder per app version. The browser
runs the live app's own UI (the same `apps/web` files, built once more per
release as `dist/go-ui`); the shared Go server answers its pages, lists,
totals, saves and buttons.

```
/opt/metadrive/go-publish/tenants/<tenant>/apps/<app>/
  current.json          the live version (rollback = App versions, GO tab, Restore)
  versions/<n>/         the newest 7 are kept
    web/                the live UI (linked files: ten versions take the room of one)
    live/               this version's pages and their code files
    live.json           which page opens where; button -> Go action
    ui, functions, data, permissions, manifest .json   what the Go server runs
```

Publish GO takes the UI from `GO_UI_DIR`, by default
`/var/www/metadrive-frontend/current/go-ui`: deploy the web app first.

**After this update, press Publish GO once for every GO app.**

Which server answers: pages, records, totals, saves and buttons go to Go
(`/api/go/ui`). Sign-in, the app's settings, searches, pictures, PDFs,
messages, flows, paired screens, live changes, and everything about people,
rights and till devices stay on Node (`/api`). A button Go could not convert
also runs on Node, and the publish report names it. One sign-in works on both.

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
