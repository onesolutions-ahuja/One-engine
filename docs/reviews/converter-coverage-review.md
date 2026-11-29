# Converter coverage review: every Smart component and every formula function

Review only. No repo file was changed and nothing was committed. Scratch files are in `/tmp/review/`, outside the repo: `cov.mts`, `fprobe.mts`, `rowtot.mts`, `tabs.mts`, and a `node_modules` symlink to the global react and react-dom.

This review goes through the converter item by item. It does not repeat the 30 issues in `/home/claude/formula-sql-audit.md` (FSA) and `/home/claude/generated-code-review.md` (GCR). Where an item overlaps, it is cited as **GCR P#/C#/#n** or **FSA B#**.

**Paths.** All paths are relative to `one-engine/apps/`.
- `GC` = `server/src/page-compiler/code/generateCode.ts`
- `FD` = `server/src/page-compiler/code/formulaDictionary.ts`
- `FL` = `server/src/page-compiler/code/formulaLibrary.ts`
- `REG` = `server/src/expression-engine/FormulaFunctionRegistry.ts`
- `FA` = `server/src/expression-engine/FormulaActions.ts`
- `AF` = `server/src/expression-engine/ActionFormulas.ts`
- `PCR` = `server/src/system-support/page-code-runtime.ts`
- `SAS` = `server/src/system-support/scheduled-action-service.ts`
- `BRT` = `web/src/core/pages/PageCompiler/pageCodeRuntime.ts`
- `FT` = `web/src/core/pages/PageCompiler/formulaText.ts`
- `CPR` = `web/src/core/pages/PageCompiler/CompiledPageRuntime.tsx`
- `SR` = `web/src/component-libraries/smart/shared/SmartRuntime.jsx`
- `CL` = `web/src/component-libraries/`

**Labels.**
- **[measured]**: run with the real code under `tsx`, and react-dom/server for components.
- **[code]**: traced in the source.
- **[guess]**: inferred, not verified.

---

## 0. Summary

| | MEETS | GAP | MISSING CONVERSION | N/A |
|---|---|---|---|---|
| Components (29) | 14 | 15 | 0 | – |
| Formula names (89 = 61 in REG + 28 in FA) | 62 | 19 | 4 | 4 |

The N/A names are ISNEW, ISCHANGED and PRIORVALUE (validation rules only) and STATE (retired).

There are also 11 names that the converter handles but the editor and the action validator reject: MID, TRIM, LPAD, RPAD, CONCAT, CONCATENATE, ABS, INT, FLOOR, CEILING and MOD. They are in FD but not in REG.

There is **no** test that ties REG ∪ FA to FD, and no per-component coverage test (section 3).

**What "MEETS" means for a component.** The component's own code is at the hand-written bar. Every Smart component still inherits the shared-runtime gaps S1–S8 in section 1.0.

---

## 1. Components

### 1.0 Shared runtime (SmartRuntime.jsx, CompiledComponentNode, RegisteredComponent). These apply to all components.

