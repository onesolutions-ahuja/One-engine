# GO Publish — JSON contract (as produced today)

Owner: Agent 1 (converter). Producer: `convertApp()` in
`apps/server/src/go-converter/converter.mjs` (data: `data/convert.mjs` +
`data/optimise.mjs`, permissions: `permissions/convert.mjs`, functions:
`formula/bindings.mjs` + `formula/convert.mjs` + `formula/vb.mjs`).

This document describes the exact shape emitted **today** (2026-12-20,
branch `go-publish/converter`, from `main` ec0de65). It does not describe
planned changes; known gaps are listed at the end so other agents do not
depend on behaviour that is about to change. Every contract change must
update this file and regenerate `sample/` in the same commit.

Sample package: `sample/{ui,functions,data,permissions,manifest}.json`,
generated from the converter test fixtures by `sample/generate.mjs`
(`node docs/go-publish/sample/generate.mjs`). A test
(`apps/server/test/go-converter-contract.test.mjs`) fails if the committed
sample no longer matches what the converter emits.

## Package rules (all files)

- One publish = one version folder (folder mode) or one in-memory
  `result.packages` object (memory mode, stored in SQL by PublishGO).
  Files: `ui.json`, `functions.json`, `data.json`, `permissions.json`,
  `manifest.json`, plus `assets/<uuid>.<ext>` files when assets are
  supplied, plus `conversion-report.json` (folder mode only; diagnostics,
  **not** part of this contract — do not build on it).
- `ui.json`, `functions.json`, `data.json`, `permissions.json` each carry
  `schemaVersion: 1`, a `kind` string, `tenantId`, `appId`, `version`
  (integer ≥ 1). `manifest.json` has no `schemaVersion`/`kind`.
- Blocked publish (`status: "blocked"`): **no loadable package**.
  Folder mode writes only `manifest.json` + `conversion-report.json` and
  deletes any stale `ui/functions/data/permissions.json` + `assets/`.
  Memory mode returns `packages.ui/data/functions/permissions = null`,
  `packages.assets = []`, with manifest + report explaining why.
  Blockers: unknown component, unknown property, unconvertible
  formula/VB, unknown object/field (data), unknown app-used object
  (permissions). Warnings never block.
- No secrets in any file: PIN hashes, credentials and `.env` values are
  never packaged. Named credentials are referenced by name only (e.g.
  `EMAIL` step `object`).
- `asset:<uuid>` references in ui/functions are rewritten to the package
  path `assets/<uuid>.<ext>` when the asset bytes were supplied; the
  manifest keeps the id → path mapping. A referenced asset with no bytes
  keeps its `asset:<uuid>` reference and adds a warning (today it does
  **not** block).
- Notation below: `key?` = key may be absent. Absent is meaningful —
  see the defaults rules under Component properties.

## ui.json — `kind: "go-publish-ui-package"`

| Key | Type | Notes |
|---|---|---|
| `schemaVersion` | `1` | |
| `kind` | `"go-publish-ui-package"` | |
| `tenantId`, `appId` | string | |
| `version` | integer | |
| `tenantIdSource`, `appIdSource` | string | provenance, see below |
| `homePageApiName` | string | resolved home page |
| `homePages` | object \| null | as saved (e.g. `{desktop, custom}`), null in sample-format input |
| `app` | object \| null | `{apiName, label, homePages, signIn, settings, navigation?, utilities?, routeAliases?}` when the input carries app metadata. `navigation` = `[{entryType, apiName, sortOrder}]`, `utilities` = `[{name, sortOrder}]`, `routeAliases` = `[{slug, kind, targetApi, status?, version?}]` (lifted from `settings`, which also keeps them). Values copied as saved, may be null individually |
| `pages` | Page[] | one entry per page **variant** |
| `translations?` | `{apiName, language, label, value}[]` | tenant custom labels (`md_custom_labels`) sorted by apiName+language; absent when none supplied |

`tenantIdSource` today is one of: `"input"`, `"option"`,
`"env GO_CONVERTER_TENANT_ID"`, or the placeholder string starting
`"PLACEHOLDER local test only"` (tenantId `"local-test-tenant"`, local
export conversion only). **Real publish blocks on a missing or
placeholder tenantId** (bundle mode sets `requireTenantId`; conversion
throws `real publish blocked: tenantId is missing…`, no package is
produced). `appIdSource`: `"input"`, `"option"`, or
`"export app.apiName (export has no appId)"`.

