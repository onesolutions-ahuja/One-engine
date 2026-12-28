# GO Publish runtime (Agent 2)

Shared Go server for every tenant. It serves each published TS app
(`web/` of its version folder) and answers that app's calls under
`/api/go/ui` (`engine/webui.go`) exactly as the main server does;
`apps/server/test/publishGoParity.test.ts` holds the two together.
The older phone shell uses the rest of the HTTP API.

## Layout

- `engine/api.go` — approved interface contract for generated code.
- `engine/package.go` — tenant package loader, atomic republish.
- `engine/session.go` — platform login, app sign-in, domain binding,
  app switcher. No own user store.
- `engine/permissions.go` — deny-by-default RBAC through the
  platform SQL functions; PIN verify with the runtime lockout
  (5 wrong tries, 15 minutes).
- `engine/data.go`, `engine/pgdata.go` — shared-query data resolver,
  page preload, prepared statements, record-access predicate.
- `engine/records.go` — record CRUD and transactions.
- `engine/credentials.go` — named credentials resolved by name,
  secret injected server-side only, SSRF guards.
- `engine/expr.go`, `engine/steps.go` — formula and action execution.
- `engine/flows.go` — action transaction, callout re-run, confirm /
  location pause, double-tap idempotency.
- `engine/http.go` — Flutter shell API.
- `cmd/go-runtime` — server binary.

## Run

```
GO_PUBLISH_ROOT=/path/to/published DATABASE_URL=postgres://... \
  go run ./cmd/go-runtime
```

Packages live in `tenants/<tenantId>/apps/<appId>/versions/<n>/`.
Without `DATABASE_URL` the server runs in memory mode (tests and the
sample package only; never real tenants).

## A till's own server

The same program runs on a till, over the till's own small Postgres (`engine/till.go`; the platform's
side is `engine/tillsync.go`). `TILL_PLATFORM` is the platform's address and `TILL_TOKEN` the key it
gave the till (`POST /api/go/till-sync/enroll {tillId}`, only for who manages security). The till
copies the schema, the setup and every record, then answers everything itself, and every few seconds
sends what was saved and takes what changed. Its database user must be a superuser of that database.

- One save on the till (a sale, its lines, its payment) is one group: the platform keeps all or none
  of it, once, also when an answer was lost.
- Only changed fields are sent. When somebody else changed the same record meanwhile, a number moves
  by as much as it moved on the till; any other value is the till's.
- A save the platform refuses stays on the till (`till_push.error`) and holds nothing else up.
- The till already ran the record's flows and rules; the platform does not start them again.
- Never sent to a till: passwords, sign-in tokens, provider keys, two-step secrets, sign-in addresses.
- `GET /api/go/till-sync/status` on the till: online, blocked, waiting, attention, lastSync, newVersions.
- Changes reach the till at once: it waits on `wait` (the platform answers when something changed).
- Named Devices: Block / Unblock (`POST /api/go/till-sync/block`), and a one-time link to set a till
  up (`install-link`; `GET /api/go/till/<code>` is the installer from `engine/till/install.sh`).
- The one till file: `till-deb/build.sh` makes `quidtill.deb` (also built by the "Till app file"
  check). Installed, the till has no key: it shows a 4-character code (10 minutes, `till-pair/start`
  and `poll` with its own secret); Named Devices > Link till app types it (`till-sync/pair`). The key
  is kept in `TILL_TOKEN_FILE`.
- The same for Windows: `till-windows/build.sh` makes `Quidtill-Setup.exe` (the "windows" job of the same
  check, which also installs it on a real Windows and tries it). `cmd/quidtill-windows` is there what systemd,
  sudo and the `quidtill` command are on Linux: a service that keeps the till's own PostgreSQL and server
  running, does Device settings and lets help in. Logs: `C:\ProgramData\Quidtill\logs`.
- Updates (`engine/tillupdate.go`): a newly published version is downloaded at once and used at the
  time set in App Studio > Updates (`md_app_update_settings`); off keeps the version it has. The
  till's program is updated the same way when the platform runs the same kind of computer.
- The main server's calls (`/api/...` other than `/api/go/`) go on to the platform; good GET answers
  are kept for no internet (`engine/tillproxy.go`). A platform sign-in is copied the first time it is
  used, and renewed by the till with no internet until the app's sign-in expiry.

Test: `apps/server/test/tillSync.test.ts` (Go and a throwaway Postgres; the user a superuser).

## HTTP API

- `GET /api/go/host` — platform / tenant / app domain binding.
- `POST /api/go/auth/app/session` — app sign-in from platform login.
- `POST /api/go/auth/app/refresh`, `POST /api/go/auth/refresh`
- `POST /api/go/auth/sign-out`
- `GET /api/go/apps` — app switcher.
- `GET /api/go/apps/{app}/manifest` — shell start-up answer: app
  name/api/version, home page, pages+variants, session locale/
  timeZone/currency, translations for that locale,
  permissionsFingerprint (offline cache clears when it changes),
  assets with urls/checksums. Session + App read, no tenant id.