| # | Finding | Evidence | Hand-written would |
|---|---|---|---|
| S1 | **Disable-when fails open while a total loads.** SR's lookup maps `NotHeld` to `{value:''}`, and `formulaTrue('')` is false, so the component is **enabled**. Measured: a Pay button with `Disable when = SUMIFS(Cart,…)=0` is enabled while the total loads. `showWhen.js disabledWhen` (used by the non-SR components) fails **closed** instead. **[measured `tabs.mts`]** | SR:1020-1030, 1045-1054; CL/shared/showWhen.js:24-31 | Treat "not loaded yet" as disabled for Disable-when |
| S2 | **Show-when hides while loading**, so content pops in afterwards. `hiddenByShowWhen` (Table, Chart, QR…) keeps it **shown**. The two renderers disagree. **[measured]** | SR:1047-1049 vs showWhen.js:18 | One rule, and keep the last value until the new one arrives |
| S3 | **Four different truth rules.** IF/AND/NOT accept only `true`, `1` or `"true"` (FormulaParser.ts:117; GC:182), so `IF(@P.Qty, …)` with Qty=5 is false [measured]. Show-when treats anything that is not false, 0 or blank as true (SR:1045). `disabledWhen` matches `"TRUE"` case-insensitively (showWhen.js:29). The same formula gives different answers in IF and in Show-when. | as listed | One `truth()` used everywhere |
| S4 | **Whole-component re-render, no per-row memo.** `p={...p,__codeLookup}` and the lookup closure are rebuilt on every render. Cards, rows and tabs are not memoised. RegisteredComponent is "never memoised" on published pages. Measured: a 60-card grid re-runs 180 formulas and takes 16 ms (SSR, Node) on every `code.version` tick. Extends GCR P14. | SR:1017-1037, 1333-1367; RegisteredComponent.tsx:166-179; CPR:463-472 | `React.memo` per card/row keyed by row identity and version; memoised lookup |
| S5 | **Inline-style DOM weight.** Every card, part, button, cell and tab carries a full computed `style={…}`. Measured: a 60-card grid is 70 KB of HTML, of which 47 KB is inline style text, with only **9 distinct** style strings. | SR:283-483 (SmartCard), 860-873 (tabs); SmartTable.jsx:205-215 | One class per part plus CSS custom properties set once on the grid root (a few KB) |
| S6 | **Runtime code generation with `new Function`.** It runs for formula texts not in the page file, row SUM totals and COLLECTION values. Two problems: (a) the CSP the server can send (`script-src 'self'`, no `'unsafe-eval'`) blocks it; trusted component bundles are also evaluated with `new Function`. (b) A fresh compile happens on **every render** for `withRowTotals` and `buildCollectionSource`, because the AST is rebuilt each time, so the WeakMap cache always misses. Measured: 100 renders gave 101 and 100 compiles. | FT:172, 188; CL/shared/rowTotals.js:49-58; CL/shared/collectionSource.js:23; usePageCollectionFormula.ts:210; RegisteredComponent/componentRuntimeModule.ts:20; session-policy-service.ts:69 | Compile every formula at publish; pass row totals as parameters; ship ES modules; no eval |
| S7 | **`$.timeZone()` costs 50–150 µs per call.** `businessTimeZone()` builds 1–3 `Intl.DateTimeFormat` objects on every call (measured 50 µs each in Node). Every clock function and every `O.b` helper passes `$.timeZone()`. | FT:256-271; BRT:253; GC:482 | Resolve the zone once per page, or on a settings change |
| S8 | **Per-row related values use an O(n²) lookup.** `rows.find` runs per row, and a `JSON.stringify` key over all rows runs on every render. Deeper-hop N+1 is GCR P18. | CPR:487-488, 515-523 | `Map` by Id |

**Popups (SCREEN … popup).** They are native `<dialog>` with `showModal()` and a GPU-only transform/opacity animation (FormulaScreenDialog.tsx:62-77). The page file is cached per tab (useAppPageScript.ts:9-38). Native and fast, so **MEETS**, with two small issues:
- `matchSheetRadius` walks up to 400 elements with `getBoundingClientRect` and `getComputedStyle`, three times (0/150/600 ms). That forces layout (FormulaScreenDialog.tsx:81-96, 130).
- The SCREEN effect is turned back into formula text and re-parsed with the old `parseScreenAction` (CPR:799; screenFormula.ts:17).
- The requests made at popup open are already GCR P11/#7.

**Classic-engine escape.** `?pageEngine=classic` and "falls back to the classic engine" are still in useAppPageScript.ts:46-51 **[code; I did not trace what "classic" renders now]**.

### 1.1 Component table

