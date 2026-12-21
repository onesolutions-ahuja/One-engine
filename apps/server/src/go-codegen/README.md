# GO Publish codegen (Agent 3)

JSON package -> generated Go + Dart for one tenant app version.
Branch `go-publish/codegen`. Not wired into the existing publish flow
(`publishGo`) yet — proposed wiring at the end.

## Use

```js
import { generate } from './go-codegen/index.mjs';
const files = generate({ manifest, ui, functions, data, permissions });
// Map<relativePath, string>, sorted, byte-identical for the same input
```

Build a tenant folder (generate -> gofmt -> go vet -> go build ->
dart format -> flutter pub get -> dart analyze -> flutter build web,
with per-step timings; a missing tool fails that step clearly):

```
node apps/server/src/go-codegen/build.mjs <packageDir> <outDir> [--skip-go] [--skip-flutter]
```

Input is the converter package in `docs/go-publish/CONTRACT.md`
(Agent 1). Blocked packages, secret values, unknown components/steps/
functions and anything else that cannot be represented exactly throw
`CodegenError` with the page/binding and reason. No placeholders.

## Generated layout (tenant folder)

```
go.mod  main.go            local wiring check only; server loads the package
app/app.go                 Identity() + Register(services)
app/permissions.go         custom permission + object/field names used
app/pages/<page>.go        one file per page variant
app/functions/<fn>.go      one file per action event / sub
app/flows/<flow>.go        one file per flow
formula/formula.go         pure formula helpers, no data access
engine/engine.go           STUB of apps/go-runtime/engine (Agent 2)
web/lib/main.dart          routes per page variant
web/lib/pages/<page>_page.dart
web/lib/shell.dart         page frame + action runner (stub transport)
web/smart_widgets/         STUB of apps/flutter/smart_widgets (Agent 4)
web/web/index.html
```

Go handlers are `engine.ActionFunc`s and call only `engine.Services`:
page load checks `App:<api>` read, then one `Data.QueryMany` for the
whole preload (shared queries run once), aggregates and picklists;
actions use Records/Data/Flows/Credentials/Documents services and
return effects. CONFIRMSCREEN/INFOSCREEN/FLOW are effects after save
(main runtime), branches register as yes/no/ok events on the same
binding key; LOCATION and immediate CREATEPDF pause with
`NeedsInput` and re-run with the answer. Named credentials pass by name only.

Dart pages use one smart widget class per component, saved properties
as named parameters copied exactly (missing stays missing), one
callback per event (`onClick`, ...) into `GeneratedActions.run`.
Data-source bindings pass their saved source; other bindings resolve
on the Go server.

## Supported today

- Steps: ACTIONS, IF, LET, STATE, REPEAT (runtime timing: body, until,
  wait between tries, max clamped 1..200, 55s cap), VALUE, PROPERTY,
  PAGEVALUE, RUNONPAGE,
  NAVIGATE, FILTER, SCREEN, CLOSESCREEN, LOCKSCREEN, INFOSCREEN,
  CONFIRMSCREEN, GETRECORD, CREATERECORD, UPDATERECORD, DELETERECORD,
  FOREACH, WHILE, LOOP, EXITLOOP, EXITSUB, FLOW, EMAIL, WHATSAPP, SMS,
  PRINT, CREATEPDF, DEVICE, CALLOUT, WAIT, LOCATION, PAIRDISPLAY,
  PAIRGUEST, SIGNIN, GUESTLINK. VERIFYPIN gates (expression and
  data.json verifyPin) call VerifyPersonPIN. Top-level WAIT splits
  the action into segments returning ActionResult.Wait
  (WaitRequest{Seconds, ResumeStep}); resume arrives via
  inputs.Continuation. WAIT inside IF/loop fails clearly.
- Pure formula functions (see `expressions.mjs` PURE_FUNCTIONS) via the
  generated `formula` package. Data calls (SUMIFS, TABLE, COLLECTION,
  VERIFYPIN, TENANT, FLOW-as-value, ...) must be lifted into data.json;
  raw ones fail clearly. Aggregates/picklists, TABLE datasets and
  COLLECTION lists from data.json generate as plain Go; nested
  bindings evaluate expressions in Go, register nested actions as
  their own functions, and pass the converted tree in Dart with
  GeneratedFormula.binding references; the shell stores each
  resolved tree from page data (`bindings` map or flat keys) and
  rebuilds only the owning component so label/value slots resolve.
  Components with a visibleFormula/disabledFormula seed
  hidden/disabled until the server result lands (web truth rules;
  FORMULAERROR hides / stays disabled). The generated web session
  uses POST /api/auth/app/session then /api/auth/app/refresh
  (single-flight, 30s expiry window, 401 retry) — never the bare
  platform refresh, which would rotate/revoke a platform tab — and
  every page wraps its child in SmartAssetsScope with the manifest
  assetPaths baked in and the session token as image headers.
- All 32 smart component types as widget classes.

## Proposed changes (waiting, not done)

1. Flows: full definitions in functions.json generate a real Go
   state machine per flow (Start/End/Assignment/Decision/Get/Create/
   Update/Delete Records/Loop/Subflow/Wait/Screen/Custom Error/HTTP
   Callout; other element types fail clearly). Name-only legacy flows
   still delegate to `Flows.RunFlow`. Dart pages pass one stable
   SmartBindingController per component id (`binding: bindingFor(id)`).
