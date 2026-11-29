# OneEngine issues (repo: onesolutions-ahuja/One-engine) — notes only, not fixed

## WORK SPLIT
- A. Code fixes: 0, 1, 2, 7, 11 (MAXIFS SQL), 12 (CONFIRMSCREEN/danger/size), 13 (error msg), 8/9/10 new Company fields.
- B. Page builder audit (Copilot runs till as user, reports issues -> feeds C).
- C. Formula + UI fixes in App Manager/page builder: 3, 4, 5, 6, 8, 9, 10, 11 (receipt formula), 12 (Clear sale), 13.

## 0. TOP PRIORITY: page TS conversion -> efficient SQL, fewer queries (needs deep investigation before fix)
- Goal: every data formula (@Object picker, GETRECORD, *IFS, FOREACH, record sets) runs as SQL, not row loading in JS. 1000 formulas must NOT = 1000 queries.
- At publish/save: compiler lists all objects/fields/criteria used, removes duplicates, plans batched queries.
- Split by trigger: page-load reads (batch into few queries up front) vs on-click reads (per action, batched inside that action).
- Already exists to build on: compiler collects scope.reads + sets per formula (generateCode.ts:53,291,596 CompiledFormulaCode.reads/sets); runtime has per-run cache (page-code-runtime.ts:128 cached()) — dedupes identical reads within one run only.
- Known slow path: rows() pages 100 at a time up to 5000 (page-code-runtime.ts:284-297) used by *IFS and FOREACH.
- Add DB indexes for common filters (e.g. Invoice TillId+CreatedDate).
- AUDIT DONE: /home/claude/formula-sql-audit.md (code reading only, not run on DB). Key: SUMIFS/COUNTIFS >5000 rows -> error swallowed -> shows 0 (verified page-code-runtime.ts:782 + web pageCodeRuntime.ts emptyTotal); quadratic paging; MAX/MIN dates throw; lookup-path criteria SUMIFS=0; CreatedDate not on rows; 1 query per formula; existing SQL aggregateFiltered unused; indexes likely not used; stale cache after child write. Plan: 11 small PRs.
- DECISIONS (user):
  1. Field user can't read -> "Permission error" message (not 0).
  2. No match: numbers 0; dates blank, keep date type (no number conversion).
  3. Checked: MAX/MIN in GETRECORD criteria does NOT exist (criteriaFilters page-code-runtime.ts:85 = equals/blank/wildcard only). User: no inventing. USE EXISTING: MAXIFS(...) -> GETRECORD(..., Field, that value). Works once MAXIFS fix done (dates + SQL). Can nest in one formula (values accept any formula; MAXIFS allowed there, FormulaFunctionRegistry.ts:95): GETRECORD(Invoice, TillId, @ThisPage.Till.Id, CreatedDate, MAXIFS(Invoice, CreatedDate, TillId, @ThisPage.Till.Id), AS(inv)).
  4. Created time = normal field (any label, e.g. "Added on") usable like Email/Phone in criteria + MIN/MAX.
  5. Auto indexes OK if they don't slow app (create in background, only for fields used in formula filters).
  6. Exact DB maths: yes.
  Tech (my calls): FOREACH/collection caps kept but clear error, never silent; extras->typed columns via background migration; held sets kept only for fields taps need; Master-Detail access speed-up OUT of scope (security change).
- REVIEW 2 DONE: /home/claude/generated-code-review.md (ran real compiler with fake DB counting calls; no Postgres). 30 items (12 new), 3 claims of audit 1 wrong (corrected). Fix list = this report.
  Key: "+1 on product" = 16 sequential calls (hand-written 2-3); page open 3-4 dependent round trips, cart lines fetched 3x; sales page ~90 reads/3500 rows vs 3-4 SQL.
  BUG: related values in actions (e.g. @CartLine.Product.Name) save BLANK on server while screen shows them -> may explain many till bugs.