| Component | Verdict | Evidence file:line | Hand-written would |
|---|---|---|---|
| smart_button | **GAP** | S1 fail-open Disable-when [measured]. Disable-when is evaluated twice: RegisteredComponent.tsx:110 and SR:1051. The 300 ms spinner and double-tap guard are good (SR:1082-1094). | Disabled while loading; one evaluation |
| smart_calendar | **GAP** | Shows only the loaded page (50 rows: compiledPageStore.ts:135) and slices at 500 (SmartScheduleCalendar.jsx:78). No date-range query, so appointments in the visible week can silently be missing **[code; likely]**. Uses the device time zone (`:62`), while formulas use the business zone (S7). `events.filter` runs per day cell (`:153`, `:176`). | Query `[weekStart, weekEnd)` on the server; business zone; group by day once |
| smart_card_grid | **GAP** | S4 and S5 [measured: 60 cards, 16 ms per tick, 47 KB inline style]. No windowing. The `ref={node=>node.inert=…}` callback is new on every render (SR:1361). | Memoised `<Card>`, CSS classes, windowing above about 100 cards |
| smart_cart | **GAP** | `groupCartRows` does `JSON.stringify` per row per render (cartGrouping.js:47-49). `slice(0,200)` drops rows silently (SmartCart.jsx:39). A new `Intl.NumberFormat` per amount per render, with a hard-coded en-GB/GBP fallback (SmartCart.jsx:91-97). SUM row totals recompile per render (S6). | One cached currency formatter (tenant currency); memoised grouping; no silent cap |
| smart_chart | **GAP** | `chartPoints` groups and sums **only the loaded rows** (50 per page) (chartData.mjs:54-71, compiledPageStore.ts:135). A chart over 1,000 invoices shows the first 50, silently wrong. Negative values are clamped to 0 (SmartChart.jsx:20-23). Day labels use the device date (chartData.mjs:48-52). | `SELECT label, sum(v) … GROUP BY label` on the server (same access predicate); signed axis |
| smart_container | MEETS | SR:1426-1430 | – |
| smart_dock | MEETS | SmartDock.jsx (≤6 items, no IO) **[read briefly]** | – |
| smart_icon | MEETS | smart_icon/SmartComponent.jsx (catalog is 9.5 KB) | – |
| smart_id_card | **GAP** | Same SmartCard path as card_grid (S4, S5) | as card_grid |
| smart_image | **GAP** (minor) | `p.records.find(r=>boundImage(p,r))` runs the image formula on every row to pick one image (SR:1265-1268) | `records[0]` or a single bound record |
| smart_keyboard | MEETS | Types into the focused field; `querySelectorAll` only on Tab (SmartKeyboard.jsx:32-37) | – |
| smart_label | MEETS | SR:1217-1233 (inherits S2) | – |
| smart_line_items | MEETS | smart_line_items/SmartComponent.jsx (print layout, natural height) | – |
| smart_lookup | MEETS | 300 ms debounce, cancels stale answers, 20 rows from a server search (SR:629-649; compiledSourceLoader.ts:112). Minor: `setResults([])` on every key makes the menu flicker. | – |
| smart_multipage | MEETS | Only the open tab is mounted; data stays page-level (smart_multipage/SmartComponent.jsx:28-96) | – |
| smart_navigation | MEETS | SR:1390-1425 | – |
| smart_numpad | MEETS | SmartNumpad.jsx (local state; publishes on change) | – |
| smart_paired_screens | **GAP** (minor) | Polls `list` every 15 s even when the tab is hidden (`:43-52`). Every `ask()` leaves a 15 s reject timer behind (`:10-15`). | Live channel, or poll only while visible; clear the timer |
| smart_qr | MEETS | Encoded matrix is cached (smart_qr/SmartComponent.jsx:8-17) | – |
| smart_search | **GAP** (minor) | Two debounces in series: 250 ms in SmartSearch.jsx:23, then another 250 ms in `publishState` for string values (CPR:166-169). A search lands about 500 ms after the last key. | One 150–250 ms debounce |
| smart_selector | **GAP** | Options are cut at 200 silently (SR:517). The fallback COLLECTION path re-parses and recompiles on every render (SR:506-509, S6). `JSON.stringify` fingerprint on every render (SR:523). | Memoised options; say when the list is cut |
| smart_spacemap | **GAP** | `setDraft` on every pointermove re-renders all items and their formulas (`:48`). Writes go through raw `/records` REST, then a full reload (`:29`, CPR:956-961), outside page code and live patches. Uses blocking `window.prompt` and `window.confirm` (`:65-66`). | Move only the dragged node (transform via ref/rAF); one save; in-app dialog |
| smart_table | **GAP** | `tableShowWhen` and `tableSort` work on **loaded rows only** (50 per page) (SmartTable.jsx:110-128). The footer then reports `visibleRows.length` as the total (`:154-156`), so the sort/filter and the "N records" count are silently partial. `disabledWhen` runs per row (`:200`). | Server-side order and filter, or refuse when the set is incomplete |
| smart_tabs | **GAP** | **Data-bound Tabs show at most 3 records**: `count=number(p.tabCount,…,3,1,20)` and `slice(0,count)`, and no `tabCount` property exists in component.json. Measured: 3 of 6 categories rendered (SR:691, 697, 703). | Render every authorised row (scroll strip already exists) |
| smart_text | MEETS | SR:1187-1253 (SmartReactiveInput, field rules) | – |
| smart_textbox | **GAP** | Editable mode sets `contentEditable` but has **no onInput/onBlur**, so typed text is never published (SR:1162-1183) **[code]**. `key={p.textSource}` remounts the element. | Controlled input that fires `change` |
| smart_ticket_board | **GAP** | A 15 s clock re-renders the whole board and re-runs about 8 formulas per line (`:52-55`, `:72-81`). | Memoised tickets; only the age label ticks |
| smart_toggle | MEETS | SR:878-903; the bound toggle writes one field (CPR:926-933) | – |
| smart_video | MEETS | smart_video/SmartComponent.jsx | – |

