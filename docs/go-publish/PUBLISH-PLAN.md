> **Replaced on 2026-12-24.** Publish GO no longer uses Flutter or generated Go code: it publishes the
> normal TS app into tenant folders, run by the shared Go server. See `DEPLOY.md`. Kept for history.

# GO Publish — full publish pipeline plan (approved)

Status: approved by owner 2026-12-20, with decisions: `current`
pointer (instant rollback); builds on the same OCI server, one at a
time, queued, low CPU priority (nice/ionice), live traffic first.
No code changed by this document. Owners: Agent 1
converter + offline, Agent 2 Go runtime, Agent 3 codegen, Agent 4
Flutter shell. Merge order matters: each step lists exact files.

## Today (verified in source, 2026-12-20)

1. `POST /api/metadata/apps/:apiName/publish-go`
   (`apps/server/src/system-support/publish-go-routes.ts`, `publishGo`)
   reads the bundle (`readBundle`, repeatable-read), validates,
   converts in memory, stores JSON packages + assets in SQL
   (`md_go_published_packages`, keep last 10). Folder export to
   `GO_PUBLISH_ROOT/tenants/<tenantId>/apps/<appId>/versions/<n>/`
   happens only when `GO_PUBLISH_ROOT` is set; failure is a warning.
2. Converter (`apps/server/src/go-converter/**`) output contract:
   `docs/go-publish/CONTRACT.md`. Real Quidtill: zero blockers.
3. Codegen (`apps/server/src/go-codegen/**`, Agent 3) `generate(pkg)`
   returns a sorted `Map<path, content>` (Go + Dart web), throws
   `CodegenError` on anything unrepresentable. Not wired into
   publishGo. Incremental build exists in its `build.mjs`.
4. Go server (`apps/go-runtime/**`, Agent 2) loads tenant folders
   `tenants/<tenantId>/apps/<appId>/versions/<version>/` from
   `GO_PUBLISH_ROOT` at startup (`engine/package.go` loader, atomic
   snapshot). HTTP API in `engine/http.go`: layout (ETag `v<version>`),
   page data, query, actions, translations, assets, sync=501.
5. Flutter shell (`apps/flutter/shell`, Agent 4) + smart_widgets;
   offline package `apps/flutter_offline/**` (Agent 1): encrypted
   SQLite cache + queued actions, cache clears on version change.

## Gaps to close, in order

### Step 1 — Merge the four branches (owner: Vishal)
`go-publish/converter`, `go-publish/runtime`, `go-publish/codegen`,
`go-publish/flutter`, `go-publish/offline` into main, one deploy.
No file changes; resolve only mechanical conflicts. Then one live
PublishGO = real SQL proof (converter tasks 1–7).

### Step 2 — Codegen inside publishGo (Agent 3 + publish route owner)
Files:
- `apps/server/src/system-support/publish-go-routes.ts`:
  after successful convert, before `storePackage`, call
  `generate(result.packages)` from `../go-codegen/index.mjs`;
  `CodegenError` becomes a publish blocker (same grouped list,
  kind `codegen-blocked`), nothing stored.
- Same file: store generated files beside the JSON packages
  (new table `md_go_published_files(tenant_id, app_id, version,
  path, content)` or extend `storePackage`); prune with keep-10.
- `apps/server/src/go-codegen/index.mjs`: export a stable
  `generatePackageFiles(packages)` name if rename wanted; no
  behaviour change.
Tests: publishGo tests gain codegen-blocked + files-stored cases.

### Step 3 — Build the generated app (Agent 3)
Files:
- `apps/server/src/go-codegen/build.mjs`: expose `buildGenerated(dir)`
  (incremental: go build, flutter build web) returning timings +
  failure list; build failure = publish blocker, previous version
  stays live.
- `publish-go-routes.ts`: run build in a temp dir from stored files;
  only on success mark version live (see step 4). Long builds:
  run async with status in the existing publish report endpoint
  (`GET .../publish-go/report`), UI polls — no request held open.
Owner decision (2026-12-20): builds run on the same OCI server,
one at a time, queued (global build queue, existing `serialised()`
helper pattern), low CPU priority (`nice`/`ionice` on every build
child process) so live traffic always wins. No separate build host.

### Step 4 — Tenant version folder = the live pointer (Agent 2 + route)
Files:
- `publish-go-routes.ts`: folder export stops being optional:
  write `tenants/<tenantId>/apps/<appId>/versions/<n>/` (JSON
  packages + generated source + web build output + assets), then
  atomically flip `current` (symlink or `current.json`) only after
  build success. SQL remains the record; folder is the runtime copy.
- `apps/go-runtime/engine/package.go`: loader reads `current`
  pointer instead of highest version (owner decision 2026-12-20:
  `current` pointer, instant rollback = flip pointer back to any
  kept version, no rebuild); add reload trigger (watch
  `current.json` mtime or `POST /internal/reload` with shared
  secret) so a republish/rollback loads without server restart;
  keep atomic snapshot swap (in-flight requests finish on old
  version).
- `apps/go-runtime/cmd/go-runtime/main.go`: `GO_PUBLISH_ROOT`
  required in production (fail closed, like offline store).

### Step 5 — Web serving (Agent 2)
Files:
- `apps/go-runtime/engine/http.go`: serve generated web build at
  `/` for the bound custom domain (host → tenant app binding
  already in auth), SPA fallback to index.html, immutable cache
  for hashed assets, `X-Go-Publish-Version` on every response.
- Platform domain keeps app switcher; custom domain serves its app.

### Step 6 — Flutter shell gets new version (Agent 4 + Agent 1 offline)
Files:
- `apps/flutter/shell/**`: on launch/resume, `GET layout` with
  `If-None-Match: "v<n>"`; 200 = new ui.json, swap atomically,
  call `flutter_offline.noteServerState(appVersion: n)` (cache
  clears, queue kept); 304 = keep current. No store update.
- `apps/flutter/shell/pubspec.yaml`: depend on `flutter_offline`
  (path), `sqlcipher_flutter_libs`, secure-storage plugin; wire
  `openOfflineStore` with key from secure storage + transport that
  adds the session token and refreshes on session-expired.
- Agent 2 `engine/http.go`: add `permissionsVersion` (hash of the
  user's effective permissions) to layout/page-data responses so
  offline cache also clears on permission change (offline package
  already handles the field).

### Step 7 — Sync endpoint (Agent 2, later)
`POST /api/go/apps/{app}/sync` currently 501 by design; offline
replay uses actions endpoint. Only build sync if batch replay
latency becomes a measured problem.

## Order of implementation

1. Merge + deploy + live PublishGO proof.
2. Codegen in publishGo (blocker on failure) + store files.
3. Build step async + report polling.
4. Folder `current` pointer + Go loader reload.
5. Web serving on custom domain.
6. Shell version check + offline wiring + permissionsVersion.
7. End-to-end proof: edit Quidtill → PublishGO → web + shell show
   new version, offline queue replays, old version still in keep-10.