- RULE (agreed): every component + every formula has its own conversion + test vs hand-written standard; build fails if a new one lacks it. No per-app testing.
- UI: converter must emit runtime code like a human would (e.g. built-in fast popup, minimal redraws); CSS/TSX in scope.
- Flows: OUT of scope (future: only record triggers + scheduled background jobs; in-screen = formulas).
- REVIEW 3 DONE: /home/claude/converter-coverage-review.md — all 29 components + 89 formulas, item by item.
  Components: 14 OK, 15 gaps (+ 8 runtime-wide). Formulas: 62 OK, 19 gaps, 4 missing (TABLE as value, LOOP, DEVICE, steps after WAIT), 11 convert but editor rejects (MID, TRIM, MOD...).
  Top: REPEAT/CALLOUT block till inside DB transaction; tabs show 3 of 6, chart/table/calendar only first 50 rows, Pay enabled while totals load, editable textbox never sends value; no coverage test (hook: web/test/pageCode.test.ts, oneFormulaEngine.test.ts).
- FIX LIST = review 2 (30) + review 3.
- PR 1a #345 open (CI green). PR 1b #346 open (merge after #345). Tabs 3 = not a bug (Tab count).
- PR 2 (platform A + issues 1,2,7,12,13): STOPPED to avoid conflicts (same files as converter PR). Start after converter PR merges. Worktree /home/claude/one-engine-platform (clean, nothing pushed).
- REVIEW 4 DONE /home/claude/platform-review.md: load ~385KB gz + 255KB unminified runtime via new Function, images base64; one-till NOT enforced (no lock, silent takeover, lost updates); DEVICE() does nothing in converted pages, network printer receipts blank, tenant printer not till's; publish does NOT block formula errors, ~30 silent catches, no error logging; lists: offset paging re-reads all, chart/sort/calendar wrong on loaded rows, 100/200 silent caps, no virtualisation. One-till takeover: code only asked if holder online + paired display (screen-pairing-service.ts:270). User: page design matter, decide LATER (not code PR).
- (old) Review 4 -> /home/claude/platform-review.md: load speed, one-active-till verify, devices, errors (publish blocks? silent catches), large lists paging. GLOBAL (any app).
- Offline mode: later, separate plan. Republish: user says safe (not re-checked).
- DONE CRITERIA: all audit problems fixed; real-Postgres tests; 10k+ record speed test; no silent 0s.

## 1. Smart Cart: Body corner radius applies to header
- SmartCart.jsx:216 header radius falls back to Body `radius` when headerRadius empty.
- Root gets radius at :212 — unverified why not visible.

## 2. Smart Tabs: blue ring on "Wraps" when All ("*") selected; ring cut at corners
- Ring = focus ring, not selected style (selected = filled bg).
- SmartRuntime.jsx:812-817 focuses selected tab on load; :872 first tab gets tabIndex=0 when none selected.
  Likely: on first render a default tab (Wraps) is selected -> focused; then "*" arrives -> unselected, focus stays -> ring shows.
- Cut corners: smart-ios.css:62 outline offset +2px (outside pill); smart.css:108 tabs shell overflow:auto clips it.
  smart.css:137 tries -2px inset but same specificity as ios rule -> CSS load order decides.
- Open question: is Wraps the default tab?

## 3. Misc popup: item name should default to "Misc" — PENDING (check in browser)
- Popup is builder data (DB), not in git.

## 4. Misc popup: "Add to sale" does nothing — PENDING (check in browser)
- Check button's Actions in builder. Permission Till_MiscProduct exists (core-epos-objects.ts:142) — check user has it.

## 8. FEATURE: Misc popup — 8 quick-amount buttons (4 per row, right blank area), values from settings
- Tap button -> fills amount box (like £10/£20/£50 on payment).
- Till Settings page: new multipage tab "Misc item" with 8 label+input (Button1..8) + Save.
- Findings:
  - md_tenant_settings has CHECK constraint: only 'company-profile','currencies','automation-settings','business-calendar' (20261107-core-baseline.sql:4030-4034). New key needs migration.
  - EXISTING pattern fits better: @ThisTenant.Company.<Field> reads any field of tenant's Company record (system-support/tenant-formula-values.ts). Receipt settings already done this way: list in expression-engine/ReceiptSettings.ts, fields auto-added to Company on install (app-seeders/core-company.ts:57), saved via server.ts:1060-1079.
  - So: add MiscButton1..8 to that list -> formula @ThisTenant.Company.MiscButton1.