---

## 2. Formula functions

Conversion is in GC. Pure functions are in FL (the same file runs in the browser and on the server). The `$` is BRT in the browser and PCR on the server.

**Server/browser consistency.** Both run the same generated function and the same `F`. The browser sends `businessTimeZone()` as `request.timeZone` (BRT:531, PCR:187), so the clock functions agree. Remaining divergences:
- aggregates: GCR C1-C3
- `$.m` related values: GCR C4
- the date/datetime rules X2 below.

### 2.0 Cross-cutting operator findings (GC `expression`). New issues.

| # | Finding | Evidence | Hand-written would |
|---|---|---|---|
| X1 | **Blank number `= 0` is false, yet `> -1` treats blank as 0.** With N blank: `=@P.N = 0` → `false`, `=@P.N > -1` → `true`, `=@P.N + 1` → 1 [measured]. The `filled()` shortcut compares raw values. | GC:504-509 vs 513-516 | Coerce numeric kinds the same way in = and < |
| X2 | **DateTime vs Date compares the UTC day, but DAY/DATEVALUE/TODAY use the business zone.** At `2026-06-30T23:30Z` in Europe/London: `@DT = TODAY()` → false while `DAY(@DT)` → 1 and `DATEVALUE(@DT) = D` → true [measured]. The server `criteriaMatch` also uses the UTC slice (FL:84-90). | GC:494-500 | Convert the datetime to the business-zone day before comparing |
| X3 | **Division by zero gives `Infinity`.** `TEXT(@P.N/0)` → `"Infinity"` [measured]. `O.out` exists but is never emitted. | GC:518-520; FL:68 | `#DIV/0!` error |
| X4 | **Boolean to text is inconsistent.** `@P.B & ""` → `"false"`, but `TEXT(FALSE)` → `"FALSE"` [measured]. | GC:470-474 vs FL:27 | One text rule |
| X5 | **Dead kind hints.** NUMBER_FUNCTIONS lists SQRT, POWER, EXP, LN, LOG, LOG10 and TRUNC, which exist nowhere. | GC:127-128 | Derive kinds from FD |

### 2.1 Pure and data functions (REG, 61)

