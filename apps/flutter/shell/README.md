# GO Publish Flutter shell

Renders a tenant app from `ui.json` (Agent 1 contract,
`docs/go-publish/CONTRACT.md`) with `smart_widgets`, signed in through
the platform login and talking to the Agent 2 Go runtime HTTP API
(`apps/go-runtime/engine/http.go`). One stable
`SmartBindingController` per component id: a resolved value rebuilds
only that component, never the page.

## Run

Fresh clone first (binary assets are not in git): from the repo root run
`node apps/flutter/tool/setup_assets.mjs` — it copies the PayPal image
from the web app and creates Flutter-default app icons. Then:

```
flutter pub get
flutter analyze
flutter test --update-goldens   # first run only: generates golden PNGs
flutter test                     # compares; missing goldens skip, not fail
```

# Against a server (platform login + Go runtime on one host):
flutter run --dart-define=SERVER_BASE=https://tenant.example

# Go runtime and platform on different hosts, custom domain bound
# to one app (no app switcher):
flutter run --dart-define=SERVER_BASE=https://go.example \
  --dart-define=PLATFORM_BASE=https://platform.example \
  --dart-define=CUSTOM_DOMAIN=till.tenant.example \
  --dart-define=TIME_ZONE=Europe/London
```

With no `SERVER_BASE`, `main.dart` renders a small built-in demo page.

## App identity

- App ID (Android `applicationId`/`namespace`, iOS bundle ID):
  `uk.co.unesolutions.app`. Android `MainActivity` package matches.
- App name: **Unesolutions** (may change). It lives in exactly two
  places, one line each to rename: `android:label` in
  `android/app/src/main/AndroidManifest.xml`, and
  `CFBundleDisplayName`/`CFBundleName` in `ios/Runner/Info.plist`.
- Platform folders: `android/`, `ios/`, `linux/`. Android
  `minSdk = 24` (highest plugin floor: video_player_android,
  path_provider_android). iOS deployment target 13.0 (highest plugin
  floor: video_player_avfoundation, path_provider_foundation).
- Permissions, no extras: camera (Android `CAMERA`, iOS
  `NSCameraUsageDescription`) for smart_scanner barcode reading;
  Android `INTERNET` for platform login, Go API and asset images.
  No photo/library permission: image upload is a host callback, no
  picker plugin is bundled.

## How it works

- **Login is always the single platform login.** The Go API has no
  username/password endpoint, so the shell posts to the main platform
  server `POST /api/auth/login` (web `loginView.tsx` look and words,
  MFA via `POST /api/auth/mfa/verify`) and takes the platform refresh
  token from the `md_refresh` cookie. That token is exchanged at
  `POST /api/go/auth/app/session {app, platformRefreshToken}`.
- **Host binding first:** `GET /api/go/host?host=` — `app` (custom
  domain) opens that one app with no switcher; `platform`/`tenant`
  shows the app switcher (`GET /api/go/apps`, PascalCase
  `{AppAPI, Label}`) after login.
- **Layout:** `GET /api/go/apps/{app}/layout` (raw ui.json, ETag
  version). Cached through the injected `LayoutCache` for offline
  open (in-memory default).
- **Page data:** `POST /api/go/apps/{app}/pages/{page}/data {values}`;
  answer `data` is keyed by bindingKey
  `<variantKey>/<componentId>/<property>`. A QueryResult
  `{Records, Total, NextCursor}` (PascalCase, no Go JSON tags)
  becomes that component's rows (+ options for selector/lookup/tabs,
  `totalRows` for the table footer); a scalar becomes its value
  (visible/disabled/readonly/error by property name).
- **Actions:** `POST /api/go/apps/{app}/actions
  {bindingKey, event, values, answers, requestId}`. The bindingKey is
  the component's `actionFlows` functionsKey (saved click/change and
  binding onTap/onChange are de-duplicated to one run). `Values`
  update page values and any component named by a key; effects apply
  in order: set-value/set-property, page-value (incl. `basketOpen`
  rail overlay), info-screen (OK re-runs event `ok`), confirm-screen
  (Yes/No re-runs event `yes`/`no`), navigate/screen (current page or
  popup/fullscreen dialog), close-screen, filter (refetch data).
  SIGNIN's wrapped `{result, access_token, refresh_token, staff}`
  rotates the stored tokens. Device/print/flow/lock/pair effects go
  to the host `onEffect` hook or show a clear "not available" message
  — never a fake success. `Needs` (location/create-pdf) likewise.
- **Session:** access token in memory, refresh tokens in the injected
  `TokenStore`. A session error refreshes the app session once
  (`POST /api/go/auth/app/refresh`) and retries. Stored platform
  refresh restores the login and last app on start. Sign-out posts
  `/api/go/auth/sign-out`, clears tokens, layout cache and offline
  store.
- **Assets:** `SmartAssetsScope` once per page with baseUrl
  `<server>/api/go/apps/{app}/` (the asset route), `assetPaths`
  recovered from `assets/<uuid>.<ext>` paths in ui.json, and the
  session Bearer token as an image header (`SmartAssets.headers`,
  added part B; empty = previous behaviour). Video sources get the
  same headers.
- **reportApi:** the Go API has no report routes yet, so
  `UnavailableReportApi` throws a clear unavailable error on every
  call (the widget shows it like a web report error). Nothing faked.
- **Table sort:** `onSortRequest` is wired; the shell refetches page
  data with `sortField`/`sortDirection` in `values` (server gap
  below).
- **Layout (step 2):** standalone template pages render fullscreen
  (header above; main + sidebar `minmax(300px,30%)`, phone stacked;
  region padding 20/12). `presentationLayout: 'rail-checkout'` puts
  the header in a left rail (224, phone 132), main beside it (padding
  24/10) and the sidebar as an 84px bottom bar; `basketOpen` makes
  the sidebar cover the whole grid. `fillRegion` components expand to
  their region height; `templatePlacement {x,y,rotation}` translates/
  rotates in flow (web clamps). Standalone free-canvas is scale 1,
  full screen, standalone component fills it. Extra-width canvas
  widening (right column moves, covering surfaces widen) applies in
  `ShellCanvasFit.widthFirst` (web non-app canvas); the published
  app screen fit (`appScreen`, default) matches the web app runtime,
  which does not widen.

## Offline

The shell builds no SQLite cache or queue. It calls the
`apps/flutter_offline` public API (branch `go-publish/offline`):
`fetchAndCachePageData`/`readCachedPageData` for permitted page data,
`enqueueAction` when an action hits a network failure, `syncNow()`
on open and from the "waiting" button (replay through the actions
endpoint in queue order, stable requestId), `noteServerState` with
the layout version, `clearAll()` on sign-out. The shell injects
`OfflineTransport` (adds the Bearer token, refreshes once).

That package is not in this branch's working tree, so
`lib/offline_api.dart` mirrors its public API exactly (same class and
method names) and the host injects an `OfflineStore` via
`offlineStoreFactory`. When the branches merge: add

```yaml
dependencies:
  flutter_offline:
    path: ../../flutter_offline
