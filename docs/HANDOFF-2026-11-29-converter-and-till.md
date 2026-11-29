# Handoff 2026-11-29: converter quality + Smart Till issues

Read `CLAUDE.md` first. The owner's rules: short plain answers, one PR per batch of related work, ask one short
question only when truly unclear. **Do not assume: check the code before saying anything.**

## Goal
Pages built in Page Builder are converted into code (TS/JS + CSS). That code must be as fast and correct as if
the best developer had hand-written a standalone app, **for any app** built on the platform, not just the till.
- **Data formulas run as SQL.** No loading rows into JS to compute totals.
- **Few queries.** 1000 formulas must not mean 1000 queries.
- **No silent wrong values.** Show a clear error instead.
- **Formula syntax never changes for app builders.** Changes are additive only.

## Done
- **#345 (merged), converter coverage 1a:**
  - formula conversions, and names the editor wrongly rejected
  - CALLOUT/REPEAT moved outside the DB transaction
  - WAIT continuation, one truth rule
  - row SUM converted once
  - the coverage test `apps/web/test/converterCoverage.test.ts`: the build fails when a formula has no conversion
- **#346 (merge after #345), converter coverage 1b:**
  - chart signed axis
  - calendar, table, cart and selector say when a list is cut
  - fewer redraws: ticket board, space map, cart
  - paired screens don't poll while hidden
  - search box single wait
  - editable text sends its value
  - **Tabs showing 3 = not a bug:** the Tab count setting limits them.

## Review reports (evidence with file:line, read before fixing)
- `docs/reviews/formula-sql-audit.md`: first audit of formulas to SQL (some claims corrected by the next one).
- `docs/reviews/generated-code-review.md`: 30 items. It ran the real converter on 3 sample pages and counted calls.
  - "+1 on a product" = 16 sequential calls; a hand-written app needs 2–3.
- `docs/reviews/converter-coverage-review.md`: all 29 components and 89 formulas, one by one. 1a and 1b fixed most of it.
- `docs/reviews/platform-review.md`: load speed, one active till, devices, errors, large lists.
- `docs/reviews/till-issues-notes.md`: the owner's till issues 0–13, with causes and decisions.

## Remaining, in this order

### PR 2: platform + owner issues (code). One PR.
Branch idea: `fix/platform-and-issues`. Evidence is in `platform-review.md` and `till-issues-notes.md`.
1. **Load speed:**
   - don't ship the page compiler to the page runtime
   - lazy-load per page and per component library
   - minified Smart runtime, with no `new Function` (CSP)
   - CSS loaded once
   - lazy images, not base64 in JSON
   - caching headers
   - Measure sizes before and after.
2. **Devices:**
   - `DEVICE()` (drawer, text print) does nothing in converted pages: wire `runDeviceCommand`.
   - Network printers print template receipts blank.
   - Use the till's own printer (NamedDevice), falling back to the tenant default.
   - Show a clear popup when a print fails.
3. **Errors:**
   - Publish/Save must block formula errors: unknown functions, bad fields, compile errors.
   - A failed totals request must not show 0.
   - Review about 30 silent catches.
   - Add server logging of page runtime errors and a browser report endpoint.
4. **Lists** (table, card grid, id card, chart, calendar, tabs, lookup, line items):
   - cursor/keyset paging
   - sort, filter, search, chart and calendar run on the server over all matching rows
   - no silent 100/200 caps
   - virtualised rendering
   - keep 50 per batch
5. **Owner issue #1:** Smart Cart Body corner radius also changes the header (`SmartCart.jsx` ~216, header falls back to `p.radius`).
6. **Owner issue #2:** Smart Tabs.
   - A blue focus ring shows on an unselected tab when the value is `*` (the auto-focus at `SmartRuntime.jsx` ~812-817).
   - The ring is clipped (`smart-ios.css` ~62 vs `smart.css` ~108/137).
7. **Owner issue #7:** ALL popups, system and app, get the iPadOS sheet style.
   - round grey X at top-LEFT, always visible, centred (SVG)
   - swipe down to close
   - **Except the Yes/No/Info message box** (`messageScreen.ts`): no X, no swipe.
   - Start from `FormulaScreenDialog.tsx`, `displayPairingScreen.ts`, `tillPickerScreen.ts` and `MobileSheet.tsx`, scan for others, and list them in the PR.
