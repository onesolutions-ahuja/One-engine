# GO Publish Flutter shell (minimal start)

Renders one page of a tenant `ui.json` (Agent 1 contract,
`docs/go-publish/CONTRACT.md`) with `smart_widgets`.

## What it does now

- `lib/ui_page_renderer.dart`: decoded ui.json map in, widget tree out.
  Home page (or a named page), components mapped by `type`.
- Real rendering for the first five components: `smart_container`,
  `smart_label`, `smart_button`, `smart_textbox`, `smart_toggle`.
  Common parameters (`id`, `label`, `visible`, `position`, `region`) are
  passed through; `visible: false` hides the component.
- Every other component is a clear placeholder naming its type and label.
- Events route to one callback: `onAction(componentId, event, value)`.
- `lib/main.dart`: runs the shell on a small built-in demo page.
- Test renders Agent 1's sample package
  (`test/fixtures/sample_ui.json`, copied from
  `docs/go-publish/sample/ui.json` on `go-publish/converter`).

## What it does not do yet (later part B)

- No platform login, no fetching the tenant package from the Go server.
- No binding/data resolution: a bound text (`{kind: binding}`) shows the
  component label until the data engine supplies values.
- No offline SQLite cache, queued actions or sync.
- No page layout/position sizing yet: components use their default
  footprints, containers fill the space given.
- No Android/iOS/desktop platform folders generated yet; this is a Dart
  package with tests until the app scaffold is approved.

## Run

```
flutter analyze
flutter test
```