### Page

| Key | Type | Notes |
|---|---|---|
| `apiName` | string | |
| `variant` | string \| null | e.g. `"Desktop"`, `"Phone"`; null when no variant |
| `variantKey` | string | `"<apiName>.<variant>"`, or `"<apiName>"` when variant null. This is the key prefix used in functions/data |
| `label?`, `pageType?` | string | only when saved |
| `standalonePresentation?` | true | only when standalone (page flag or any component flag, runtime derivation) |
| `presentationLayout?` | string | layout variant from the standalone component, when saved |
| `layout` | object | always present, may be `{}`. Keys only when saved: `mode` (renamed from `layoutMode`), `template`, `canvasWidth`, `canvasHeight`, `canvasFillColor`, `devices` |
| `meta` | object | the whole saved page object minus `components`, copied as-is (includes `apiName`, `variant`, `variantKey`, layout fields under their saved names, and any extra saved page keys). Duplicates the fields above — treat `meta` as passthrough, not a stable API |
| `componentCount` | integer | flat component count before nesting |
| `components` | Component[] | roots only; nesting via `children` |

### Component

| Key | Type | Notes |
|---|---|---|
| `id` | string | saved id; duplicate/missing ids are renamed `"<id>#2"` etc. with a warning |
| `type` | string | `Custom:` prefix stripped |
| `sourceType?` | string | original type, only when it differed (i.e. had `Custom:`) |
| `widget` | string | Flutter widget name from the catalog (e.g. `smart_button` → `"ElevatedButton"`, `smart_container` → `"Container"`) |
| `label?` | any | only when saved (`!== undefined`) |
| `name?`, `region?`, `position?` | any | only when truthy as saved; `position` is the saved object (typically `{x, y, width, height}`) |
| `visible?` | any | only when saved |
| `meta?` | object | any saved top-level keys outside the known set, copied as-is |
| `parentId?` | string | only when the saved parent exists **and** is a layout container (runtime rule). Roots have no `parentId` |
| `orphanParentId?` | string | saved parent was missing/non-container/cyclic: component is a root, original parent recorded here, warning in report |
| `properties` | object | always present, may be `{}`. Saved values plus filled runtime defaults. See below |
| `defaultedProperties?` | string[] | sorted keys in `properties` filled from runtime defaults (not saved); absent when none were filled. Every other `properties` key was saved |
| `builder?` | object | builder-only saved properties, moved here; absent when none |
| `events?` | object | absent when none. `{<eventName>: {kind: "binding", source, converted}}` — `source` as saved, `converted` is the converted handler (an action-flow event object, see functions.json). In an `ok` package `converted` is always present |
| `children` | Component[] | always present, may be `[]` |

### Component properties

Each saved property is classified exactly one way:

- **Plain UI/layout property** → copied **exactly as saved** (any JSON
  value). Numbered families (dock items, custom buttons, …) pass through
  as saved keys at any count.
- **Binding property** (formula / data source / action) → replaced by a
  wrapper: `{kind: "binding", source: <exact saved value>, phase: "data",
  functionsKey: "<variantKey>/<componentId>/<property>"}`. The converted
  form lives in functions.json under `functionsKey`.
  `answer` says where the server's answer goes: `plain` (not a formula),
  `row` (answered on every row), `text` / `value` (what the component shows
  or holds) or `setting` (that setting itself). functions.json carries the
  same as `scope` on the binding.
