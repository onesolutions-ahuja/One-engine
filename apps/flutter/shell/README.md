# GO Publish Flutter shell (minimal start)

Renders one page of a tenant `ui.json` (Agent 1 contract,
`docs/go-publish/CONTRACT.md`) with `smart_widgets`.

## What it does now

- `lib/ui_page_renderer.dart`: decoded ui.json map in, widget tree out.
  Home page (or a named page), components mapped by `type`.
- Real rendering for all 32 smart component types, constructed by the
  generated factory (`lib/smart_component_factory.g.dart`, regenerate
  with `node apps/flutter/tool/generate_shell_factory.mjs`) with every
  saved property; an absent property takes the constructor default.
  Common parameters (`id`, `label`, `visible`, `position`, `region`) are
  passed through; `visible: false` hides the component.
- Only an unknown type is a clear placeholder naming its type and label.
- Events route to one callback: `onAction(componentId, event, value)`.
- Binding: one stable `SmartBindingController` per component id, built
  from ui.json `{kind: binding, functionsKey}` properties. Updating a
  controller rebuilds only that component, never the page (owner rule).
  Host may pass its own `bindings` map and write resolved values into
  it. Binding `onChange`/`onTap` route through `onBindingAction`
  (componentId, functionsKey, event, value) - stub transport, no server
  yet; without it the shell accepts change values locally into that
  component's controller only.
- `lib/main.dart`: runs the shell on a small built-in demo page.
- Test renders Agent 1's sample package
  (`test/fixtures/sample_ui.json`, copied from
  `docs/go-publish/sample/ui.json` on `go-publish/converter`).

## What it does not do yet (later part B)

- No platform login, no fetching the tenant package from the Go server.
- No data resolution yet: bound values arrive only when the host writes
  them into the component's binding controller; until then a bound text
  shows the component label.
- No offline SQLite cache, queued actions or sync.
- Layout copies the web runtime: variant by viewport width, template
  regions (14px grid gap, sidebar column), free-canvas absolute
  positions scaled like the published app screen, container children
  absolute in canvas / flowing in template, layoutStyle overrides.
  Not yet: fullscreen/rail template modes and standalone presentation
  (contract does not carry those flags yet), extra-width canvas
  widening, visibility formula layers.
- No Android/iOS/desktop platform folders generated yet; this is a Dart
  package with tests until the app scaffold is approved.

## Run

```
flutter analyze
flutter test
```
