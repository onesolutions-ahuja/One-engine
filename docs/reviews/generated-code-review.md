# Generated page code ("TS conversion"): review against hand-written quality

Review only. No repo file was changed and nothing was committed.

**Paths.** All paths are relative to `one-engine/`.
- `GC` = `apps/server/src/page-compiler/code/generateCode.ts`
- `PC` = `apps/server/src/page-compiler/code/pageCode.ts`
- `CP` = `apps/server/src/page-compiler/compilePage.ts`
- `FL` = `apps/server/src/page-compiler/code/formulaLibrary.ts`
- `FD` = `apps/server/src/page-compiler/code/formulaDictionary.ts`
- `PCR` = `apps/server/src/system-support/page-code-runtime.ts`
- `RE` = `apps/server/src/system-files/record-engine.ts`
- `BRT` = `apps/web/src/core/pages/PageCompiler/pageCodeRuntime.ts`
- `CPR` = `apps/web/src/core/pages/PageCompiler/CompiledPageRuntime.tsx`
- `CPS` = `apps/web/src/core/pages/PageCompiler/compiledPageStore.ts`
- `CSL` = `apps/web/src/core/pages/PageCompiler/compiledSourceLoader.ts`

**Labels.**
- **[measured]**: I ran the real compiler and runtime code on the inputs below.
- **[code]**: read in the code and traced end to end.
- **[likely]**: follows from the code but was not run against Postgres.
- **[unverified]**: could not settle it here.

**How it was run.** The compiler and the runtimes run locally under `tsx`. The scratch harness is in `/tmp/review/`, outside the repo:
- `gen.ts` compiles the three pages; the generated modules are saved as `*.generated.js`.
- `harness.mts` holds a counting fake RecordEngine.
- `run1.mts` to `run5.mts` are the runs.

The fake RecordEngine behaves like the real one where it matters: it clamps every read to 100 rows, returns the total, and pages with a cursor. Each `records.list` and `records.get` call stands for **at least one** SQL statement. In the real `RE`, one `list` is one large CTE statement, plus one query per row per cross-object formula field. So the SQL counts below are **lower bounds**.

To load `react`/`esbuild` I symlinked them in `/home/claude/node_modules`, outside the repo. Those links have since been removed.

**The bar.** The owner's own hand-written till is `docs/examples/till-handwritten.tsx`:
- Page open is ONE `/bootstrap` request.
- Each action is ONE request.
- Totals are plain arithmetic on rows already in memory.
- Category and search filtering happen in memory.

---

## 0. Summary

**What is already at the bar:**
- Totals over held rows (the open cart) are worked out in the browser with no request, the same as hand-written.
- Typing in a field recalculates with 0 requests.
- Taps are predicted at once, and identical aggregate calls on one page share one key.
- A popup starts with the till's held rows (`sharedSets`, BRT:113-144).
- Loop saves are bulk saves.

**What is far below the bar:**
- Every read of data the page does not already hold.
- Every action on the server.
- The page-open sequence.

Two examples:
- One "+1 on a product" tap costs **16 record-engine calls, all sequential, 33 rows**. A hand-written app needs **2-3 statements**.
- The sales report shows 9 totals and 60 per-card totals. It costs **~90 record-engine reads and ~3,500 rows shipped to Node**, and gives two wrong values (blank and 0). Hand-written, it is **3-4 statements in 1 request**.

**Counts:**
- **30 items in the final list: 12 NEW, 18 also in the previous audit.** Some of the 18 are corrected or extended here.
- **Previous audit, claim by claim (section 6): 3 WRONG**, the rest CONFIRMED or UNVERIFIED.

---

## 1. Inputs used

There is no real page JSON in the repo: till pages live in the DB (`docs/HANDOFF-till-qa-2026-11-18.md:6-14`). I built three pages from:
- the real till formula in `apps/web/test/pageCode.test.ts:22`;
- the till features described in the QA handoff (option picker, split payment, sales totals by Today and INV/SRN, cash/card from `CashLedger`);
- the object shapes in the app seeders.

The full definitions are in `/tmp/review/pages.mts`.

| Page | Components | Data |
|---|---|---|
| **Till sale screen** (`smart_till`) | **CategoryTabs:** Category, sorted by SortOrder.<br>**ProductGrid:** Product, Active. Price label; "Options" badge `COUNTIFS(ProductOptionGroup, Product, @Product.Id, Active, TRUE)`; click = the real till add formula plus the option-group check.<br>**SaleCart:** CartLine, auto session scope. Subtotal, discount, total and items as SUMIFS; line image `@Product.ImageUrl`; `+1` action.<br>**TotalLabel**<br>**PayButton:** disabled by COUNTIFS; click = GETRECORD + SCREEN popup.<br>**ClearButton:** FOREACH DELETERECORD + UPDATERECORD. | 15 categories, 60 products, 10 with option groups, 1 open cart with 5 lines |
| **Payment popup** (`smart_till_payment`) | Due (`@Cart.Total`), Paid (`SUMIFS(CashLedger…)`), Left, Change (`VALUE(@ThisPage.Tendered.Value) - SUMIFS(Cart…)`).<br>**Cash button:** GETRECORD cart, CREATERECORD Invoice, FOREACH CartLine → InvoiceLine, FOREACH CartLine → Sold, CREATERECORD CashLedger, UPDATERECORD Cart, PRINT, CLOSESCREEN. | the same cart, 6 lines |
| **Sales report** (`smart_till_sales`) | Today's invoices table.<br>Gross, Count, Average, Biggest, Refunds: Invoice, TODAY, INV/SRN.<br>Last sale `MAXIFS(Invoice, InvoiceDate, TillId, @ThisPage.Till.Id)`.<br>Cash and Card: `SUMIFS(CashLedger…)`.<br>By category `SUMIFS(InvoiceLine, LineTotal, Product.Category, …)`.<br>A Product card grid with `SUMIFS(InvoiceLine, Quantity, Product, @Product.Id)` per card. | 600 invoices (300 today), 1,800 lines, 600 ledger rows, 60 products |

