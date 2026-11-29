# Platform review: load speed, device sessions, devices, errors, large lists

Scope: the whole platform (any app built in the Page Builder), not only the till. Repo `/home/claude/onesolutions-ahuja/one-engine`, read-only review.
Each point is marked **Fact** (seen in code or measured), **Inference** (follows from code, not run live) or **Unverified** (needs a live check).
Overlaps with earlier reviews are named and not repeated: `formula-sql-audit.md`, `generated-code-review.md`, `converter-coverage-review.md`.

Measurement harness (all in `/tmp/review/`): `bundle-web.mjs` (esbuild bundle of `apps/web/src/main.tsx`, minified, code-split; Vite is not installed, so this stands in for it), `graph.mjs` / `cssreach.mjs` (chunk graph), `measure-comp.mjs` / `css.mjs` (component renderer sizes, using the repo's own `buildBundledComponent`), `devprobe*.mts` (compiler probes).
Caveats: React 19 from `/opt/npm-tools` was used, not 18. `react-router-dom`, `lucide-react` and `@simplewebauthn/browser` were left out of the bundle (missing here), which adds about 25-40 KB gz (estimate). The CSS figures are summed from the source CSS that each path imports, because esbuild does not split CSS per chunk the way Vite does.

---

## 1. Load speed of converted pages and apps

### Facts (measured)
| What loads when a converted page opens in the workspace | min JS | min+gz JS | CSS (source) | CSS gz |
|---|---|---|---|---|
| `main.js` closure (marketing shell + boot) | 239 KB | 75 KB | 46 KB | 12 KB |
| + Workspace/App chunk closure (`core/workspace/App/App.tsx`) | 163 KB | 55 KB | 600 KB (12 theme sheets, `main.tsx:32-51`) | ~108 KB |
| + `pageRuntimeViews` + `CompiledPageRuntime` closure | 355 KB | 131 KB | 64 KB | 5 KB |
| **Total host code before any component** (46 chunks) | **757 KB** | **260 KB** | **710 KB** | **125 KB** |
| Shared Smart runtime (`smart_runtime.<hash>.json`) | 255 KB **unminified** | 60 KB (46 KB if minified) | | |
| Each Smart component's slim asset: the same ~28 KB CSS copy, again per component | | | 28 KB each | 5 KB each |
| Page code file (till example, `/tmp/review/till.generated.js`) | 7 KB | 1.7 KB | | |

- **Fact:** the page compiler (`compilePage.ts`, `generatePageScript.ts`, `generateCode.ts`, `formulaDictionary.ts`, `ActionFormulas.ts`, `PageReferences.ts`) ships on the runtime path: about 60 KB of minified input sits in the `pageRuntimeViews` closure. In the browser it is only needed for Builder Preview and for display formulas that are converted while the page runs (`formulaText.ts:172,188`).
- **Fact:** component renderers are not minified. `scripts/component-catalog.mjs:72` calls esbuild with `bundle:true` and no `minify`, and `apps/web/build-component-library.mjs` does not minify either. Minifying would make them 37% smaller raw and 23% smaller gzipped.
- **Fact:** 20 Smart kinds share one runtime (`SmartRuntime.jsx`, on by default, `RegisteredComponent.tsx:25-29`). That is good. But each kind's slim asset still carries its own copy of `scopedCss`, the same ~28 KB stylesheet (`build-component-library.mjs:53-57`). Taken alone the 29 Smart kinds hold 602 KB of CSS. Gzipped together it is 29.6 KB, but sent as separate files it is about 5 KB × N.
- **Fact:** renderers are JSON-wrapped JS that runs through `new Function` (`componentRuntimeModule.ts:19`), and display formulas run the same way (`formulaText.ts:172`). Code built from a string does not get V8's script code cache, so it is parsed and compiled again on every page load.
- **Unverified (could break pages):** `session-policy-service.ts:69` sets `script-src 'self' https://*.revolut.com` without `'unsafe-eval'` when `csp_enabled` (the default is `true`, line 12). The header is applied only by `registerSecurityWebHost` (`security-web-host.ts:23-29`), the same-origin production host. On a tenant domain served that way, `new Function` would throw, so every bundled component and every runtime-converted display formula would fail. GitHub Pages (the `CNAME` deployment) sends no CSP, so the main site is not affected. Needs one live check on a custom domain.
- **Fact (caching):**
  - Hashed assets are `immutable` for one year (`security-web-host.ts:33-40`).
  - The published page code is `immutable` by build id (`PageScriptController.ts:58-71`) and the app package by hash (`:76-90`).
  - Tickets in `/api/page-scripts/:ticket` are `no-store` and single-use (`:91-92`). That is the fallback, and it is also the path used for the Builder and saved pages.
  - `catalog-index.json` is fetched with `cache:'no-cache'` (`bundledRegistryClient.ts:11`), which is fine (5 KB, revalidated).
  - `index.html` is `no-store` (`security-web-host.ts:43`).
  - Page metadata routes are all `private, no-store` (`PageApiController.ts` ×16).
- **Fact:** the build writes `.br` and `.gz` sidecars (`component-delivery.mjs`), but nothing serves them. `express.static` (`security-web-host.ts:36`) does not negotiate encodings, and GitHub Pages ignores them. Instead, Express `compression` re-compresses on each first request (Brotli q4, `server.ts:257`).
- **Fact:** on the same-origin host, every static GET, including hashed immutable assets, first runs `SELECT tenant_id FROM md_tenant_domains` (`security-web-host.ts:23-29`). That is one DB round trip per asset request.
- **Fact (images):**
  - Tenant images arrive as base64 inside JSON (`/api/media-assets/:id`, `server.ts:3209-3214`, `private, max-age=600`) and are turned into `data:` URLs (`TenantImage.jsx:14-22`). Base64 is 33% larger than the image, and the browser cannot stream or decode it progressively.
  - There is an in-memory cache of 64 assets / 20 MB for 30 s (`pageMediaAssetCoalescer.ts:11`).
  - No `<img>` in the component libraries sets `loading="lazy"`, `decoding="async"` or `srcset` (grep found none). There are no thumbnails or resizing, so a 5 MB product photo is sent to a 120 px card.
- **Fact (fonts):** no web fonts (system stack), and no `@font-face` or Google Fonts. Good.

### Gaps against a hand-written app
1. A hand-written POS or CRM page ships about 60-90 KB gz of JS (React, a router, the page) and 10-20 KB gz of CSS. Here it is about 260 KB gz of JS, plus 46-60 KB for the Smart runtime, plus about 125 KB gz of workspace and Page Builder CSS (`PageBuilderDesignDock.css`, `PageBuilderRibbonBlueprint.css` and similar are reachable from the App chunk). Altogether that is about 3-4× more bytes.
2. Code built at run time from a string (`new Function`) cannot use the browser's code cache.
3. Images are base64, not lazy-loaded, and never resized.
4. Each converted page needs more round trips than one fetch of page code (session, metadata, then the page). See `generated-code-review.md` for the code-size side.

### Target (concrete for this codebase)
- **P1:**
  - Add `minify:true` (and `legalComments:'none'`) to `buildBundledComponent`.
  - Emit `scopedCss` once in the shared runtime asset and drop it from each slim asset.
  - Emit the Smart runtime as a real hashed `.js` ES module loaded with `import()`. That keeps CSP-safe loading, the V8 code cache and immutable caching.
- **P1:** split a "runtime shell" entry, with no Page Builder CSS and no compiler, for `/app/...`, `/display` and installed apps.
  - Move `compilePage` / `generateCode` behind `import()` and use them only for Preview, or for a display formula that the server did not pre-convert.
  - Let the server pre-convert display formulas inside the page build. `converter-coverage-review.md` names the missing ones.
- **P1:** serve images as bytes. Use a `GET /api/media-assets/:id/raw?w=…` endpoint with `ETag`, `private, max-age=86400`, WebP resize (sharp) and `<img loading="lazy" decoding="async" width height>`.
- **P2:** serve the `.br`/`.gz` sidecars with `express-static-gzip`, or let a CDN do it. Cache the tenant-domain lookup in memory (60 s TTL).
- **P2:** give the page metadata route `ETag` plus `If-None-Match` (304) by page revision, instead of `no-store`.

**Priority: P1.** First-open bytes are about 3-4× those of a hand-written app, and the CSP risk could break pages on custom domains.

---

## 2. One active session per device or till; concurrent edits

### Facts
- **How a till is chosen:**
  - A browser makes its own device key once and keeps it in `localStorage` (`deviceTill.ts:44-55`). The installed app injects `window.__uneDeviceKey` instead.
  - A Till is a `NamedDevice` (type `POS Terminal`) whose `DeviceId` is set to that key (`till-assignment-service.ts:52-70`).
  - The server finds the till for a key on every page action (`page-code-runtime.ts:214`, `findDeviceTill` `:667-679`, `limit 2`, takes the first match).
- **One till equals one device only by convention.** `DeviceId` is a plain text field and is not unique (`core-named-devices.ts:16`). Two tills with the same key (possible through a normal record edit of Named Device) are resolved by whichever row comes first.
- **Taking over a till that is in use:** `/api/till-device/assign` (`PageScriptController.ts:285-296`) asks for the other device's 4-digit corner code only when **all** of these hold (`screen-pairing-service.ts:260-276`):
  - the holder was seen within 3 minutes,
  - **and** it has at least one paired screen with a live session,
  - **and** it has a corner secret.

  A till with no paired customer display can be taken by any user with Named Device edit access, with no prompt. The check runs outside the transaction in `setDeviceTill` and does not lock the row (`records.get`, not `FOR UPDATE`), so two simultaneous assigns both pass and the last write wins.
- **What happens to the device that lost the till (Inference):** its browser still shows the till, because `loadDeviceTill` runs once per page load (`deviceTill.ts:81-84`). On the server, its next action finds no till for its key, so `@ThisPage.Till.*` (numbering prefix, Location) becomes blank. No message is sent to it.
- **Same device, two tabs or windows:** both share the device key, so both are "the same till" and both are fully active. Each tab has its own page session and so its own cart (`CompiledPageRuntime.tsx:101-113`, `sessionStorage`). Nothing stops two tabs or two users from working the same till at once.
- **Two browsers on one PC:** two device keys. The second browser asks "Which till is this?" and can pick the same till (takeover rules above).
- **Same cart from two devices:** a Held or "Open on other tills" cart can be resumed through page state (`activeCartId`, `compiledSourceLoader.ts:52-56`) while its original device is still online. I found no server-side claim (no write of `Cart.DeviceKey` on resume).
- **Serialisation of page actions:** `pg_advisory_xact_lock` on `page-action:<tenant>:session:<sessionId>`, or on the device key when there is no session (`page-code-runtime.ts:718-740`). Taps of **one session** run one after another. Two sessions (tabs or devices) editing the same cart or record run side by side.
- **Concurrent edits to one record, any app:**
  - Record API: `If-Unmodified-Since` on update and delete (`record-engine.ts:1933,1955-1957`), used by the record workspace (`recordWorkspaceViews.tsx:826,1260,1411,1518`) and number steppers (`adjustNumberRecord.ts:117`). It compares at 1-second resolution with +999 ms slack, so two writes within the same second are not detected. It is a timestamp, not a revision.
  - Page-code actions (`UPDATERECORD`) call `records.update(...)` with **no** precondition (`page-code-runtime.ts:441,477`). The row is locked `FOR UPDATE` only at write time, after the action already read it, so read-modify-write across two sessions loses an update. For example, `Quantity = line.Quantity + 1` from two tabs gives +1, not +2. This is a lost-update race (Inference, but it follows directly from the code).
  - Page Builder drafts have real revision checks: `draftRevision` conflict (`page-layout-version-runtime.ts:303-305`) and publish `expected` (`server.ts:2090`). Object metadata uses `If-Match` revisions (`setupObjectActions.ts`).
  - Live changes (SSE) redraw other screens after a save, but they do not stop a stale edit.

### Gaps
- There is no exclusive "this till is open here" lease. The owner's rule ("one till active at a time") is **not enforced**. It holds only while people use one tab on one device.
- A takeover is silent unless the till has a paired display, and the device that lost the till is never told.
- Page actions have no optimistic locking. The record API's check is second-granular.

### Target
- **P1, till or device lease (generic: any Named Device or any "workstation" record):**
  - Table `md_device_leases(tenant_id, device_record_id PK, device_key, session_family, tab_id, heartbeat_at)`.
  - Claim with `INSERT … ON CONFLICT (tenant_id, device_record_id) DO UPDATE … WHERE heartbeat_at < now()-'90s' OR device_key=EXCLUDED.device_key`. It returns the holder when the claim is refused.
  - Heartbeat on the existing `/api/device-presence` stream, with a `tab_id` so a second tab sees "This till is open in another window: take over / close".
  - A takeover always needs a manager PIN or the corner code, whether or not a screen is paired, and is pushed to the old holder through live changes. The old holder then locks itself (`LOCKSCREEN`).
  - `executePageCodeAction` checks the lease when the page uses `@ThisPage.Till`.
  - Add a unique partial index on NamedDevice `DeviceId` (native table) where it is not null.
- **P1, record revision:** add `md_records.revision bigint` that every write increments. Return it as `Revision`, accept `If-Match: "<rev>"` on the REST API, and in page code have `GETRECORD … AS(x)` remember `x.Revision` and `UPDATERECORD(x.Id, …)` write with `WHERE revision = $expected`. On a conflict, re-run the action once (it is deterministic), then show "Changed by someone else". Alternatively, `GETRECORD` inside an action can read with `FOR UPDATE`, because the action already runs in one transaction. That one-line change in `ServerScope` removes the lost-update race for the common read-modify-write case.
- **P2:** resuming a cart claims it (sets `DeviceKey` and the session on the cart under a lock) and refuses it if another online device holds it.

**Priority: P1.** The owner's belief that the rule is enforced is not supported by the code.

---

## 3. Devices (NamedDevice, DEVICE, PRINT, PAIRDISPLAY, PAIRGUEST, CASHMOVE, CONNECTED, drawer, scanner, display)

### Facts and gaps (gaps only)
1. **`DEVICE(...)` does not run in converted pages (Fact, P0).**
   - The page-code dictionary has no `DEVICE` entry (`formulaDictionary.ts:111-134`).
   - The probe `/tmp/review/devprobe.mts` turns `=DEVICE("Cash Drawer","Open")` into `codeIssues: "DEVICE is not an action step"`, with no action.
   - `runDeviceCommand` (`ActionDevices.ts:146`) has **no caller** anywhere in the repo. Only `testPrint` is used, by the Named Devices setup page.

   So a "Open drawer" or "Print text" button does nothing in a converted page. The Save message does not mention it, because `compilePage` diagnostics are empty for this case (see item 4).
2. **Network (CloudPRNT) template printing prints a blank receipt (Fact, P0).** `PRINT` sends `{command:'PRINT', image:<png>}` to `/api/action-formulas/device-job` (`ActionDevices.ts:176`). `queueDeviceJob` checks the image but then inserts only `text+'\n\n'` and never sets `media_type` (`cloudprnt-routes.ts:93-95`). The `image/png` branch on fetch (`:63`) is never reached.
3. **Network `OPEN` (cash drawer) and `CUT` queue a plain `'\n'` text job** (`cloudprnt-routes.ts:94`). The drawer opens only if the printer is set to kick on every job. There is no explicit kick command (CloudPRNT `application/vnd.star.starprnt` or a `?drawer` option).
4. **The device is picked per tenant, not per till (Fact, P1).** `listDevices` takes the tenant-wide `IsDefault` device of a type, or the only one (`ActionDevices.ts:73-78`). With two tills each having its own printer and drawer, every till prints on the same default printer. `AttachedTill` exists (`core-named-devices.ts`, `till-assignment-service.ts:39-49`) but is ignored when printing. A hand-written POS resolves "this till's printer and drawer".
5. **Print latency (Inference):** each `PRINT` or `DEVICE` first does `GET /records/NamedDevice?...` (no cache, `ActionDevices.ts:75`). Then it draws the template in the browser (html → canvas → raster, `printTemplate.ts:28-38`). Then a serial port opens and closes on every job (`ActionDevices.ts:116-123`), which resets some USB-serial adapters and adds 100-500 ms (estimate). Network jobs wait for the printer's poll interval, which on Star printers defaults to about 5 s (Unverified per model). Target: cache the till's devices for the session, keep the port open, prerender the template on the server, and let the printer poll every 1-2 s.
6. **No print queue or serialisation:** two prints at once on serial both call `port.open` (the error is swallowed by `.catch(()=>undefined)`, `:119`) and then `getWriter()` on a locked stream throws. USB `claimInterface` errors are swallowed (`:107`). `transferOut` has no timeout, so an unplugged printer can leave the tap hanging.
7. **No retries or offline handling:**
   - Browser-attached printers: on failure the user sees the error, but the receipt is not queued for retry.
   - CloudPRNT: a job for an offline printer sits for 24 h and nobody is told (`cloudprnt-routes.ts:46`). There is no "printer last polled" timestamp, no `failed` status shown anywhere, and jobs in `sent` are delivered again (a duplicate print if the confirm was lost, `:47`).
   - A hand-written POS shows "Printer offline (last seen 3 min ago)" and offers reprint.
8. **No device status:** no paper-out, cover-open or drawer-open status (ESC/POS `DLE EOT`, CloudPRNT `statusCode`). The POST body (`:56`) is ignored, though Star sends status there.
9. **Character set:** code page 437 only, with no `ESC t` selection, so non-Latin text and many accents print as `?` (`ActionDevices.ts:28-31`). Template printing as a raster image avoids this. Text `DEVICE` does not.
10. **Scanner input:** I found no barcode-scanner (keyboard-wedge) handler, no `DEVICE("Scanner")` and no global scan-to-action routing. Scanning depends on a focused Search Box. A hand-written POS listens for fast keystroke bursts ending in Enter anywhere on the till screen. (Fact for this repo search; label P2.)
11. **Cash drawer:** a plain `DEVICE("Cash Drawer","Open")` would fall back to the receipt printer (`:82-83`), but see gap 1 (it never runs). `CASHMOVE` is server-side and immutable (`page-code-runtime.ts:525-534`, `CashLedger` immutable), which is good. Nothing ties a drawer-open event to the ledger (no "No sale" audit row).
12. **Customer display and pairing:** PAIRDISPLAY and PAIRGUEST work through `screen-pairing-service.ts` (4-digit code, corner code). The display follows the till by `mirrorKey`. When there is exactly one active till, an unlinked display follows it by itself (`page-code-runtime.ts:652-665`). With two tills, an unlinked display shows its own (empty) key and nothing says it is unlinked (Inference).
13. **`CONNECTED(x)`** only says the connector is installed (`formulaDictionary.ts:107`). It does not report whether the device or connector is reachable. There is no health or ping check, for example before taking a card payment.

**Priority: P0** for gaps 1 and 2 (features silently broken), **P1** for 4-8, **P2** for the rest.

---

## 4. Errors: publish gate, swallowed errors, server logging

### Publish and Save (Facts)
- **Publish does not refuse formula errors.**
  - App publish refuses only broken page links: client side `usePageManagement.tsx:258-270` (`appBrokenLinks`), server side `app-version-service.ts:200-201` (`error_count` = links that the **client** sent in).
  - Single-page publish refuses only broken links (`usePageManagement.tsx:285-289`).
  - The server publish (`page-runtime.ts:170-191`) runs no formula check at all, and "Publish to code never blocks a publish" (`publishedPageCode.ts:47-53` logs and skips).
- **Save shows formula errors as a notice and saves anyway:** `'Saved. N formula errors to fix'` (`usePageManagement.tsx:145-158`). This uses `compilePage(...).diagnostics` only. For a page that is already Active, Save makes the edits live (comment at `:159`).
- **The Save check misses most conversion failures (Fact, probe `/tmp/review/devprobe3.mts`):**

  | Formula | `compilePage` diagnostics (what Save shows) | `buildPageCode` codeIssues (what actually fails) |
  |---|---|---|
  | `=DEVICE("Cash Drawer","Open")` | none | "DEVICE is not an action step" |
  | `=FOO(1)` | none | "FOO is not an action step" |
  | `=UPDATERECORD(Cart,@recordId,Nme,1)` (bad field) | none | none (fails only at run time) |
  | `=IF(1,` | "Incomplete Flow formula" | same |

- **`checkPageFormulas` is the full check** (compile, codeIssues and runtime display texts, `page-compiler/code/checkPageFormulas.ts`). It is used only by `scripts/check-page-formulas.mjs` and CI, never by Save or Publish.

### Runtime errors shown or swallowed
- **Shown as a popup:** a failed page action sets `actionError` (`CompiledPageRuntime.tsx:860-873`). `RuntimeComponentNotices.tsx:17-28` then opens `showMessageScreen` and outlines the component in red. Data-load errors show inline (`:30-`). The server action error comes back as `{ok:false,error}` (`page-code-runtime.ts:756-760`) and is shown raw (a database message may reach the user).
- **Swallowed without telling the user.** These matter. Storage, `sessionStorage` and private-window catches are benign and left out.

  | File:line | What is dropped | Effect |
  |---|---|---|
  | `pageCodeRuntime.ts:199` | `/page-code/aggregates` request fails | **every total shows 0** (COUNT or SUM) or blank, which looks like real data. Severe for any app. |
  | `pageCodeRuntime.ts:228` | totals refresh fails | stale totals stay with no marker |
  | `pageCodeRuntime.ts:336` | record lookup fails | shows the fallback value |
  | `pageCodeRuntime.ts:657` | set criteria throws | the set is skipped and prediction quietly stops |
  | `pageCodeRuntime.ts:736,759,771` | early UI effects (SCREEN, CLOSESCREEN) fail | the popup never opens or closes, with no message |
  | `pageCodeRuntime.ts:596,628`, `CompiledPageRuntime.tsx:229,262,288` | `loadSets()` fails | held rows are stale and taps predict wrongly |
  | `CompiledPageRuntime.tsx:304` | page-session report fails | none shown |
  | `CompiledPageRuntime.tsx:883` | start action fails | `started` is reset; the popup is shown through actionError (OK), but it can retry on every render |
  | `CompiledPageRuntime.tsx:974` | `change` action promise | dropped (the popup is still shown through actionError) |
  | `CompiledPageRuntime.tsx:417,436,510` | channel access, flow screen rows, row mentions | an empty list or no access, with no message |
  | `CompiledPageRuntime.tsx:549` | formula evaluation | relies on the component showing FORMULAERROR |
  | `pageLiveWiring.ts:103,106,109,188,237,243,296-297`, `mirrorLiveRefresh.ts:113-117,136` | live refresh or mirror reloads fail | the customer display or another screen silently stops updating |
  | `liveChanges.ts:127,160` | listener throws, or the stream breaks | dropped, and it reconnects (OK), but nothing is logged |
  | `serverPageScript.ts:80,93`, `useAppPageScript.ts:43` | ticket or build import fails | falls back (OK), not logged |
  | `formulaLibrary.ts:59-60` (`tryOr`) | any formula error inside IFERROR-style code | by design |
  | server `page-code-runtime.ts:355,456,663,676,782` | read failures | Id kept / rows cleared / own device / blank Location / `''` value |
  | server `PageScriptController.ts:200,224,233,275,291` | package lookup, live relay, presence, till lookup | dropped |
  | `ActionDevices.ts:107,119` | USB claim, serial open | dropped; a later step throws a less clear error |
  | `device-presence-service.ts:24` | cart presence stamp | dropped |

- **Server-side logging of runtime page errors:**
  - There is none. A failed `executePageCodeAction` returns `{ok:false}` with HTTP 200 and is **not logged** (`page-code-runtime.ts:756-760`).
  - The browser has no `window.onerror`, no `unhandledrejection` handler and no client-error endpoint (grep found none).
  - `ComponentRenderBoundary` only writes `console.error` (`RegisteredComponent.tsx:85-87`).
  - The only server logs are `console.error` for build and package failures (`PageScriptController.ts:157,179`, `publishedPageCode.ts:48`).
  - `X-Correlation-ID` exists (`server.ts:265`) but is not tied to action failures.

### Target
- **P0:** Save and Publish run `checkPageFormulas` on the server, inside `publishLayout` and the app-version publish. Publish is refused with a list of "component › property: error". The server works this out itself and does not trust a count from the client. Bad field names are flagged at compile time against the Object definitions.
- **P0:** an aggregate failure shows an error state (for example "—" plus a red marker plus a retry), never 0.
- **P1:** table `md_page_runtime_errors(tenant, app, page, build_id, component, action_key, message, correlation_id, user, device_key, at, count)`.
  - Write to it from the `executePageCodeAction` catch and from `POST /api/page-errors`, which `window.onerror`, `unhandledrejection`, `ComponentRenderBoundary` and the swallowed catches above call (sampled, rate-limited).
  - Show it in Setup ("Page errors last 24 h") and on the Page Builder canvas.
- **P1:** map raw database messages to user text on the server, and log the original with a correlation id.

**Priority: P0.** The publish gate the owner believes exists does not exist for formulas, and failing totals read as real zeros.

---

## 5. Large lists (table, card grid, id card, chart, calendar, tabs, lookup, line items)

### Facts: actual batch sizes and behaviour
| Setting | Value | Where |
|---|---|---|
| First load and each "load more" | **50** (`SOURCE_PAGE_SIZE`) | `compiledPageStore.ts:135`, `:239-257` |
| Record API maximum per request | 100 (`API_LIMIT`; the server clamps `limit` to 100) | `compiledPageStore.ts:139`; `record-engine.ts:1432` |
| Refresh (every live change, save, focus, or the 5 s `liveRefreshEnabled` timer `CompiledPageRuntime.tsx:887-896`) | re-reads **all rows scrolled so far**, in sequential 100-row OFFSET pages | `compiledPageStore.ts:201-216,219-227` |
| "Collection" sources (COLLECTION/TABLE/**SUM** used, `filterKey`, `categoryFieldApiName`, ticket grouping) | up to **200**, then **error** "has more records than a collection can safely load" | `compiledPageStore.ts:137,212-213`; `compilePage.ts:257-264` |
| A filter that cannot run on the server | **one read of 100 rows**, filtered in the browser; `total` = filtered count; `paged:false`, so no "load more" ever | `compiledSourceLoader.ts:88-98` |
| Lookup / Search box | server full-text prefix search, **20** | `compiledSourceLoader.ts:103-115`; `SmartRuntime.jsx:642-643` |
| Session parent discovery (cart) | 20 | `pageComponentBindings.ts:169` |
| Page-code record sets (for instant taps) | 500 per set, child sets 100 parent ids per read; incomplete sets are not used for prediction | `page-code-runtime.ts:43,570-573`; `pageCodeRuntime.ts:369` |
| Aggregates (SUMIFS/COUNTIFS…) | **server-side**, up to 100 per request (correct for any size) | `pageCodeRuntime.ts:187-201` |
| Record-page list views (`StandardPageBlocks`) | 25 | `StandardPageBlocks.tsx:11` |

- **How more rows load (Fact):** only through `onScrollCapture` on the component wrapper, when the inner scroller is within 240 px of the bottom (`CompiledPageRuntime.tsx:921-925`). There is no "Load more" button and no IntersectionObserver. If the first 50 rows do not overflow the container (large screen, small cards), no scroll event happens and **rows 51+ never load** (Inference). Components that do not scroll (chart, id card, tabs without overflow) never load more.
- **Wrong results from loaded rows only (Fact):**
  - **Chart** groups and sums the loaded rows in the browser (`chartData.mjs:54-`). With more than 50 matching records (or more than 200 for collection sources), totals per bar are wrong and nothing says so.
  - **Table** sorts by formula column in the browser (`SmartTable.jsx:114-125`) and filters by "show column" in the browser (`:112`). Both apply to loaded rows only.
  - **Calendar** takes the loaded rows (no date-range query) and caps rendering at 500 (`SmartScheduleCalendar.jsx:78`). Events outside the first 50 rows by sort order are missing from the visible week.
  - **Tabs** show only the first 50 rows (for example categories) unless the strip scrolls.
  - **Card grid / cart / line items** use infinite scroll at 50, with every loaded DOM node kept. There is **no virtualisation** anywhere (grep found nothing for virtual, IntersectionObserver or content-visibility).
  - **Id card** is a "list" component (no `rows:"first"` in `component.json`), so it loads 50 rows to show one (Inference from `build-component-library.mjs:83`).
  - **Lookup** search is server-side and correct, but its own data source still loads 50 rows on open (Inference).
  - A client-side filter fallback silently caps at 100 (row above).
  - Totals written as SUMIFS and similar are correct, because they run on the server.
- **Server cost per page (Fact):** every list request computes an exact `count(*)` over all authorised rows (`record-engine.ts` list CTE `totals`, about `:1684-1686`) and pages by `LIMIT/OFFSET` (`:1694`). Keyset cursors are already implemented (`options.cursor`, `:1645-1661`), but the page runtime never uses them (it sends `offset`, `compiledSourceLoader.ts:90`).

### Hand-written target (concrete design for this codebase)
1. **A list query contract (P1).** Extend `CompiledDataSource` and `RecordPageLoader` with `{sort:[{field,dir}], search, filters, cursor, limit, wantTotal:'exact'|'estimate'|'none'}`.
   - Use the existing keyset cursor in `record-engine.ts` (return `nextCursor` with each page).
   - Drop OFFSET in the runtime.
   - Give `total` only when a component shows it. Otherwise return `hasMore` by fetching `limit+1` rows. For big tables, `estimate` can come from `pg_class.reltuples` or a capped count (`count(*) FROM (… LIMIT 10001)`).
2. **Push work to SQL (P1):**
   - **Sort** by any stored field on the server. Formula-column sort becomes a generated/stored column, or the compiler flags it as "client sort: first N only".
   - **Filter**: everything that the compiler can express as `RecordFilter` goes to the server. When it cannot, the compiler emits a build-time warning, and the runtime shows "Showing first 100, filter could not run on the server" instead of a silent cap.
   - **Chart**: a new endpoint `POST /page-code/groups {object, groupBy, agg:'sum'|'count'|'avg', field, filters, bucket:'day'|'week'|'month', limit}` runs `GROUP BY` and `date_trunc` in SQL, served by the same RBAC-scoped `authorized` CTE. The chart then needs no row loads.
   - **Calendar**: a date-range query `start < viewEnd AND end >= viewStart`, reloaded when the visible week or month changes.
   - **Tabs / categories**: load all (bounded by 500) or switch to a collection source with an explicit error.
3. **Rendering (P1):** windowed rendering for table, card grid, cart and line items. A small in-house `useWindowedRows(rowHeight|measure, overscan)` in `component-libraries/shared` is enough (no new dependency). Use `content-visibility:auto` for cards as a cheap first step.
4. **Loading UX (P2):**
   - Replace the scroll heuristic with an IntersectionObserver sentinel inside each scroller, plus a visible "Load more" fallback.
   - **Prefetch** the next page when the sentinel is within one viewport.
   - On refresh, re-read only the **first page plus the changed rows** (`saved()` already patches exact rows) instead of every scrolled row.
   - The 5 s `liveRefreshEnabled` poll should rely on live-change SSE, which already exists, not on interval re-reads.
5. **Single-record components (P2):** mark `smart_id_card` (and other one-record kinds) `rows:"first"`, so that they read 0 or 1 row.

**Priority: P1** overall. **P0 for chart and calendar correctness** on any app with more than 50 matching rows. The owner's "50 per batch" is right for scrolling lists. It is wrong for refresh (all scrolled rows), for collections (200, then an error) and for client-filtered sources (100, never more).
