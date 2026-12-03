# Smart Till plan: end-to-end processes and build plan (3 Dec 2026)

Source: help centres of Square, Lightspeed (X/K/O), Epos Now, Toast, Shopify POS, Zettle, SumUp, Clover, TouchBistro, ICRTouch, plus HMRC.
Ours: ✅ have · ⚠️ partial or broken · ❌ missing · ➖ out of scope for now (ERP) · ❓ not checked yet
**Data** = new object, field or setting needed (generic, usable by any app). **Screen** = where it goes (main tab / popup S / popup M / confirm / print template / email template).

---
## P1. Setup and go-live
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Business details, VAT no., logo | All | ✅ | — | Settings → Store |
| Add / edit / deactivate store (address, hours, phone, VAT if different) | Square locations | ❌ | Location fields, `OpeningHours` (Location, day, open, close) | Settings → Stores + popup S |
| Store-specific receipt header / message | Square | ❌ | Location.ReceiptHeader, ReceiptMessage | Stores |
| Add till, link to store, pair devices | Square device codes | ⚠️ no store picker | — | Settings → Devices |
| Import products / customers / old gift cards (CSV) | Shopify, Zettle, Toast | ❓ platform import | — | Settings → Import |
| Training mode (sales not real, own numbering) | Lightspeed S | ⚠️ field unused | Till.TrainingMode, Invoice.IsTraining | Lock screen toggle |
| Offline selling, sync later | Square, ICRTouch | ❌ (planned later) | — | code |
| Opening hours drive auto-close and reports | Toast | ⚠️ AutoCloseTime | — | — |

## P2. People: logins, staff, roles, time
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Owner / paid logins (one per role) | Square seats | ✅ your model | — | — |
| Add staff, photo, PIN, active | All | ✅ | — | Employee popup S |
| Staff → one or many stores | Square | ❌ | StaffMember.Store or `StaffLocation` | Users tab |
| Staff → role | Square | ⚠️ Role is text | StaffMember.RoleSet | Users tab |
| Create / copy / edit role (toggle grid: till actions, object CRUD, fields) | Square, Lightspeed | ❌ | code PR objects | Settings → Roles |
| Limits per role (refund, discount %, £, cash out, credit) | Epos Now | ✅ fields, ❌ screen | — | Roles |
| Login by PIN, lock, switch user, end shift | All | ✅ | — | Lock tab |
| Manager override by PIN | All | ✅ | AuditEvent | — |
| Clock in / out, breaks | Square, Epos Now | ⚠️ no breaks | TimeEntry.BreakMinutes | popup S |
| Edit / approve timesheet | Square | ❌ | TimeEntry.ApprovedBy | Catalogue → Timesheet |
| Rota / schedule | Square Shifts | ➖ | — | — |
| Tips / tronc share | Toast | ❌ | TipShare report | Reports |
| Staff sales performance | All | ❌ | — | Reports |
| Leaver: deactivate, keep history | All | ✅ Active | — | — |
| Every action tagged with the staff member | All | ❌ | StaffMember on Invoice, Ledger, Stock, Cart, AuditEvent | formulas |

## P3. Catalogue, pricing, promotions
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Product types: standard, typed price, weighed, service, gift card, bundle, ingredient only | Square, Lightspeed composites | ⚠️ no gift card / bundle type | Product.ItemType values | Product popup M |
| Variants (size / colour matrix, own SKU, barcode, stock) | Square, Lightspeed, Shopify | ❌ | `ProductVariant` or Product.Parent | Product popup M |
| Options / modifiers with min / max | All | ✅ data · ❌ edit screen | — | Catalogue → Options |
| Categories, sub-categories, sort, colour, image | All | ✅ | — | popup S |
| Channel availability (till, kiosk, online) | Square | ✅ | — | Product |
| Range and price per store | Square price override per location | ❌ | `ProductLocation` | Product → Stores |
| Price per customer group | Lightspeed price books | ❌ | `PriceBook` + `PriceBookLine` (group, store, dates) | Catalogue → Price books |
| Happy hour / scheduled price | Epos Now, Lightspeed O promo schedule | ❌ | PriceBook dates and times | same |
| VAT code per product, eat-in vs take-away | All UK | ⚠️ rate only | Product.VatCode | Product |
| Allergens (UK, hospitality) | Toast, Epos Now | ❌ | Product.Allergens (multi) | Product, receipt, KDS |
| Barcodes, generate, print shelf / barcode labels | Shopify (apps), Square | ❌ | label print template | Product → Print labels |
| Bulk edit / import | Shopify, Zettle | ❓ | — | Catalogue |
| Archive, never delete | All | ✅ | — | — |
| **Promotions**: multi-buy (3 for £10), mix and match, meal deal, % off category, BOGOF, spend £X save £Y, coupon code, one per order, scheduled | Epos Now, Lightspeed, Zonal, Tabology | ❌ | `Promotion` (type, dates, times, stores, groups, limits) + `PromotionItem` | Catalogue → Promotions; sale auto-applies |
| Staff discount | Epos Now | ⚠️ via reason | Promotion type Staff | — |

