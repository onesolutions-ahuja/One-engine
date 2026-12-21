// Generated-web shell tests: visible/disabled formulas start
// fail-closed, nested formula bindings resolve from page data, the
// app session never rotates the platform cookie, and pages carry a
// SmartAssetsScope with the baked manifest asset paths.
// Run: node --test apps/server/src/go-codegen/dart.test.mjs
import assert from 'node:assert/strict';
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
  // Seeded in initState, before first build and before loadPage.
  assert.match(page,
    /bindingFor\('pay'\)\.value = const SmartBinding\(visible: false, disabled: true\);/);
  assert.ok(page.indexOf("bindingFor('pay')") < page.indexOf('GeneratedData.loadPage'));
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
  assert.match(shell, /visible: GeneratedFormula\.formulaTruth\(entry\.value\)/);
  assert.match(shell, /entry\.value == 'FORMULAERROR' \|\|/);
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
  // Shell knows the nested key, expands the Go bindings map, stores
  // trees, and never sets the tree as the scalar binding value.
  assert.match(shell, /nestedKeys = <String>\{\s+'home\/tabs1\/tabs',/);
  assert.match(shell, /entry\.key == 'bindings'/);
  assert.match(shell, /GeneratedFormula\.store\(entry\.key, entry\.value\)/);
  assert.match(shell, /GeneratedFormula\.nestedKeys\.contains\(entry\.key\)/);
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
  // loadPage and actions renew once (force) and retry once on 401.
  assert.equal(shell.match(/ensure\(force: attempt > 0\)/g).length, 2);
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
