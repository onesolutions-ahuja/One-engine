# Data formulas: SQL pushdown and read-plan audit

Repo: `onesolutions-ahuja/One-engine` at `9aabf4e` (shallow clone). This is an audit and design only. No repo file was changed.
All paths are relative to the repo root. `PCR` = `apps/server/src/system-support/page-code-runtime.ts`, `GC` = `apps/server/src/page-compiler/code/generateCode.ts`, `FL` = `apps/server/src/page-compiler/code/formulaLibrary.ts`, `RE` = `apps/server/src/system-files/record-engine.ts`, `QB` = `apps/server/src/object-engine/QueryBuilder.ts`, `BRT` = `apps/web/src/core/pages/PageCompiler/pageCodeRuntime.ts` (the browser `$`).

Confidence labels: **[verified]** means read in the code and traced end to end. **[likely]** means it follows from the code but needs a test or EXPLAIN to confirm. **[unknown]** means I could not settle it from the source.

---

## A. Current-state map

### A.0 The one record read primitive

Every page-code data read ends up in `RecordEngine.list()` (RE:1420) or `RecordEngine.get()` (RE:1843).

`list()` → `listInScope()` (RE:1427):
- It clamps the page size: `pageSize=Math.min(Math.max(limit,1),100)` (RE:1431). **No caller can get more than 100 rows per statement.**
- It builds one SQL statement (RE:1675-1707):
  - `authorized AS MATERIALIZED` holds **every** matching, access-checked row id.
  - `totals` is `count(*)` over all of them.
  - `selected` applies `ORDER BY … LIMIT/OFFSET` (or a keyset cursor).
  - The 100 selected rows are then unpivoted into one result row per field (`readNativeValueRows`, native-object-query.ts:145, `jsonb_each` lateral).
- Default order is `r.created_at ASC, r.id ASC` (RE:1606). `sortField` changes it (RE:1627-1644).
- Row access uses `fastRecordAccess` (record-access-fast.ts). It is constant per query when `md_object_access_fast` holds. Otherwise it calls `md_record_access()` per row, which the code's own comment says costs "~2 ms per record" (record-access-fast.ts:2). The fast path is off for any object with a Master-Detail field, any `Record:%` permission rule in the tenant, or any restriction policy (record-access-fast.ts:24-28).
- Field-level read checks: one `rbac.allowedMany` for all fields (RE:1474-1479). Criteria fields are checked one by one, and lookup paths re-check the related object and field (RE:1555-1576).
- Filters are compiled by `compileRecordFilters` (QB:242). Values are always bound parameters and field names come from metadata, so this layer is safe from SQL injection **[verified]**.
- After the SQL, formula fields are computed in JS per record (RE:1751-1758). A formula with a cross-object reference runs **one query per record per referenced field** (`fetchCrossReference`, RE:413-445) **[verified: N+1 inside list]**.
- Inside a page action (`withRecordReadScope`), metadata and RBAC answers are remembered. Each bare HTTP list gets its own `soloScope` (RE:192).

There is already an SQL aggregate path that page code does not use:
- `RecordEngine.aggregateFiltered` (RE:1834) → `computeFilteredNumericAggregate` (`apps/server/src/object-engine/FilteredNumericAggregate.ts:15-95`).
- It uses the same `compileRecordFilters` and returns `count/sum/min/max` in ONE statement.
- It handles **numeric fields only** (lines 29-31) and always calls `md_record_access` per row, with no fast path (line 73).
- It is used by Flows, validation rules and formula fields through `formula-sql-runtime.ts:236-243`, and by `GET /api/records/:objectApi/aggregate` (server.ts:2977-2990).

### A.1 Formula types: compile → execute (server action path, `ServerScope` in PCR)