## P4. Selling
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Find item: grid, search, scan, quick keys | All | ✅ | — | Till |
| Options, quantity, line note | All | ✅ | — | Till |
| Misc item | Epos Now | ✅ | — | popup S |
| Price override on line (permission, reason) | Lightspeed, Square | ❌ | CartLine.PriceOverridden, AuditEvent | popup S |
| Line / basket discount with reason and limit | All | ⚠️ settings fields missing | Company discount fields | popup S |
| Auto promotions applied | Epos Now, Lightspeed | ❌ | Promotion | Till |
| Attach customer (search, scan loyalty QR, create quick) | All | ✅ (no QR scan) | Customer.Code (QR) | popup M |
| Customer note / allergy pop-up on attach | Lightspeed | ❌ | Customer.AlertNote | Till |
| Age check | Epos Now | ✅ | — | popup S |
| Eat in / take away | Epos Now | ✅ | — | Till |
| Park / retrieve, see sales on other tills | Lightspeed | ✅ | — | popup M |
| Layby (pay in parts, goods leave when paid) | Lightspeed | ❌ | Invoice status Layby, deposits via ledger | Till → Layby |
| Deposit / pay later link | Lightspeed (AU deposits), Square | ❌ | — | — |
| Quote → sale | Lightspeed | ⚠️ Quotation object exists, not on till | — | Till → Quote |
| Special order (out of stock, order for customer) | Lightspeed | ❌ | Order type Special | — |
| On account sale | Lightspeed | ✅ | — | — |
| Tax-exempt customer | Lightspeed | ❌ | Customer.TaxExempt | — |
| Customer display (items, total, QR pay) | Square, Lightspeed | ✅ | — | Display page |
| Remove line / clear sale logged | All | ❌ log | AuditEvent | — |
| Gift card as an item (see P8) | All | ❌ | — | — |

## P5. Payment
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Cash, quick notes, change | All | ✅ | — | popup M |
| Card integrated / separate machine | All | ✅ | — | popup M |
| QR / pay link | Square | ✅ | — | popup M |
| Gift card | All | ⚠️ ledger wrong, taken too early | — | popup M |
| Store credit / account | Lightspeed | ⚠️ typed balance | Customer ledger balance | popup M |
| Voucher / cheque / "other" types | Epos Now custom types | ❌ | `PaymentType` list (name, opens drawer, counts as cash) | Settings |
| Split N ways: by amount, by item, equal | All | ⚠️ 2 ways | — | popup M |
| Tip £ / %, at reader or till | Square, Toast | ❌ | LineType Tip | popup M |
| Service charge | Epos Now, Toast | ❌ | LineType Service | popup M |
| Card surcharge, cash rounding | Epos Now | ✅ | — | — |
| Cash back | Some UK | ➖ | — | — |
| Card declined / retry / offline card | Square offline payments | ⚠️ retry only | — | — |
| **Complete sale** | — | ⚠️ failing now | — | — |

## P6. Receipts and documents
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Paper / email / both / none | All | ✅ | — | popup S |
| SMS / WhatsApp | Lightspeed SMS | ❌ | — | popup S |
| Gift receipt (no prices) | Lightspeed | ❌ | gift receipt template | Sale details |
| Full / modified VAT invoice on request (> £250 needs customer details) | HMRC | ❌ | Invoice customer snapshot | Sale details → VAT invoice |
| Reprint / resend any old receipt | Lightspeed | ⚠️ last only | — | Sale details |
| Receipt barcode / QR (returns, review link) | Lightspeed | ✅ | — | template |
| Refund / credit note print (number, date, our details) | HMRC | ❓ template | — | template |
| Per-store receipt design | Square | ❌ | Location receipt fields | template |
| Kitchen ticket, bill (pre-bill) | All hospitality | ✅ | — | templates |
| X / Z, cash-up, gift card slip, label, statement | — | ⚠️ Z only | templates | — |