8. **Owner issue #12:** restore `CONFIRMSCREEN`.
   - `generateCode.ts` ~777 currently fails with "was removed". The runtime box exists in `messageScreen.ts`.
   - New optional arguments go at the END:
     - `INFOSCREEN(Message, AfterOk, Style, Size)`
     - `CONFIRMSCREEN(Message, AfterYes, AfterNo, Style, Size)`
   - Style `"danger"` makes the OK/Yes button red.
   - Size:
     - `"small"`: 320px wide, 14px text
     - `"medium"`: 380px wide, 15px text (the current look, and the default)
     - `"large"`: 520px wide, 17px text, 52px buttons
   - Update the formula help.
9. **Owner issue #13:** `CompiledPageRuntime.tsx` ~183.
   - When a component exists but can't hold a value, say "X cannot hold a value", not "There is no component named X".
- **Do NOT change** one-till takeover. The owner will design it in the page later.

### PR 3: SQL / fewer queries (Issue 0, top priority; code). One PR, but the design first.
Evidence: `generated-code-review.md` + `formula-sql-audit.md`.
- **Totals in the database:** COUNTIFS, SUMIFS, AVERAGEIFS, MINIFS and MAXIFS run as one SQL aggregate.
  - no 100-row paging and no 5000 cap
  - same RBAC/access rules as `records.list`
  - MIN/MAX keep the date type
- **Owner decisions:**
  - A field the user can't read gives "Permission error".
  - No match gives 0 for numbers and blank for dates.
  - Exact database maths.
  - Created date usable like any field.
  - Auto indexes are OK if they don't slow the app.
- **"Latest record":** no new syntax.
  - Use `GETRECORD(Invoice, TillId, @ThisPage.Till.Id, CreatedDate, MAXIFS(Invoice, CreatedDate, TillId, @ThisPage.Till.Id), AS(inv))`.
  - This needs the MAXIFS date fix.
- **Read plan:** the compiler lists every object/field read, removes duplicates, and batches them.
  - page load: one request
  - per action: prefetch, then refresh after writes
  - grids: one GROUP BY instead of N+1
- **Cache:** clear on any write (today a stale parent roll-up is possible).
- **Bug:** related values in actions (e.g. `@CartLine.Product.Name`) save BLANK on the server.
- **Tests:** add a real-Postgres parity test (access rules) and a 10k+ record speed test.
- **Done =** all checks pass. No open-ended re-audits.
- Flows are out of scope; the owner plans them for record triggers and background jobs only.

### Page Builder / App Manager work (not code). After a QA audit.
- **QA audit:** the owner has Copilot test every till button as a user and list what's broken. Use its report.
- **Fix in the builder** (formulas and design), details in `till-issues-notes.md`:
  - **Misc popup:**
    - name defaults to "Misc"
    - "Add to sale" does nothing
    - 8 quick-amount buttons (4 per row) that REPLACE the amount; an empty setting means an empty button
  - **Customer:** the Customer button should open the Attach Customer popup; "Save customer" does nothing.
  - **Item discount:**
    - 4 % buttons, Custom %, Amount off £
    - Apply checks the limit: £ is turned into a % of the price, a failure shows "Discount limit not allowed", and limit off means any discount
    - Remove discount
  - **Basket discount:** the same, with its own limit.
  - **Receipt button:** prints this till's last invoice, not the session's (the formula above).
  - **Payment screen:**
    - Exact/£2 refer to a missing `cashchip1`; they should just set Cash received
    - check every button
    - stray "smart_text Copy" text
    - an empty red box
  - **Clear sale:** use `CONFIRMSCREEN(..., "danger")`.
  - **Discount popup:** has a sideways scrollbar, and the 20% button sits past the edge.
- **Settings are NOT code.**
  - Add fields on **Company** in Object Manager; `@ThisTenant.Company.<Field>` reads them (`tenant-formula-values.ts`).
  - Fields:
    - `MiscButton1-8`
    - `CartRowDiscount1-4`
    - `CartDiscount1-4`
    - `ItemDiscountLimitOn` and `ItemDiscountLimitPercent`
    - `CartDiscountLimitOn` and `CartDiscountLimitPercent`
  - Add a Settings page multipage with tabs to edit them. Check that app install carries the fields to new tenants.

### Later (owner decides)
- **One active till:** today the takeover code is asked only when the holder is online and has a paired display (`screen-pairing-service.ts:270`). No lock otherwise.
- **Offline mode.**

## Checks (from CLAUDE.md)
- `npm run -s check`.
- `npm run -s test:components`: compare the failing LIST with main, not the count. Main currently has 59 known failures.
- Unit tests: `node --import tsx --test apps/web/test/<file>`.
- Link esbuild as CLAUDE.md says.
- PRs go through the REST API.