- Page data and `changedData` keys: `page/component` = its rows (per-row
  answers in each record's `__props`), `page/component/property` = one
  setting, `.../@text`, `.../@value`, `.../@field` (rights on the linked
  field). A formula that fails answers `FORMULAERROR`.
- Queries: `autoRecordScope: true` = only the current sale's rows,
  `context` = only the person's chosen context record.
- **Builder-only property** → moved to `builder`, not in `properties`.
- **Unknown property** → blocks publish; never appears in an ok package.

**Unset UI properties are filled with runtime defaults** (owner reversal
2026-12-20). For each component kind with a runtime saved-property plan,
every plan property that was not saved with a typed value (absent, null
or `""`) and classifies as plain UI/layout is filled with exactly
`smartDefault(kind, key, ctx)` from
`apps/web/src/component-libraries/smart/shared/SmartResolvedProperties.mjs`
(imported read-only), computed per component: ctx carries the component's
saved properties plus defaults filled so far (two settling passes, like
the builder's `resolveSmartValues`) and its position, so
context-dependent defaults (following another property, grid card size,
image width, …) match the runtime for that component. Filled keys are
listed in `defaultedProperties`; saved typed values are never overwritten
and never listed, even when equal to the default. Numbered families at
any saved count get family defaults too (saved `customButton5Label` →
`customButton5Fill` etc. filled). Exceptions:

- **Unset binding/data properties stay absent** (`objectApiName`,
  `*Source`, `*Field`, …): absent already means "no source"; filling
  would invent empty bindings.
- **`width`/`height` fill only from a real position** (saved position,
  else saved width/height). With no position there is no runtime size
  to copy, so they stay absent.
- **Kinds with no saved-property plan get no filled defaults**:
  `smart_report_builder` (known component, widget `ReportBuilder`, its
  saved properties convert normally) and the standard layout types
  (`Container`, `Row`, …).
- **Renderer-true five**: these booleans render as **true** when missing
  (`p.x !== false` in the renderer) while `smartDefault()` returns
  false. The converter fills **true** (renderer behaviour is truth;
  web files unchanged):
  `smart_multipage.multiPageTabBar`,
  `smart_scanner.scannerContinuous`,
  `smart_calendar.calendarShowDateStrip`,
  `smart_calendar.calendarShowHeader`,
  `smart_calendar.calendarShowEvents`.
- **Button headerBold is three-state** (renderer truth): saved `true`
  renders 700, saved `false` renders 400, unset renders **600** (CSS
  `.smart-button` weight; renderer leaves `fontWeight` undefined).
  Unset therefore fills `headerBold: null`, marked in
  `defaultedProperties` — consumers must render null as 600, never 400.
- **Button extras missing from the manifest plan** fill renderer
  defaults: `iconPlacement: ""`, `underlineColor: ""` (no underline
  bar), `underlineWidth: 3` (bar thickness when a colour is set).
  Saved values copy exactly. Gradient companions (`<fillKey>Gradient`,
  e.g. `backgroundColorGradient: "180:#111111:#222222"`) copy exactly
  when saved; absent means solid fill.
- **Presentation/layout keys** carry on any component type:
  `standalonePresentation`, `presentationLayout`, `fillRegion`,
  `templatePlacement: {x, y, rotation}`. Page level also lifts
  `standalonePresentation: true` + `presentationLayout` when the page
  flag or any component flag is set (runtime derivation).
- If the runtime defaults module cannot be found beside the converter,
  publish **blocks** (`runtime-defaults-unavailable`) instead of
  shipping guessed defaults.

## functions.json — `kind: "go-publish-functions-package"`

| Key | Type | Notes |
|---|---|---|
| `schemaVersion`, `kind`, `tenantId`, `appId`, `version` | as above | |
| `commands` | `{<COMMAND>: count}` | formula/action command usage counts |
| `references` | `{<scope>: count}` | `@reference` usage counts by scope |
| `bindings` | `{<key>: Binding}` | key = `"<variantKey>/<componentId>/<property>"`, or `"<variantKey>/<componentId>/event:<eventName>"` for component events |
| `codeModules` | string[] | module names; module subs are inlined into converted bindings that call them |
| `flows` | FlowDefinition[] | full server flow definitions, see below |
| `componentDefinitions` | any[] | passed through as supplied |
| `componentLibrary` | any[] | tenant component library rows as supplied (`{apiName, version, properties}` from the bundle) |
| `scheduledJobs` | ScheduledJob[] | Schedule-Triggered Flows, see below |
| `namedCredentials` | `{name, usedBy: string[]}[]` | every credential the app references, **by name only** (EMAIL/WHATSAPP/SMS step argument; flow `namedCredentialId` resolved to name). Secrets are never read or packaged; the Go server resolves the name. A missing (or disabled) credential is a publish **warning**, not a blocker, same as the current publish; the action using it fails at call time, like the runtime. CALLOUT's credential is bound server-side per connector app and is not named in the app |

`ScheduledJob` = `{flowApiName, object, startDate, startTime, timeZone,
frequency: "Once"|"Daily"|"Weekly"|"Monthly"}` from the scheduled
flow's Start element config (runtime `ScheduledFlowRuntime`); the full
flow definition also rides in `flows`. An invalid schedule blocks
publish (`flow-blocked`), like the runtime dispatcher throwing.

### FlowDefinition

`{apiName, label?, flowType?, version?, active?, elements, connectors,
resources, startConfig, triggerSubscriptions}` — the builder document
the runtime executes. `elements` = `[{id, type, label?, config}]`, each
config exactly as saved: the runtime reads a step's setting as typed and
looks up `{!Name}` and `@Name` as it runs. A `Screen` (form) keeps every
key it was drawn with, because the page gets it back.
Element `type` is one of the runtime's known set (`Start`, `Assignment`,
`Decision`, `Get Records`, `Create Records`, `Update Records`,
`Delete Records`, `Loop`, `Subflow`, `Wait`, `Screen`, … full list in
`flows.mjs`). A flow with an unknown element type, an unconvertible
formula, or a save step with a check only the main server has (double
bookings, staff hours, payments, quotation and invoice line totals) keeps
only its name: the main server runs it and the publish report names it.
`connectors` = `[{id, from, to, kind, label?}]` as saved. In `resources`
the value of a `Formula` is converted; everything else, and
`startConfig`, is as saved. `appApiName?` = the app the flow belongs to.
A flow brings the flows its `Subflow` steps run. `triggerSubscriptions` =
`[{flowType, triggerKey, appApiName}]` as read from SQL. A flow supplied
name-only (old export shape, no builder document) stays `{apiName}`
with a manifest warning — nothing invented.

### Binding kinds (`bindings[key].kind`)

| Kind | Shape | Meaning |
|---|---|---|
| `expression` | `{kind, expression: Expr, blank?: true}` | value formula; `blank` when source was `""`/`"="` (expression is literal null) |
| `action` | `{kind, steps: Step[]}` | action formula / assignment |
| `action-flows` | `{kind, events: {<event>: Flow}}` | `actionFlows` property or one component event |
| `general-code` | `{kind, subs: {<Name>: Sub}}` | VB general code |
| `data-value` | `{kind, value: any}` | plain saved value (object name, field name, scalar…) |
| `data-reference` | `{kind, reference: Ref}` | bare `@Object.Field` / `$state.x` style value |
| `nested` | `{kind, value: any, converted: any}` | container property: exact saved `value` plus recursively converted `converted` (nested formulas/actions/refs converted at any depth, plain scalars copied) |

`Flow` = `{actionType?, ...saved sibling keys converted, steps?: Step[],
codePresent?: true, codeConverted?: true, blankFormula?: true,
incrementFormula?: Binding, decrementFormula?: Binding}`.
The saved `formula` is authoritative when present (`codePresent` marks
that VB `code` also existed and was not converted); VB `code` converts
only when no formula (`codeConverted`).

`Sub` = `{kind: "sub"|"function", visibility: "public"|"private",
params: string[], steps: Step[], blocked?: string}`. A never-called sub
that cannot convert carries `blocked` with empty steps instead of
blocking publish.

### Expr (expression tree)

- `{kind: "literal", value: any}`
- `{kind: "reference", scope, path: string[], raw: string}` — `raw` is
  the reference without `@`; scope is one of `object`, `variable`,
  `ThisPage`, `ThisTenant`, `Pages`, `Reports`, `event`, `state`,
  `session`, `navigate`, `filter`
- `{kind: "unary", operator: string, value: Expr}`
- `{kind: "binary", operator: string, left: Expr, right: Expr}`
- `{kind: "call", name: string, category: string, args: Expr[]}` —
  `name` upper-case; `category` from the formula catalog (`"data"` for
  data functions such as aggregates/`TENANT`/`FLOW`)

### Step (action step)

`{name: string, object: string, ...}` — `name` is the upper-case action
command (`SCREEN`, `CREATERECORD`, `IF`, `LET`, …; full list in
`formula-catalog.json`), `object` is the command's main name argument
(object API name, page, variable, credential name…) or `""`.
Optional members, present only when the command uses them:

| Key | Type | Used by |
|---|---|---|
| `values` | Expr[] | most commands (IF condition is `values[0]`) |
| `fields` | `{field: string, value: Expr}[]` | record create/update criteria, CALLOUT inputs |
| `id` | Expr | update/delete/print/pdf record id |
| `alias` | string | `AS(variable)` result variable |
| `source` | Expr | FOREACH-over-collection / LOOP count |
| `message`, `style?`, `size?` | Expr | INFOSCREEN/CONFIRMSCREEN |
| `screen` | `{page, mode, modeGiven: boolean, record?: Expr, multiPage?, tab?, seconds?}` | SCREEN |
| `body`, `elseBody` | Step[] | IF / loops / confirm |
| `guards` | — | read defensively by the data converter; **not emitted today** |

## data.json — `kind: "go-publish-data-package"`

| Key | Type | Notes |
|---|---|---|
| `schemaVersion`, `kind`, `tenantId`, `appId`, `version` | as above | tenant/app/version copied from functions.json; absent if functions lacked them |
| `schema` | `{source, objects, globalValueSets?, lookupFilters?}` | see below |
| `queries` | Query[] | shared (deduplicated) component queries |
| `queryBindings` | QueryBinding[] | every original component query → shared query |
| `steps` | DataStep[] | record CRUD / GETRECORD / FOREACH-over-object |
| `aggregates`, `aggregateBindings` | Aggregate[] / binding[] | SUMIFS/COUNTIFS/… |
| `tables`, `tableBindings` | Table[] / binding[] | TABLE(...) |
| `indexHints` | IndexHint[] | every object+field used in filters/sorts, see below |
| `preload` | Preload[] | per page variant fetch plan |
| `collections` | `{key, kind: "collection", name, items: Expr[]}[]` | COLLECTION(...) |
| `verifyPin` | `{key, kind: "verify-pin", args: Expr[]}[]` | VERIFYPIN calls (execution is server-side) |
| `references` | Reference[] | every `@reference`, classified + deduped |
| `warnings` | string[] | |
| `blocked` | `{key, reason}[]` | empty in an ok package (non-empty blocks publish) |
| `counts` | object | tallies, see below |

Keys in data.json are binding keys (`"<variantKey>/<componentId>/<property>"`)
or component keys (`"<variantKey>/<componentId>"`), with `#<path>` suffixes
for items lifted out of an expression/step tree
(e.g. `"home/pay/actionFlows#event.click.0"`).

### schema

`{source: "supplied" | "observed-unverified", objects: {<Object>:
{fields: string[], verified: boolean, ...detail}}, globalValueSets?,
lookupFilters?}`.
Every object also lists the runtime system fields (Id, Name, CreatedAt,
…) and the platform system objects are always included, so the object
count is larger than the app's own objects. `verified` is true only when
a schema was supplied; observed schema is evidence from references, not
validity.

**Schema detail** (when full definitions were supplied, e.g. the SQL
bundle): each app object also carries its supplied metadata
(`label`, `pluralLabel`, `recordNameType`, …) plus:

- `fieldDefinitions: {<Field>: def}` — the full field definition as
  supplied: `dataType`, `label`, `required`, `maxLength`, `precision`,
  `scale`, `isUnique`, `relatedObject`/relationship keys,
  `picklistValues: [{value, sortOrder}]`, `picklistRestricted`,
  `globalValueSet: {apiName, values}`, `dependency: {controllerField,
  values: [{controllerValue, picklistValue}]}`,
  `autoNumberFormat`/`autoNumberScopeField`,
  `rollup: {childObject, relationshipField, operation, sourceField,
  filterLogic}` + `rollupFilters: [{sortOrder, childObject, filterField,
  operator, value}]`, `defaultValue`, `helpText`, … (exact keys as read
  from SQL; secret-shaped scalar values stripped).
  Formula-shaped `formulaExpression`/`defaultFormula` keep the saved
  text and gain `convertedFormula`/`convertedDefaultFormula` (Expr
  binding shape); an unconvertible one **blocks publish**
  (`schema-blocked`).
- `recordTypes: [{id?, developerName, label, active, isDefault,
  sortOrder, values}]` as supplied.
- `validationRules: [{apiName, label, expression, convertedExpression?,
  errorMessage, errorField, active, sortOrder, revision}]`.

Top-level `schema.globalValueSets: [{apiName, label, description,
values: [{value, label, sortOrder, active}]}]` and
`schema.lookupFilters: [row]` (lookup-filter rows as read from SQL)
appear when supplied. `counts.schemaDetail` tallies fieldDefinitions,
picklistFields, recordTypes, validationRules, globalValueSets and
lookupFilters. Names-only supplied schema produces no detail keys —
nothing invented.

### Query (shared)

`{id: "q<n>", key, bindings: string[], kind: "query"|"picklist", object,
componentType?, componentTypes?: string[], fields?, expressionFields?,
filter?, sort?, limit?, autoRecordScope?, allFields?: true,
secondary?: true, unverified?: true, note?, origin?: "function"}`

- `key` = first binding key; `bindings` = all keys sharing this exact
  query shape (object+filter+sort+limit+scope): component keys plus
  function-read keys (below). Identical shapes are combined; same shape
  with different fields merges fields.
- **One query id per unique read**: a GETRECORD/FOREACH step, aggregate
  or TABLE reading the same object with the same filter/criteria as a
  UI query carries `sharedQueryId` pointing at that query and is listed
  in its `bindings`; its fields merge into the shared fetch (superset).
  A limited UI query never serves an unlimited function read; sorted UI
  queries never serve row reads. Reads with no UI match dedupe among
  themselves into `origin: "function"` shared queries, which never
  preload. `counts.optimisation.sharedReads` =
  `{functionReads, reusedUiQuery, functionQueries}`.
- `fields`: `{field, relationshipPath: string[], property}[]` — fields
  the component binds (`*Source`/`*Field` properties).
- `expressionFields`: `{property, expression: Expr}[]`.
- `allFields: true` when a binding had no enumerable field list (fetch
  must not be narrowed).
- Picklist query instead carries `field` (the picklist field) and no
  filter/sort/limit.
- `filter`: FilterTree (below), absent when no filter was saved.
- `sort`: `{field, relationshipPath, direction?: "asc"|"desc"}[]` —
  `direction` absent when not saved (no default baked in today).
- `limit`: integer, absent when not saved.
- `secondary`/`unverified`: second+ object source of one component;
  join semantics unverified.

`QueryBinding` = `{key, sharedId, componentType?, fields?,
expressionFields?}` — the component's own field list before merging.

### FilterTree

`{op, ...}` where `op` is one of: `const` (`{value: boolean, blank?}`),
`and`/`or` (`{children: FilterTree[]}`), `not` (`{child}`), `if`
(`{condition: Expr, then, else}`), `expression-test`
(`{expression: Expr}` — kept exact, not a server filter),
`includesAny`, or a comparison: `eq ne lt lte gt gte contains startsWith
matches includes excludes in isBlank isNotBlank`.
Comparison nodes: `{op, field, relationshipPath: string[], alias?,
blankValue?: Expr, value?: Expr|any, wildcardStar?: true}`. `value` is
the converted expression copied exactly (structured-filter values are
copied as saved). `isBlank`/`isNotBlank` have no `value`.

### DataStep

`{key, kind: "get"|"create"|"update"|"delete"|"foreach-query",
command: string, object, criteria?, fields?, limit?, id?: Expr,
alias?, guards?, sharedQueryId?}` — `get`/`foreach-query` carry
`sharedQueryId` (shared read, above) and
`criteria: {field, relationshipPath, value: Expr, operator: "eq"}[]`
(`get` also `limit: 1`); `create`/`update` carry
`fields: {field, relationshipPath, value: Expr}[]`.

### Aggregate / Table

Aggregate: `{id: "a<n>", key, bindings: string[], kind: "aggregate",
aggregate: "sum"|"count"|"average"|"min"|"max", function: string,
object, valueField?: {field, relationshipPath}, criteria:
{field, relationshipPath, operator: "eq", value: Expr}[],
unverified?: true, sharedQueryId?}`. `aggregateBindings`: `{key, sharedId}[]`.

Table: `{id: "t<n>", key, bindings: string[], kind: "table",
object? | source?: Expr, columns: ({field, relationshipPath} |
{name: string|null, expression: Expr|null} | {expression: Expr})[],
sharedQueryId?}`.
`tableBindings`: `{key, sharedId}[]`.

### IndexHint

`{object, field, relationshipPath: string[], uses: ("filter"|"sort")[],
count}` — every object+field used in a filter or sort across UI
queries, GETRECORD/FOREACH criteria and aggregate criteria, deduped
and sorted, so the Go server can ensure indexes. Relationship paths
hint the first-hop field on the object.

### Preload

`{page: variantKey, kind: "page"|"on-demand", preload: queryId[],
onDemand: queryId[], aggregatePreload: aggregateId[],
aggregateOnDemand: aggregateId[], counts: {bindings, preload, onDemand,
aggregatePreload, aggregateOnDemand, fetchesOnLoad}}` — visible
components preload; hidden components and non-`App Page` pages are
on-demand.

### Reference

`{type, raw, count, exampleKey, ...}` — deduped by shape; `count` =
occurrences, `exampleKey` = first binding key. `type` is one of
`object-field`, `alias-field`, `alias`, `current-record-field`,
`ThisUser`, `ThisTenant`, `ThisPage`, `event`, `Pages`, `Reports`,
`state`, `session`, `variable-or-field`, `unresolved-root`.
Type-specific members: `object`/`field`/`relationshipPath` (field refs),
`alias`, `subject` (`"Company"`/`"Permission"` for ThisTenant),
`permission` (custom permission name), `kind`+`field`/`key`/`component`
(ThisPage), `path` (event/Pages/…), `name`+`componentObject?`
(variable-or-field), `root` (unresolved-root), and
`unverified?: true` + `note?` when validity could not be proven.

### counts

`{bindings, componentQueries, picklistQueries, steps: {<COMMAND>: n},
aggregates: {<FUNCTION>: n}, tables, collections, verifyPin, references,
uniqueReferences, referencesByType: {<type>: n}, unverifiedReferences,
blocked, objects, fields, optimisation: {queriesBefore, queriesAfter,
queriesSaved, aggregatesBefore, aggregatesAfter, aggregatesSaved,
tablesBefore, tablesAfter, perPage: {<variantKey>: {bindings,
sharedOnPage, fetchesOnLoad}}, worstPage: {page, ...}|null}}`

## permissions.json — `kind: "go-publish-permissions-package"`

Deny by default: a missing role/object/field/page rule is a **deny**.

| Key | Type | Notes |
|---|---|---|
| `schemaVersion`, `kind`, `tenantId`, `appId`, `version` | as above | copied from data.json |
| `source` | `"supplied" \| "observed-unverified"` | observed = no permission schema supplied, `roles: []`, enforcing denies everything |
| `denyByDefault` | `true` | always |
| `login` | `{signIn, guestAccess, homePages, model}` | `signIn`/`guestAccess`/`homePages` as saved (may be null); `model` is a fixed descriptive string |
| `pages` | string[] | sorted page apiNames in the app |
| `objectsUsed` | `{<Object>: {actions: string[], fieldsRead: string[], fieldsWritten: string[]}}` | observed app usage; actions subset of `create/read/edit/delete` |
| `customPermissionsReferenced` | `{<name>: count}` | `@ThisTenant.Permission.<name>` references |
| `customPermissions` | string[] | sorted declared + referenced + granted/denied names |
| `pinGates` | `{total, byPage: {<page>: n}, approval: string}` | VERIFYPIN gates; `approval` fixed descriptive string |
| `roles` | Role[] | empty when observed-unverified |
| `warnings` | string[] | includes every stripped rule (see below) |
| `platformMustSupply` | string[] | empty when supplied; else what the platform must provide |
| `blocked` | `{key: "permissions", reason}[]` | empty in an ok package |
| `counts` | `{pages, objectsUsed, fieldsRead, fieldsWritten, fieldsObserved, customPermissionsReferenced, pinGates, roles, strippedRules, blocked}` | |

**User → role assignments are not in the package today** (see Gaps);
the server resolves them at login.

### Role

| Key | Type | Notes |
|---|---|---|
| `name` | string | duplicates renamed `"<name>#2"` with a warning |
| `objects` | `{<Object>: ObjectRule}` | only objects this app uses; system/unused/unknown object rules are **stripped with a warning**, never granted, never blocking |
| `appAccess` | `{read: boolean, manage: boolean}` | page opening needs app read (runtime has no per-page permission) |
| `pages` | `{<page>: boolean} \| null` | null = no page restriction supplied (not a deny); object = explicit extra restriction |
| `deny` | `{objects: {<Object>: boolean}, pages: {...}, customPermissions: {...}}` | explicit denies, deny wins; out-of-app denies stripped with warning |
| `customPermissions` | `{<name>: boolean}` | grants as supplied, kept even without a definition row |
| `denyDetail?`, `otherResources?` | any | passed through when supplied |
| `extra` | object | any other supplied role members, copied exactly (may be `{}`) |
| `storeScope?` | `{field: string, blankMeansAllStores: boolean}` | only when supplied with a field |

`ObjectRule` = `{create, read, edit, delete, viewAll, modifyAll:
boolean, ...extra supplied members copied, fields: {<Field>:
{read, create, edit, delete: boolean}}}`. Field rules for fields not in
the schema are stripped with a warning. Missing booleans are `false`
(deny) — role rules are the one place defaults **are** materialised.

## manifest.json

No `schemaVersion`/`kind`. Always written, including for blocked
publishes (`status` says which).

| Key | Type | Notes |
|---|---|---|
| `tenantId`, `appId` | string | |
| `tenantName`, `appName`, `tenantSlug`, `appSlug` | string | |
| `tenantIdSource`, `appIdSource` | string | same values as ui.json |
| `warnings` | string[] | input-normalisation warnings only (full list is in the report / package warnings) |
| `appApiName` | string \| null | |
| `version` | integer | |
| `status` | `"ok" \| "blocked"` | |
| `createdAt` | string | ISO 8601 UTC |
| `homePageApiName` | string | |
| `homePages` | object \| null | as saved |
| `pages` | string[] | unique page apiNames |
| `pageCount` | integer | |
| `pageVariants` | string[] | variantKeys |
| `variantCount` | integer | |
| `variantCounts` | `{<variant\|"(none)">: {pageVariants, components}}` | |
| `componentCounts` | `{<type>: n}` | converted components by type |
| `convertedCount`, `bindingCount`, `builderOnlyCount`, `functionsConverted`, `defaultedCount`, `flowCount` | integer | `defaultedCount` = total filled runtime-default properties across all components; `flowCount` = flows in functions.json |
| `formulaCommands` | `{<COMMAND>: count}` | same as functions.json `commands` |
| `formulaReferences` | `{<scope>: count}` | same as functions.json `references` |
| `packages` | string[] | `["ui.json", "permissions.json", "functions.json", "data.json", ...asset paths]` — listed even when blocked (then the files do not exist; check `status`) |
| `assets` | Asset[] | `{id, path, name, contentType, checksum, byteSize}` — name/contentType/checksum may be null; **no bytes** (bytes are the asset files / `packages.assets[].contentBase64` in memory mode) |
| `assetCount` | integer | |
| `data` | `{file: "data.json", schemaSource, counts, blockedCount}` | counts = data.json counts |
| `dataCounts` | object | duplicate of `data.counts` |
| `permissions` | `{file: "permissions.json", source, counts, blockedCount}` | counts = permissions.json counts |
| `unsupportedCount`, `orphanCount` | integer | |
| `orphansGrouped`, `unsupportedGrouped` | Group[] | `{kind, type, property, reason?, count, examples: [{page, variant, componentId}]}` (max 3 examples). Unsupported kinds: `unknown-component`, `formula-blocked`, `data-blocked`, `permission-blocked`, `runtime-defaults-unavailable`, `flow-blocked`, `schema-blocked`. An unknown setting is not blocked (owner, 2026-12-23): it is kept in `properties` as saved and named in `report.warnings` |

## Known gaps today (scheduled changes — do not depend on these)

Task 2 (runtime defaults), task 3 (schema detail, navigation/
utilities/route aliases, full flow definitions), task 4 (real publish
blocks missing tenantId) and task 5 (shared reads, presentation keys,
headerBold three-state) and task 6 (named credentials by name +
real-publish existence block, index hints, scheduled jobs,
translations) landed 2026-12-20. Remaining:

1. **Ribbon catalog defaults are builder-write, not render-time**
   (checked 2026-12-20): the builder spreads ribbon defaults into a
   component's properties when it is added
   (`usePageComponentActions` + `builderDefaults`), so they are already
   saved; save/publish fills nothing (`resolveSavedProperties`), and
   the renderer never merges ribbon defaults (`SmartRuntime` only drops
   open-plan defaults via `smartRenderProperties`). So unset properties
   fill `smartDefault()`-only, matching what the runtime renders.
2. **permissions.json has no user→role assignments** — assignments,
   data scopes, sharing, licences and role hierarchy are read live from
   platform SQL by the runtime engine, not packaged.
3. Missing referenced asset bytes warn but do not block (above).