## P7. After the sale: history, returns, exchanges, voids
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Sales history: search by receipt no., customer, date, staff, till, store, payment | Lightspeed | ⚠️ basic list | — | Reports → Sales + Sale details |
| Return with receipt (scan) | All | ✅ | — | Refund tab |
| Return without receipt (permission, credit only option) | Lightspeed setting | ⚠️ no permission | RefundWithoutReceipt setting | Refund |
| Part return, exchange, pay / refund difference | All | ✅ | — | Refund |
| Refund method: original card (reader), cash, store credit, gift card | Square, Lightspeed, Shopify | ⚠️ card not via reader, no gift card, credit is typed | — | Refund |
| Reason per line, back to stock or not | All | ⚠️ reasons mismatch | Choice list | Refund |
| Refund window, limit, permission | Epos Now | ⚠️ permission name wrong | — | — |
| Block returning the same item twice | Lightspeed | ❌ | check via OriginalInvoiceLine | Refund |
| Original sale shows "part refunded / refunded" | Lightspeed | ⚠️ blocked by lock | Invoice.RefundedTotal roll-up | — |
| Cash refund moves the drawer | All | ❌ no ledger OUT | — | formula |
| Void an unpaid / parked / layby sale (stock back, kept in history) | Lightspeed | ⚠️ cart deleted | Cart status Voided + AuditEvent | — |
| Void a paid sale same day | Lightspeed | ❌ | = full SRN reason Void | Sale details |
| Refund of a gift card purchase (only if unused) | Square | ❌ | — | — |
| Chargeback / dispute note | Square | ➖ | — | — |

## P8. Gift cards (full programme)
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Programme settings: expiry, max balance, T&Cs text, code format | Square (no expiry, £750 cap) | ⚠️ expiry only | Company gift card fields | Settings → Gift cards |
| Designs (occasion images, upload own) | Square | ❌ | `GiftCardDesign` (name, image, dates, active) | Settings → Gift cards |
| Sell physical card (scan code) | All | ❌ | — | Till → item → popup S |
| Sell e-gift (recipient, message, send now or on a date) | Square | ❌ | GiftCard RecipientName, RecipientEmail, Message, SendOn | popup S |
| Group gift (many people pay into one) | Square online | ➖ online later | — | — |
| Bulk / corporate (many cards, one invoice, batch, CSV out) | Square bulk eGift, Toast bulk load | ❌ | GiftCard.Batch | Settings → Gift cards → Bulk |
| Promo / bonus offers (pay £50 get £55, % off card) | Square eGift discounts, Toast bonus cards | ❌ | `GiftCardOffer` (dates, bonus %/£, min) | Settings → Gift cards |
| Free / reward card (manager) | Square | ❌ | GiftCard.Promo + permission | Gift cards |
| Activate only when paid | Square | ❌ | Status Pending → Active | Complete sale |
| Deliver: print slip, email, SMS, WhatsApp, wallet | Square, Toast | ❌ | gift slip + email templates | — |
| Resend lost e-gift | Toast | ❌ | — | Gift cards list |
| Check balance: till, receipt, customer self-check page (QR) | Toast lookup site | ⚠️ till only | public balance page | — |
| Find card by customer name, email, phone | Toast | ❌ | — | Gift cards list |
| Spend: full, part, split with other methods | All | ✅ | — | popup M |
| Top up / reload | Square, Toast | ❌ | — | Till |
| Transfer / merge balances | Toast, Square | ❌ | ledger OUT + IN | Gift cards |
| Lost / damaged card: block, move balance to new card | Toast | ❌ | Status Blocked | Gift cards |
| Manual balance adjust (permission, reason) | Toast | ❌ | AuditEvent | Gift cards |
| Refund to gift card | Square | ❌ | — | Refund |
| Void card sale clears balance | Lightspeed | ❌ | — | — |
| Cash out tiny balance | Toast | ❌ (decide) | — | — |
| Use in every store | Square, Toast | ✅ | — | — |
| Import old cards | Toast | ❌ | — | Import |
| Reports: sold, used, balance owed, expired | Lightspeed, Toast | ❌ | — | Reports |
| VAT: none at sale, VAT when spent (multi-purpose voucher) | HMRC | ❌ | VatCode Outside scope | — |