**Generated code: excerpts that matter** (from `/tmp/review/till.generated.js`, `payment.generated.js` and `sales.generated.js`):

```js
// Till: ProductGrid:click (server and browser run this same function)
if (((await $.count("Cart", {SessionKey: $.sessionId, Status: "Open"})) === 0)) { await $.create("Cart", …); }
sc = await $.getRecord("Cart", {Status: "Open", SessionKey: $.sessionId});              // same rows again
if (((await $.count("ProductOptionGroup", {Product: $.event("recordId"), Active: true})) > 0)) { … }
line = await $.getRecord("CartLine", {Cart: (sc?.Id ?? ""), …});
… await $.update("CartLine", …);
c = await $.getRecord("Cart", {Id: (sc?.Id ?? "")});                                      // re-read sc
await $.update("Cart", (c?.Id ?? ""), {Subtotal: (await $.sum("CartLine", "LineTotal", {Cart: …, Status: "Open"})),
                                       Total: ((await $.sum("CartLine", "LineTotal", {…})) - (c?.DiscountAmount ?? 0))});
// recordSets of the till page: CartLine is held twice (by session, and as children of the Cart)
{ key: "CartLine|session_key__c=$.sessionId&Status=\"Open\"", … },
{ key: "CartLine||Cart<Cart|SessionKey=$.sessionId&Status=\"Open\"", parent: {…}, criteria: ($) => [] },

// Sales: one call per formula, the same criteria three times, and a per-row aggregate
"Gross": $.sum("Invoice", "Total", {InvoiceDate: F.TODAY($), InvoiceType: "INV"})
"Avg":   $.average("Invoice", "Total", {InvoiceDate: F.TODAY($), InvoiceType: "INV"})
"Biggest": $.max("Invoice", "Total", {InvoiceDate: F.TODAY($), InvoiceType: "INV"})
"LastSale": $.max("Invoice", "InvoiceDate", {TillId: $.till("Id")})       // held set: ALL invoices of the till
"RowTotal:soldText": (row, $) => $.sum("InvoiceLine", "Quantity", {Product: (row?.Id ?? "")})  // per card
```

---

## 2. Per page, per event: generated vs hand-written

Columns:
- **Req**: browser→server requests.
- **Calls**: record-engine reads and writes (each ≥1 SQL statement).
- **Rows**: rows shipped from the record engine (all fields).
- **Waits**: dependent sequential steps.

Unless noted, the numbers are **[measured]** with the harness. "HW" is a hand-written expert implementation of the same screen.

### 2.1 Till sale screen

| Event | Generated: Req / Calls / Rows / Waits | Hand-written: Req / SQL / Rows / Waits | What causes the gap |
|---|---|---|---|
| **Page open** | **6** data requests: records-batch (Category, Product, Cart parent lookup); CartLine list after the parent is found; `/sets` #1; Product mention lookup; `/aggregates` with **60 items**; `/sets` #2.<br>**~72** calls: 5 lists + 3 (sets #1) + **60 COUNTIFS** + 4 (sets #2).<br>**~170** rows.<br>**3-4** waits: sets ∥ sources → cart parent → cart lines; render → aggregates; +120 ms → sets #2. | **1** request (`/bootstrap`).<br>**3-4** SQL: categories; products with `EXISTS(option group)` as `hasOptions`; open cart + lines joined to the product image.<br>~71 rows, only the columns used.<br>**1** wait. | Before the shown-rows set exists, each card asks the server: 60-item POST, 60 SQL [measured `run3`]. Then `shownChanged` reloads **all** sets (BRT:617-630). CartLine is fetched **3 times** (data source + 2 held sets) [measured]. The session-parent lookup is a waterfall (CSL:51-56). |
| **Tap a product already in the cart** | **1** / **16** / 33 / **16** (all `await`ed in order) | **1** / **2-3** SQL: `UPDATE cart_line SET qty=qty+1 … RETURNING`, `UPDATE cart SET subtotal=(SELECT sum…) … RETURNING` / ~6 rows / 1 | `count Cart` + `getRecord Cart` read the same row twice. `getRecord Cart Id` re-reads it. Every write is followed by a `get`. After the save, **4 held sets** reload, including ProductOptionGroup, which nothing changed. |
| **Tap a new product** | 1 / 16 / 35 / 16 | 1 / 2-3 (`INSERT … RETURNING`, cart update) | same as above |
| **Tap a product with options** | 1 / 5 / 4 / 5 | **0** (`hasOptions` already loaded) or 1 | The COUNTIFS for options is a server read on every tap. |
| **+1 on a cart line** | 1 / **12** / 24 / 12 | 1 / 2 | The event row is read **twice**: `loadEventRecord` and then `GETRECORD(CartLine, Id, @recordId)` (PCR:175-185 + GC:677-686). Then 3 set reloads. |
| **Clear sale (5 lines)** | 1 / **13** (5 separate `remove`) / 8 / 13 | 1 / 2 (`DELETE … WHERE cart=$1`, `UPDATE cart`) | `removeWhere` deletes one row at a time (PCR:405-413), although `removeMany` exists (RE:1172). |
| **Pay (opens popup)** | 1 / 2 (advisory lock + list) / 1 / 2 | **0**: the cart id is in memory | A read-only GETRECORD sets `data=true` (GC:681). So the tap still POSTs `/execute`, opens a transaction and takes the advisory lock. |
| **Category tab change** (grid filtered by tab) [code] | 3 requests: products page; `/aggregates` for every card of the new category not yet covered; `/sets` reload of **all** sets (4 SQL). ~55+ calls. | **0** (in-memory filter, as in `till-handwritten.tsx:55-59`) or 1 request with 1 SQL | BRT:372-375 marks shown rows as changed, and the display falls back to per-row server aggregates until the reload lands. |
| **Typing** (search or any input) | 0 extra for formulas (at bar). Data sources reload only when their filter reads the key (CPS:282-286). | 0 | at bar |

