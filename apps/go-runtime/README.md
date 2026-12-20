# GO Publish runtime (Agent 2)

Shared Go server for every tenant. Generated code calls the
interfaces in `engine/api.go`; the Flutter shell uses the HTTP API.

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

## HTTP API

- `GET /api/go/host` — platform / tenant / app domain binding.
- `POST /api/go/auth/app/session` — app sign-in from platform login.
- `POST /api/go/auth/app/refresh`, `POST /api/go/auth/refresh`
- `POST /api/go/auth/sign-out`
- `GET /api/go/apps` — app switcher.
- `GET /api/go/apps/{app}/layout` — ui.json, ETag by version.
- `POST /api/go/apps/{app}/pages/{page}/data` — preload plan data.
- `POST /api/go/apps/{app}/data/query` — one on-demand shared query.
- `POST /api/go/apps/{app}/actions` — run one binding action.
- `GET /api/go/apps/{app}/assets/{path...}`
- `POST /api/go/apps/{app}/sync` — not available yet (owner: later).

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

## Known gaps (reported, not hidden)

- Flow bodies are not in the package yet (Agent 1 task 3);
  `RunFlow` fails clearly until they are.
- Record-engine behaviour not yet ported: field defaults,
  validation rules, before/after-save flows, rollups, autonumber,
  formula fields, encrypted-field masking, delete cascade trees.
- Connector callout registry and OAuth authorization-code
  credentials return a clear unavailable error.
- Offline sync endpoint is a clear unavailable error (owner: later).
