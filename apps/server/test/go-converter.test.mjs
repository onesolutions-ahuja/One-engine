// Go converter core (src/go-converter) ported tests. Run:
//   node --test test/go-converter.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUNDLE_KIND, bundleToConvertArgs, convertApp, readBundle, validateBundle,
} from '../src/go-converter/index.mjs';
import { CATALOG_SOURCE } from '../src/go-converter/catalog.mjs';

const out = () => mkdtempSync(join(tmpdir(), 'go-converter-'));
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));

const sample = () => ({
  tenant: { id: 'tnt_1', name: 'Demo Stores', slug: 'demo-stores' },
  app: { id: 'app_1', name: 'Till App', slug: 'till-app', apiName: 'TILL', homePageApiName: 'home' },
  pages: [{
    apiName: 'home', label: 'Home', pageType: 'App Page', layoutMode: 'template',
    template: 'one-region', canvasWidth: 1280, canvasHeight: 800, devices: ['Tablet'],
    components: [
      { id: 'root', type: 'smart_container', label: 'Root', visible: true, region: 'main', properties: { gap: 12, backgroundColor: '#fff' } },
      { id: 'title', type: 'smart_label', label: 'Title', visible: true, parentId: 'root', properties: { text: 'Hello', fontSize: 20, textColor: '#111' } },
      { id: 'pay', type: 'smart_button', label: 'Pay', visible: true, parentId: 'root', properties: { label: 'Pay', accentColor: '#16a34a', size: 'large', disabled: false } },
      { id: 'dock', type: 'smart_dock', label: 'Dock', visible: true, parentId: 'root', properties: {} },
    ],
  }],
});