| Name | Verdict | Conversion evidence | Notes / what hand-written would do |
|---|---|---|---|
| IF | MEETS | `?:` (GC:545-548) | REG min 3 (REG:69) vs FD min 2 (FD:49). The editor rejects `IF(a,b)`, which the converter accepts. S3 truth rule. |
| IFERROR | **GAP** | `O.tryOr` / `tryOrAsync` (FD:60-62) | Swallows `NotHeld` and limit errors (GCR C5) and every other error, including X3 |
| AND / OR / NOT | MEETS | `&&`, `||`, `!` (GC:468-469, 549-552) | S3 |
| ISBLANK | MEETS | plain test on fields (GC:557-567) | – |
| ISNULL | MEETS | F.ISNULL | – |
| ISNUMBER | MEETS | F.ISNUMBER (FL:173) | `"1e3"` → TRUE (Excel says FALSE), minor |
| BLANKVALUE | MEETS | `??`, `||` or a small closure (GC:568-590) | `BLANKVALUE(x,0)` → `x||0` |
| NULLVALUE | MEETS | `??` | – |
| TEXT | MEETS | F.TEXT | X4 |
| FORMAT | MEETS | F.FORMAT, clock (FL:207) | S7 cost |
| VALUE, LEN, CHAR, LOWER, UPPER, PROPER, LEFT, RIGHT, FIND, SUBSTITUTE, CONTAINS, BEGINS, ISPICKVAL, INCLUDES | MEETS (14) | F.* (FL:121-176); probed (`fprobe.mts`) | – |
| ROUND, ROUNDUP, ROUNDDOWN | MEETS | F.* (FL:177-179) | Float currency: GCR C11 |
| MIN, MAX | MEETS | `Math.min/max` when all args are numeric, else F.* (GC:553-556) | – |
| DATE | MEETS | F.DATE (FL:191-197) | – |
| DATEVALUE | MEETS | F.DATEVALUE, clock | `"31/01/2026"` throws (no UK parse); minor |
| TODAY | **GAP** | F.TODAY, clock | X2: the most common use, `@DateTime = TODAY()`, is wrong late in the evening |
| NOW | MEETS | F.NOW (ISO, matches server field format; record-engine.ts:629) | `NOW() - 1/24` throws (whole days only) |
| DAY, MONTH, YEAR, HOUR, MINUTE, SECOND, WEEKDAY | MEETS (7) | F.*, clock (FL:208-214) | S7 |
| ADDDAYS, ADDMONTHS | MEETS | F.* plus `date ± n` (GC:490-493); correct across DST [measured] | – |
| TIMEVALUE, TIMENOW | MEETS | F.* | `"1:05 pm"` throws; minor |
| GEOLOCATION, DISTANCE | MEETS | F.* (FL:223-242) | – |
| COLLECTION | **GAP** | Value: F.COLLECTION. As a list source: CL/shared/collectionSource.js | Re-parsed and **recompiled on every render** (S6, measured). Hard cap of 200. A blank item throws. |
| SUM | **GAP** | F.SUM (collections); list-row SUM via rowTotals.js | Row totals recompile on every render (S6). Over 200 rows → error. `1e9` rounding. |
| TABLE | **MISSING** (as a value) | Not in FD. Only a list data-source setting (pageCode.ts:106, 119; collectionSource.js:112) | `SUM(TABLE(...))` → "not in the formula dictionary" |
| COUNTIFS | **GAP** (PREV) | `$.count` (GC:283-297) | GCR P1-P5, C1, C3; FSA B5-B7 |
| SUMIFS, AVERAGEIFS | **GAP** (PREV) | `$.sum`, `$.average` | GCR P1, C1, C11 |
| MINIFS, MAXIFS | **GAP** (PREV) | `$.min`, `$.max` | GCR C2 (dates typed as numbers, GC:152) |
| VERIFYPIN | MEETS | `$.verifyPin` (FD:109-110); server only by design | – |
| CONNECTED | MEETS | `$.connected` (FD:107-108) | – |
| ISNEW, ISCHANGED, PRIORVALUE | N/A | Validation rules only (REG:102-103); not reachable from pages | – |

Count: 48 MEETS, 9 GAP (IFERROR, TODAY, COLLECTION, SUM and the 5 aggregates), 1 MISSING (TABLE), 3 N/A. Total 61.

### 2.2 Action functions (FA, 28)