| Formula | Compiles to (GC) | Server executes (PCR) | SQL statements | Rows loaded into Node | Caps | Order | Type handling | Cache scope |
|---|---|---|---|---|---|---|---|---|
| `COUNTIFS(O, f, v…)` | `$.count("O", {f: v})` GC:283-297 | `agg` → `list(…,1,0,{filters})`, returns `total` (PCR:332-337) | 1 (count over the full authorized set, plus a 1-row unpivot and formula-field evaluation for that row) | 1 | none | n/a | number | `ServerScope.reads`, key `object+'count:'+filters`, per action, cleared on a write to O (PCR:128-137) |
| `SUMIFS/AVERAGEIFS/MINIFS/MAXIFS(O, F, f, v…)` | `$.sum/average/min/max(...)` GC:293-295 | `agg` → `rows(O, criteria, 5000)` (PCR:340) → pages of 100 (PCR:284-297) → JS `rowMatches` refilter → `aggregateRows` (PCR:342, FL:108-117) | ceil(N/100), each re-materialising **all N** matching ids and `count(*)` | N (all fields of every row) | throws above 5000 (PCR:341) | created_at ASC | `num()` on every value (FL:110). A date or text throws `Expected a finite number` (FL:33). The compiler types every aggregate as `'number'` (GC:152) | same `reads` map, key `'rows:5000:'+filters` (**shared across value fields**: 3 SUMIFS with identical criteria cost 1 row load) |
| `GETRECORD(O, Id, x, AS(a))` | `v.a = await $.getRecord("O", {Id: x})` GC:677-686 | `records.get` (PCR:302-308), also cached in the read scope (RE:1851-1858) | 1 | 1 | — | — | typed by RE | `reads` key `'id:'+id` |
| `GETRECORD(O, f, v…, AS(a))` | same | `list(…,1,0,{filters})`, `records[0]` (PCR:310-315) | 1 | 1 | — | **first by created_at ASC, id ASC**. No way to ask for newest or by field | typed | `reads` key `'first:'+filters` |
| `FOREACH(O, f, v…, AS(i), body)` | saves-only body → `$.list` + `$.createFrom/updateWhere/removeWhere` (GC:389-429). Otherwise `for … of await $.list(...)` (GC:735-736) | `list` → `rows(O, criteria, 500)` (PCR:317-322) | ceil(N/100) as above, plus the body's own reads per iteration | N | throws above 500 (`RECORD_SET_LIMIT`, PCR:43, PCR:321) | created_at | — | `reads` |
| FOREACH body `DELETERECORD` | `$.removeWhere` | **one `records.remove` per row** (PCR:405-413) | N (+ triggers) | — | 500 | — | — | — |
| `CREATERECORD/UPDATERECORD` (not in a loop) | `$.create/$.update` GC:687-710 | write, then `saved()` re-reads the row with `records.get` (PCR:352-361) | 1 write + 1 read | 1 | — | — | — | `forget(O)` (PCR:137) |
| Loop saves | `createLater/updateLater` → `flush()` bulk (PCR:425-446) → `savedMany` reads back 100 ids per `list` (PCR:448-464) | 1 bulk + ceil(n/100) reads | n | — | — | — | — | `forget(O)` |
| `@Object.Field` (row or related) | `$.f(row,…)` / `$.m(row,…)` GC:248-282 | value already on the row (`__mentionValues`). The server `m()` returns '' (PCR:254-258) | 0 | 0 | 3 lookup hops (GC:247) | — | — | — |
| `$.sql(...)` (developer code) | — | raw SQL, **no record access** (PCR:154-171) | 1 | — | — | — | — | forgets all |

The clicked row is always re-read (`loadEventRecord`, PCR:203-214, one `get`).

The action itself (`executePageCodeAction`, PCR:720-764) runs these steps:
1. `scopeFor` loads identity, connections and permissions (≤3 queries).
2. It opens one transaction and takes an advisory lock (PCR:738).
3. It loads the event record and runs the generated code. **Every read is a separate, sequential `await`** (GC:296 `(await call)`, GC:685), so independent reads never run together.
4. After any write it reloads **every** held record set of the page (`loadSets(scope,code)` with no filter, PCR:743). Child sets load one after another (PCR:599).

### A.2 Record sets ("held rows") – compile time

`noteSet` (GC:312-342) records a `RecordSetNeed` for each GETRECORD, *IFS or FOREACH whose criteria are page-known (`$.state`, `$.session`, `$.till`…) or tied to a parent set or to the shown rows. Literal-only criteria are never held (GC:337). `reduceSets` merges them into `PageCode.recordSets` (pageCode.ts:186).

`compilePage.ts:162-178` (`collectAggregates`) already finds the distinct aggregates per page, keyed by the JSON of the AST, but uses them **only for stats** (`stats.distinctAggregates`, compilePage.ts:411; test `apps/web/test/pageSharedAggregates.test.ts:39`). This is the seed for the read plan.

`CompiledFormulaCode.reads` (GC:596) lists **object names only**: no fields, criteria or kind.

### A.3 Record sets – runtime

`POST {prefix}/page-code/sets` (`apps/server/src/api/PageScriptController.ts:244-254`) → `loadPageRecordSets` (PCR:788-792) → `loadSets`:
- Root sets load in parallel, child sets sequentially. They run as JS promises inside one transaction, but on one pg client the statements still execute one after another **[likely]**.
- A root set is read with `rows(O, criteria, 500)`, i.e. pages of 100.
- A child set is read as chunks of 100 parent ids, one `list(…, RECORD_SET_LIMIT=500, …)` each (PCR:563-575). **Because `list` clamps to 100 rows (RE:1431), each chunk returns at most 100 child rows.** The set is then flagged incomplete, and the browser falls back to server trips **[verified]**.
- `shown` row sets are capped at 5 objects × 500 ids (PCR:701-712).

### A.4 Browser: page load, display formulas, taps (counting HTTP requests)

