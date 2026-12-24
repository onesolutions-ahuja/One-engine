# Handover: normal Publish on the Go server (2026-12-24)

## What the owner wants
- The page builder, App Studio and the app's look stay exactly as they are.
- Pressing the normal Publish writes the tenant's app to its own folder, as PublishGO did:
  `tenants/<tenantId>/apps/<appId>/versions/<n>/`. Each tenant can change its app, so each has its own copy.
- That app is standalone: the same live web UI, answered by the one shared Go server.
- Flutter, the PublishGO button and the UI converter go away.
- What runs today is not touched until the owner switches an app over.
- Later: iOS, Android, Windows and Linux as small shells around the same web UI.

## What is there already
- Go server: `apps/go-runtime` (sessions, page data, actions, flows, reports, tills, paired screens), under `/api/go/`.
- Publish: `publishAppVersion` in `apps/server/src/system-support/app-version-service.ts`.
- PublishGO: `apps/server/src/system-support/publish-go-routes.ts`; install: `scripts/go-publish/install.sh`.
- Draft PR #592, not merged. Its Go server part is worth keeping: quick start, unchanged versions not read again,
  page totals worked out once and several at a time. Its Flutter and converter-look parts are not needed any more.

## What went wrong before
- The UI was rewritten by hand in Flutter, so every missed rule was a gap. Do not repeat this in any form.
- Tests used single settings and sample layouts. The real pages failed.
- The normal Publish also stores a generated plain React build (`page-compiler/standalone`). That is a different
  drawing of the pages. Use the live runtime's UI, not that one, unless the owner agrees after seeing both.

## Known numbers
- One saved app is about 2.6 MB. The converter's package is 27 MB, and 70 MB once loaded in Go (measured).
- The Go server keeps a copy per tenant and every old version. It must keep only apps in use, newest version only.

## Order of work
1. Read only: list every request the live UI makes to TS, and which ones Go answers already. Report it in a few lines.
2. Agree the folder's contents with the owner, small: the saved app and what the Go server needs to run it.
   Open point: Go now runs the converter's formula and data output. Decide what stays, and make it much smaller.
3. Go answers those requests the same way as TS. Compare both answers on the same real requests.
4. The normal Publish writes the folder. Behind an owner switch per app, off by default.
5. TS refuses app requests for a switched app, and a CI check fails when app code calls TS for them.
6. Try one test app with the owner. Then remove PublishGO, Flutter and the UI converter.

## Working with the owner
Very short answers in plain words. Say done, not done, not checked. Never claim a match that was not seen.