| Name | Verdict | Conversion evidence | Notes / what hand-written would do |
|---|---|---|---|
| ACTIONS | **GAP** (PREV) | flatMap of steps (GC:668-672) | Independent reads are awaited one after another (GCR P10d) |
| GETRECORD | **GAP** (PREV) | `$.getRecord` (GC:677-686) | GCR C10, P10a-c |
| CREATERECORD, UPDATERECORD | **GAP** (PREV) | `$.create` / `$.update` (GC:687-710) | Read back after write (GCR P9) |
| DELETERECORD | MEETS | `$.remove` (GC:711-715) | – |
| FOREACH | **GAP** (PREV) | Set-based batching (GC:380-429) is good; the loop fallback is at GC:735 | GCR #12/P12 (one delete per row), FSA B13 (500 cap) |
| SCREEN | MEETS | `$.ui("SCREEN",…)` (GC:738-750); native dialog | Effect text is re-parsed (CPR:799); minor |
| CLOSESCREEN, LOCKSCREEN, PAIRDISPLAY, PAIRGUEST | MEETS (4) | GC:751-774 | – |
| INFOSCREEN | MEETS | Answer steps compile as their own actions (GC:778-800) | One extra request per answer; acceptable by design |
| PRINT | MEETS | `$.ui("PRINT")` after the save (GC:801-804) | Template fetch cost not measured **[guess]** |
| FLOW | **GAP** | `$.ui("FLOW")` (GC:805) runs in the **browser after the save** as a second request, `/flows/x/execute` (CPR:812, formulaFlowSequence) | Run the Flow on the server in the same request and transaction |
| EMAIL, WHATSAPP, SMS | MEETS (3) | Queued and sent after commit (PCR:510-515, 747-756) | Sends are sequential; minor |
| CASHMOVE | MEETS | In the same transaction (PCR:524-534) | – |
| GUESTLINK | MEETS | PCR:517-523 | – |
| CALLOUT | **GAP** | `$.service("CALLOUT")` (GC:847-859) does **external HTTP inside `db.transaction` plus `pg_advisory_xact_lock`** (PCR:535-545, 737-740) | Call outside the transaction (prepare → callout → commit), or use an outbox |
| REPEAT | **GAP** (high) | GC:862-872 → `SLEEP` **sleeps up to 55 s inside the transaction and the per-page advisory lock** (PCR:546-553). It holds a pool connection and blocks every other tap of that page session. | Poll from the client, or a durable job; never sleep in a transaction |
| WAIT | **MISSING** (continuation) | GC:810-816 converts the first part. The resumed steps run through the **old `compileActionPlan` + `evaluateFlowFormula` interpreter** (SAS:9-11, 89, 236; PCR:496-509). The "one engine" test (web/test/oneFormulaEngine.test.ts:25-43) does not catch it. | Compile the continuation as its own page-code action key |
| LOCATION, CREATEPDF | **GAP** (PREV) | GC:819-826 | The action runs twice (GCR P19) |
| LOOP | **MISSING** | Declared in FA:21, run only by AF:216. GC → "LOOP is not an action step" (GC:661) | `for (let i=1;i<=n;i++)` |
| DEVICE | **MISSING** | Declared in FA:23, run only by AF:240. GC rejects it (GC:661) | `$.ui("DEVICE",…)` |
| STATE | N/A | Retired; GC:674-676 gives a guided error. Still offered by FA:16. | Remove it from FA |
| AS | MEETS | GC:635-641 | – |

Count: 14 MEETS, 10 GAP, 3 MISSING, 1 N/A. Total 28.

### 2.3 Names in FD that REG does not list (converted, but the editor rejects them)

MID, TRIM, LPAD, RPAD, CONCAT, CONCATENATE, ABS, INT, FLOOR, CEILING and MOD have working F functions. I probed all of them. But the editor validates with `validateFormulaFunctions(…,'ribbon_binding')` (SmartFormulaField.tsx:177), and the action plan does the same (AF:27, 94…). Both throw "Unsupported formula function: MID". **Verdict: GAP.** Either register them in REG or delete them from FD; today the two lists drift apart. `pageCode.test.ts:25` also tests one of them, LPAD.

---

## 3. Is coverage enforced?

**Partly, and not in the direction that matters.**

**What exists:**
- `web/test/pageCode.test.ts:24-29` checks FD → FL: every `pure` entry has an `F` function, and every `inline` or `page` entry has `js`.
- `web/test/oneFormulaEngine.test.ts:25-43` searches the source for old interpreter names. It misses `compileActionPlan` and `evaluateFlowFormula` in SAS.
- `checkPageFormulas` (server/src/page-compiler/code/checkPageFormulas.ts) is used by the CI test and `scripts/check-page-formulas.mjs`.
- Per-component tests exist for chart, id card, keyboard/dock, line items, multipage, numpad, QR, search, table, ticket board and video. There are none for tabs, selector, cart, calendar, spacemap, textbox, lookup, image or button.