## P9. Customers, loyalty, accounts
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Quick add at till / full profile | All | ✅ | — | popup S / M |
| Marketing consent (GDPR) | Lightspeed | ✅ opt-in fields | — | — |
| Purchase history | All | ⚠️ ❓ | — | Customer view |
| Groups / tiers (price, discount, reports) | Lightspeed | ⚠️ fields unused | `CustomerGroup` | Customers |
| Loyalty: earn points, rewards, expiry, tiers, bonus promos | Square Loyalty, Lightspeed | ❌ (field only) | `LoyaltyRule`, ledger of points | Settings → Loyalty |
| Store credit (issue, spend, balance) | Lightspeed, Shopify | ⚠️ typed | Customer ledger balance | Customer |
| Account: limit, on hold, pay off, statement | Lightspeed, Epos Now | ⚠️ partial | — | Customer |
| Merge duplicates | All | ❌ | — | Customers |
| GDPR erase (anonymise, keep invoices) | Required | ❌ | — | Customers |
| Customer QR / loyalty card scan | Square | ❌ | Customer.Code | Till |

## P10. Stock
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Track stock on / off per product | Square | ✅ | — | Product |
| Stock per store | Square, Lightspeed | ❌ | Location on all stock rows | — |
| Stock = Opening + Purchased − Sold + Returned + Adjusted | — | ⚠️ refund double entry | roll-up fixes | — |
| Receive delivery (no PO) | Square | ⚠️ adjust "Delivery" | — | popup S |
| Adjust with reason (waste, damage, theft, own use) | All | ✅ | Choice list | popup S |
| Count: full / part / scheduled, scan, expected vs counted, apply | Lightspeed, Square | ❌ | `StockCount` + lines | Stock tab |
| Transfer: request → send → receive, discrepancy | Lightspeed, Square | ❌ | StockAdjustment TransferRef, Status | Stock tab |
| Low stock list / daily alert | Square | ❌ | — | Stock tab, email |
| Ingredients deducted on sale | Epos Now | ✅ | — | — |
| Cost and stock value | All | ⚠️ Cost field | — | Reports |
| Purchase orders, suppliers, supplier returns | Square for Retail, Lightspeed | ➖ ERP | — | — |

## P11. Cash management
| Use case | Top tills | Ours | Data | Screen |
|---|---|---|---|---|
| Open drawer session with float (suggest default per store) | Square | ✅ · ❌ default | Location.DefaultFloat | Cash Count |
| Pay in / pay out with reason + permission | Square, Lightspeed | ⚠️ free text, no permission | Choice list | Cash Count |
| No sale (open drawer) with reason, logged | Epos Now | ⚠️ no log | AuditEvent | Till |
| Bank / safe drop mid-day | — | ⚠️ reason only | ledger type | Cash Count |
| Handover | Tabology per-till cash up | ✅ 💡 simpler | — | popup S |
| X report (no reset) | Epos Now | ❌ | template | Cash Count |
| Close: count per tender (cash, card, others) | Epos Now | ✅ cash + card | — | Cash Count |
| Blind close | Shopify | ❌ | — | Cash Count |
| Variance reason / note | Tabology | ✅ note | — | — |
| Z print / email | All | ✅ print · ❌ email | — | — |
| Close one till or whole store | Tabology | ⚠️ per till | — | — |
| Auto close at night | Toast | ❓ | — | — |
| Expected cash correct (sales, refunds, pay in/out) | All | ⚠️ refunds missing | — | formulas |
| Drawer history, cash movement report | Square, Lightspeed | ⚠️ list | — | Reports |

## P12. Reports (all filter by date, store, till, staff)
Sales summary ✅ · Sales list ⚠️ · Payments by method ❌ · VAT by rate ❌ · Refunds, voids, discounts by staff ❌ · Product / category sales ⚠️ · Hourly sales ❌ · Staff sales, hours, tips ❌ · Customer / group sales ❌ · Gift card sold, used, owed ❌ · Store credit owed ❌ · Stock value, movements, low stock ⚠️ · Cash drawer history ⚠️ · Promotions used ❌ · X / Z ⚠️ · Export CSV / to accounting (Xero, QuickBooks) ❌