- `GET /api/go/apps/{app}/layout` — ui.json, ETag by version.
- `GET /api/go/apps/{app}/translations` — exact-locale labels.
- `POST /api/go/apps/{app}/pages/{page}/data` — preload plan data
  (+ permissionsFingerprint).
- `POST /api/go/apps/{app}/data/query` — one on-demand shared query
  {queryId, values}. Table server-sort: add
  `sort:[{field,descending}]` (or direction asc/desc) to override
  the shared query sort, plus limit/offset paging; the field must
  be a schema field of the object (or a dotted lookup path the
  query reads) and readable, else a clear error.
- Reports (copy main): `GET /api/go/apps/{app}/reports`
  {reports,folders,canManage,canCreate,canBuild},
  `GET .../reports/{name}` {report,inputs,canEdit} (hidden =
  404 like missing), `POST .../reports/{name}/run`
  {inputs,timeZone} -> {result} main ReportResult shape
  (columns/rows/totals/total/cut/range, 500 rows, table/summary/
  pivot), `POST .../reports/{name}/export`
  {inputs,timeZone,format csv|xlsx} -> {fileName,contentType,
  base64,rows,total,cut} (100k rows), `GET
  /api/go/apps/{app}/report-folders` {folders}. Report builder
  write routes copy main payloads/errors: `PUT
  .../reports/{name}` save {definition, expectedVersion?, folder?}
  -> {report,inputs,canEdit} (new: CreateReports/manager; existing:
  edit access; definition validated by a limit-1 run at save),
  `DELETE .../reports/{name}` {deleted}, `PUT
  .../reports/{name}/folder` {folder}, `GET|PUT
  .../reports/{name}/access` {visibility,ownerId,ownerName,shares}
  (shares: user/role/permission_set, read/edit, principals must
  exist), `PUT .../reports/{name}/owner` {ownerId} (owner or
  managers), `POST .../report-folders` {name} (creators), `DELETE
  .../report-folders/{folder}` (managers; reports unfiled), `GET
  .../report-principals` {users,roles,permissionSets}, `POST
  .../report-preview` {name?,report,inputs,timeZone} -> {result},
  `GET .../report-catalog` {objects} (readable Objects/fields +
  CreatedDate/LastModifiedDate); principals/preview/catalog need a
  builder (creator or edits any report). Access copies main: App
  read first, owner/manager (App manage or ManageReports) edit,
  CreateReports creator, app/private visibility, user/role/
  permission-set shares; every run reads records as the signed-in
  person.
- `POST /api/go/apps/{app}/actions` — run one binding action.
- `GET /api/go/apps/{app}/assets/{path...}`
- `POST /api/go/apps/{app}/sync` — `{actions:[…]}`: the actions a
  device queued offline, in order, up to 200, each with its own
  `requestId` (safe to send again). Answers one outcome per action.

## Dependencies

- `github.com/jackc/pgx/v5` — Postgres driver (prepared statements,
  pool, savepoints).
- `golang.org/x/crypto` — scrypt, to verify PIN hashes exactly as
  the platform stores them.

## Main-runtime action behaviour

Truth is the main runtime. INFOSCREEN/CONFIRMSCREEN are effects
after the save commits (Style/Size carried); the client re-runs the
same binding with event `ok`/`yes`/`no` and only the branch body
plus the steps after the screen run, in their own transaction.
FLOW is an effect and the action carries on. Immediate CREATEPDF
pauses with `NeedsCreatePDF` (answer under `createPdf`: a file id
string or `{FileId}`); the browser renders and uploads. WAIT stops
the action and returns `ActionResult.Wait{Seconds, ResumeStep}`
(delay clamped 1 second to 365 days); after commit the engine
creates a durable job in `go_publish_scheduled_actions` (Postgres,
polled every second, SKIP LOCKED) or an in-memory timer (memory
mode). Generated code returns its own ResumeStep (for example
`step-12`) and is resumed through `ExecuteAction` with
`ActionInputs.Continuation = ResumeStep`; the interpreter returns
`wait:<uuid>` and stores the remaining steps in the job payload.
FLOW and CREATEPDF after WAIT run server-side. A WAIT inside a loop
resumes after the loop step; remaining loop iterations do not run.

SIGNIN copies `/api/me/staff-signin`: staff PIN keeps the token and
marks the family staff; user PIN/password issues a new session.
`ActionResult` has no token field, so `SignInPerson` parks tokens on
the core keyed by the actor and the HTTP actions handler surfaces
them once beside the result as `access_token`, `refresh_token`,
`expires_in` and `staff`. GUESTLINK copies `GuestAccessService`
(Security manage, guest user per record, live links revoked) and
needs Postgres; memory mode answers unavailable. The VERIFYPIN gate
(`VerifyPersonPIN`) is owner-approved, not main behaviour: any
enabled user holding the role or custom permission whose PIN
matches, same 5-wrong/15-minute lockout per candidate.