**What is missing:**
1. **REG ∪ FA ⊆ FD (or an explicit N/A list).** Hook it into `web/test/pageCode.test.ts` next to line 24. Import `supportedFunctions` (REG:126), `ACTION_FORMULA_FUNCTIONS` (FA:32) and `FORMULA_DICTIONARY`. Assert:
   - every name is in FD, or in `NOT_PAGE = {ISNEW, ISCHANGED, PRIORVALUE, STATE}`;
   - FD has no name outside REG ∪ FA;
   - the min/max arity of each name matches (today IF and COUNTIFS differ).

   `cov.mts` in `/tmp/review` is the body of this test. Run today, it fails on TABLE, LOOP, DEVICE, the 11 names above, and IF arity.
2. **A behaviour matrix per function.** A table-driven test with one row per FD name. Each row gives inputs (blank, number, text, date, datetime, boolean) and the expected value. Run every row through `compileDisplayFormula` with a browser-like `$` and a PCR-like `$`, and assert the two results are equal. The test fails when a FD name has no row. Put it in a new file next to `web/test/pageCode.test.ts`, using the `fprobe.mts` pattern. It would have caught X1-X4.
3. **Component coverage.** Iterate `web/src/component-libraries/manifest.json`. For each component:
   - build a page with every formula-capable property from its `component.json` set to a formula;
   - assert `checkPageFormulas(...)` returns `[]`;
   - render it with react-dom/server with 0, 1 and 250 rows and a `NotHeld` total;
   - assert: no FORMULAERROR; row count rendered = rows given (or an explicit cap message); Disable-when is disabled while loading.

   The natural home is `web/test/oneFormulaEngine.test.ts` (it already builds a multi-component page at line 59). It would have caught Tabs 3/6, S1 and the Textbox no-op.
4. Extend the forbidden list in oneFormulaEngine.test.ts:26 with `/compileActionPlan\(|evaluateFlowFormula\(/` for files under `system-support/` that run page actions.

---

## 4. Prioritised GAP list

1. **REPEAT and CALLOUT inside the transaction and advisory lock.** PCR:535-553, 737-740. A 55 s sleep or a slow connector freezes every tap of that till session and holds a DB connection. *Fix:* split prepare / external call / commit; REPEAT polls from the client or a durable job.
2. **Silent wrong values in components.**
   - Tabs render 3 records [measured].
   - Chart sums, Table sort and show filter, and Calendar use only the first 50 loaded rows.
   - Cart and Selector cut at 200 silently.
   - Disable-when **fails open** while totals load [measured].
   - Editable Textbox never publishes.

   *Fix:* push grouping, sorting and date ranges to the server; never cap silently; one fail-closed visibility and disabled rule (S1-S3).
3. **Engine completeness and enforcement.**
   - WAIT continuation runs the old interpreter.
   - LOOP, DEVICE and TABLE-as-value have no conversion.
   - 11 converted functions are rejected by the editor.
   - IF arity differs.
   - No REG/FD/component coverage test (section 3).
4. **Runtime eval (S6).** `new Function` for runtime formulas and component bundles conflicts with the server's own `script-src 'self'` CSP. It also recompiles on every render for row SUMs and COLLECTION values [measured]. *Fix:* compile everything at publish and ship modules. Then the CSP can be on without breaking pages, and nothing is compiled while the page runs.
5. **Date/number semantics.** X2 (UTC-day comparison vs business-zone functions; TODAY), X1 (blank = 0), X3 (Infinity), X4 (TRUE vs "false"). Add the behaviour matrix (section 3, item 2).
6. **Render cost and DOM weight.** S4 (no per-row memo: 16 ms and 180 formula runs per tick for 60 cards [measured]), S5 (47 KB of duplicated inline style), S7 (`Intl` built on every `$.timeZone()`), S8 (O(n²) related-value join), and the 15 s full re-render of the ticket board. Builds on GCR P14.
7. **FLOW as a second browser request after the save** (CPR:812). Run it server-side in the same action.
8. **Smaller issues:**
   - Spacemap drag re-renders everything and uses `prompt`/`confirm`.
   - Search waits through two debounces (about 500 ms).
   - Paired-screens polls when the tab is hidden and leaks timers.
   - Popup `matchSheetRadius` forces layout.
   - Leftover `?pageEngine=classic` escape (useAppPageScript.ts:46-51) **[code; what it renders now is not traced]**.