## P13. Hospitality
Tables / floor plan ✅ · Tabs ✅ · Covers ✅ · Seats ❓ · Courses + fire ✅ · Kitchen printers by section ✅ · KDS ✅ · Void sent item (permission, kitchen ticket) ⚠️ · Move / merge / split table ⚠️ ❓ · Pre-bill ✅ · Split bill by item / seat / equal ⚠️ · Service charge ❌ · Tips / tronc ❌ · Pre-auth tab ❌ · Order types ✅ · Online / delivery orders ✅ · Order and pay at table (QR) ❓ · Reservations ❓ · Allergens on ticket ❌ · Table status timer ✅

## P14. Compliance and audit
| Rule | Ours | Data |
|---|---|---|
| Sale locked after issue, fix by credit note | ✅ | — |
| Sequential numbers per till, training separate | ⚠️ | — |
| Ledger can't be edited | ✅ | — |
| VAT per line, code, rate, amount | ⚠️ no code | VatCode |
| Full VAT invoice on request | ❌ | customer snapshot |
| Gift card VAT at spend | ❌ | — |
| Audit log (removals, overrides, no sale, voids, balance adjusts) | ❌ | AuditEvent |
| Keep records 6 years, no hard delete of sales | ✅ ❓ delete rights | — |
| GDPR consent and erase | ⚠️ | — |
| No card data stored (PCI) | ✅ provider | — |
| Making Tax Digital via accounting export | ❌ | export |

## P15. Devices and integrations
Receipt printer ✅ · Drawer ✅ · Scanner ✅ · Card reader ✅ · Customer display ✅ · Kitchen printer / KDS ✅ · Scales ❌ · Label printer ❌ · Email / SMS / WhatsApp ⚠️ email only · Accounting export ❌ · Online shop sync ❓ · Delivery apps ✅ planned · Offline ❌

---
## What this adds to the build plan
- **New objects:** OpeningHours, StaffLocation, ProductVariant (decide), ProductLocation, PriceBook + lines, Promotion + items, CustomerGroup, LoyaltyRule (+ points via ledger), PaymentType, GiftCardDesign, GiftCardOffer, StockCount + lines, AuditEvent
- **Templates:** gift slip, e-gift email, gift receipt, VAT invoice, credit note, X report, statement, shelf label
- **Public page:** gift card and loyalty self-check (QR)
- Everything else is as in smart-till-build-plan.md.

---

# Build plan: 3 phases

## Phase 1: Code (one PR): done in this PR
| # | What | How |
|---|---|---|
| 1 | **Permissions push + cache** | A database trigger on the role tables announces "permissions" on the live stream. Open pages reload this user's permissions (GET /auth/me) and, only if they changed for this user, read their rows again. Backup check every 5 minutes. Kept in memory: the server checks every save. |
| 2 | **Field access look** | Display formulas that read a field the user may not read show `••••` (never blank or £0.00). Pictures show the normal "no image". Field-linked boxes (text, text area, toggle, selector, lookup): read only = normal look, no taps, small lock; no read = `••••` + lock in the same place. Pages must be **republished** once so their code carries the row Object. |
| 3 | **Role access as records** | New setup Objects `ObjectAccess` (role, Object, Read/Create/Edit/Delete) and `FieldAccess` (role, Object, Field, Read/Edit). Shows what the role really gives (wildcards and denies included). `UPDATERECORD(ObjectAccess, id, Read, TRUE)` toggles; only Manage Users; nobody gives a right they don't have; reserved roles protected. `CREATERECORD(CustomPermission, Name, "Till_PriceOverride")` adds a till permission (Security manage). |
| 4 | **MCP metadata tools** | `create_object`, `create_field`, `update_field` (same rules as the Object Manager). Phase 2 uses them. |
| 5 | **`RANDBETWEEN(low, high)`** | Secure random whole number (gift card PIN). |
| 6 | Unique field option | Already exists (`GiftCard.Code` is unique). Nothing to do. |

Not in this PR: buttons that need a permission keep using Disabled / Visible formulas with `@ThisTenant.Permission.X` and `VERIFYPIN` for a manager override.

## Phase 2: Fields and objects (via MCP, after the PR)
Rule: generic, so any app can use it. No till-only objects.

### New objects
| Object | Fields | Used by |
|---|---|---|
| `AuditEvent` | Type (Line removed, Sale cleared, No sale, Price override, Discount override, Manager override, Pay in/out, Void), StaffMember, User, Till, Location, Amount, Reason, RecordId, Time | Void log, no sale, overrides, reports |
| `ProductLocation` | Product, Location, Price (blank = normal), Available, OpeningStock, ReorderLevel | Price and range per store |
| `StockCount` / `StockCountLine` | Location, Status (Open/Done), StaffMember, Date / Product, Expected, Counted, Difference | Full or part stock count |
| `StaffLocation` (only if staff work in many stores) | StaffMember, Location | Staff → stores |