2. Engine API additions proposed for Agent 2 (exact Go below);
   until they land, SIGNIN, GUESTLINK, VERIFYPIN gates and screen
   style/size fail generation with a clear reason (SCREEN Tab already
   exists in api.go and codegen emits it). Approved by Vishal
   2026-12-20; codegen regenerates against the new api.go once Agent 2's
   merged proposal is approved. Also still
   failing: increment/decrement sibling formulas, query
   `expressionFields`, secondary-object queries.
3. Dropped properties: `widget-catalog.json` is extracted from
   Agent 4's `*.props.g.dart` plus hand-written widget parameters.
   A saved property the widget does not accept is classified in
   `dropped-classification.json` (Agent 4 audit, 2026-12-20):
   host-handled (layout nesting, data.json query filter/object/
   columns/sort, visible/disabled binding state, page code) or
   runtime-ignored (dead in the web runtime, drops silently), and
   listed in generated `web/PARITY.md`. Any other dropped key is
   "needs widget" and blocks generation by default
   (`blockOnNeedsWidget: false` opts out, tests only). Children
   only on smart_container / pages only on smart_multipage.
4. Agent 1 sample uses property names that are not saved properties
   (`gap`, `fontSize`, `textColor`, `label`, `accentColor`, `size`,
   `disabled`, `text`); against the real smart_widgets those named
   parameters will not compile. Sample in `sample.mjs` uses real names.
5. Wiring into publish: after `convertApp` returns an ok package,
   `generate(packages)` -> write into the tenant version folder beside
   the JSON -> `buildApp` checks -> only then mark the version
   loadable. Keep last-10 pruning as today. No change to `publishGo`
   until Vishal approves this wiring.
6. Replace stubs: `engine/` with a `go.mod` require/replace on
   `github.com/onesolutions-ahuja/One-engine/apps/go-runtime`, and
   `web/smart_widgets` with a path dependency on
   `apps/flutter/smart_widgets`, once those land on main.

## Tests

```
node --test apps/server/test/go-codegen.test.mjs
```

Golden files for the sample package live in `__golden__/sample/`
(regenerate by writing `generate(samplePackage())` there). The Go
compile test runs when a Go toolchain is on PATH and skips otherwise.

## Proposed api.go additions for Agent 2

```go
// Effect already has Tab (SCREEN MultiPage tab key; codegen emits it).
// Add screen presentation fields (info/confirm style+size copied
// exactly from the saved formula):
type Effect struct {
    // ... existing fields, including Tab ...
    Style string // INFOSCREEN/CONFIRMSCREEN style, "" = runtime default
    Size  string // INFOSCREEN/CONFIRMSCREEN size, "" = runtime default
}

// SIGNIN(UserId, PinOrPassword, [Page]): staff sign-in on this device.
// Server verifies against the platform user store (PIN attempt limit /
// lockout copied from the runtime), returns the new session; the
// generated handler returns EffectNavigate to Page when given.
type SessionService interface {
    // ... existing methods ...
    SignInPerson(ctx context.Context, session Session, userID string, pinOrPassword string) (Session, TokenPair, error)
}

// GUESTLINK(App, RecordId, AS(x)): the record's guest link for that
// app (App Manager > Guest access), created/resolved server-side.
type GuestService interface {
    GuestLink(ctx context.Context, session Session, appAPIName string, recordID string) (string, error)
}
// Services gains: Guests GuestService

// VERIFYPIN gates: expression VERIFYPIN(pin, roleOrPermission) and
// data.json verifyPin entries. Bool only, never the PIN/hash; attempt
// limit/lockout copied from the runtime PIN code. (VerifyPIN already
// exists on Permissions for a named permission; this adds the
// role/person form the formula uses.)
type PermissionService interface {
    // ... existing methods ...
    VerifyPersonPIN(ctx context.Context, session Session, pin string, roleOrPermission string) (bool, error)
}
```

## Proposal: shared formula helpers

Move the generated `formula/formula.go` helpers into
`apps/go-runtime` (e.g. `apps/go-runtime/formula`) so every tenant
does not carry its own copy. Generated handlers then import
`github.com/onesolutions-ahuja/One-engine/apps/go-runtime/formula`
instead of the tenant-local `formula` package, and codegen stops
emitting `formula/formula.go`. Proposal only — not done.

## Proposal for Agent 2: shared formula helpers + flow services

Move the generated `formula` package into `apps/go-runtime/formula`
(one copy for every tenant; generated code imports
`github.com/onesolutions-ahuja/One-engine/apps/go-runtime/formula`
instead of `gopublish/<tenant>/<app>/formula`). Pure functions only:
no data, no permissions, no secrets. Codegen then emits no
`formula/formula.go`. Exact change: copy `formulaDart`-equivalent
`FORMULA_GO` from `stubs.mjs` to `apps/go-runtime/formula/formula.go`
(package `formula`, same exported names), add its tests there.

Flow element services generated code now calls (stubbed in-folder,
deny by default) — exact api.go additions proposed:

```go
// FlowService gains:
BusinessContext(ctx context.Context, session Session, action string, contextAPI string, recordID string) (string, error)
AvailableSlots(ctx context.Context, session Session, config map[string]Value, inputs map[string]Value) ([]Record, error)
PublishEvent(ctx context.Context, session Session, eventAPI string, values map[string]Value) error
OrchestrationStage(ctx context.Context, session Session, stage string, values map[string]Value) (string, error)

// TransactionService gains:
Rollback(ctx context.Context, session Session) error
```

Copy main runtime semantics: Business Context actor-only selections
(md_user_context_selections), Available Slots availability guard,
Publish Platform Event, Orchestration Stage approval waiting,
Roll Back Records to flow-start savepoint.
