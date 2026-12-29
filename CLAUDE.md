# CLAUDE.md: how to work in this repo


## The owner's rules (follow every time)
- Short answers. No long summaries or "stories". Plain words: the owner is not a coder.
- Put all related work in one PR. Do not open many small PRs, one per fix. Do not add to a PR after saying it is ready.
- If something is truly unclear, ask one short question; otherwise decide and say what you decided.

## Publish GO (Go server + TS UI): the owner's plan, 2026-12-24
- Two buttons. The normal Publish is never changed by Publish GO work.
- Publish GO's app IS the live UI (the same `apps/web` files, built once more with `apps/web/vite.go.config.ts`), answered by
  ONE Go server all tenants share. No second set of drawing code, no conversion of the UI, no Flutter.
  Never change `apps/web/src/core` or `page-compiler/standalone` for it: what differs is only in `apps/web/go-ui`.
- Each app is a folder (`tenants/<tenant>/apps/<app>/versions/<n>`), the newest 7 versions kept (App versions, GO tab, runs an earlier one again). No app files in the database.
- The Go server must answer the live UI exactly as the Node server does. After changing records, filters, totals or
  actions on either side run `apps/server/test/publishGoParity.test.ts` (needs Go and a throwaway Postgres).
- A part of an app GO cannot do is named in the publish warnings. It never blocks and is never dropped silently.
- If something cannot match, stop and ask the owner. Say plainly what is done, not done and not checked.
- `apps/flutter` is the old phone app. The server and Publish GO do not use it.
