# CLAUDE.md: how to work in this repo


## The owner's rules (follow every time)
- Short answers. No long summaries or "stories". Plain words: the owner is not a coder.
- Put all related work in one PR. Do not open many small PRs, one per fix. Do not add to a PR after saying it is ready.
- If something is truly unclear, ask one short question; otherwise decide and say what you decided.

## Publish GO (Go server + TS UI): the owner's plan, 2026-12-24
- Two buttons. The normal Publish is never changed by Publish GO work.
- Publish GO makes the same TS app the normal Publish makes, run by ONE Go server all tenants share. No Flutter.
- Each app is a folder (`tenants/<tenant>/apps/<app>/versions/<n>`), the newest 10 versions kept. No app files in the database.
- The Go server must answer the TS app exactly as the Node server does. After changing records, filters, totals or
  actions on either side run `apps/server/test/publishGoParity.test.ts` (needs Go and a throwaway Postgres).
- A part of an app GO cannot do is named in the publish warnings. It never blocks and is never dropped silently.
- If something cannot match, stop and ask the owner. Say plainly what is done, not done and not checked.
- `apps/flutter` is the old phone app. The server and Publish GO do not use it.
