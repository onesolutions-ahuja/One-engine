// Generated-web shell tests: visible/disabled formulas start
// fail-closed, nested formula bindings resolve from page data, the
// app session never rotates the platform cookie, and pages carry a
// SmartAssetsScope with the baked manifest asset paths.
// Run: node --test apps/server/src/go-codegen/dart.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { generate } from './index.mjs';
import { samplePackage } from './sample.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));

// Sample + a pay button with show/disable formulas, a blank-formula
// label (no rule), and tabs whose label/count/action are nested
// formula/action slots.
function fixture() {
  const pkg = clone(samplePackage());
  const root = pkg.ui.pages[0].components[0];
  root.children[1].properties.visibleFormula = {
    kind: 'binding', source: '=@Product.Price > 0', phase: 'data',
    functionsKey: 'home/pay/visibleFormula',
  };
  root.children[1].properties.disabledFormula = {
    kind: 'binding', source: '=@Product.Qty = 0', phase: 'data',
    functionsKey: 'home/pay/disabledFormula',
  };
  pkg.functions.bindings['home/pay/visibleFormula'] = {
    kind: 'expression', expression: { kind: 'literal', value: true },
  };
  pkg.functions.bindings['home/pay/disabledFormula'] = {
    kind: 'expression', expression: { kind: 'literal', value: false },
  };
  root.children[0].properties.visibleFormula = {
    kind: 'binding', source: '  ', phase: 'data',
    functionsKey: 'home/title/visibleFormula',
  };
  root.children.push({
    id: 'tabs1', type: 'smart_tabs', label: 'Tabs', visible: true,
    parentId: 'root', position: { x: 0, y: 400, width: 600, height: 80 },
    properties: {
      tabs: { kind: 'binding', phase: 'data', functionsKey: 'home/tabs1/tabs' },
    },
    children: [],
  });
  pkg.functions.bindings['home/tabs1/tabs'] = {
    kind: 'nested',
    value: [{ label: '=@Product.Name' }],
    converted: [{
      label: {
        kind: 'expression',
        expression: {
          kind: 'reference', scope: 'object',
          path: ['Product', 'Name'], raw: 'Product.Name',
        },
      },
      count: { kind: 'expression', expression: { kind: 'literal', value: 3 } },
      action: {
        kind: 'action',
        steps: [{
          name: 'INFOSCREEN', object: '',
          message: { kind: 'literal', value: 'Tea' }, body: [],
        }],
      },
    }],
  };
  return pkg;
}

test('visible/disabled formulas seed hidden/disabled until evaluated', () => {
  const page = generate(fixture()).get('web/lib/pages/home_page.dart');
  // Seeded in initState, before first build and before the page starts.
  assert.match(page,
    /bindingFor\('pay'\)\.value = const SmartBinding\(visible: false, disabled: true\);/);
  assert.ok(page.indexOf("bindingFor('pay')") < page.indexOf('page.start('));
  // Blank formula is no rule: title is not seeded.
  assert.doesNotMatch(page, /bindingFor\('title'\)\.value/);
});

test('plain string formulas also seed, multipage value seed merges', () => {
  const pkg = fixture();
  const root = pkg.ui.pages[0].components[0];
  root.children[1].properties.visibleFormula = '=TRUE()';
  delete root.children[1].properties.disabledFormula;
  const page = generate(pkg).get('web/lib/pages/home_page.dart');
  assert.match(page,
    /bindingFor\('pay'\)\.value = const SmartBinding\(visible: false\);/);
});

test('shell applies formula truth, FORMULAERROR disables, no stub', () => {
  const shell = generate(fixture()).get('web/lib/shell.dart');
  assert.doesNotMatch(shell, /\(stub\)/);
  // Show when / Disable when: the shared rules both apps use.
  const rules = readFileSync(new URL(
    '../../../flutter/smart_widgets/lib/src/smart_page_data.dart', import.meta.url), 'utf8');
  assert.match(rules, /visible: smartFormulaTruth\(result\)/);
  assert.match(rules, /result == 'FORMULAERROR' \|\| smartFormulaTruth\(result\)/);
  // Web pageFormulaTruth: blank / 0 / FALSE / FORMULAERROR are false.
  assert.match(shell, /text\.toUpperCase\(\) != 'FALSE'/);
  assert.match(shell, /text != 'FORMULAERROR'/);
});