## Steps 2-6

- Shared-query reuse: one request (page data or one action) carries
  a cache; a q<n> executed once is reused by GETRECORD/FOREACH/
  TABLE/aggregate reads with the same sharedQueryId and evaluated
  filter. Any record write invalidates it.
- Index hints: at load in Postgres mode, data.json indexHints
  become `go_idx_<hash>` indexes on the native table
  (tenant_id + column, or tenant_id + extras text). Failures are
  load warnings (`Server.LoadWarnings`), never block serving.
- Named credentials: functions.json namedCredentials are checked by
  name at load (exists + enabled, secret columns never read); a
  missing one fails that version and the last good keeps serving.
- Translations: `GET /api/go/apps/{app}/translations` resolves
  ui.json translations for the session locale copying main
  exactly: exact locale only, case-sensitive, no fallback.
  Layout stays raw ui.json.
- Guest/pairing/screen endpoints mirror main payloads under
  `/api/go`: `POST /api/go/auth/guest/open` {token} (410 gone /
  423 access off, `md_guest_refresh` cookie), `POST
  /api/go/auth/screen/start|poll|resume`, and signed-in
  `POST /api/go/screens/approve|list|rename|revoke` (approve also
  takes guestRecordId for PAIRGUEST). Screen mirror (main
  `/api/screens/...`, all signed-in, no rate limit in main):
  `POST /api/go/screens/session` {deviceKey,sessionId} reports the
  sale a device is on, `POST /api/go/screens/current-session`
  {mirrorKey} polls it back with page tabs/values/runs (main
  client polls every 2s, no long-poll; invalid mirrorKey answers
  empty), `POST /api/go/screens/tab` {deviceKey,page,multiPage,tab},
  `POST /api/go/screens/value`
  {deviceKey,page,component,property,value} (200-value cap),
  `POST /api/go/screens/run` {deviceKey,page,sub} — tab/value/run
  answer {screens: n} showing that page — and
  `POST /api/go/screens/corner` {screenKey,mirrorKey} (paired
  screen only, 403 otherwise; HMAC code changes every minute).
  Mirror state is one `md_screen_devices` row per tenant+device
  (memory map in memory mode). Refresh token is also in
  JSON for non-browser shells. Memory mode keeps pairings and
  guest links in core maps; GUESTLINK creation stays Postgres.
- Security: rate limiters copy main and are wired (guest open
  30/min/IP, screen start 30/min/IP, both 429 counting successes
  and blocked; pairing approve 10/min tenant+user, 400); main has
  no general API/action or login-IP limit, so none was invented.
  Every md_ SQL statement is tenant-scoped or allowlisted with a
  reason (`tenant_scope_test.go`); cross-tenant isolation tested.

## Known gaps (reported, not hidden)

- Flow bodies run from functions.json (`engine/flowrun.go`):
  graph walk, fault connectors, Wait durable resume, scheduled
  jobs with catch-up windows and dedup. Business Context,
  Available Slots, Publish Platform Event, Orchestration Stage
  and Roll Back Records run via the approved flow services
  (`engine/flowservices.go`). Platform-event subscribers are
  queued async like main (`engine/platformevents.go`): publish
  persists a pending message, the poller creates deliveries +
  one-attempt jobs, re-authorizes and runs each subscriber in its
  own transaction (memory: queued, drained by the poller or
  `drainPlatformEvents` in tests). Available Slots enforces the
  business-calendar guard (holidays/weekly hours, opt-in via
  `businessCalendarGuard` as in main); Orchestration approvers
  resolve from approval processes (`md_system_definitions`
  kind='approval-processes', approverUserIds; main has no steps/
  criteria/role approvers). Screen
  interviews and Custom Notification / Create Task / Post to
  Chatter / Quick Actions / Submit for Approval actions return a
  clear unavailable error. Record-Triggered Flows are wired into
  record writes (before/after-save, entry conditions, transition,
  run-after ordering, recursion guard), with rollups, cascade
  delete/restore and field-history/lifecycle audit.
- Record-engine behaviour not yet ported: autonumber,
  encrypted-field masking, recycle-bin purge. Restore is internal
  only (no api.go surface yet).
- Connector callout registry copies main runActionCallout
  (md_system_definitions connector-providers, Card/QR resolution,
  before-chains, friendly outputs, Paid/Failed/Pending). OAuth
  authorization-code credentials return a clear unavailable error.
- CREATEPDF after WAIT/background renders server-side from the
  published Print Template page in the package (merge fields,
  @ThisTenant.Company values, tables, PNG/JPEG images), main's
  vector PDF fallback (Helvetica, no Chromium), stored in
  md_tenant_media_assets as asset:<uuid>; immediate CREATEPDF is
  the browser device step as in main. WebP template images and
  non-Latin-1 text follow main's vector limits.