### New fields
| Object | Fields |
|---|---|
| Location | Address 1, Address 2, City, Postcode, Phone, Email, DefaultFloat, ReceiptHeader |
| StaffMember | Store (Location), RoleSet (lookup PermissionSet) → **replaces the Role text** |
| Invoice | StaffMember, CustomerName, CustomerAddress (full VAT invoice snapshot), RefundedTotal (roll-up of SRN lines) → **replaces changing Status on the original** |
| InvoiceLine / CartLine | VatCode (Standard, Reduced, Zero, Exempt, Outside scope), PriceOverridden, plus new LineType values: Gift card, Tip, Service charge, Account payment |
| CashLedger | StaffMember; TransactionType values: Sale, Refund, Pay in, Pay out, Float, Bank drop, Handover, Gift card sale, Gift card spend, Gift card refund, Account payment |
| StockAdjustment | Location, StaffMember, Source (Invoice), TransferRef, Status (Sent/Received), Reason values + Transfer out / Transfer in |
| cash_count__c | Till (lookup), StaffMember (till__c text kept until moved) |
| Cart, Order | StaffMember, Location (Order) |
| GiftCard | Pin, Location, StaffMember, Batch (bulk), Promo (free card), RecipientName, RecipientEmail, Status + "Pending" |
| Product | ReturnedQty roll-up (SRN lines with "back to stock" ticked); SoldQty counts INV only. Stock = Opening + Purchased − Sold + Returned + Adjusted. |
| Company | MiscButton1-8, CartRowDiscount1-4, CartDiscount1-4, ItemDiscountLimitOn/%, CartDiscountLimitOn/%, GiftCardMaxBalance, RefundWithoutReceipt |

### Reasons
One list on the existing `Choice` object (ChoiceGroup = Refund, Discount, Pay out, No sale, Stock, Void), edited in Settings → Reasons. Reason fields store the text, so no more picklist save errors.

### New custom permissions
Till_PriceOverride, Till_RefundNoReceipt, Till_PayInOut, Till_VoidSale, Till_XReport, Till_Reports, GiftCard_Issue, GiftCard_Bulk, Stock_Count, Stock_Transfer, Store_Manage, Role_Manage

### Clean up (after the pages stop using them)
SoldByWeight (keep SellByWeight), EatOutTaxRate (keep EatOutVatRate), Cart DiscountPercent (keep discount__c), StaffMember.Role. (Customer.AccountBalance stays: decided earlier, the duplicate ledger balance was retired.)

## Phase 3: Pages and formulas (via MCP)
Rule: no new pages. Lists go in main-page tabs, forms in the small or medium popup, Yes/No in confirm.

| Page → tab | Change |
|---|---|
| **Till** | Fix Complete Sale; save StaffMember + Location on every record; price override (permission + AuditEvent); log line removes and clears; permission check on every button |
| **Refund** | Reasons from the list; `Till_Refund` name; stop changing the original invoice; write ledger OUT for refunds; refund to gift card; block double return; remove the extra stock entries |
| **Payment** (medium popup) | Gift card spend saved at Complete Sale as Method "Gift card"; tip / service charge; account via ledger; card sale activates gift cards |
| **Sale details** (medium popup) | Remove the old refund. Keep: reprint, email, gift receipt, "Void" (= full SRN, reason Void) |
| **Cash Count** | X report; pay in/out with reason list + permission; no sale with reason + log; blind close; bank drop |
| **Settings → Stores** | New: list + edit (small popup) |
| **Settings → Users** | Store, role, PIN reset, active, limits |
| **Settings → Roles** | Replaces Permissions: role list, till permission toggles, object/field access grid, limits |
| **Settings → Reasons** | New: tabs per reason group |
| **Settings → Devices** | Store picker |
| **Settings → Gift cards** | List/search, sell one, **bulk issue** (count, value, batch, promo, LOOP), top up, cancel, print/email, balance owed |
| **Catalogue** | Categories, Options, Ingredients, Kitchen sections tabs; per-store price and range on product |
| **Stock** (new main tab) | Counts, Transfers (send → receive), Low stock |
| **Reports** | Payments by method, VAT by rate, refunds/voids/discounts by staff, gift card owed, drawer history; store filter everywhere |
| **Customers** | Take payment on account, statement |