### 2.2 Payment popup

| Event | Generated | Hand-written | What causes the gap |
|---|---|---|---|
| **Open** | **1** request (`/sets`) / **6** calls: **3 Till lookups** (NamedDevice ×3) + CashLedger + Cart + CartLine / 9 rows. The first draw is instant from the shared held sets (good). | **0**: cart and lines are already in the till's memory | Each request re-resolves the till because the page uses `$.till` (PCR:627, 212-217, 652-679; BRT:519-531). |
| **Typing the tendered amount** | 0 / 0 (at bar) | 0 | — |
| **Cash (6 lines)** | **1** request / **18** calls + 3 identity queries. Writes: create Invoice + get; list lines; createMany + **read-back list**; updateMany + **read-back list**; create CashLedger + get; update Cart + get. Then 2 set reloads, plus the 3 Till lookups. 25 rows. ~18 sequential waits. Afterwards the till page runs `loadSets()` again (CPR:287-289) and reloads the cart list: **+1-2 requests**. | **1** request / **5** SQL in one transaction: `INSERT invoice RETURNING id`; `INSERT invoice_line SELECT … FROM cart_line WHERE cart=$1 AND status='Open'`; `UPDATE cart_line SET status='Sold' …`; `INSERT cash_ledger`; `UPDATE cart`. Returns only the ids and the new empty cart. | Writes are followed by re-reads (`saved`/`savedMany`, PCR:352-360, 448-464). All sets reload. The Till and identity are resolved again on every request. |

### 2.3 Sales report

