# GO Publish — first live deploy (OCI)

One command on the server. Safe to re-run. Current app untouched
except one API restart (health-checked).

Production model: the shared Go server interprets the JSON package.
Generated Go is a publish-time compile proof only.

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

1. Installs Go + Flutter (arm64) if missing, low priority.
2. Creates `/opt/metadrive/go-publish`, sets `GO_PUBLISH_ROOT` for the
   Node API via a systemd override
   (`/etc/systemd/system/metadrive-api.service.d/95-go-publish.conf`).
3. Builds `apps/go-runtime`, runs it as `metadrive-go.service`
   (auto-restart, port 8090), adds nginx `location /api/go/` →
   `127.0.0.1:8090`. Everything else keeps routing as today.
4. Restarts the API once and health-checks it.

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