- DECIDED: tap = replace (InputBox.Value = ...). Empty value -> button shown empty, passes empty.
- DECIDED: store on Company record (MiscButton1..8).
- CHECKED: NO code needed. Fields added in Object Manager on Company are read by @ThisTenant.Company.<Field> (tenant-formula-values.ts:10). Settings = builder/Object Manager work (also #9/#10 fields). Verify in builder phase that app install carries the fields to new tenants.
- Settings page: one multipage "Till settings" with tabs (Misc item, Discount, ...).
- Mostly builder work (buttons, settings tab) + small code (the 8 fields).

## 9. Discount this item popup: 5/10/15/20%, Custom %, Amount off, Apply, Remove — not working — PENDING (browser) + rewrite formulas
- Formulas broken after code conversion; rewrite in builder.
- Git: CartLine has NO discount value fields (cart-objects.ts:19-27 only Name,Cart,Product,Quantity,UnitPrice,LineTotal,Status; core-epos-objects.ts:97 adds DiscountReason only). Cart has no discount field either. Must check real fields in tenant DB via browser; may need new fields (e.g. CartLine.DiscountPercent/DiscountAmount, Cart basket discount).
- Item discount = CartLine; basket discount = Cart (separate, perm Till_BasketDiscount).
- Limits exist: User.DiscountLimitPercent / DiscountLimitAmount; perm Till_ItemDiscount (core-epos-objects.ts:20-21,142).
- DECIDED: settings on Company record (like Misc): DiscountLimitOn (true/false), DiscountLimitPercent, CartRowDiscount1..4 (% for the 4 buttons). Settings page tab to edit them.
- Apply formula: IF limit on AND % <= limit -> do actions, ELSE popup "Discount limit not allowed".
- DECIDED: limit off = any discount allowed. Amount-off £ converted to % of price (formula) and checked against limit.
- Seen in screenshot: popup has horizontal scrollbar; 20% button runs past right edge (content wider than popup).

## 10. Whole-cart (basket) discount popup — same as #9
- Settings: CartDiscount1..4 (% buttons) on Company record, settings tab.
- Same Apply logic: limit check, £ converted to % of cart total. Applies to Cart (perm Till_BasketDiscount).
- DECIDED: separate limits. Settings: ItemDiscountLimitOn/ItemDiscountLimitPercent (for #9) and CartDiscountLimitOn/CartDiscountLimitPercent (this).
- Check popup + formulas in browser.

## 11. Till Receipt button says "no sale on this till" — should print last invoice of THIS TILL (not session)
- Check current formula in browser (likely filters by session).
- Invoice.TillId exists (core-till-numbering.ts:52); till id = @ThisPage.Till.Id.
- CODE BUG: GETRECORD returns OLDEST match, no sort option. page-code-runtime.ts:299-315 -> records.list default order created_at ASC (record-engine.ts:1606). So GETRECORD(Invoice, TillId, ...) would print first-ever invoice, not last.
- User wants: MAXIFS(Invoice, CreatedDate, TillId, till) then GETRECORD with that date.
- BLOCKERS in MAXIFS today:
  1. Turns values into numbers (formulaLibrary.ts:110 .map(num)) -> date values likely become NaN/0. Needs date support.
  2. Loads all matching rows, throws if >5000 (page-code-runtime.ts:340-341). Busy till passes 5000 invoices -> receipt breaks. Needs SQL MAX instead.
- CHECKED: TS conversion does NOT make SQL. generateCode.ts:293-296 emits $.max(...) -> page-code-runtime.ts:330 agg -> rows() (:284-297) pages 100 at a time up to 5000, then JS Math.max with num().
- DECIDED GLOBAL FIX (no formula syntax change): runtime MAXIFS/MINIFS (also SUMIFS/AVERAGEIFS) run as one SQL aggregate in record engine (no 5000 cap, no row loading); MAXIFS/MINIFS keep date/datetime type (return date, not number). Respect record access rules same as list().
- Then receipt formula: MAXIFS(Invoice, CreatedDate, TillId, @ThisPage.Till.Id) -> GETRECORD(Invoice, TillId, ..., CreatedDate, that) -> PRINT.

## 12. Clear sale popup should use Yes/No box + new "danger" mode for INFOSCREEN and Yes/No
- Danger: OK (info) / Yes (confirm) button red. Default when not given.
- FOUND: Yes/No formula CONFIRMSCREEN was REMOVED in compiler: generateCode.ts:777 fails "CONFIRMSCREEN was removed: open your own popup page with SCREEN(page, popup)". Likely why Clear sale is a custom popup page.
- Runtime box still supports confirm: web .../PageRuntime/messageScreen.ts (kind 'confirm'|'info', yesLabel/noLabel). Compiler INFOSCREEN at generateCode.ts:778 has leftover confirm=false code.
- INFOSCREEN params now: (Message, ActionsAfterOk) (FormulaActions.ts:26).
- DECIDED: restore CONFIRMSCREEN as shortcut (custom popup pages via SCREEN still allowed).
- DECIDED params, extra args at END, both optional:
  INFOSCREEN(Message, AfterOk, Style, Size); CONFIRMSCREEN(Message, AfterYes, AfterNo, Style, Size)
  Style: "danger" (red OK/Yes) or blank = default. Size: "small"|"medium"|"large", blank = current.
- Sizes (my pick): small 320px wide/14px text; medium 380px/15px (= current, default); large 520px/17px, taller buttons (52px).
- Update formula signature help (FormulaActions.ts + web formulaSignatureHelp.ts).
- Clear sale button -> CONFIRMSCREEN("Clear this sale? All items...", <clear steps>, , "danger").
- Styles: messageScreen.ts:7-15 (blue text buttons, is-primary bold). Add danger -> red.

## 13. Payment screen: Exact / £2 (quick cash) buttons error "There is no component named cashchip1 on this page" — PENDING (browser)
- Wanted: tap -> replace Cash received value (e.g. CashReceived.Value = 2). No extra component needed.
- Error from web CompiledPageRuntime.tsx:183 (giveValue) or :197 (setProperties). Formula targets component "cashchip1" that isn't on the page (renamed/deleted, or a property-set for chip highlight).
- Code note: :183 also throws "no component" when the component EXISTS but has no value state (e.g. a button) — misleading message; should say "cashchip1 cannot hold a value".
- In browser: check ALL buttons on payment screen (Exact, £2, other chips, numpad, tabs, Complete Sale) and rewrite formulas.
- Also seen in screenshot: stray red text "smart_text Copy" above Complete Sale (unbound text component showing its name); red-outlined empty box next to £2 (broken/empty chip).

## 5. Till: Customer button opens "New customer", should open Attach Customer popup — PENDING (browser)
- Not in git; check Customer button's Actions (which popup page it opens).

## 7. In-screen popup close X not round / X off-centre -> want macOS red button
- apps/web/src/core/pages/PageRuntime/FormulaScreenDialog.tsx:17-18 and :32-33 (CSS), button at :186 and :196.
- X is a text "×" glyph centred by line-height:36px; no padding:0 / flex centring, so default button padding + glyph baseline push it off-centre; global button styles can stretch it.
- Style is grey 8% circle, not macOS red.
- DECIDED (updated): iPadOS sheet style — round grey X top-LEFT, always visible, + swipe-down to close. GLOBAL for all in-screen popups.
- Builder popups all render via FormulaScreenDialog.tsx (used by WorkspaceFormulaScreen.tsx:34) -> one fix covers all builder popups.
- No swipe-down code exists today in FormulaScreenDialog.tsx.
- SCOPE: ALL system + app popups. Exception: message/confirm box stays Yes/No only (no swipe, no X).
- TODO at fix time: full scan for every other modal/dialog in apps/web (e.g. MobileSheet.tsx) and confirm list with user.
- Separate hand-built dialogs NOT using it: messageScreen.ts (message/confirm box, no X), displayPairingScreen.ts (footer "Close" button), tillPickerScreen.ts.

## 6. New customer: "Save customer" does nothing — PENDING (browser)
- Not in git; check Save button Actions + required Full name validation. Permissions Customer_Select/Customer_List exist (core-epos-objects.ts:142) — check user has create rights.