| Event | Generated | Hand-written | What causes the gap |
|---|---|---|---|
| **Open** | **3-4** requests: records-batch (today's invoices, products); `/sets`; `/aggregates` with 9 + 60 items.<br>**~90** calls in total:<br>- `/sets`: 3 Till + **5 pages of Invoice** for `Invoice|TillId`, **502 rows** to compute ONE `MAX`. The set is incomplete above 500 rows, so the browser asks the server again.<br>- Header aggregates: 3 Till + 15 lists, **1,203 rows** loaded into Node.<br>- Per-card SUMIFS: **60 separate lists, 1,802 rows**.<br>About **3,500 rows** shipped to Node in all. | **1** request / **3-4** SQL:<br>(a) the invoice page;<br>(b) `SELECT sum(total) FILTER (WHERE type='INV'), count(*) FILTER(…), avg(…), max(…), sum(total) FILTER (WHERE type='SRN') FROM invoice WHERE invoice_date=$today`;<br>(c) `SELECT method, sum(amount) FROM cash_ledger WHERE entry_date=$today GROUP BY method` + `SELECT max(invoice_date) FROM invoice WHERE till_id=$1`;<br>(d) `SELECT product, sum(quantity) FROM invoice_line WHERE product = ANY($ids) GROUP BY product`.<br>~25 numbers + 50 rows. | Every aggregate loads full rows into JavaScript (PCR:340-342, FL:108-117). One statement per formula, run one after another (PCR:771-783). Per-row N+1. |
| **Values shown** | **Last sale = blank.** MAXIFS on a date: `num()` throws, the server answers `""`. **By category = 0.** The criterion `Product.Category` is rejected by the `/aggregates` validator. Above 5,000 rows **Gross = £0.00** [measured `run4`: 51 calls, 5,001 rows, value `""`]. | correct | see §5 |

---

## 3. Patterns below the bar (generator and runtime), with examples

Each pattern: formula → generated → target. "HW" means hand-written.

**P1. Aggregates are computed in JavaScript over full rows.**
- Where: GC:283-297 emits `$.sum/$.max(...)`. PCR:330-343 runs `rows(O, criteria, 5000)`: pages of 100 (PCR:284-297), then `aggregateRows` (FL:108-117).
- Example: `=MAXIFS(Invoice, Total, InvoiceDate, TODAY())` → `$.max("Invoice","Total",{InvoiceDate:F.TODAY($)})` → up to 50 `list` statements and 5,000 full rows, then `Math.max`.
- Target: `SELECT max(total) FROM invoice WHERE … AND <access predicate>`, one statement and one value.
- Only COUNTIFS uses SQL (`list(…,1)`.total, PCR:333-338).

**P2. One query per formula, run one after another.**
- Where: PCR:771-783 (`for … await scope.agg`). In actions, every read is `(await …)` in source order (GC:296, 685).
- Example: the 9 sales header totals → 9 items → sequential statements. Only items with identical criteria share one row load.
- Target: group by object and emit one statement with `FILTER (WHERE …)` per item (see the previous audit, C.1).

**P3. Per-row aggregates (N+1).**
- Display formulas never get a held set for `row.Id`. `noteSet` handles the row Id only when `scope.row==='$.row'`, i.e. in actions (GC:327-331).
- Example: `=SUMIFS(InvoiceLine, Quantity, Product, @Product.Id)` on 60 cards → 60 `/aggregates` items → 60 statements, 1,802 rows [measured].
- Target: one `GROUP BY product … WHERE product = ANY($shownIds)`.

**P4. Page-open race: N wasted per-row aggregates before the shown set arrives.**
- BRT:372-375 sends to `serverAggregate` (5 ms timer) while `shownChanged` waits 120 ms (BRT:619).
- Measured: posts were `/sets (shown:0)`, then `/aggregates (60 items)`, then `/sets (shown:60)` [`run3`].
- Target: send the shown ids with the source rows, or have the first `/sets` read the shown rows in the same request.

**P5. A shown-rows change reloads ALL held sets.**
- BRT:628 calls `api.loadSets()` with no filter, and the server reloads every set (PCR:595-599).
- Effect: a category switch re-reads Cart, both CartLine sets and the option groups.
- Target: reload only the sets whose parent is `@shown:<Object>`.

**P6. The same rows are fetched several times.**
- The SaleCart data source reads CartLine through records-batch (CSL:72-101).
- The page code holds `CartLine|session…` and `CartLine||Cart<…`. `reduceSets` (PC:32-42) merges only when both have the same parent, so one session-scoped set and one cart-child set survive.
- The mention lookup re-reads Product rows that the ProductGrid source already holds (smartFieldMentions.ts:278-300).
- Target: one read per entity per page open, shared by lists, totals and taps.

**P7. Two dependent round trips for totals at page open.**
- Totals are only discovered when formulas render (BRT:174-201). The compiler already knows them (CP:162-178, 400-405) but uses them only for stats.
- Target: send the page's aggregate plan with `/sets` and answer it in the same request.

**P8. After any write, every held set is reloaded, and child sets reload in sequence.**
- Where: PCR:743, 598-599.
- Example: a CartLine tap reloads ProductOptionGroup [measured].
- Target: reload only sets on objects that were written or roll-up parents, or return the changed rows only.

**P9. Every write is followed by a re-read.**
- `saved()` does `records.get` after each create or update (PCR:352-360). `savedMany` lists all written ids again (PCR:448-464).
- Target: `INSERT/UPDATE … RETURNING`, or have the record engine return the saved row.

**P10. Redundant reads inside one action.** Four forms:
- (a) The event row is read twice: `loadEventRecord` (PCR:175-185), then `GETRECORD(X, Id, @recordId)` is a separate `get`, because the read cache is not seeded with the event row [measured: `get CartLine` twice].
- (b) `IF(COUNTIFS(Cart,…)=0, CREATERECORD…)` + `GETRECORD(Cart, same criteria)` gives two statements for one row. The keys differ: `count:` vs `first:`, and the JSON key order differs too (PCR:312, 335).
- (c) `GETRECORD(Cart, Id, sc.Id)` re-reads a row that was just read, with no write to Cart in between.
- (d) Independent reads (`count Cart`, `count ProductOptionGroup`; `GETRECORD Till` vs `GETRECORD Customer`) are awaited in sequence (GC:685).
- Target: seed the cache with the event row; compile "exists then get" as a single get; hoist independent reads with `Promise.all`, or into one batched prefetch.

**P11. Request overhead repeated on every request.**
- `scopeFor` (PCR:613-629) runs `loadTill()` whenever a `deviceKey` comes in: `findDeviceTill` = list + get Location, and `findMirrorKey` = 1-2 lists (PCR:652-679).
- The browser sends the device key with every `/sets`, `/aggregates` and `/execute` once the page mentions `$.till`/`$.device` anywhere (BRT:519-531).
- An identity read is 3 queries (`trustedFormulaSession`, formula-data-action-runtime.ts:24-27) on every tap that reads the user.
- Measured: 3 NamedDevice lists on every popup open, tap and aggregates batch.
- Target: resolve the till and the identity once per device session (signed, or cached per request scope with invalidation). A hand-written app keeps them in memory.

**P12. Loop deletes run one by one.**
- `removeWhere` calls `remove` per row (PCR:405-413), although `removeMany` exists (RE:1172).
- Target: one `DELETE … WHERE id = ANY($ids)`.

**P13. Every row ships all fields.**
- Held sets, sources, aggregate row loads and read-backs use `records.list` and return every readable field.
- The compiler knows the fields each formula reads (`references` in the compiled formula) but sends no field list.
- Target: project only the fields that are used (keep RBAC field checks).

**P14. Browser re-renders the whole page.**
- Every compiled component subscribes to the single global `code.version` (CPR:463-472, 1023-1024).
- `changed()` (BRT:161) fires on any set load, aggregate answer, tap or live patch. So **every** component re-renders and re-runs **all** of its formulas, for every row (60 cards × 2 formulas), and `formulasFor` loops over every formula key per component (BRT:567-576).
- Each `$.sum` call over held rows also rebuilds a merged Map, filters it and **sorts it by CreatedAt** (BRT:382-387). The sort is useless for an aggregate.
- Target: version counters per set and per aggregate; one memoised value per (set, criteria) per change.

**P15. Totals blank out after every save, and cost a second round trip.**
- `forgetAggregates` *deletes* the cached server totals of written objects (BRT:236-241, 781). The next render throws `NotHeld`, so the component shows blank until a new `/aggregates` answer arrives.
- Measured: `£42.00 → NotHeld → £42.00`; posts were sets, aggregates, execute, aggregates [`run3` 4b].
- Target: return the new totals with the `/execute` result. Never blank a total that is still valid.

**P16. Cross-object formula fields are N+1 inside `list`.**
- `applyFormulaFields` runs per record, sequentially. `referenceCache` lives for one record only (RE:397-404, 1751-1758). `fetchCrossReference` is one query per record per field (RE:413-445).

**P17. Equality filters are not sargable, and `exactIndexedFields` is never used.**
- QB:418-432 and QB:247 [likely: needs EXPLAIN].

**P18. Deeper lookup hops are N+1, and each component does its own lookups.**
- `resolveCollectionMentionRows` batches the first hop only. Deeper hops call `getRecord` per id, 8 at a time, up to 300 (smartFieldMentions.ts:301-325).
- Every `CompiledComponentNode` resolves its own mentions (CPR:485-512) and its own bound record (`useRelationshipMentionContext`, re-run on every `source.version`).

**P19. A device step runs the action twice.**
- LOCATION/CREATEPDF re-POSTs `/execute` and the whole action runs again (BRT:745-749).

**P20. Records-batch reads are independent on the server.**
- `Promise.all` of `listRecordsFor` (server.ts:3078-3091). Metadata and RBAC are not shared within the batch (soloScope [unverified]).

---

## 4. Correctness issues found

| # | Issue | Evidence | Status |
|---|---|---|---|
| C1 | **SUMIFS over >5,000 rows shows £0.00.** AVG, MIN and MAX show blank. The error is swallowed. | PCR:341 throws, PCR:782 gives `''`, BRT:186/196 map it to 0 (SUM/COUNT) or `''`. [measured `run4`] | prev (corrected: only SUM shows 0) |
| C2 | **MIN/MAX of a Date gives blank on the server and an error in the browser.** The compiler types it as a number, so `MAXIFS(…date…) > TODAY()` is numeric logic. | FL:110 `num()`, FL:33. [measured: server `""`, browser throws `Expected a finite number`]. GC:152. | prev |
| C3 | **Lookup-path criteria or value fields.** In **display**, the `/aggregates` validator rejects any dotted name: `key.test(pair[0])` and `key.test(item.field)` (PCR:774-779). SUMIFS and COUNTIFS **both** show 0. In **actions**, COUNTIFS = 360 but SUMIFS = 0, because the JS `rowMatches` re-filter cannot read `Product.Category` (PCR:342, FL:96-106). | [measured `run2`] | prev (corrected); the value-field part is NEW |
| C4 | **Related values in actions are blank on the server.** `@CartLine.Product.Name` compiles to `$.m($.row, …)`. On the server, `$.row` is the re-read row with no `__mentionValues`, so the value is `''` (PCR:274-278). The browser prediction shows the name, but the saved record gets a blank. | GC:277-280, PCR:274-278, BRT:323-337. [compiled in `run5`] | NEW |
| C5 | **IFERROR catches `NotHeld`.** In a tap prediction, `IFERROR(SUMIFS(...),0)` continues with 0, so the optimistic write or popup can be wrong until the server corrects it. In display, the fallback flashes while loading. On the server, IFERROR also hides the >5,000 error (silent 0). | FD:60-62, BRT:397-405, 703-709 | NEW |
| C6 | Live-change refresh re-asks only the **first 100** totals (`slice(0,100)`). The rest stay stale until a reload. | BRT:215 | NEW |
| C7 | Totals over written objects go blank after every save (P15). | BRT:236-241. [measured] | NEW |
| C8 | Stale read cache within an action: `forget()` clears only the written object, so a cached `GETRECORD(Cart, Id, x)` is served after a CartLine write updates Cart roll-ups or Flows run. | PCR:137, 358, 368. [code; staleness needs a DB test] | prev |
| C9 | Child sets are cut at 100 per chunk (`list` clamps 500 to 100), so they are flagged incomplete. | PCR:569, RE:1432 | prev |
| C10 | GETRECORD without an order returns the **oldest** match (created_at ASC). | PCR:312-314, RE:1606 | prev |
| C11 | JS float sums for currency (`0.1+0.2`) are written back by `UPDATERECORD(Cart, Total, SUMIFS(…))` and compared with `=`. | FL:111. [likely; depends on the numeric scale the record engine stores] | NEW |
| C12 | A list whose filter is not server-filterable reads **100 rows** and filters them in the browser. `total = records.length`, so rows past the first 100 (by created_at) silently vanish. | CSL:89-97. [code; which filter shapes reach this branch is unverified] | NEW |
| C13 | The read-only Pay action still runs a server transaction and lock (P10/Pay). This is not wrong, but it serialises taps behind the session lock (PCR:737-738). | GC:681 | NEW (perf/UX) |
| S1 | **Security:** `/page-code/aggregates` accepts any object, field or criteria. It is not tied to the published page (PCR:766-786, PageScriptController.ts:236-243). Reads still go through `records.list` RBAC, so I found **no leak beyond the list API**. But the endpoint is a general aggregate oracle for any App reader. | [code] | NEW (observation) |
| S2 | `$.sql` in hand-edited page code bypasses record access and skips live notices. Builder formulas cannot emit it. | PCR:154-170 | prev |

---

## 5. Prioritised list "to reach hand-written quality"

Legend: **PREV** = in the previous audit (possibly corrected or extended). **NEW** = not in it.

| # | Problem | Evidence | Target behaviour | How to verify | Prev/New |
|---|---|---|---|---|---|
| 1 | Aggregates load full rows into JS. SUM/AVG/MIN/MAX are not SQL. Paging is quadratic. | P1; PCR:284-343, RE:1678-1694; `run2`: 1,203 rows for 9 totals | One `records.read(aggregate)` statement per object, using the list access predicate, typed results and `FILTER` per item | Statement counter: 9 header totals = 1 statement per object, 0 rows to Node; parity suite on real Postgres | PREV |
| 2 | Silent wrong values: >5,000 gives 0/blank; date MIN/MAX gives blank or an error; lookup paths give 0; errors map to 0 | C1-C3 | SQL aggregates with no cap; typed MIN/MAX; dotted paths allowed and pushed to SQL; errors shown as errors, never 0 | Tests: 5,200 rows SUMIFS = correct; MAXIFS date = `YYYY-MM-DD`; COUNTIFS = SUMIFS row set for `Product.Category`, in display and action | PREV (corrected) |
| 3 | Per-row aggregates are N+1, and display formulas never batch | P3; GC:327-331; `run2`: 60 statements | One `GROUP BY <field> WHERE <field> = ANY($ids)` per row family | 60 cards = 1 request, 1 statement | PREV |
| 4 | Page-open race sends N wasted per-row aggregates, then a second full `/sets` | P4, P5; BRT:372-375, 617-630; `run3` | The first `/sets` carries the shown ids (or the sources and sets come in one bundle); a reload touches only `@shown` sets | Network log at till open: 1 bundle request, 0 `/aggregates` | **NEW** |
| 5 | Two-plus dependent round trips at page open; the aggregate plan is unused | P7; CP:162-178 | `/page-code/load` = sources + sets + aggregate values in one request | Network log: totals visible after 1 request | PREV |
| 6 | The same rows are fetched 2-3 times (data source + overlapping sets + mention re-reads) | P6; PC:32-42, CSL:72-101 | One entity cache per page: lists, totals and taps read the same rows | Count CartLine reads at open = 1 | **NEW** |
| 7 | Per-request overhead: the Till is resolved (3-4 reads) and the identity (3 queries) on every `/sets`, `/aggregates` and `/execute` | P11; PCR:212-217, 613-629, 652-679; BRT:519-531; `run1` | Resolve once per device session; send a signed till context; skip it when the request does not read it | Calls per popup open: 6 → 3; per aggregates batch: no NamedDevice reads | **NEW** |
| 8 | All held sets reload after any write; child sets load in sequence | P8; PCR:743, 598-599 | Reload only written objects and their roll-up parents, or return deltas | A CartLine tap does not read ProductOptionGroup | PREV |
| 9 | Each write is followed by a re-read; bulk writes are read back with lists | P9; PCR:352-360, 448-464 | `RETURNING` from the record engine | Cash button: 18 → ≤8 calls | PREV |
| 10 | Redundant reads in actions: event row twice; exists-then-get; re-get by Id; independent awaits in sequence; read-only actions still POST | P10; PCR:175-185, 312/335; GC:296/681/685 | Seed the read cache with the event row; one get for "exists then get"; `Promise.all` or one prefetch for independent reads; GETRECORD + SCREEN on held rows needs no `/execute` | "+1" tap: 12 → ≤4 calls; Pay = 0 requests when the cart is held | **NEW** (sequential awaits PREV) |
| 11 | One statement per formula, run one after another (`/aggregates`, actions) | P2; PCR:771-783 | Batch per object (see 1) and run independent objects concurrently on separate statements | 9 items on 3 objects = 3 statements | PREV |
| 12 | Totals blank after each save, plus an extra round trip | P15/C7; BRT:236-241, 781; `run3` | `/execute` returns the refreshed aggregate values; keep the old value until a new one arrives | After a tap: 1 request, the total never shows blank | **NEW** |
| 13 | Server `$.m` related values are blank in actions (prediction ≠ save) | C4; PCR:274-278 | The compiler turns `@Row.Lookup.Field` into a server lookup (one batched read), or rejects it at save | Test: CREATERECORD with `@CartLine.Product.Name` saves the name | **NEW** |
| 14 | IFERROR swallows `NotHeld` and limit errors | C5; FD:60-62 | `NotHeld` passes through IFERROR (the prediction stops and the server answers); limits disappear with SQL aggregates | Test: tap with IFERROR over an unheld total predicts nothing | **NEW** |
| 15 | Whole-page re-render and recompute on any change; aggregate calls sort | P14; CPR:463-472, BRT:161, 382-387 | Version per set and per aggregate; memoised totals; no sort for aggregates | React profiler: a cart tap re-renders the cart and its totals, not 60 cards | **NEW** |
| 16 | Over-fetching all fields | P13 | Field projection from the compiled `references` | Bytes per `/sets` and records-batch fall in proportion | **NEW** |
| 17 | Stale cache after roll-ups or Flows inside an action | C8; PCR:137 | Forget everything on any write, Flow or `$.sql` | DB test: GETRECORD Cart after CREATERECORD CartLine sees the new roll-up | PREV |
| 18 | Child sets truncated at 100 | C9; PCR:569 | Page each chunk, or use a 100-row chunk with keyset paging | 150 option groups for shown products: complete = true | PREV |
| 19 | GETRECORD always returns the oldest | C10 | Optional order, or a "latest" variant (owner decision) | Test: latest invoice for a till | PREV |
| 20 | Live refresh covers only the first 100 totals | C6; BRT:215 | Loop over all of them, or use the plan-based refresh | Test: 150 totals over one object all refresh | **NEW** |
| 21 | Float currency sums | C11; FL:111 | SQL `numeric` sums; round to the field scale on write | `SUMIFS` of 0.1 + 0.2 = 0.3 exactly | **NEW** |
| 22 | A non-server-filterable list silently truncates at 100 rows | C12; CSL:89-97 | Refuse at compile time, or page on the server | Test with 150 matching rows | **NEW** |
| 23 | FOREACH DELETERECORD runs one statement per row | P12; PCR:405-413 | `removeMany` | Clear sale with 5 lines = 1 delete statement | PREV |
| 24 | Formula-field cross references are N+1 in `list` | P16; RE:397-445, 1751-1758 | Batch per field across the page of rows | Statement count of a list of 100 rows with 1 cross-object formula = 2, not 101 | PREV |
| 25 | Equality filters not sargable; `exactIndexedFields` unused | P17; QB:247, 418-432 | Typed `col = $n::uuid/text`; btree indexes | EXPLAIN shows an Index Scan for `Cart = x` | PREV [likely] |
| 26 | Hard caps fail instead of scaling (FOREACH 500, collection 200, 100 aggregate items, 20 criteria) | PCR:43, 321, 767, 775; CPS:137 | Caps become limits of SQL, not of JS | — | PREV |
| 27 | A device step runs the whole action twice | P19; BRT:745-749 | Ask for device answers before the run (the compiler knows the steps) | 1 `/execute` per LOCATION tap | PREV |
| 28 | Mention lookups: deeper hops N+1 and duplicated per component | P18 | Lookups batched per page and per hop, shared across components | Popup with 5 bound labels = 1 read | **NEW** |
| 29 | Records-batch reads do not share metadata or RBAC | P20; server.ts:3078-3091 | One read scope per batch (later merged into the load bundle) | Server-Timing per batch | PREV |
| 30 | `aggregateFiltered` checks `md_record_access` per row, with no fast path | FilteredNumericAggregate.ts:68-78 | Same access CTE as `list` | EXPLAIN / timing | PREV |

Items 1-7 and 10-13 are what separates "1 request, a few statements" from today's "6 requests, ~70-90 reads, wrong numbers".

---

## 6. Previous audit (`/home/claude/formula-sql-audit.md`), claim by claim

Line numbers in that audit are at commit `9aabf4e`. They drift by about 1 line here (for example, the clamp is now RE:1432).

| Claim | Verdict | Note |
|---|---|---|
| A.0 `list` clamps to 100 | CONFIRMED | RE:1432 |
| A.0 `authorized` CTE + `count(*)` per statement | CONFIRMED | RE:1678-1685 |
| A.0 unpivot per field via `jsonb_each`, `readNativeValueRows` | UNVERIFIED | not read |
| A.0 default order `created_at, id` | CONFIRMED | RE:1606 |
| A.0 fast-access conditions (Master-Detail etc.), "~2 ms per record" | UNVERIFIED | `system-support/record-access-fast.ts` not read |
| A.0 values bound, names from metadata (injection-safe) | CONFIRMED for the page-code path | GC:28-30, PCR:40-41, QB parameters |
| A.0 formula fields one query per record per reference | CONFIRMED | RE:397-445, 1751-1758 |
| A.0 `aggregateFiltered` numeric only, `md_record_access` per row | CONFIRMED | FilteredNumericAggregate.ts:29-31, 72 |
| A.1 COUNTIFS = `list(…,1).total` | CONFIRMED | measured |
| A.1 SUM/AVG/MIN/MAX = `rows(…,5000)` + JS, cache shared across value fields | CONFIRMED | measured (Gross/Avg/Biggest share one load) |
| A.1 GETRECORD by Id = `get`; by filters = first by created_at | CONFIRMED | PCR:299-316 |
| A.1 FOREACH cap 500 | CONFIRMED | PCR:317-323 |
| A.1 FOREACH DELETE one row at a time | CONFIRMED | measured (5 removes) |
| A.1 create/update + re-read; loop bulk + `savedMany` | CONFIRMED | measured |
| A.1 server `m()` returns `''` | CONFIRMED as a fact. The audit missed that it makes actions save blanks (C4). | |
| A.1 `$.sql` has no record access | CONFIRMED | PCR:154-170 |
| A.1 clicked row always re-read | CONFIRMED | Missed: it is read again by GETRECORD Id (P10a) |
| A.1 "`scopeFor` loads identity, connections and permissions (≤3 queries)" | **WRONG** | Identity alone is 3 parallel queries (formula-data-action-runtime.ts:25). It also omits `loadTill`: up to 4 more record reads on every request with a device key, including `/sets` and `/aggregates` (PCR:627) |
| A.1 every read is a sequential await; all sets reload after a write | CONFIRMED | measured |
| A.2 `noteSet` never holds literal-only criteria; `collectAggregates` is stats only; `reads` lists objects only | CONFIRMED | GC:337, CP:162-178/400-415, GC:596 |
| A.3 roots in parallel, children in sequence; child clamp to 100 → incomplete; shown cap 5×500 | CONFIRMED | PCR:563-601, 701-710 |
| A.3 statements serialise on one pg client | UNVERIFIED | likely |
| A.4 data layer: parallel per source, sequential pages, session-parent extra list, 4 ms / 25 batcher, server `Promise.all` | CONFIRMED | CPS:195-208/279, CSL:51-56, recordBatch.ts, server.ts:3078-3091. Separate `soloScope`: UNVERIFIED |
| A.4 browser agg uses complete held sets + JS filter + CreatedAt sort; `NotHeld` → `serverAggregate` (5 ms, 100 per POST, sequential) | CONFIRMED | BRT:174-201, 358-406 |
| A.4 page-open request count | CONFIRMED but **incomplete** | Missed: the second `/sets` (`shownChanged`) and the wasted per-card `/aggregates` race (P4) |
| A.4 reactive: state → `loadSets`; live → `refreshTotals` | CONFIRMED | Missed: `refreshTotals` covers only 100 (C6) |
| A.4 tap: predict then `/execute`; device step runs twice | CONFIRMED | Missed: `forgetAggregates` blanks the totals (P15) |
| B1 ">5000 … On the page they silently show 0" (for SUMIFS/AVERAGEIFS/MIN/MAX) | **WRONG** (detail) | Only SUM shows 0. AVG/MIN/MAX show blank (`emptyTotal`, BRT:186). Measured |
| B2 quadratic paging | CONFIRMED (code + 50 statements for 5,200 rows). "~10 s per statement": UNVERIFIED | |
| B3 MIN/MAX lose type; compiler types as number | CONFIRMED | measured on both sides |
| B3 `CreatedDate` not on server rows; system fields not filterable | UNVERIFIED | |
| B4 "SUMIFS returns 0 while COUNTIFS counts" (lookup path) | **WRONG for display, CONFIRMED for actions** | Display goes through `/aggregates`, whose validator rejects dotted names (PCR:774-779), so both are 0. Checkbox and number text mismatches: UNVERIFIED |
| B5 each formula its own query, run alone; per-row N+1 | CONFIRMED | measured |
| B6 two dependent round trips at open | CONFIRMED | there are actually 3-4 (P4) |
| B7 non-sargable equality; `exactIndexedFields` unused | Unused param CONFIRMED (QB:247 only); sargability UNVERIFIED (likely) | |
| B8 GETRECORD has no sort | CONFIRMED | |
| B9 cache invalidation misses roll-ups | CONFIRMED in code; runtime effect UNVERIFIED | |
| B10-B15 | CONFIRMED | B11 measured, B12 measured |
| C.5 worked example (MAXIFS blank, 5-statement held set, oldest invoice) | CONFIRMED | measured the same shapes |

**Not covered by the previous audit:**
- the page-open race and full reload (P4, P5);
- duplicate fetches (P6);
- Till and identity overhead on every request (P11);
- redundant reads within actions (P10);
- totals blanking after a save (P15);
- whole-page re-render (P14);
- over-fetching (P13);
- mention N+1 across components (P18);
- the IFERROR/`NotHeld` interaction (C5);
- server `$.m` blanks (C4);
- the 100-total refresh limit (C6);
- float sums (C11);
- the 100-row client-filter truncation (C12);
- the aggregate oracle endpoint (S1).

---

## 7. What could not be verified here

- Real SQL plans and timings: no seeded Postgres was used. All counts are record-engine calls, which are lower bounds on statements.
- Component internals (how `smart_card_grid` and `smart_cart` call formulas per row and how they handle `NotHeld`). This was inferred from CPR and the tests, not traced through every component.
- Whether the till page gets a popup's saved event (`origin` filter at CPR:281-289). If it does not, the extra `loadSets` after a popup tap does not happen, but the live-change path (`liveChanged`) re-reads instead.
