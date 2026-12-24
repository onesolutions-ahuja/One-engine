# CLAUDE.md: how to work in this repo


## The owner's rules (follow every time)
- Short answers. No long summaries or "stories". Plain words: the owner is not a coder.
- Put all related work in one PR. Do not open many small PRs, one per fix. Do not add to a PR after saying it is ready.
- If something is truly unclear, ask one short question; otherwise decide and say what you decided.

## Go server for published apps: the owner's plan, 2026-12-24
Replaces the Go + Flutter plan of 2026-12-23. Only the owner may change this. Read `docs/go-server-handover.md` first.
- No Flutter. No PublishGO. The app's UI stays the live web UI (TS), the same code: never redraw or convert it.
- The normal Publish makes each tenant's app as its own version folder, a standalone app that runs on the Go server.
- Published apps use the Go server only. The TS server is only for the builder, App Studio, publishing and setup.
  Never send an app's request to TS as a shortcut. If Go cannot answer one yet, stop and tell the owner.
- Do not touch what runs today. An app moves to Go only when the owner says so, and only the owner moves it back.
- Prove it on the real saved pages, tabs and pop-ups, live next to Go. Sample data alone is not proof.
- Never merge, deploy or publish without the owner's yes for that one time.
- No app names, page names or tenant-specific cases in the code. This repo is public: no real app data in it.