```

to `shell/pubspec.yaml` (a path reference, not an edit outside
`apps/flutter`), delete the mirror, import
`package:flutter_offline/flutter_offline.dart`, and open the store
with ``openOfflineStore(await productionOfflineConfig(appApiName: …,
transport: …))` (lib/secure_storage.dart). Shell code does not
change.

## Dependencies (approved 2026-12-20, wired)

- `flutter_secure_storage` ^10.3.4 — production `TokenStore`
  (Keychain/Keystore) for platform/app refresh tokens, so sign-in
  survives restart, and the offline database encryption key
  (generated once, stored only there; fail closed if secure
  storage cannot supply/keep it — plaintext is only
  flutter_offline's explicit test/dev flag). Only session tokens
  are ever stored; never passwords or PINs. Sign-out clears tokens
  but keeps the offline key (store wiped via `clearAll`).
- `sqlcipher_flutter_libs` ^0.6.8 — ships the SQLCipher native
  library; `prepareSqlCipher()` runs at startup (Android
  workaround). The sqlite3 loader override
  (`open.overrideFor(OperatingSystem.android, openCipherOnAndroid)`)
  needs `package:sqlite3`, which arrives with flutter_offline at
  merge; flutter_offline refuses to open without SQLCipher.
- `path_provider` ^2.1.5 — app documents directory for the offline
  database file and the file-backed `LayoutCache`; no hardcoded
  paths.

HTTP is `dart:io` behind the injectable `ShellHttpTransport`.

## Exact gaps (Agent 1/2, not invented around)

1. **No platform login endpoint in the Go API** — shell uses the main
   server `/api/auth/login` + `md_refresh` cookie. If the Go runtime
   must stand alone, Agent 2 needs a login (or token-exchange)
   endpoint; MFA/passkey/till-PIN flows beyond code verify are not
   in the shell.
2. **No manifest endpoint** — `assetPaths` uuid→path is recovered
   from ui.json package paths; a runtime `asset:<uuid>` value for an
   asset not referenced in ui.json cannot resolve. Serve the manifest
   (or an assets list) to fix.
3. **No report routes** — reportApi unavailable (above).
4. **Table server sort** — `data/query` takes only `{queryId,
   values}` with no sort parameter, and nothing serves the
   queryId↔bindingKey map, so the shell cannot ask the server for a
   sorted refetch of one table. Needs a sort field on the query/page
   data request or the shared-query map in the layout answer.
5. **No resolved-binding semantics** — page data/action `Values` are
   mapped to components by bindingKey segment and value shape (see
   above). Formula-formatted display text, options labels beyond
   Name/Label/Title, disabled/visible formula results and onDemand
   queries have no served description; the shell applies what the
   shapes carry and no more.
6. **Layout cache** — flutter_offline now caches ui.json
   (`fetchAndCacheLayout`/`readCachedLayout`, mirrored in
   offline_api.dart); until merge the shell default is the
   file-backed `FileLayoutCache` in app documents. Page data +
   action queue are fully through its API.
7. **Token answer carries no time zone/locale** — `timeZone` is host
   config (`TIME_ZONE`) until the session answer includes the
   company zone.
8. **Effects without shell implementations** — device, print, flow,
   lock-screen, pair-display/guest, run-on-page, and `Needs`
   location/create-pdf show a clear message or go to the host hook.
