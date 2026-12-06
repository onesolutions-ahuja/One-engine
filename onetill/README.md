# OneTill

The Smart Till app written as plain React + TypeScript (no Une packages), working offline.
Same Une server, same objects and fields as Smart Till; Smart Till itself is unchanged.

## How it works
- **Everything is kept on the device** (`src/lib/store.ts`). Screens read and write only there, so selling
  goes on with no internet.
- **Each action = one batch** (`store.transaction`). The batch is saved on the device first, then
  `src/lib/sync.ts` sends it to `/api/records-transaction` (all of it saved, or none). Batches go in order;
  new records get their server Id everywhere once saved.
- **Pull**: catalogue, staff, customers, gift cards in full; carts, drawer counts, orders and today's
  invoices for this till (`src/lib/app.ts`, `PLAN`). Rows with unsent changes are never overwritten.
- **Storage**: in the installed app (Android/Windows) the shell sets `window.__oneTillStorage`
  (`getItem/setItem/removeItem`) so data lives in the app; otherwise IndexedDB.
- **Offline sign-in**: after one online sign-in, a salted hash of the PIN is kept, so that person can
  sign in offline. Card reader, PayPal and gift card payments need the internet; cash and
  "card on a separate machine" work offline.
- Installed app must also set `window.__uneDeviceKey` (see `docs/APP-BUILD-CHECKLIST.md`).

## Folders
- `src/lib` – storage, local database, sync, server API, session
- `src/domain` – till rules as plain functions (`cart`, `payment`, `drawer`, `refund`, `shift`, …)
- `src/screens` – one file per screen; `src/ui` – shared pieces; `src/print` – receipts and tickets
- `test` – `npm test`

## Run
```
npm install
UNE_SERVER=http://localhost:3000 npm run dev
```
Sign in to Une once in the same browser (the till uses that session), then pick your name and PIN.
