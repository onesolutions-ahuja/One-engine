# SmartTill defect checklist

Source: UI/UX audit (103 items). Fixed one by one in Page Builder, in severity order.
Status: **Complete** = fixed and published. **Ignore** = data setup, not app logic. Blank = still to do.

| # | Severity | Area | Issue | Status | Notes |
|---|---|---|---|---|---|
| 1 | Critical | Customer display | Shows wrong payment: £1.12 sale paid with £5 displayed "Paid £16.80, change £8.20" (the day's total) | Complete | Earlier Paid carts closed before a new payment |
| 2 | Critical | Reports | Same sale has two invoice numbers; back-office numbers go backwards | Complete | |
| 3 | Critical | Refunds | Receipt lookup INV-3 loads an item not on that receipt | Complete | |
| 4 | Critical | Refunds | Refund can't be completed: Cash does nothing; Credit Note fails on Payment_Method__c | Complete | Refund errors now shown as pop-ups |
| 5 | Critical | Day end | "Yes, close the day" loops back; the day never closes | Complete | |
| 6 | Critical | Tables & kitchen | Table orders fail: "This page changed while the action ran" (503s) | Complete | |
| 7 | Critical | Tables & kitchen | Food sold on the quick till never reaches the kitchen | Ignore | Data setup (Kitchen item tick), not logic |
| 8 | Critical | Catalogue | Sizes, modifiers and meal deals can't be set up / sold | | Till picker for sizes, modifiers and meals parked for the end |
| 9 | Critical | Catalogue | Allergens can't be recorded on the product form | Complete | Allergens added to till product form; Save product fixed |
| 10 | Critical | Staff & roles | Lock does nothing; no staff sign-in, switch user or sign-out | Complete | |
| 11 | Critical | Staff & roles | No way to set a PIN; approval list shows managers with no PIN | Complete | 4-digit PIN required when creating staff; Change PIN replaces Reset |
| 12 | Critical | Payments | £999 discount makes the sale free; Remove discount doesn't remove it | Complete | Max discount % in Settings (set to 50%); Remove discount clears all |
| 13 | Critical | Till | Age check bypass: under 18 flagged, then "Looks over 25, approve" still pays | Complete | Under 18 removes 18+ items; ID buttons need date of birth |
| 14 | Critical | Inventory | Stock can't be adjusted: no quantity box, Reason list empty, Adjust doesn't fill product | | |
| 15 | Critical | UI | Whole app is a fixed 1920×1080 canvas shrunk to fit; phone and tablet unusable | | |
| 16 | High | Payments | Quick-cash buttons (Exact, £16, £20, £50) do nothing | | |
| 17 | High | Payments | Gift card payment fails; invalid code gives no error | | |
| 18 | High | Payments | "Charge on Reader" active with no card reader | | |
| 19 | High | Till | Customer picker doesn't attach the customer | | |
| 20 | High | Till | Resuming a held sale throws away the sale in progress | | |
| 21 | High | Till | Out-of-stock items sell with "Sell if out" off | | |
| 22 | High | Till | Barcode search finds nothing | | |
| 23 | High | Till | Quick "+" taps: line quantity lags the total | | |
| 24 | High | Till | No void; Receipt button does nothing | | |
| 25 | High | Till | Open Drawer needs no reason or PIN; wrong error text | | |
| 26 | High | Catalogue | Category picker only offers "Wraps"; new product missing from its tab | | |
| 27 | High | Catalogue | Edit product doesn't load Category or Kitchen section | | |
| 28 | High | Catalogue | Negative price saves; bad price/VAT input accepted | | |
| 29 | High | Settings | Print receipt / Ask paper-email do nothing after a sale | | |
| 30 | High | Settings | "Group same items" and "Round cash totals" have no effect | | |
| 31 | High | Settings | Store details can't be saved; VAT number never on receipts | | |
| 32 | High | Customers | Bookings can't be created (no date or time) | | |
| 33 | High | Staff & roles | Rota shifts can't be created | | |
| 34 | High | Staff & roles | Timesheet empty: no clock in or out | | |
| 35 | High | Staff & roles | Staff form validation missing | | |
| 36 | High | Back office | Food safety checks can't be recorded | | |
| 37 | High | Inventory | Counts and Transfers have no name field; transfers need 2 stores | | |
| 38 | High | Platform | Online Orders does nothing; Vendors "Unsupported action type" | | |
| 39 | High | Platform | Till set-up "Not now" is permanent; Devices options empty | | |
| 40 | High | Day end | End of day needs no manager PIN and shows the blind-count shortfall | | |
| 41 | High | Compliance | No eat-in/takeaway switch; one VAT rate per product | | |
| 42 | High | Compliance | Card surcharge offered (banned in the UK) | | |
| 43 | High | Compliance | No per-staff tip records | | |
| 44 | High | Compliance | Allergens not shown on till or kitchen tickets | | |
| 45 | High | Platform | Offline mode fails to load | | |
| 46 | High | Platform | Slow load: blank "Restoring session…" ~4s | | |
| 47 | High | Till | Cart line redraws late; picture flickers | | |
| 48 | High | Refunds | PIN pad jumps on every key tap | | |
| 49 | High | UI | Close × overlaps titles | | |
| 50 | High | UI | Settings toggles can't be told on/off | | |
| 51 | High | UI | Selected tabs not highlighted / low contrast | | |
| 52 | High | Accessibility | Tap targets 15–23px (min 44px) | | |
| 53 | Medium | Till | Age-check ID buttons approve in one tap; second payment screen opens | | One-tap ID approve fixed with #13; second payment screen still open |
| 54 | Medium | Till | Hold gives no feedback | | |
| 55 | Medium | Till | Till clock stuck | | |
| 56 | Medium | Till | Misc item £0/no name ignored; £99,999 accepted | | |
| 57 | Medium | Till | "No matching products" flashes before load | | |
| 58 | Medium | Payments | Discount 150% / no reason silently ignored; % chips no selected state | | Discount errors now shown as pop-ups (#12) |
| 59 | Medium | Payments | Pay active on empty cart; "No items" pop-up stays | | |
| 60 | Medium | Payments | No sale-complete confirmation / change-due reminder | | |
| 61 | Medium | Payments | Split payment only 2 parts by amount | | |
| 62 | Medium | Payments | Discount dialog blank ~2s; slow totals | | |
| 63 | Medium | Payments | Pay screen flashes £0.00 | | |
| 64 | Medium | Refunds | PIN pad slow to open; no loader | | |
| 65 | Medium | Tables & kitchen | Kitchen "Recall last" duplicates ticket | | |
| 66 | Medium | Tables & kitchen | Takeaway items carry over into next quick sale | | |
| 67 | Medium | Tables & kitchen | No covers prompt when opening a table | | |
| 68 | Medium | Catalogue | Product Copy does nothing; Label unfinished | | |
| 69 | Medium | Catalogue | Option group can open itself; "Uses stock of" list short | | |
| 70 | Medium | Inventory | No manual purchase order or supplier | | |
| 71 | Medium | Reports | No export on any report | | |
| 72 | Medium | Reports | VAT report shows "(blank)" rate | | |
| 73 | Medium | Reports | Subtotal inconsistent; raw IDs | | |
| 74 | Medium | Day end | X report is a one-line pop-up | | |
| 75 | Medium | Day end | Cash count accepts negative and part notes | | |
| 76 | Medium | Staff & roles | Staff managed in two places | | |
| 77 | Medium | Staff & roles | Staff role free text; no void permission use | | |
| 78 | Medium | Staff & roles | Reset PIN with no confirmation | | |
| 79 | Medium | Customers | Customer form validation missing | | |
| 80 | Medium | Customer display | Shows nothing during payment; clock froze | | |
| 81 | Medium | Customer display | Shows staff text; "Welcome to" with no name | | |
| 82 | Medium | Back office | Tabs take ~7s with no loader | | |
| 83 | Medium | Platform | Resize/rotate loses typed data | | |
| 84 | Medium | UI | Customer picker layout issues | | |
| 85 | Medium | UI | Option dialog: headers show through | | |
| 86 | Medium | UI | Product form labels vanish; VAT box unlabelled | | |
| 87 | Medium | UI | Inconsistent nav bars, colours, buttons | | |
| 88 | Medium | UI | Raw data shown (ISO dates, IDs, true/false) | | |
| 89 | Medium | UI | Debug text on screen | | |
| 90 | Medium | Accessibility | Contrast fails on Pay, Refund, Clear sale | | |
| 91 | Medium | Accessibility | No visible keyboard focus | | |
| 92 | Medium | Accessibility | Missing names/labels for screen readers | | |
| 93 | Medium | Platform | Console 401 and 503 errors | | |
| 94 | Low | Catalogue | Category validation gaps | | |
| 95 | Low | Till | Search "cola" returns chocolate | | |
| 96 | Low | Back office | Lists don't refresh after saving | | |
| 97 | Low | Platform | Stale "Enter a name" error | | |
| 98 | Low | Platform | Login lands on Setup Home | | |
| 99 | Low | UI | Keypad misaligned; 20% chip overflows | | |
| 100 | Low | UI | Wording inconsistencies ("1 items") | | |
| 101 | Low | UI | Not-enough-cash error tiny; Complete Sale should disable | | |
| 102 | Low | UI | Till set-up pop-up: unlabelled box, two closes | | |
| 103 | Low | UI | Table 2 tile tilted; held-sale time mismatch | | |