**Page open** in `CompiledPageRuntime.tsx` (effect at lines 245-300):
1. `runtime.data.start()` (line 246) → `createCompiledDataLayer.start` (compiledPageStore.ts:279) reloads every **data source**. Sources are already de-duplicated per shared source (compiledSourceLoader.ts:24-27).
   - Each source reads `max(50, shown)` rows (`SOURCE_PAGE_SIZE=50`) or 200 for complete/collection sources (`COMPLETE_SOURCE_LIMIT`, compiledPageStore.ts:135-139). The read uses pages of ≤100 from `readRows` (compiledPageStore.ts:195-208), **sequential per source**.
   - A session-parent lookup (cart of this session) costs one extra list per source the first time (compiledSourceLoader.ts:54-56, cached).
   - Each page goes through `loadFlowScreenRecordPage` (authClient.ts:284-324). That path coalesces identical keys and goes through `createRecordBatcher` (recordBatch.ts): reads within 4 ms are sent as **one `POST /api/records-batch` of ≤25 reads** (recordBatch.ts:9-37).
   - Server side (server.ts:3078-3093), each read is a separate `records.list` in `Promise.all`, each in its own `soloScope`. Metadata and RBAC are shared only through the request memo.
2. `runtime.code.loadSets()` (line 252; BRT:586-611) sends **one `POST /page-code/sets`**.
3. Display formulas run in the browser `Scope` (BRT:243-458). `$.count/sum/...` → `agg` (BRT:397-406) → `rows()` (BRT:358-389) uses a **held set only if it is `complete`** and its criteria are a subset of the formula's. It then filters in JS with `rowMatches` and sorts by `CreatedAt` (BRT:386-387). If no held set qualifies → `NotHeld` → `serverAggregate` (BRT:174-185).
   - `serverAggregate` queues the request for 5 ms, then `askAggregates` sends **one `POST /page-code/aggregates` per 100 distinct aggregates** (BRT:187-201). The batches go one after another (`if(asked.size) void askAggregates()`, BRT:201).
   - Server: `pageCodeAggregates` (PCR:766-786) runs the items **one after another** (`for … await scope.agg`) in one transaction. Each item costs the SQL described in A.1.
4. COLLECTION/TABLE sources (`usePageCollectionFormula.ts:166`) use `loadBoundedCollectionSource` (≤200 rows, 100 per request, sequential; loadBoundedCollectionSource.ts:6-34).