test('nested formula slots resolve via GeneratedFormula store + rebuild', () => {
  const files = generate(fixture());
  const page = files.get('web/lib/pages/home_page.dart');
  const shell = files.get('web/lib/shell.dart');
  // Label/count slots read the resolved tree; action slot is its key.
  assert.match(page, /'label': GeneratedFormula\.binding\('home\/tabs1\/tabs#0\.label'\)/);
  assert.match(page, /'count': GeneratedFormula\.binding\('home\/tabs1\/tabs#0\.count'\)/);
  assert.match(page, /'action': GeneratedFormula\.actionBinding\('home\/tabs1\/tabs#0\.action'\)/);
  // Only the owning component rebuilds when its tree arrives.
  assert.match(page,
    /ListenableBuilder\(\s+listenable: GeneratedFormula\.listenableFor\(const <String>\['home\/tabs1\/tabs'\]\)/);
  // Shell knows the nested key; every answer of the page is stored as a
  // tree too (which answers go to the component itself is decided by
  // SmartPageSession, tested in smart_page_session_test.dart).
  assert.match(shell, /nestedKeys = <String>\{\s+'home\/tabs1\/tabs',/);
  assert.match(shell, /onSetting: GeneratedFormula\.store/);
  // Path walk: list index then map key; unresolved is null.
  assert.match(shell, /node is List/);
  assert.match(shell, /node is Map/);
});

test('app session: no platform refresh rotation, single-flight, expiry', () => {
  const shell = generate(fixture()).get('web/lib/shell.dart');
  // Never the bare platform refresh (rotates/revokes platform tab).
  assert.doesNotMatch(shell, /\/api\/auth\/refresh/);
  assert.match(shell, /\/api\/auth\/app\/\$route/);
  assert.match(shell, /_post\(renew \? 'refresh' : 'session'\)/);
  assert.match(shell, /'app': appApiName/);
  assert.match(shell, /static const String appApiName = 'TILL';/);
  // Single-flight + 30s expiry window + 401 retry after 250ms.
  assert.match(shell, /_inFlight \?\?=/);
  assert.match(shell, /Duration\(seconds: 30\)/);
  assert.match(shell, /expires_in/);
  assert.match(shell, /Duration\(milliseconds: 250\)/);
  // Page data and actions share one sender: renew once (force) and
  // retry once on 401.
  assert.equal(shell.match(/ensure\(force: attempt > 0\)/g).length, 1);
  assert.match(shell, /response\.statusCode != 401/);
});

test('SmartAssetsScope with baked assetPaths and token headers', () => {
  const shell = generate(fixture()).get('web/lib/shell.dart');
  assert.match(shell, /SmartAssetsScope\(/);
  assert.match(shell, /SmartAssets\(/);
  assert.match(shell,
    /'11111111-2222-4333-8444-555555555555': 'assets\/11111111-2222-4333-8444-555555555555\.png',/);
  assert.match(shell, /assetPaths: GeneratedSession\.assetPaths/);
  assert.match(shell, /\/api\/go\/apps\/\$\{GeneratedSession\.appApiName\}\//);
  assert.match(shell, /'Authorization': 'Bearer \$token'/);
  // Rebuilds when the token changes.
  assert.match(shell, /ValueListenableBuilder<String>\(\s+valueListenable: GeneratedSession\.tokenChanges,/);
  // Stub package mirrors the API so generated web compiles against it.
  const stub = generate(fixture()).get('web/smart_widgets/lib/smart_widgets.dart');
  assert.match(stub, /class SmartAssetsScope extends InheritedWidget/);
  assert.match(stub, /class SmartAssets \{/);
});

test('asset ids bake lowercase, missing assets bake an empty map', () => {
  const pkg = fixture();
  pkg.manifest.assets = [{
    id: 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE',
    path: 'assets/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg',
  }];
  assert.match(generate(pkg).get('web/lib/shell.dart'),
    /'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee': 'assets\/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee\.jpg',/);
  delete pkg.manifest.assets;
  assert.match(generate(pkg).get('web/lib/shell.dart'),
    /assetPaths = <String, String>\{\};/);
});

test('digit-leading tenant slug still makes a valid pub package name', () => {
  const pkg = fixture();
  pkg.manifest.tenantSlug = '11111111-2222-4333-8444-555555555555';
  pkg.manifest.appSlug = 'quidtill';
  const pubspec = generate(pkg).get('web/pubspec.yaml');
  assert.match(pubspec,
    /^name: app_11111111_2222_4333_8444_555555555555_quidtill$/m);
});

test('unset label saved as the component type is not emitted', () => {
  const pkg = fixture();
  const root = pkg.ui.pages[0].components[0];
  root.children.push({
    id: 'search1', type: 'smart_search', label: 'smart_search',
    visible: true, parentId: 'root',
    position: { x: 0, y: 500, width: 300, height: 48 },
    properties: { label: 'smart_search' },
    children: [],
  });
  const page = generate(pkg).get('web/lib/pages/home_page.dart');
  assert.match(page, /SmartSearch\(/);
  assert.doesNotMatch(page, /label: 'smart_search'/);
});

// ---- Page layout: the web page is the truth (ResponsivePageCanvas,
// nestedCanvasStyle, TemplatePageRuntimeLayout, useFormFactor).
const box = (id, type, position, properties = {}, extra = {}) => ({
  id, type, label: id, visible: true, position, properties, children: [], ...extra,
});
function layoutPackage(pages) {
  const pkg = clone(samplePackage());
  pkg.functions.bindings = {};
  const first = pkg.ui.pages[0];
  pkg.ui.pages = pages.map((page) => ({
    ...first, meta: {}, components: [], ...page,
    layout: { mode: 'free-canvas', canvasWidth: 1920, canvasHeight: 1080, ...page.layout },
  }));
  return pkg;
}

test('free canvas: one even scale, page colour, saved places untouched', () => {
  const page = generate(layoutPackage([{
    layout: { canvasFillColor: '#112233' },
    components: [box('a', 'smart_button', { x: 10, y: 20, width: 300, height: 40 })],
  }])).get('web/lib/pages/home_page.dart');
  assert.match(page, /SmartPageCanvas\(\s+canvasWidth: 1920,\s+canvasHeight: 1080,\s+canvasFillColor: '#112233'/);
  assert.match(page, /left: 10,\s+top: 20,\s+width: 300,\s+height: 40,/);
  // Width and height were stretched apart before; nothing scales itself now.
  assert.doesNotMatch(page, /scaleX|scaleY/);
});

test('nested components keep their place inside the parent, at any depth', () => {
  const page = generate(layoutPackage([{
    components: [box('outer', 'smart_container', { x: 0, y: 84, width: 600, height: 500 }, {}, {
      children: [box('inner', 'smart_container', { x: 700, y: 90, width: 200, height: 100 }, {}, {
        children: [box('leaf', 'smart_label', { x: 5, y: 6, width: 70, height: 20 })],
      })],
    })],
  }])).get('web/lib/pages/home_page.dart');
  assert.match(page, /SmartContainerCanvas\(\s+width: 600,\s+height: 500,/);
  assert.match(page, /left: 700,\s+top: 90,\s+width: 200,\s+height: 100,/);
  assert.match(page, /left: 5,\s+top: 6,\s+width: 70,\s+height: 20,/);
});

test('a MultiPage tab is as big as the MultiPage and keeps its icon', () => {
  const page = generate(layoutPackage([{
    components: [box('mp', 'smart_multipage', { x: 0, y: 0, width: 1900, height: 1000 }, {}, {
      children: [box('tab', 'smart_container', { x: 3, y: 3, width: 50, height: 9 }, { pageIcon: 'home' }, {
        children: [box('leaf', 'smart_label', { x: 5, y: 6, width: 70, height: 20 })],
      })],
    })],
  }])).get('web/lib/pages/home_page.dart');
  assert.match(page, /SmartContainerCanvas\(\s+width: 1900,\s+height: 1000,/);
  assert.match(page, /icon: 'home',/);
});

test('hidden, order and device settings follow layoutStyle / layoutResponsive', () => {
  const wrapped = (source) => ({ kind: 'binding', source, phase: 'data', functionsKey: 'none' });
  const at = { x: 0, y: 0, width: 10, height: 10 };
  const files = generate(layoutPackage([{
    variant: 'Tablet', variantKey: 'home.Tablet',
    components: [
      box('top', 'smart_label', at, { layoutStyle: wrapped({ zIndex: 5 }) }),
      box('gone', 'smart_label', at, { layoutStyle: { hidden: true } }),
      box('goneHere', 'smart_label', at, { layoutResponsive: wrapped({ Tablet: { hidden: true } }) }),
      box('moved', 'smart_label', at, { layoutResponsive: { Tablet: { left: 44 }, Phone: { hidden: true } } }),
    ],
  }]));
  const page = files.get('web/lib/pages/home_tablet_page.dart');
  const body = page.slice(page.indexOf('Widget build('));
  assert.doesNotMatch(body, /ValueKey\('gone/);
  assert.ok(body.indexOf("ValueKey('moved')") < body.indexOf("ValueKey('top')"));
  assert.match(body, /left: 44,/);
});

test('a popup can open; a component switched off is never drawn', () => {
  const at = { x: 0, y: 0, width: 10, height: 10 };
  const page = generate(layoutPackage([{
    components: [
      box('pop', 'smart_container', at, { layerPopup: true }),
      box('off', 'smart_label', at, {}, { visible: false }),
    ],
  }])).get('web/lib/pages/home_page.dart');
  assert.doesNotMatch(page.slice(0, page.indexOf("ValueKey('pop')")), /visible: false/);
  assert.match(page, /Visibility\(\s+visible: false,\s+child: SmartLabel\(\s+key: const ValueKey\('off'\)/);
});

test('template pages keep their regions, heights and settings', () => {
  const page = generate(layoutPackage([{
    layout: { mode: 'template', template: 'main-sidebar' },
    components: [
      box('m', 'smart_button', undefined, { layoutStyle: { padding: 6 } }),
      box('s', 'smart_label', undefined, { templatePlacement: { x: 3, y: 0, rotation: 0 } }, { region: 'sidebar' }),
    ],
  }])).get('web/lib/pages/home_page.dart');
  assert.match(page, /SmartTemplatePage\(\s+template: 'main-sidebar',/);
  assert.match(page, /region: 'main',\s+height: 48,\s+padding: 6,/);
  assert.match(page, /region: 'sidebar',\s+height: 40,\s+offsetX: 3,/);
});

test('each screen size gets its own saved layout', () => {
  const main = generate(layoutPackage([
    { variant: 'Desktop', variantKey: 'home.Desktop' },
    { variant: 'Mobile', variantKey: 'home.Mobile' },
    { variant: 'Custom', variantKey: 'home.Custom',
      meta: { customTargetEnabled: true, customTargetMinWidth: 700, customTargetMaxWidth: 900 } },
  ])).get('web/lib/main.dart');
  assert.match(main, /home: GeneratedScreens\.asked\(\) \?\? SmartPageVariants\(/);
  assert.match(main, /variant: 'Mobile',\s+builder: \(BuildContext context\) => const HomeMobilePage\(\)/);
  assert.match(main, /customMinWidth: 700,\s+customMaxWidth: 900,/);
  assert.match(main, /'home': \(context\) => SmartPageVariants\(/);
  assert.match(main, /'home\.Mobile': \(context\) => const HomeMobilePage\(\)/);
});

test('cart + and - run their own saved actions', () => {
  const pkg = layoutPackage([{
    components: [box('cart', 'smart_cart', { x: 0, y: 0, width: 10, height: 10 }, {
      actionFlows: { kind: 'binding', phase: 'data', functionsKey: 'home/cart/actionFlows' },
    })],
  }]);
  const steps = [{ name: 'INFOSCREEN', object: '', message: { kind: 'literal', value: 'x' }, body: [] }];
  pkg.functions.bindings['home/cart/actionFlows'] = {
    kind: 'action-flows',
    events: { qtyIncrease: { actionType: 'Formula', steps }, qtyDecrease: { actionType: 'Formula', steps } },
  };
  const page = generate(pkg).get('web/lib/pages/home_page.dart');
  assert.match(page, /onQtyIcon: \(value\) \{[\s\S]*delta == 1\)[\s\S]*'qtyIncrease'[\s\S]*delta == -1\)[\s\S]*'qtyDecrease'/);
});

test('MultiPage pages carry the names formulas use, and SCREEN finds them by their own number', () => {
  const at = { x: 0, y: 0, width: 10, height: 10 };
  const page = generate(layoutPackage([{
    components: [box('mp', 'smart_multipage', at, {}, {
      children: [
        box('a', 'smart_container', at, { pageKey: 'Sale' }, { label: 'Till', builder: { pageIndex: 0 } }),
        box('b', 'smart_container', at, {}, { label: 'Online', builder: { pageIndex: 3 } }),
      ],
    })],
  }])).get('web/lib/pages/home_page.dart');
  assert.match(page, /pageKey: 'Sale',/);
  assert.match(page, /pageKey: 'Online',/);
  assert.match(page, /'mp': <String>\['Sale', '', '', 'Online'\]/);
  // The Active tab setting decides; no page is forced open.
  assert.doesNotMatch(page, /bindingFor\('mp'\)\.value/);
});
