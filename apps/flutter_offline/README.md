# flutter_offline

GO Publish offline package. Separate Dart package; the Flutter shell
(`apps/flutter/**`, Agent 4) depends on it, this package never edits it.

## Server truth (Agent 2, `apps/go-runtime/engine/http.go`)

- `POST /api/go/apps/{app}/pages/{page}/data` `{values}` → page data
- `POST /api/go/apps/{app}/data/query` `{queryId, values}` → query result
- `POST /api/go/apps/{app}/actions`
  `{bindingKey, event, values, answers, requestId}` → action result
- `POST /api/go/apps/{app}/sync` `{actions:[…]}` runs a whole queue in
  one request. This package still replays one by one through the
  actions endpoint, in queue order, with a stable `requestId` per
  queued action (server request-id handling makes retry safe).
- Errors: `{error:{code,message,field}}` — conflict / validation /
  permission-denied are permanent; network / 5xx / session expiry are
  transient (stop, keep order, retry after refresh/reconnect).

## Design

- SQLite file owned by the shell; tables: `cache`, `queue`, `failed`,
  `meta`. Only server-returned data is cached, so the cache holds
  exactly what the signed-in user is permitted to see.
- Session token never stored here; shell injects `OfflineTransport`
  (adds auth, refreshes on session expiry).
- Encryption: shell keeps the key in platform secure storage and
  injects `OfflineConfig.encryptionKey`; database opens with
  `PRAGMA key` (SQLCipher). Shell ships SQLCipher via
  `sqlcipher_flutter_libs` and points the sqlite3 loader at it
  (`open.overrideFor`). No key = plain SQLite (desktop/dev/tests).
- Cache clears when the published app version changes or the user's
  permissions fingerprint changes — detected from fetched bodies
  (`version` / `permissionsVersion` / `permissionsHash`) or the shell
  calling `noteServerState(...)`. Queue is kept; replay validates
  server-side. Note: Agent 2's API sends `version` today but no
  permissions fingerprint yet — shell can pass one when it exists.
- Public API: `lib/flutter_offline.dart` — cache read/fetch (page
  data, shared queries, ui.json layout via `fetchAndCacheLayout()` /
  `readCachedLayout()`, 304 keeps cached), enqueue, `syncNow()`,
  status + stream, failed list, `clearAll()`. Layout version change
  clears the whole cache like page data.

## Dependencies

- `sqlite3` (FFI) — the SQLite engine; shell adds
  `sqlite3_flutter_libs` on mobile. No other runtime dependency.
- `test` (dev only).