**Request count at page open**:
- ≈ ceil(#source-pages/25) `records-batch` POSTs. Usually 1-2, plus a follow-up batch for a session parent if needed.
- 1 `page-code/sets` POST.
- ceil(#distinct-unheld-aggregates/100) `page-code/aggregates` POSTs. These are **only sent after the formulas render**, so they are a second round trip that waits on the first.
- Per-row aggregates in a card grid (criteria = `row.Id`) are distinct keys, so 60 cards make 60 aggregate items, each with its own SQL work on the server.

**Reactive recalculation:**
- A page-state key read by set criteria → `loadSets()` again (CompiledPageRuntime.tsx:259-263).
- Data sources reload on `stateChanged` (compiledPageStore.ts:282-286).
- Live changes → `refreshTotals(objects)` (BRT:208-234) re-asks ≤100 aggregates, plus `loadSets` for objects that came without rows (BRT:637-645).

**Tap:**
- The browser predicts the result from held rows (BRT runTap), then sends `POST /page-code/execute` (BRT:730).
- The server re-runs the whole action (A.1) and returns `sets` for **all** held sets (PCR:743).
- `forgetAggregates` + refresh re-asks the affected totals (BRT:236-241).
- A device step (LOCATION/CREATEPDF) makes the action run twice (BRT:748).

---

## B. Problems, ranked by impact

Each item: what happens, evidence, impact.

1. **Above 5000 matching rows, SUMIFS/AVERAGEIFS/MIN/MAX fail. On the page they silently show 0.** **[verified]**
   - The server throws `matches more than 5000` (PCR:341).
   - `pageCodeAggregates` turns any error into `''` (PCR:782).
   - The browser maps `''` to `emptyTotal` = **0 for COUNT/SUM** (BRT:186, BRT:195-196).
   - Impact: a wrong total is shown as if it were correct. This is the worst correctness bug.

2. **The 100-row paging is quadratic.** **[verified]**
   - `rows()` asks for 100 at a time (PCR:290), and every page re-materialises the whole `authorized` CTE and `count(*)` (RE:1675-1686).
   - 5000 rows means 50 statements that each scan 5000 access-checked rows, then unpivot and ship every field of 5000 rows to Node, then run formula fields per row (RE:1751-1758).
   - When access is not on the fast path (any Master-Detail field, which is common for CartLine/InvoiceLine), each scan pays about 2 ms per row (record-access-fast.ts:2): roughly 10 s per page statement **[likely]**.

3. **MIN/MAX lose type.**
   - `aggregateRows` applies `num()` to every value (FL:110). MAXIFS of a Date/DateTime field throws (FL:33). That becomes `''` on display, and the action fails **[verified]**.
   - The compiler types every aggregate as `number` (GC:152), so `MAXIFS(...) > TODAY()` compiles as numeric logic **[verified]**.
   - `CreatedDate`/`CreatedAt` are system names (GC:75-76). `list` outputs `CreatedAt` but **not** `CreatedDate` (RE:1720-1722). So on a server-side row, `MAXIFS(Invoice, CreatedDate, …)` sees blank values and returns 0, unless a custom field with that name exists **[verified for the output keys]**.
   - System fields cannot be used as criteria at all: `filters` rejects non-metadata fields (RE:1553-1554, QB:313-314) **[likely; depends on whether a `CreatedDate` field definition exists in the tenant's objects]**.

4. **The JS re-filter after SQL (`rowMatches`) contradicts the SQL filter.** **[verified in code; needs a test]**
   - `agg` re-applies `rowMatches` on rows the SQL already filtered (PCR:342).
   - A lookup-path criterion (`Product.Category`) is allowed by the compiler (`fieldPath`, GC:30, GC:302) and applied correctly in SQL (QB:278-298). But in JS, `fieldValue(row,'Product.Category')` looks for `row.Product__r`/`row.Product` as an object (FL:96-106). `list` never returns `__r` objects, so the value is undefined and every row is dropped. **SUMIFS returns 0 while COUNTIFS (no refilter, PCR:332-337) counts the rows.**
   - Other mismatches: checkbox criterion `1` vs `true`, numeric `5.0` vs `5`, and datetime ISO text formats. SQL compares typed values (QB:426-433); JS compares text (FL:91).

5. **Each formula is its own query, and each query runs alone.** **[verified]**
   - `pageCodeAggregates` runs the items one after another (PCR:779-782).
   - Generated actions `await` every read in order (GC:296, 685).
   - Different criteria on the same object are never combined.
   - Per-row aggregates in grids are one item per row (BRT:174-176). This is an N+1 across the grid.
   - 1000 distinct formulas mean 10 sequential HTTP batches and ≥1000 SQL statements (more with paging).

6. **Page load needs two dependent round trips.** **[verified]**
   - The aggregates are only discovered when formulas render after the sets and sources arrive (BRT:174-201).
   - The compiler already knows the distinct aggregates (compilePage.ts:162) but does not ship them as a plan.

7. **Reference and text equality filters cannot use an index.** **[likely; confirm with EXPLAIN]**
   - Non-typed equality compiles to `COALESCE(fv.value_text,fv.reference_record_id::text)=$n` (QB:430-432). That is rewritten to `COALESCE(nr."f_…"::text, nr."f_…"::text)=$n` (QB:325-328).
   - The native uuid index is on `(tenant_id, (col)::uuid)`, and text has only a GIN trigram index (native-object-storage.ts:220-224). Neither matches that expression.
   - So the most common criterion (`Cart = x`, `TillId = x`) scans every row of the object for the tenant.
   - Fields kept in `extras` jsonb (non-standard fields, native-object-storage.ts:191-195, 201-202) are compared through a regex-guarded CASE (native-object-query.ts:21-27), which also cannot use an index. Their date/timestamptz values have no index at all (native-object-storage.ts:222).
   - `compileRecordFilters` accepts `exactIndexedFields` but **never uses it** (QB:247, only occurrence). The exact-index feature (`md_field_exact_indexes`) therefore has no effect on list filters **[verified that the parameter is unused]**.

8. **GETRECORD has no sort.** **[verified]**
   - It always takes the first match by `created_at ASC, id` (PCR:312-314, RE:1606).
   - The browser mirrors this with a `CreatedAt` text sort (BRT:387).
   - "Latest invoice for this till" cannot be expressed. Today it returns the **oldest**.

9. **Cache invalidation misses roll-ups and triggers.** **[likely; needs a test]**
   - `ServerScope.forget(object)` clears only the written object (PCR:137, 368, 425-487).
   - A CREATERECORD on `CartLine` updates roll-ups on `Cart` (`refreshRollups`, RE:1415-1417) and may run Flows. A cached `GETRECORD(Cart, Id, x)` in `reads` (`'id:'+id`, PCR:304) is then served stale.
   - The record engine's own cache is cleared on every write (`forgetScopedRecords`, RE:1015, 1056). `ServerScope`'s cache sits above it and is not.

10. **Child record sets are cut at 100 per chunk.**
    - `loadSet` passes 500, but `list` clamps to 100 (PCR:569 vs RE:1431). Large parent→child sets end up incomplete, which forces server round trips **[verified]**.

11. **Every held set is reloaded after any write** (PCR:743), even sets on objects the action never touched. This is deliberately conservative (roll-ups and triggers) **[verified]**.

12. **FOREACH DELETERECORD deletes one row at a time.** `removeWhere` loops `remove` (PCR:405-413), even though `removeMany` exists (RE:1173) **[verified]**.

13. **Hard caps that fail instead of scaling:** FOREACH 500 (PCR:321), collections 200 (compiledPageStore.ts:137, loadBoundedCollectionSource.ts:10), `/page-code/aggregates` 100 items (PCR:767), criteria ≤20 filters (QB:250).

14. **Formula fields cost one query per record per cross-object reference** inside `list` (RE:413-445). This multiplies the cost of every list above.

15. **`aggregateFiltered` always uses per-row `md_record_access`** (FilteredNumericAggregate.ts:73), with no `fastRecordAccess`. It is correct but slower than `list`.

---

## C. Proposed design

Goals: formula syntax stays the same, the fix applies to all apps, and access rules stay identical.

### C.1 One SQL "read" primitive in the record engine (pushdown with the same access rules)

Refactor `listInScope` (RE:1427-1700) into two parts, with no behaviour change for `list()`:

- **`prepareRecordQuery(tenant,user,object,{filters,filterLogic,sort})`** → `{definitions, nativeMeta, readable, predicate, params, accessCte}`. It contains *exactly* today's checks: object access (`requireObjectAccess`), field read checks for criteria, lookup-path checks (RE:1553-1576), formula-source checks, `fastRecordAccess`/`md_record_access`, and `is_deleted`. `list()` keeps using it unchanged.
- **`RecordEngine.read(tenant,user,object,spec)`** — a new entry point built on the same prepared query. `spec` is one of:
  - `{op:'aggregate', items:[{id, kind:'count'|'sum'|'avg'|'min'|'max', field?, where?:RecordFilter[]}]}`
  - `{op:'first', order:[{field,dir}]}` (default `created_at ASC, id ASC`, which keeps today's GETRECORD behaviour)
  - `{op:'ids', order, limit}` (FOREACH and record sets). This is one statement with no `count(*)` re-materialisation per page, using keyset order. The rows are then hydrated with the existing value/formula/masking pipeline.

What the aggregate op does:
- It checks every aggregate field with the same `allowedMany` as list. An unreadable field gives an item-level error. Today such a field silently sums to 0; see E.
- It accepts only **native, non-formula, non-encrypted** fields of type number/currency/percent/rollup (sum/avg) or number/date/datetime/text/picklist (min/max). Anything else returns `{eligible:false}` and falls back to today's JS path, which stays correct but slow.
- It returns typed results: date as `YYYY-MM-DD`, datetime as ISO, numeric as text converted with the same rounding rule as `formula-sql-runtime.ts:242`. An empty set gives sum/count 0. For min/max on an empty set, see E.
- Several items on the **same object** share one scan. The base predicate is `(p1 OR p2 OR …)` and each item uses `FILTER (WHERE p_i)`:

```sql
WITH access_fast AS MATERIALIZED (SELECT md_object_access_fast($1,$3,$2,'read') AS fast),
base AS (
  SELECT nr.* FROM md_records r JOIN "md_object_<hash>" nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
  WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false AND nr.is_deleted=false
    AND (<p1> OR <p2>)                       -- from compileRecordFilters, all values bound
    AND <fastRecordAccess('$1','$3','read')>  -- identical row rule to list()
)
SELECT max(nr_created) FILTER (WHERE <p1>) AS a1,
       sum(nr_total)   FILTER (WHERE <p1>) AS a2, ...
FROM base;
```

- It drops the JS `rowMatches` re-filter for SQL-executed items. SQL becomes the single source of truth, which is already the documented intent at FL:77-79. This fixes B4.

Wiring:
- `ServerScope.agg/getRecord/list` and `pageCodeAggregates` call `records.read`.
- `aggregateFiltered` should also move to it, so Flows gain `fastRecordAccess`.

Injection safety stays as it is today:
- Object and field names are validated with `^[A-Za-z][A-Za-z0-9_]{0,79}$` (GC:29, PCR:40) and resolved through metadata to `f_<hex32>` columns (native-object-query.ts:10-13).
- Values only ever enter as `$n` parameters (QB).
- The compiler never emits SQL. The plan carries names and JS value expressions only. The server rebuilds the SQL from metadata on every call.

### C.2 Compile-time read plan (dedupe and batch)

Extend `Scope.reads` (GC:53, 596) from `Set<object>` to `ReadNeed[]`, emitted by `aggregateCall` (GC:283), `GETRECORD` (GC:677), `FOREACH` (GC:716) and `noteSet`:

```ts
type ReadNeed = {
  shape: string;              // object|kind|field|criteria-field-names (sorted) — dedupe key
  object: string; kind: 'count'|'sum'|'avg'|'min'|'max'|'first'|'rows';
  field?: string; criteria: {field: string; js: string; dep: 'page'|'row'|'alias'|'event'}[];
  stateKeys: string[];        // $.state("k") used — for reactive invalidation
};
```

`compilePage` merges the needs into `PageCode.readPlan = {load: ReadNeed[], rowFamilies: ReadNeed[], actions: {[key]: ReadNeed[]}}`. It reuses `collectAggregates` (compilePage.ts:162) for counting. At publish, names are validated against metadata, so a mistyped field is a publish error, not a runtime 0. The plan is **not trusted for authorisation**. It only says what to fetch, and the server re-checks everything on every call.

Execution by timing:

| When | What runs | Round trips |
|---|---|---|
| **Page load** | Fold all `dep:'page'` needs into the existing `POST /page-code/sets` (rename or extend it to `/page-code/load`). The server evaluates the criteria JS with the same `ServerScope` (as `set.criteria(scope)` does today, PCR:582), groups by object, and runs **one `records.read` per object** inside one read-scope transaction. It returns `{sets, values}`. The browser seeds its `aggregates` map (BRT:171) before the first render, so no `serverAggregate` miss occurs. | 1 POST (plus records-batch for component lists, see below) |
| **Per-row formulas (grids)** | `rowFamilies` where one criterion is `row.Id` or a row field. After the source rows arrive, one call per family: `SELECT <crit>, agg(...) FROM base WHERE <crit> = ANY($ids) GROUP BY <crit>`. 60 cards make **1 SQL**, not 60. | 1 POST per page of rows |
| **Action (tap)** | The compiler finds reads whose criteria depend only on event, page or literal values and that run before the first write to that object. It emits `await $.prefetch([...])` at the top of the action. The runtime runs them grouped per object in one statement and fills `ServerScope.reads`. Later `$.sum/$.getRecord` calls hit the cache. A read that fails stores its error and re-throws it at the original call site, so IFERROR behaves the same. Reads that depend on aliases or follow writes stay as they are (sequential, cached). | ~1 statement per object instead of 1 per formula |
| **After a write in an action** | Re-run only the `load` needs whose object is in `written ∪ rollupParents(written)`. Return the results as `values` with the result, so the browser needs no follow-up `/aggregates` call. If a Flow or trigger ran (`resetRecordReadScope`), fall back to all of them, as today. | 0 extra POSTs |
| **Reactive (state change)** | Re-run only the needs whose `stateKeys` intersect the changed keys. This is the same mechanism as `setStateKeys` (CompiledPageRuntime.tsx:259-263), but for aggregates too. | 1 POST |

Component lists (`/records-batch`): run all reads of one batch in **one** `withRecordReadScope` so metadata and RBAC are resolved once. Later, accept them in `/page-code/load` so page open is one POST.

### C.3 Cache and invalidation rules

- **Server action (`ServerScope.reads`)**: forget **everything** on any write, Flow or `$.sql`. Reads after writes within one action are rare, and correctness beats a cache hit (fixes B9). Optionally refine later to `written ∪ rollup/formula dependents`, using `md_field_definitions.rollup_child_object`.
- Key the cache by `shape + bound values`, not by `JSON(filters)` per method. Then `count` and `sum` on the same criteria can share one scan within a prefetch.
- **Browser**: keep `aggregates` keyed by `[kind, object, field, criteria]` (BRT:175). Invalidate on a write to the object (`forgetAggregates`, BRT:236), on live changes to the object (BRT:637), and on changes to a `stateKey` from the plan. Prefer the `values` returned with the action result over a re-fetch. Remove the silent fallback to 0 (BRT:186, 196, 199): an error must show as an error or as blank (see E).
- **Never cache across users or requests on the server.** That is today's rule (formula-sql-runtime.ts:45-47) and it stays.

### C.4 Indexes

1. **Make equality filters sargable first.** For typed native columns, compile `eq` on reference to `nr."f" = $n::uuid`, on text/picklist to `nr."f" = $n::text`, and `in` to `= ANY($n::uuid[])`. Keep today's COALESCE form only for `extras` fields. This is a QB change at QB:418-433 with the same semantics. Blank still goes through `isBlank`, and `ne` keeps its NULL handling. Then use the existing `(tenant_id,(f)::uuid)` index. Whether the planner matches `(f)::uuid` to plain `f` must be confirmed with EXPLAIN **[unknown]**.
2. **Btree indexes for text equality.** Equality on text fields currently has only a GIN trigram index. Add `(tenant_id, f)` btree on demand: wire `exactIndexedFields` (QB:247), which is currently ignored, or create the btree in `md_native_configure_field` when a field is exact-indexed.
3. **Composite indexes from the read plan (advisor).** At publish, list each `(object, eq-criteria fields…, agg/order field)` shape. For MAXIFS(Invoice, CreatedDate, TillId, x) that is `CREATE INDEX … ON md_object_<inv> (tenant_id, f_till, f_created) WHERE NOT is_deleted`. Postgres can then answer `max()` with a min/max index scan. Expose this as advice, or create it through the existing exact-index admin flow (max 24 per object, field-exact-index-routes.ts:68). Whether to auto-create is an owner decision (E).
4. **Default order.** Add `(tenant_id, created_at, id) WHERE NOT is_deleted` on native tables, for GETRECORD "first" and for keyset paging.
5. **Fields in `extras` are not indexable** in the filter shape used today (B7). Long term: promote fields that appear in criteria to typed columns (`md_native_configure_field` gives a column only to "standard" fields, native-object-storage.ts:191-195).

### C.5 Worked example: MAXIFS + GETRECORD + 3 SUMIFS on `Invoice`

Page formulas:
- Display: `MAXIFS(Invoice, InvoiceDate, TillId, @ThisPage.Till.Id)`
- Display: `SUMIFS(Invoice, Total, TillId, @ThisPage.Till.Id)`
- Display: `SUMIFS(Invoice, Tax, TillId, @ThisPage.Till.Id)`
- Display: `SUMIFS(Invoice, Total, TillId, @ThisPage.Till.Id, Status, "Paid")`
- Button: `GETRECORD(Invoice, TillId, @ThisPage.Till.Id, AS(inv))`

Assume 3000 invoices for the till, 2500 of them Paid, and an Invoice object with a Master-Detail field (slow access path).

**Before:**
1. `/page-code/sets` (held set `Invoice|TillId=$.till("Id")`, from `noteSet`): `rows(…,500)` makes 5 statements. Each one materialises 3000 access-checked ids and counts them, then returns 100 rows unpivoted. The set comes back `complete:false`.
2. The formulas render and miss the incomplete held set, so `/page-code/aggregates` is sent with 4 items, run one after another:
   - MAXIFS: `rows(…,5000)` makes **30 statements** and loads 3000 rows into Node. `num('2026-…')` throws, so the result is `''` (blank).
   - SUMIFS Total: cache hit, JS sum.
   - SUMIFS Tax: cache hit.
   - SUMIFS Paid: **25 more statements**, 2500 rows.
3. Tap: the held set is incomplete, so the server runs the action. That is 1 `get` (event record) + 1 `list(limit 1)`, and returns the **oldest** invoice. If the action writes, all held sets reload (5 more statements).

Total: 2 dependent HTTP round trips before the totals show, **~60 SQL statements** each scanning about 3000 rows with `md_record_access` per row, ~5,500 full rows shipped to Node, plus formula fields per row. If Paid rows exceeded 5000, SUMIFS would show **0**.

**After:**
- Page load, one POST, one statement for the whole object:

```sql
WITH access_fast AS MATERIALIZED (SELECT md_object_access_fast($1,$3,$2,'read') AS fast),
base AS (
  SELECT nr."f_date", nr."f_total", nr."f_tax", nr."f_status"
  FROM md_records r JOIN "md_object_<inv>" nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
  WHERE r.tenant_id=$1 AND r.object_api=$2 AND NOT r.is_deleted AND NOT nr.is_deleted
    AND nr."f_till" = $4::uuid
    AND <fastRecordAccess('$1','$3','read')>)
SELECT max(f_date)                          AS maxifs_date,   -- typed: '2026-11-29'
       COALESCE(sum(f_total),0)             AS sum_total,
       COALESCE(sum(f_tax),0)               AS sum_tax,
       COALESCE(sum(f_total) FILTER (WHERE f_status = $5::text),0) AS sum_total_paid
FROM base;
```

- The held set (if still wanted for instant taps) becomes 1 keyset statement of ≤500 ids plus one hydrate.
- Tap: the `$.prefetch` at the action start runs `SELECT r.id FROM base ORDER BY created_at, id LIMIT 1`, then `get`.
- After a write, the 4 values come back with the result, with no extra POST.

Total: **1 round trip, 1-2 statements**, nothing but 4 scalars shipped. With index `(tenant_id, f_till, f_date)` the MAX is an index probe. Per-row `md_record_access` still applies whenever today's rules require it. That cost is inherent to the security model and is not changed here.

---

## D. Phased implementation (small PRs)

| PR | Scope | Risk | Tests to add |
|---|---|---|---|
| 0. Measure | Count SQL statements and time per request: wrap `db.query` inside `withRecordReadScope` (record-read-scope.ts) and add `Server-Timing: sql;desc=N` to `/page-code/sets`, `/aggregates`, `/execute`, `/records-batch`. Add a seed script (extend `apps/server/scripts/bulk-save-sql-smoke.mjs` pattern) creating 10k Invoices across tills, with and without a Master-Detail field. Browser: extend `pageTimings.ts` with request counts. | none | baseline numbers recorded in the PR |
| 1. Correctness, no new SQL | (a) Stop turning aggregate errors into 0: PCR:782 returns an error marker, BRT:186/196/199 shows blank or error. (b) Type-aware MIN/MAX in `aggregateRows`: dates compare as ISO text and return their type; the compiler `kindOf` for MINIFS/MAXIFS returns the field's kind (GC:152). (c) Skip the JS `rowMatches` for criteria the SQL already applied (PCR:342). (d) `ServerScope` forgets everything on any write or Flow. (e) Child sets: page each chunk or lower the chunk size so 100-row clamping can't truncate (PCR:569). | low; behaviour changes only where the result is wrong today | server: MAXIFS date returns a date; lookup-path SUMIFS equals the COUNTIFS rows; >5000 shows an error, not 0; GETRECORD after a child create sees the fresh roll-up. web: extend `sumifsDate.test.ts`, `formulaDateCompare.test.ts` |
| 2. `prepareRecordQuery` extraction | Pure refactor of `listInScope`. | medium (central code) | golden tests: generated SQL and params identical before and after for a matrix of filters; run the existing `native-object-runtime-sql-smoke.mjs` and tenant-isolation suite |
| 3. `records.read` aggregate + first + ids | New SQL op with typed results and fallback to the old path when not eligible. Wire `ServerScope.agg/getRecord/list` and `pageCodeAggregates`. Migrate `aggregateFiltered`. | medium: numeric rounding (SQL numeric vs JS float); unreadable-field semantics | **parity harness against real Postgres**: for random data and criteria, old path == new path for COUNT/SUM/AVG/MIN/MAX/first across number/date/text/lookup-path/blank/wildcard criteria, for users with full, owner-only, sharing-rule and record-type-restricted access (security parity). Negative tests: unreadable criterion field and unreadable aggregate field |
| 4. Batch per object | `pageCodeAggregates` groups items by object into one `read` with FILTER clauses. | low | statement-count assertion: N aggregates on 1 object = 1 statement (same style as `pageCodeSetBased.test.ts` counting `$`) |
| 5. Read plan + page-load bundle | `ReadNeed` in GC and `compilePage`, `readPlan` in `PageCode`/`ServerPageCode` (pageCode.ts:25, 216). `/page-code/sets` returns `values`, and the browser seeds `aggregates`. Bump `PAGE_CODE_VERSION`. | medium: old builds must keep working (plan absent → today's path) | web: `pageSharedAggregates.test.ts` (plan contents), `pageCode.test.ts` (no `/aggregates` POST at load when the plan covers it) |
| 6. Row families (GROUP BY ANY(ids)) | Grid per-row aggregates. | medium | 60 cards = 1 request and 1 statement |
| 7. Action prefetch | Hoisting rules plus deferred errors. | medium-high (semantics of order and IFERROR) | `pageCodeSetBased`-style tests: the prefetch never runs a read after a write it depends on; errors surface at the same step |
| 8. Indexes | Sargable typed equality (QB), btree text, `created_at` index, index advisor at publish. | medium: query plans change; needs EXPLAIN on a prod-like dataset | EXPLAIN-based smoke script asserting an Index Scan for `eq` on reference |
| 9. Single read scope for `/records-batch`, later merged into `/page-code/load` | | low | `recordBatch.test.ts` |
| 10. Loose ends | Bulk `removeMany` for FOREACH DELETE (PCR:405); batch the formula-field cross reference (RE:413). | low-medium | statement counts |

**Existing tests:**
- `apps/server/test/*.test.ts`: `pageCodeSetBased`, `pageCodePlain`, `formulaLimits`, `formulaBlankAsZero`, `pageSource*`. These are unit tests with fake `$`, no DB.
- `apps/server/test/system/backend.test.mjs`, `native-values.test.ts`.
- SQL smoke scripts in `apps/server/scripts/*-sql-smoke.mjs`. These need a real DB, e.g. `native-object-runtime-sql-smoke.mjs`, `bulk-save-sql-smoke.mjs`.
- Web: `pageCode.test.ts`, `pageSharedAggregates.test.ts`, `sumifsDate.test.ts`, `formulaDateCompare.test.ts`, `recordBatch.test.ts`, `liveChanges.test.ts`, `bulkSaves.test.ts`.
- `test:unit` runs only the listed files (root `package.json:12-22`), so new tests must be added there.
- **No test exercises `ServerScope` against real SQL, and none compares access parity between list and aggregate.** That gap is the main risk: PR 3 needs a real-Postgres parity suite.

**Before/after measurements**, on fixed seeds of 1k, 5k and 20k rows, fast and slow access paths:
- HTTP requests until the totals are visible (browser network log, `pageTimings`)
- SQL statements per request (PR 0 counter)
- p50/p95 latency of `/page-code/sets`, `/aggregates` and `/execute` (`Server-Timing`)
- Rows shipped to Node (sum of `rows.length` in `listInScope`)
- `pg_stat_statements` total time per query shape

---

## E. Open questions for the owner

1. **Unreadable aggregate field:** today SUMIFS over a field the user cannot read silently gives 0 (the field is absent from rows). Should the new path keep 0, show blank, or raise an error? Flows already treat it as an error (formula-sql-runtime.ts:239).
2. **MIN/MAX with no matching rows:** keep 0 for numbers (Excel-like)? For dates, blank?
3. **Above the old caps:** with SQL aggregates the 5000 limit disappears. Should FOREACH (500) and collections (200) keep their caps, or move to a higher configurable limit?
4. **GETRECORD order:** keep "oldest first" as the default (needed for compatibility)? The owner said syntax must not change. Is an *optional* trailing argument (e.g. `ORDERBY(CreatedDate, "desc")`) acceptable as a purely additive feature, or must "latest" be solved some other way?
5. **`CreatedDate` vs `CreatedAt`:** which system field names must work in criteria and in MIN/MAX? Today neither is filterable through `filters`, and `CreatedDate` is not on server rows. Should both become first-class system fields in the SQL builder?
6. **Numeric precision:** accept SQL `numeric` results, which are exact and may differ in the last digits from today's JS float sums, with the 1e9 rounding used in Flows?
7. **Automatic indexes:** may publish create composite indexes automatically (storage and write cost), or only suggest them in Object Manager?
8. **Promoting `extras` fields to typed columns** for indexability: is a background migration acceptable?
9. **Held sets vs SQL totals:** once totals come from SQL, should held sets stay (instant offline-ish taps) or shrink to what taps actually need?
10. **Slow access path:** objects with Master-Detail fields always pay per-row `md_record_access` (about 2 ms/row). Is extending `md_object_access_fast` to cover Master-Detail (inherit parent access) in scope? It is a security-model change and needs a separate review.