test('convert sample: ui/functions/data/permissions packages written', () => {
  const r = convertApp(sample(), { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const ui = read(join(r.versionDir, 'ui.json'));
  const root = ui.pages[0].components[0];
  assert.equal(root.widget, 'Container');
  assert.equal(root.children[0].properties.text, 'Hello');
  assert.equal(root.children[1].widget, 'ElevatedButton');
  assert.equal(root.children[1].properties.accentColor, '#16a34a');
  for (const f of ['ui.json', 'functions.json', 'data.json', 'permissions.json', 'manifest.json']) {
    assert.equal(existsSync(join(r.versionDir, f)), true, f);
  }
  assert.deepEqual(read(join(r.versionDir, 'manifest.json')).pages, ['home']);
});

test('runtime defaults: unset filled from smartDefault, marked defaulted', () => {
  const r = convertApp(sample(), { outDir: out(), version: 1 });
  const ui = read(join(r.versionDir, 'ui.json'));
  const root = ui.pages[0].components[0];
  const dock = root.children.find((c) => c.id === 'dock');
  // Nothing saved: every filled key is marked, values are smartDefault's.
  assert.equal(dock.properties.labelColor, '#3c3c43');
  assert.equal(dock.properties.borderColor, 'none');
  assert.deepEqual(dock.defaultedProperties, Object.keys(dock.properties).sort());
  // Saved typed values copy exactly and are never marked defaulted.
  const pay = root.children.find((c) => c.id === 'pay');
  assert.equal(pay.properties.accentColor, '#16a34a');
  assert.ok(!pay.defaultedProperties.includes('accentColor'));
  assert.equal(pay.properties.backgroundColor, '#007aff');
  assert.ok(pay.defaultedProperties.includes('backgroundColor'));
  assert.ok(r.manifest.defaultedCount > 0);
  assert.ok(CATALOG_SOURCE.length > 0);
});

test('runtime defaults: context-dependent + position + blank + family', () => {
  const input = sample();
  input.pages[0].components = [
    // iconFillColor follows saved labelColor; blank backgroundColor fills.
    { id: 'btn', type: 'smart_button', properties: { labelColor: '#111111', backgroundColor: '' } },
    { id: 'lbl', type: 'smart_label', position: { x: 0, y: 0, width: 200, height: 40 }, properties: {} },
    // cardBodyWidth from grid footprint: (600-8-(2-1)*10)/2 = 291.
    { id: 'grid', type: 'smart_card_grid', properties: { cardsPerRow: 2, gap: 10, objectApiName: 'Product' } },
    // Saved family index 5 gets family defaults; label stays saved.
    { id: 'cart', type: 'smart_cart', properties: { customButton5Label: 'Go' } },
  ];
  const r = convertApp(input, { memory: true, version: 1,
    schema: { objects: { Product: ['Id', 'Name'] } } });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const byId = Object.fromEntries(r.packages.ui.pages[0].components.map((c) => [c.id, c]));
  assert.equal(byId.btn.properties.iconFillColor, '#111111');
  assert.ok(byId.btn.defaultedProperties.includes('iconFillColor'));
  assert.equal(byId.btn.properties.backgroundColor, '#007aff');
  assert.ok(byId.btn.defaultedProperties.includes('backgroundColor'));
  assert.ok(!byId.btn.defaultedProperties.includes('labelColor'));
  assert.equal(byId.lbl.properties.width, 200);
  assert.equal(byId.lbl.properties.height, 40);
  assert.equal(byId.grid.properties.cardBodyWidth, 291);
  // Unset binding/data properties stay absent, never invented empty.
  assert.equal(byId.grid.properties.objectApiName2, undefined);
  assert.equal(byId.cart.properties.customButton5Label, 'Go');
  assert.equal(byId.cart.properties.customButton5Fill, '#ffffff');
  assert.ok(byId.cart.defaultedProperties.includes('customButton5Fill'));
  assert.ok(!byId.cart.defaultedProperties.includes('customButton5Label'));
});

test('runtime defaults: renderer-true five + smart_report_builder known', () => {
  const r = convertApp({
    tenant: { id: 't1' }, app: { id: 'a1', apiName: 'x' },
    pages: [{ apiName: 'p', components: [
      { id: 'cal', type: 'smart_calendar', properties: {} },
      { id: 'mp', type: 'smart_multipage', properties: {} },
      { id: 'sc', type: 'smart_scanner', properties: {} },
      { id: 'rb', type: 'smart_report_builder', properties: { reportApi: 'Sales' } },
    ] }],
  }, { memory: true, version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const byId = Object.fromEntries(r.packages.ui.pages[0].components.map((c) => [c.id, c]));
  // smartDefault() says false; renderer treats missing as true. True wins.
  for (const key of ['calendarShowDateStrip', 'calendarShowHeader', 'calendarShowEvents']) {
    assert.equal(byId.cal.properties[key], true, key);
    assert.ok(byId.cal.defaultedProperties.includes(key), key);
  }
  assert.equal(byId.mp.properties.multiPageTabBar, true);
  assert.equal(byId.sc.properties.scannerContinuous, true);
  // Known component + widget; no saved-property plan, so no filled defaults.
  assert.equal(byId.rb.widget, 'ReportBuilder');
  assert.equal(byId.rb.properties.reportApi.source, 'Sales');
  assert.equal(byId.rb.defaultedProperties, undefined);
});

test('formula property preserved as binding, not dropped', () => {
  const input = sample();
  input.pages[0].components[1].properties.text = '=@ThisPage.Cart.Total';
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const ui = read(join(r.versionDir, 'ui.json'));
  assert.deepEqual(ui.pages[0].components[0].children[0].properties.text,
    { kind: 'binding', source: '=@ThisPage.Cart.Total', phase: 'data', functionsKey: 'home/title/text', answer: 'setting' });
});

test('a formula is marked with where its answer goes', () => {
  const input = sample();
  input.pages[0].components.push(
    { id: 'cards', type: 'smart_card_grid', visible: true, properties: {
      objectApiName: 'Product', cardValue: '=@Product.Price', gridBackgroundColor: '=IF(TRUE, "#fff", "#000")' } },
    { id: 'cap', type: 'smart_label', visible: true, properties: { textSource: '=@Product.Name', label: '=1+1' } },
  );
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const { bindings } = read(join(r.versionDir, 'functions.json'));
  const scope = (name) => Object.entries(bindings).find(([key]) => key.endsWith(name))[1].scope;
  assert.equal(scope('cards/cardValue'), 'row');
  assert.equal(scope('cards/gridBackgroundColor'), undefined);
  assert.equal(scope('cap/textSource'), 'text');
  assert.equal(scope('cap/label'), undefined, 'only the first filled one is shown');
});

test('unknown component is left out and named; an unknown setting only warns', () => {
  const input = sample();
  input.pages[0].components.push(
    { id: 'x', type: 'Custom:magic', label: 'Magic', visible: true, properties: {} },
    { id: 'y', type: 'smart_label', label: 'Y', visible: true, properties: { madeUpProp: 1 } },
  );
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok');
  assert.ok(r.report.warnings.some((w) => /^ERROR: .*Magic is left out: GO has no component Custom:magic/.test(w)));
  assert.equal(JSON.stringify(read(join(r.versionDir, 'ui.json')).pages[0].components).includes('magic'), false);
  assert.ok(r.report.warnings.some((w) => /smart_label\.madeUpProp is not known to GO/.test(w)));
  assert.equal(read(join(r.versionDir, 'manifest.json')).status, 'ok');
});

test('unknown and Page Builder-only settings never block and keep their place', () => {
  const input = sample();
  Object.assign(input.pages[0].components[1].properties,
    { madeUpProp: 1, liveRefreshEnabled: true, editorLocked: true, canvasGroupId: 'g1', parentId: 'root' });
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const node = read(join(r.versionDir, 'ui.json')).pages[0].components[0].children[0];
  assert.equal(node.properties.madeUpProp, 1);
  assert.equal(node.properties.liveRefreshEnabled, true);
  assert.equal(node.builder.editorLocked, true);
  assert.equal(node.properties.editorLocked, undefined);
  assert.equal(r.report.warnings.filter((w) => /not known to GO/.test(w)).length, 1);
});

test('a broken formula or action is an error on its own component; a broken filter shows no rows', () => {
  const input = sample();
  input.pages[0].components[1].properties.text = '=BOGUS(1)';
  input.pages[0].components[2].properties.actionFlows = {
    click: { code: 'Frobnicate the thing' },
    change: { actionType: 'Formula', formula: 'INFOSCREEN("works")' },
  };
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  assert.equal(r.report.warnings.filter((w) => w.startsWith('ERROR: ')).length, 2);
  const { bindings } = read(join(r.versionDir, 'functions.json'));
  const flows = Object.values(bindings).find((b) => b.kind === 'action-flows' && b.events.change);
  assert.match(flows.events.click.steps[0].message.value, /^This action cannot run: /);
  assert.equal(flows.events.change.steps[0].message.value, 'works');
  // The setting has no answer: its source is never shown or run.
  assert.equal(Object.keys(bindings).some((key) => key.endsWith('/text')), false);

  const filtered = sample();
  filtered.pages[0].components[1].properties.filterFormula = '=BOGUS(1)';
  filtered.pages[0].components[1].properties.objectApiName = 'Product';
  const safe = convertApp(filtered, { memory: true, version: 1 });
  assert.equal(safe.status, 'ok');
  assert.ok(safe.report.warnings.some((w) => /^ERROR: .*shows no rows, setting filterFormula/.test(w)));
  const list = filtered.pages[0].components[1].id;
  assert.equal(JSON.stringify(safe.packages.data.queries).includes(`/${list}`), false, 'never unfiltered rows');
  assert.equal(JSON.stringify(safe.packages.data.queryBindings ?? {}).includes(`/${list}`), false);
});

test('retention: version folders auto-increment, keep last 10', () => {
  const dir = out();
  let r;
  for (let i = 0; i < 11; i++) r = convertApp(sample(), { outDir: dir });
  assert.equal(r.version, 11);
  const versions = readdirSync(join(dir, 'tenants/tnt_1/apps/app_1/versions'))
    .sort((a, b) => a - b);
  assert.deepEqual(versions, ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
});

// ---- SQL-input mock bundle -------------------------------------------------
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const APP_ID = '22222222-2222-4222-8222-222222222222';
const mockBundle = () => ({
  kind: BUNDLE_KIND,
  tenantId: TENANT_ID,
  appId: APP_ID,
  version: 7,
  tenant: { id: TENANT_ID, slug: 'demo-stores', name: 'Demo Stores Ltd' },
  app: { apiName: 'TILL', label: 'Till App', homePages: { desktop: 'home' }, signIn: null, settings: null },
  pages: {
    'home.Desktop': {
      apiName: 'home', label: 'Home', pageType: 'App Page', layoutMode: 'template',
      template: 'one-region', canvasWidth: 1280, canvasHeight: 800, devices: ['Desktop'],
      components: [
        { id: 'root', type: 'Custom:smart_container', label: 'Root', visible: true, region: 'main', properties: { backgroundColor: '#fff' } },
        { id: 'pay', type: 'Custom:smart_button', label: 'Pay', visible: true, properties: { label: 'Pay', layoutParentId: 'root' } },
        { id: 'grid', type: 'Custom:smart_card_grid', label: 'Products', visible: true, properties: { layoutParentId: 'root', objectApiName: 'Product' } },
      ],
    },
  },
  schema: {
    objects: {
      Product: { label: 'Product', fields: [
        { apiName: 'Id', dataType: 'id' },
        { apiName: 'Name', dataType: 'text' },
        { apiName: 'Price', dataType: 'currency' },
      ] },
    },
  },
  permissions: {
    roles: [{
      name: 'Cashier',
      appAccess: { read: true, manage: false },
      objects: { Product: { read: true, fields: { Name: { read: true }, Price: { read: true } } } },
      customPermissions: ['Till.Discount'],
      deny: { objects: {}, pages: {}, customPermissions: {} },
    }],
    customPermissions: ['Till.Discount'],
    assignments: [{ userId: 'user_1', roles: ['Cashier'] }],
  },
  assets: [],
  flows: [],
  codeModules: [],
  source: { mode: 'sql' },
});

test('sql-input mock bundle: validates real and converts with supplied schema/roles', () => {
  const bundle = mockBundle();
  assert.deepEqual(validateBundle(bundle, { real: true }), { ok: true, blocked: [], warnings: [] });
  const { input, options } = bundleToConvertArgs(bundle);
  const r = convertApp(input, { ...options, outDir: out() });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  assert.equal(r.tenantId, TENANT_ID);
  assert.equal(r.appId, APP_ID);
  assert.equal(r.version, 7);
  assert.equal(r.manifest.data.schemaSource, 'supplied');
  assert.equal(r.manifest.permissions.source, 'supplied');
});

test('sql-input mock bundle: missing tenant/app/pages block, schema/roles warn', () => {
  const cases = [
    [{ tenantId: undefined, tenant: { slug: 'x', name: 'X' } }, /missing tenantId/],
    [{ appId: undefined }, /missing appId/],
    [{ pages: {} }, /missing pages/],
  ];
  for (const [patch, pattern] of cases) {
    const broken = { ...structuredClone(mockBundle()), ...patch };
    const result = validateBundle(broken, { real: true });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.ok(result.blocked.some((b) => pattern.test(b)), `${pattern} in ${result.blocked}`);
    assert.equal(validateBundle(broken).blocked.some((b) => pattern.test(b)), false);
  }
  for (const [patch, pattern] of [
    [{ schema: undefined }, /no schema\.objects/],
    [{ permissions: { roles: [], customPermissions: [], assignments: [] } }, /no permissions\.roles/],
  ]) {
    const broken = { ...structuredClone(mockBundle()), ...patch };
    const result = validateBundle(broken, { real: true });
    assert.equal(result.ok, true, JSON.stringify(result.blocked));
    assert.ok(result.warnings.some((w) => pattern.test(w)), `${pattern} in ${result.warnings}`);
  }
  const secret = mockBundle();
  secret.tenant.settings = { password_hash: 'x' };
  const secretCheck = validateBundle(secret, { real: true });
  assert.ok(secretCheck.warnings.some((b) => /secret field .* stripped/.test(b)));
  assert.equal(JSON.stringify(bundleToConvertArgs(secret)).includes('password_hash'), false);
});

test('readBundle: guards + read-only transaction rolls back on missing tenant', async () => {
  await assert.rejects(readBundle(null, { tenantId: TENANT_ID, appApi: 'TILL' }), /client with query/);
  await assert.rejects(readBundle({ query: async () => ({ rows: [] }) }, { appApi: 'TILL' }), /needs tenantId/);
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } };
  await assert.rejects(readBundle(client, { tenantId: TENANT_ID, appApi: 'TILL' }), /not found/);
  assert.deepEqual(calls.map((c) => c.sql),
    ['BEGIN', 'SET TRANSACTION READ ONLY', calls[2].sql, 'ROLLBACK']);
  assert.deepEqual(calls[2].params, [TENANT_ID]);
});

test('sql-input optional columns: correct custom_target names, to_jsonb tolerant', async () => {
  const { QUERY_LIST, LAYOUT_VERSIONS_QUERY } = await import(
    '../src/go-converter/sql-input/queries.mjs');
  assert.ok(LAYOUT_VERSIONS_QUERY.includes("to_jsonb(v)->>'custom_target_min_width'"));
  assert.ok(!/\bcustom_target_(min|max)\b(?!_width)/.test(LAYOUT_VERSIONS_QUERY));
  for (const col of ['run_published_code', 'guest_enabled', 'error_count',
    'menu_position', 'expires_after', 'is_system']) {
    const hit = QUERY_LIST.find(({ sql }) => sql.includes(col));
    assert.ok(hit.sql.includes(`->>'${col}'`), `${col} must be to_jsonb-tolerant`);
  }
});

test('memory mode: packages returned, nothing written to any folder', () => {
  const dir = join(out(), 'never-created');
  const r = convertApp(sample(), { memory: true, outDir: dir, version: 7 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  assert.equal(r.version, 7);
  assert.equal(r.versionDir, null);
  assert.equal(r.alias, null);
  assert.deepEqual(r.pruned, []);
  assert.equal(existsSync(dir), false, 'no mkdir/write/index/prune in memory mode');
  assert.equal(r.packages.ui.kind, 'go-publish-ui-package');
  assert.equal(r.packages.ui.version, 7);
  assert.ok(r.packages.data && r.packages.functions && r.packages.permissions);
  assert.deepEqual(r.packages.assets, []);
  assert.equal(r.packages.manifest.version, 7);
  assert.equal(r.packages.report.status, 'ok');
  // Blocked in memory: manifest + report only, no loadable packages.
  const paper = (apiName, pageType) => ({ apiName, variant: 'Desktop', label: apiName, pageType, layoutMode: 'free-canvas', components: [] });
  const bad = { tenant: { id: 't1' }, app: { id: 'a1', apiName: 'shop', homePages: { desktop: 'ticket' } },
    'ticket.Desktop': paper('ticket', 'Print Template'), 'front.Desktop': paper('front', 'App Page') };
  const blocked = convertApp(bad, { memory: true, outDir: dir, version: 8, schema: { objects: { Product: ['Name'] } } });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.packages.ui, null);
  assert.equal(blocked.packages.data, null);
  assert.deepEqual(blocked.packages.assets, []);
  assert.equal(blocked.packages.manifest.status, 'blocked');
  assert.equal(existsSync(dir), false);
});

test('system/unused role rules strip+warn, never block or grant (live blocker)', () => {
  const bundle = mockBundle();
  bundle.permissions.roles.push({
    name: 'Administrator',
    appAccess: { read: true, manage: true },
    objects: {
      Product: { read: true, fields: { Name: { read: true }, Ghost: { read: true } } },
      ObjectDefinition: { read: true, manage: true, fields: {} },
      SetupAudit: { read: true, fields: {} },
      NamedCredential: { read: true, fields: {} },
    },
    customPermissions: ['Till.Discount', 'Till.Undeclared'],
    pages: ['home', 'setup'],
    deny: { objects: { SetupAudit: true }, pages: {}, customPermissions: {} },
  });
  bundle.permissions.assignments.push({ userId: 'user_2', roles: ['Administrator', 'GhostRole'] });
  const check = validateBundle(bundle, { real: true });
  assert.equal(check.ok, true, JSON.stringify(check.blocked));
  assert.ok(check.warnings.some((w) => /ObjectDefinition stripped/.test(w)));
  assert.ok(check.warnings.some((w) => /GhostRole stripped/.test(w)));
  const { input, options } = bundleToConvertArgs(bundle);
  assert.deepEqual(options.permissionSchema.assignments[1].roles, ['Administrator']);
  const r = convertApp(input, { ...options, memory: true, outDir: out(), version: 8 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const admin = r.packages.permissions.roles.find((role) => role.name === 'Administrator');
  assert.deepEqual(Object.keys(admin.objects), ['Product']);
  assert.deepEqual(Object.keys(admin.objects.Product.fields), ['Name']);
  assert.deepEqual(Object.keys(admin.customPermissions).sort(), ['Till.Discount', 'Till.Undeclared']);
  assert.ok(r.packages.permissions.customPermissions.includes('Till.Undeclared'));
  assert.deepEqual(admin.deny.objects, {});
  assert.ok(r.report.warnings.some((w) => /SetupAudit stripped/.test(w)));
  assert.ok(r.packages.permissions.counts.strippedRules >= 5);
});

test('live 9 blockers: system fields + undeclared custom permissions never block', () => {
  const bundle = mockBundle();
  // Schema as SQL supplies it: no system fields on any object.
  bundle.schema.objects = {
    OrderLine: { fields: [{ apiName: 'Quantity' }] },
    Order: { fields: [{ apiName: 'Total' }] },
    Invoice: { fields: [{ apiName: 'Total' }] },
    Customer: { fields: [{ apiName: 'Email' }] },
    Cart: { fields: [{ apiName: 'Total' }] },
    GRN: { fields: [{ apiName: 'Reference' }] },
  };
  bundle.pages['home.Desktop'].components = [
    { id: 'root', type: 'Custom:smart_container', label: 'Root', visible: true, properties: {} },
    { id: 'a', type: 'Custom:smart_label', label: 'A', visible: true, properties: {
      layoutParentId: 'root',
      text: '=TEXT(@OrderLine.CreatedAt) & TEXT(@Order.CreatedDate) & TEXT(@Invoice.CreatedAt)',
    } },
    { id: 'b', type: 'Custom:smart_label', label: 'B', visible: true, properties: {
      layoutParentId: 'root',
      text: '=TEXT(@Customer.CreatedAt) & TEXT(@Cart.LastModifiedDate) & @GRN.Name',
    } },
    { id: 'c', type: 'Custom:smart_label', label: 'C', visible: true, properties: {
      layoutParentId: 'root',
      text: '=IF(OR(@ThisTenant.Permission.Till.Refund, @ThisTenant.Permission.Till.AllowNegativeStock), "yes", "no")',
    } },
  ];
  // No definition rows at all; one role rule grants Till.Refund (runtime
  // grants by rule), Till.AllowNegativeStock granted by nobody.
  bundle.permissions.customPermissions = [];
  bundle.permissions.roles = [{
    name: 'Manager', appAccess: { read: true, manage: false },
    objects: { OrderLine: { read: true, fields: { CreatedAt: { read: true } } } },
    customPermissions: ['Till.Refund'],
    deny: { objects: {}, pages: {}, customPermissions: {} },
  }];
  bundle.permissions.assignments = [{ userId: 'user_1', roles: ['Manager'] }];
  const check = validateBundle(bundle, { real: true });
  assert.equal(check.ok, true, JSON.stringify(check.blocked));
  const { input, options } = bundleToConvertArgs(bundle);
  const r = convertApp(input, { ...options, memory: true, outDir: out(), version: 9 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  assert.deepEqual(r.packages.permissions.customPermissions,
    ['Till.AllowNegativeStock', 'Till.Refund']);
  const manager = r.packages.permissions.roles[0];
  assert.deepEqual(Object.keys(manager.customPermissions), ['Till.Refund']);
  assert.ok(manager.objects.OrderLine.fields.CreatedAt.read);
  assert.ok(r.report.warnings.some((w) => /Till\.AllowNegativeStock.*deny-by-default/.test(w)));
  // Truly unknown field: named, that text shows nothing, the app is published.
  bundle.pages['home.Desktop'].components[1].properties.text = '=TEXT(@OrderLine.NoSuchField)';
  const bad = bundleToConvertArgs(bundle);
  const blocked = convertApp(bad.input, { ...bad.options, memory: true, outDir: out(), version: 10 });
  assert.equal(blocked.status, 'ok');
  assert.ok(blocked.report.warnings.some((w) => /^ERROR: .*setting text: unknown field OrderLine\.NoSuchField/.test(w)));
  assert.equal(Object.keys(blocked.packages.functions.bindings).some((k) => k === 'home.Desktop/' + bundle.pages['home.Desktop'].components[1].id + '/text'), false);
});

test('runtime-accepted forms never block (audit regression)', async () => {
  const { convertFormula } = await import('../src/go-converter/formula/convert.mjs');
  const { convertVbCode, convertGeneralCode, parseSubs } =
    await import('../src/go-converter/formula/vb.mjs');
  const ok = (src, ctx) => convertFormula(src, { context: ctx ?? 'value' });
  ok('=AND(TRUE)'); ok('=IF(OR(@ThisPage.Box.Value),1,2)');
  ok('=TENANT("currency")');
  ok('=$state.cartId'); ok('=$session.cartId'); ok('=$tenant.name');
  ok('=@Box.state.Value'); ok('=$component.Box.Value'); ok('=$flow.MyFlow');
  ok('=TEXT(FLOW(MyFlow))');
  ok('@ThisPage.Input.Key := 5', 'action'); ok('@ThisPage.Till.Number := 1', 'action');
  ok('FOREACH(Cart, AS(x), "")', 'action'); ok('WHILE(TRUE, "")', 'action');
  ok('LOOP(3, AS(i), "")', 'action'); ok('ACTIONS()', 'action');
  ok('CALLOUT("A.B", F, 1, F, 2)', 'action');
  ok('INFOSCREEN("hi", CLOSESCREEN(), "info", "huge")', 'action');
  // VB: wrapper, function calls anywhere, module-qualified, duplicates.
  const subs = parseSubs('Function Calc(x)\n Calc = x * 2\nEnd Function\n'
    + 'Sub Helper()\n MsgBox "hi"\nEnd Sub\nSub Helper()\n MsgBox "again"\nEnd Sub');
  assert.equal(subs.size, 3);
  convertVbCode('Private Sub Pay_Click()\n Dim y = Calc(ABS(-2)) + Calc(1)\nEnd Sub', null, subs);
  convertVbCode('x = Calc(2)', null, subs);
  convertVbCode('Billing.Helper(1)', null, subs);
  convertVbCode('Billing.Helper 1', null, subs);
  const general = convertGeneralCode(
    'Sub Never()\n GoTo Done\nEnd Sub\nSub Fine()\n MsgBox "ok"\nEnd Sub', null);
  assert.ok(general.Never.blocked);
  assert.equal(general.Fine.steps.length, 1);
});

test('assembly: child coords from parent top-left; panel fills; popup on top', async () => {
  const { flattenPage, pageStates } = await import('../src/go-converter/assembly.mjs');
  const node = (id, type, x, y, w, h, extra = {}) => ({
    id, type, label: id, position: { x, y, width: w, height: h }, properties: {}, children: [], ...extra,
  });
  const p0 = node('p0', 'smart_container', 999, 999, 10, 10, {
    builder: { pageIndex: 0 }, properties: { pageKey: 'Sale' },
    children: [node('a', 'smart_button', 24, 20, 100, 40)],
  });
  const p1 = node('p1', 'smart_container', 0, 0, 1920, 1080, {
    builder: { pageIndex: 1 }, properties: { pageKey: 'Refund' }, children: [],
  });
  const pop = node('pop', 'smart_container', 500, 200, 600, 400, {
    properties: { layerPopup: true }, parentId: 'mp',
    children: [node('ok', 'smart_button', 10, 10, 80, 40, { parentId: 'pop' })],
  });
  const mp = node('mp', 'smart_multipage', 0, 0, 1920, 1080, { children: [p0, p1, pop] });
  const page = { components: [mp], layout: { canvasWidth: 1920, canvasHeight: 1080 } };
  assert.deepEqual(flattenPage(page).map((i) => i.node.id), ['mp', 'p0', 'a']);
  const open = flattenPage(page, { openPopups: ['pop'] });
  assert.deepEqual(open.map((i) => i.node.id), ['mp', 'p0', 'a', 'pop', 'ok']);
  assert.deepEqual([open[4].x, open[4].y], [510, 210]);
  assert.deepEqual(pageStates(page).map((s) => s.name), ['base', 'panel-Sale', 'panel-Refund', 'popup-pop']);
});

test('convert: non-container parent roots component like runtime, warns orphan', () => {
  const input = sample();
  input.pages[0].components.push(
    { id: 'stray', type: 'smart_label', label: 'Stray', visible: true, parentId: 'pay', properties: { text: 'x' } },
  );
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const ui = read(join(r.versionDir, 'ui.json'));
  assert.ok(ui.pages[0].components.some((c) => c.id === 'stray'), 'stray at page root');
  assert.ok(r.report.orphans.some((o) => o.componentId === 'stray' && o.kind === 'non-container-parent'));
});

test('convert: standard layout types + layoutParentId precedence like runtime', () => {
  const input = sample();
  input.pages[0].components.push(
    { id: 'std', type: 'Container', label: 'Std', visible: true, properties: { gap: 8 } },
    { id: 'row1', type: 'Row', label: 'Row', visible: true, parentId: 'std', properties: {} },
    // Both set: runtime uses layoutParentId (std), not parentId (root).
    { id: 'both', type: 'smart_label', label: 'Both', visible: true, parentId: 'root',
      properties: { text: 'y', layoutParentId: 'std' } },
  );
  const r = convertApp(input, { outDir: out(), version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const ui = read(join(r.versionDir, 'ui.json'));
  const std = ui.pages[0].components.find((c) => c.id === 'std');
  assert.ok(std, 'standard Container converted, not blocked');
  assert.deepEqual(std.children.map((c) => c.id).sort(), ['both', 'row1']);
});

test('task 3: bundle schema detail + navigation + full flow reach packages', () => {
  const bundle = mockBundle();
  bundle.app.settings = {
    navigation: [{ entryType: 'page', apiName: 'home', sortOrder: 1 }],
    utilities: [{ name: 'Search', sortOrder: 1 }],
    routeAliases: [{ slug: 'till', kind: 'app', targetApi: 'TILL' }],
  };
  bundle.schema.objects.Product.fields.push(
    { apiName: 'Kind', dataType: 'picklist', picklistRestricted: true,
      picklistValues: [{ value: 'Fruit', sortOrder: 1 }],
      globalValueSet: { apiName: 'Kinds', values: [{ value: 'Fruit' }] },
      dependency: { controllerField: 'Dept', values: [{ controllerValue: 'Food', picklistValue: 'Fruit' }] } },
    { apiName: 'Code', dataType: 'autoNumber', autoNumberFormat: 'P-{0000}' },
    { apiName: 'Total', dataType: 'rollup',
      rollup: { childObject: 'Line', operation: 'SUM', sourceField: 'Amount' },
      rollupFilters: [{ filterField: 'Active', operator: 'eq', value: 'true' }] },
  );
  bundle.schema.objects.Product.fields[2].defaultFormula = '=0';
  bundle.schema.objects.Product.recordTypes = [
    { developerName: 'Standard', label: 'Standard', active: true, values: [] }];
  bundle.schema.objects.Product.validationRules = [
    { apiName: 'PricePositive', expression: '=@Product.Price > 0',
      errorMessage: 'Price must be positive', active: true }];
  bundle.schema.globalValueSets = [{ apiName: 'Kinds', values: [{ value: 'Fruit' }] }];
  bundle.schema.lookupFilters = [{ object_api: 'Product', field_api: 'Kind', operator: 'eq' }];
  bundle.flows = [{
    apiName: 'AfterSale', label: 'After sale', flowType: 'Record-Triggered Flow',
    version: 2, active: true,
    builder: {
      elements: [
        { id: 1, type: 'Start', label: 'Start', config: {} },
        { id: 2, type: 'Assignment', label: 'Set',
          config: { variable: 'Total', value: '=@Product.Price * 2' } },
      ],
      connectors: [{ id: 'edge-0', from: 1, to: 2, kind: 'normal' }],
      resources: [{ name: 'Total', type: 'Variable', dataType: 'Number' }],
      startConfig: { object: 'Product', trigger: 'created' },
    },
    triggerSubscriptions: [
      { flowType: 'Record-Triggered Flow', triggerKey: 'Product.created', appApiName: 'TILL' }],
  }];
  const { input, options } = bundleToConvertArgs(bundle);
  const r = convertApp(input, { ...options, memory: true });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  assert.equal(r.manifest.tenantName, 'Demo Stores Ltd');
  assert.equal(r.manifest.flowCount, 1);
  assert.deepEqual(r.packages.ui.app.navigation,
    [{ entryType: 'page', apiName: 'home', sortOrder: 1 }]);
  assert.deepEqual(r.packages.ui.app.utilities, [{ name: 'Search', sortOrder: 1 }]);
  assert.equal(r.packages.ui.app.routeAliases[0].slug, 'till');
  const product = r.packages.data.schema.objects.Product;
  assert.equal(product.fieldDefinitions.Kind.dataType, 'picklist');
  assert.equal(product.fieldDefinitions.Kind.picklistValues[0].value, 'Fruit');
  assert.equal(product.fieldDefinitions.Kind.globalValueSet.apiName, 'Kinds');
  assert.equal(product.fieldDefinitions.Kind.dependency.controllerField, 'Dept');
  assert.equal(product.fieldDefinitions.Code.autoNumberFormat, 'P-{0000}');
  assert.equal(product.fieldDefinitions.Total.rollup.operation, 'SUM');
  assert.equal(product.fieldDefinitions.Total.rollupFilters[0].filterField, 'Active');
  assert.equal(product.fieldDefinitions.Price.convertedDefaultFormula.kind, 'expression');
  assert.equal(product.recordTypes[0].developerName, 'Standard');
  assert.equal(product.validationRules[0].convertedExpression.kind, 'expression');
  assert.equal(r.packages.data.schema.globalValueSets[0].apiName, 'Kinds');
  assert.equal(r.packages.data.schema.lookupFilters[0].field_api, 'Kind');
  const flow = r.packages.functions.flows[0];
  assert.equal(flow.flowType, 'Record-Triggered Flow');
  // A step's setting is read as typed when the flow runs, as in the main runtime.
  assert.equal(flow.elements[1].config.value, '=@Product.Price * 2');
  assert.equal(flow.connectors[0].to, 2);
  assert.equal(flow.triggerSubscriptions[0].triggerKey, 'Product.created');
});

test('task 3: unknown flow element and bad schema formula are named, the app is published', () => {
  const badFlow = sample();
  badFlow.flows = [{ apiName: 'Broken', builder: {
    elements: [{ id: 1, type: 'Teleport', config: {} }], connectors: [], resources: [],
  } }];
  const r1 = convertApp(badFlow, { memory: true, version: 1 });
  assert.equal(r1.status, 'ok');
  assert.ok(r1.report.warnings.some((w) => /^ERROR: unknown flow element type "Teleport"/.test(w)));
  assert.deepEqual(r1.packages.functions.flows, [{ apiName: 'Broken' }], 'never half a flow');

  const r2 = convertApp(sample(), { memory: true, version: 1, schema: { objects: {
    Product: { fields: [{ apiName: 'Price', dataType: 'currency',
      defaultFormula: '=NOSUCHFUNCTION(1)' }] },
  } } });
  assert.equal(r2.status, 'ok');
  assert.ok(r2.report.warnings.some((w) => /^ERROR: Product\.Price\/defaultFormula/.test(w)));

  const nameOnly = sample();
  nameOnly.flows = ['LegacyFlow'];
  const r3 = convertApp(nameOnly, { memory: true, version: 1 });
  assert.equal(r3.status, 'ok');
  assert.deepEqual(r3.packages.functions.flows, [{ apiName: 'LegacyFlow' }]);
  assert.ok(r3.report.warnings.some((w) => /name only/.test(w)));
});

test('task 4: bundle/real publish blocks missing or placeholder tenantId', () => {
  const bundle = mockBundle();
  delete bundle.tenantId; delete bundle.tenant;
  const { input, options } = bundleToConvertArgs(bundle);
  assert.equal(options.requireTenantId, true);
  assert.throws(() => convertApp(input, { ...options, memory: true }),
    /real publish blocked: tenantId is missing/);
  const placeholder = mockBundle();
  placeholder.tenantId = 'local-test-tenant';
  placeholder.tenant = { id: 'local-test-tenant' };
  const args = bundleToConvertArgs(placeholder);
  assert.throws(() => convertApp(args.input, { ...args.options, memory: true }),
    /real publish blocked/);
  // Local export without requireTenantId still uses flagged placeholder.
  const local = convertApp(
    { app: { apiName: 'TILL' }, 'home.Tablet': { apiName: 'home', components: [] } },
    { memory: true, version: 1 });
  assert.equal(local.tenantId, 'local-test-tenant');
  assert.match(local.manifest.tenantIdSource, /PLACEHOLDER/);
});

test('task 5.1: function reads reuse shared query ids, one id per unique read', () => {
  const input = sample();
  input.pages[0].components.push(
    { id: 'grid', type: 'smart_card_grid', label: 'Products', visible: true, parentId: 'root',
      properties: { objectApiName: 'Product', textSource: '=@Product.Name',
        filterFormula: "=@Product.Kind = 'Fruit'" } },
    { id: 'total', type: 'smart_label', label: 'Total', visible: true, parentId: 'root',
      properties: { textSource: '=SUMIFS(Product, Price, Kind, "Fruit")' } },
  );
  input.pages[0].components[2].properties.actionFlows = { click: { actionType: 'Formula',
    formula: '=ACTIONS(GETRECORD(Product, Kind, "Fruit", AS(p)), '
      + 'FOREACH(Product, Kind, "Fruit", AS(item), INFOSCREEN("x")), '
      + 'GETRECORD(Product, Kind, "Box", AS(q)))' } };
  const schema = { objects: { Product: { fields: [
    { apiName: 'Name', dataType: 'text' }, { apiName: 'Kind', dataType: 'picklist' },
    { apiName: 'Price', dataType: 'currency' }] } } };
  const r = convertApp(input, { memory: true, version: 1, schema });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const data = r.packages.data;
  const uiQuery = data.queries.find((q) => q.bindings.includes('home/grid'));
  const steps = data.steps.filter((s) => s.kind === 'get' || s.kind === 'foreach-query');
  assert.equal(steps[0].sharedQueryId, uiQuery.id);
  assert.equal(steps[1].sharedQueryId, uiQuery.id);
  assert.equal(data.aggregates[0].sharedQueryId, uiQuery.id);
  // Different criteria: own function-origin shared query, not preloaded.
  const boxQuery = data.queries.find((q) => q.id === steps[2].sharedQueryId);
  assert.equal(boxQuery.origin, 'function');
  assert.ok(!data.preload.some((p) => p.preload.includes(boxQuery.id)));
  assert.equal(data.counts.optimisation.sharedReads.reusedUiQuery, 3);
});

test('task 5.2/5.3: presentation keys carry, headerBold three-state', () => {
  const input = sample();
  input.pages[0].components[0].properties = {
    backgroundColor: '#ffffff', backgroundColorGradient: '180:#111111:#222222',
    standalonePresentation: true, presentationLayout: 'rail',
    fillRegion: true, templatePlacement: { x: 4, y: 8, rotation: 0 },
  };
  input.pages[0].components[2].properties = {
    backgroundColor: '#16a34a', iconPlacement: 'right',
    underlineColor: '#ff0000', underlineWidth: 5,
  };
  const r = convertApp(input, { memory: true, version: 1 });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const page = r.packages.ui.pages[0];
  assert.equal(page.standalonePresentation, true);
  assert.equal(page.presentationLayout, 'rail');
  const root = page.components[0];
  assert.equal(root.properties.backgroundColorGradient, '180:#111111:#222222');
  assert.equal(root.properties.fillRegion, true);
  assert.deepEqual(root.properties.templatePlacement, { x: 4, y: 8, rotation: 0 });
  const pay = root.children.find((c) => c.id === 'pay');
  assert.equal(pay.properties.iconPlacement, 'right');
  assert.equal(pay.properties.underlineColor, '#ff0000');
  assert.equal(pay.properties.underlineWidth, 5);
  // Unset headerBold fills null (renderer 600), marked defaulted.
  assert.equal(pay.properties.headerBold, null);
  assert.ok(pay.defaultedProperties.includes('headerBold'));
  const bold = sample();
  bold.pages[0].components[2].properties = { headerBold: false };
  const r2 = convertApp(bold, { memory: true, version: 1 });
  const pay2 = r2.packages.ui.pages[0].components[0].children.find((c) => c.id === 'pay');
  assert.equal(pay2.properties.headerBold, false);
  assert.ok(!pay2.defaultedProperties.includes('headerBold'));
});

test('task 6: credentials listed by name, missing one warns (not blocks, like main)', () => {
  const bundle = mockBundle();
  bundle.pages['home.Desktop'].components.push(
    { id: 'mail', type: 'smart_button', label: 'Mail', visible: true,
      properties: { actionFlows: { click: { actionType: 'Formula',
        formula: '=EMAIL(ShopMail, "a@b.c", "Hi", "Body")' } } } });
  bundle.namedCredentials = [{ id: '11111111-1111-1111-1111-111111111111', name: 'OtherMail', enabled: true }];
  const { input, options } = bundleToConvertArgs(bundle);
  const missing = convertApp(input, { ...options, memory: true });
  assert.equal(missing.status, 'ok', JSON.stringify(missing.report.unsupportedGrouped));
  assert.ok(missing.report.warnings.some((w) => /ShopMail/.test(w)));
  bundle.namedCredentials.push(
    { id: '22222222-2222-2222-2222-222222222222', name: 'ShopMail', enabled: true });
  const args = bundleToConvertArgs(bundle);
  const ok = convertApp(args.input, { ...args.options, memory: true });
  assert.equal(ok.status, 'ok', JSON.stringify(ok.report.unsupportedGrouped));
  assert.deepEqual(ok.packages.functions.namedCredentials,
    [{ name: 'ShopMail', usedBy: ['home.Desktop/mail/actionFlows'] }]);
});

test('task 6: index hints, scheduled jobs, translations carried', () => {
  const input = sample();
  input.pages[0].components.push(
    { id: 'grid', type: 'smart_card_grid', label: 'Products', visible: true, parentId: 'root',
      properties: { objectApiName: 'Product', textSource: '=@Product.Name',
        filterFormula: "=@Product.Kind = 'Fruit'", sortField: 'Price' } });
  input.flows = [{
    apiName: 'Nightly', flowType: 'Schedule-Triggered Flow', version: 1, active: true,
    builder: { elements: [
      { id: 1, type: 'Start', config: { object: 'Product', startDate: '2026-12-20',
        startTime: '02:00', timeZone: 'Europe/London', frequency: 'Daily' } },
      { id: 2, type: 'End', config: {} }],
      connectors: [], resources: [], startConfig: {} },
    triggerSubscriptions: [],
  }];
  input.translations = [
    { apiName: 'Welcome', language: 'cy', label: 'Welcome', value: 'Croeso' },
    { apiName: 'Welcome', language: 'en', label: 'Welcome', value: 'Welcome' },
  ];
  const schema = { objects: { Product: { fields: [
    { apiName: 'Name', dataType: 'text' }, { apiName: 'Kind', dataType: 'picklist' },
    { apiName: 'Price', dataType: 'currency' }] } } };
  const r = convertApp(input, { memory: true, version: 1, schema });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const hints = r.packages.data.indexHints;
  assert.ok(hints.some((h) => h.object === 'Product' && h.field === 'Kind'
    && h.uses.includes('filter')));
  assert.ok(hints.some((h) => h.object === 'Product' && h.field === 'Price'
    && h.uses.includes('sort')));
  assert.deepEqual(r.packages.functions.scheduledJobs, [{
    flowApiName: 'Nightly', object: 'Product', startDate: '2026-12-20',
    startTime: '02:00', timeZone: 'Europe/London', frequency: 'Daily',
  }]);
  assert.equal(r.packages.ui.translations[0].language, 'cy');
  assert.equal(r.packages.ui.translations[1].value, 'Welcome');
  // An invalid schedule never runs, and is named.
  input.flows[0].builder.elements[0].config.frequency = 'Hourly';
  const bad = convertApp(input, { memory: true, version: 1, schema });
  assert.equal(bad.status, 'ok');
  assert.deepEqual(bad.packages.functions.scheduledJobs, []);
  assert.ok(bad.report.warnings.some((w) => /^ERROR: scheduled flow Nightly has invalid schedule/.test(w)));
});

test('VB: a line starting with an apostrophe is a whole-line comment, like the runtime', async () => {
  const { parseSubs } = await import('../src/go-converter/formula/vb.mjs');
  // Real Quidtill code module (PublishGO v721 blocked on this line).
  const subs = parseSubs("'   + StockCommon's scBatchId, scBatchNo, scCost\nSub A()\n  ' it's fine\nEnd Sub\n");
  assert.deepEqual([...subs.keys()], ['a']);
});
