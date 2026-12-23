# CLAUDE.md: how to work in this repo


## The owner's rules (follow every time)
- Short answers. No long summaries or "stories". Plain words: the owner is not a coder.
- Put all related work in one PR. Do not open many small PRs, one per fix. Do not add to a PR after saying it is ready.
- If something is truly unclear, ask one short question; otherwise decide and say what you decided.

## GO publish (Go + Flutter): the owner's plan, 2026-12-23
- Go server + Flutter for web and phone. Do not change this plan or swap in the web components.
- UI is 1=1: same input (saved value, default, fallback, formula result, parent/theme/screen size) gives the same
  output as the published app, for every component, its nesting and the page layout. Letter edges are the only exception.
- UI first, then actions. Goal for actions: every tap shows at once; only outside services and very big saves wait.
- A setting GO cannot draw is named in the publish warnings. It never blocks and is never dropped silently.
- What does not match yet is listed in `apps/server/src/go-codegen/ui-parity.json`. After changing any component
  setting run `node apps/server/src/go-codegen/ui-parity.mjs`. The test `goUiParity.test.mjs` fails when the web app
  and GO drift apart. The list only shrinks.
- "Handled" in that list means the widget uses the setting, not that it was compared on screen.
- If something cannot match, stop and ask the owner. Say plainly what is done, not done and not checked.
- Font: Inter in the published web app and the GO web app; the GO phone app keeps the phone's own font.
