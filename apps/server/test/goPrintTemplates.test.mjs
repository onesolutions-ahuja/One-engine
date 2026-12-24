// Print templates in GO publish: known only by their saved type, turned into
// print output only, and every PRINT()/CREATEPDF() must name one of the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertApp } from '../src/go-converter/converter.mjs';
import { generate } from '../src/go-codegen/index.mjs';
import { readBundle } from '../src/go-converter/sql-input/reader.mjs';
import * as Q from '../src/go-converter/sql-input/queries.mjs';

const button = (formula) => ({
  id: 'b', type: 'smart_button', label: 'Go', properties: {
    buttonText: 'Go', actionFlows: { onClick: { actionType: 'Formula', formula } },
  },
});
const page = (apiName, pageType, components = []) => ({
  [`${apiName}.Desktop`]: { apiName, variant: 'Desktop', label: apiName, pageType,
    layoutMode: 'free-canvas', canvasWidth: 400, canvasHeight: 300, components },
});
const convert = (formula, extra = {}, app = {}) => convertApp({
  tenant: { id: 't1' },
  // The template comes first on purpose: its place must not matter.
  app: { id: 'a1', apiName: 'shop', label: 'Shop', ...app },
  ...page('a_paper', 'Print Template', [{ id: 't', type: 'smart_label', properties: { text: 'Total' } }]),
  ...page('front', 'App Page', formula ? [button(formula)] : []), ...extra,
}, { memory: true, version: 1 });
const links = (result) => [...result.report.linkErrors, ...result.report.unsupported.filter((u) => u.kind === 'page-link')]
  .map((u) => u.reason);

test('a print template becomes paper, but never a screen, route or first page', () => {
  const result = convert('PRINT(a_paper, "1")');
  assert.deepEqual(links(result), []);
  assert.equal(result.packages.ui.homePageApiName, 'front');
  assert.equal(result.packages.ui.pages.find((p) => p.apiName === 'a_paper').pageType, 'Print Template');
  const files = generate(result.packages);
  const text = [...(files.files ?? files).entries()].filter(([name]) => name.startsWith('web/'))
    .map(([name, body]) => name + body).join('\n');
  assert.match(text, /'front': \(context\)/);
  assert.doesNotMatch(text, /'a_paper': \(context\)|'a_paper': GeneratedScreen|a_paper_desktop_page/);
  // Only PRINT and CREATEPDF reach it.
  assert.match(text, /_papers =[^;]*'a_paper': \(BuildContext context, SmartScreenRequest request\)/);
  assert.match(text, /SmartPaperCanvas\(\s*canvasWidth: 400,\s*canvasHeight: 300,/);
  assert.match(text, /src="go_device.js"/);
});

test('only the layouts a page is made for are kept', () => {
  const layout = (variant, devices, id) => ({ apiName: 'front', variant, label: 'front', pageType: 'App Page', devices,
    layoutMode: 'free-canvas', canvasWidth: 400, canvasHeight: 300,
    components: id ? [{ id, type: 'smart_label', properties: { text: 'x' } }] : [] });
  const variants = (devices) => convertApp({ tenant: { id: 't1' }, app: { id: 'a1', apiName: 'shop', label: 'Shop' },
    'front.Desktop': layout('Desktop', devices), 'front.Mobile': layout('Mobile', devices),
    'front.Custom': layout('Custom', devices, 'l') }, { memory: true, version: 1 }).packages.ui.pages.map((p) => p.variant);
  // The empty Desktop layout of a Custom page is never shown.
  assert.deepEqual(variants(['Custom']), ['Custom']);
  assert.deepEqual(variants(['Desktop', 'Phone']), ['Desktop', 'Mobile']);
  // Nothing fits: better the saved layouts than no page.
  assert.deepEqual(variants(['Tablet']), ['Desktop', 'Mobile', 'Custom']);
  assert.deepEqual(variants(undefined), ['Desktop', 'Mobile', 'Custom']);
});

test('a name alone does not make a print template', () => {
  const result = convert('PRINT(invoice_print, "1")', page('invoice_print', 'App Page'));
  assert.equal(links(result).length, 1);
  assert.match(links(result)[0], /PRINT names page "invoice_print", which is not a print template/);
});

test('a missing print page is a clear error, also inside IF', () => {
  for (const [formula, word] of [['PRINT(gone, "1")', 'PRINT'],
    ['IF(TRUE,CREATEPDF(gone, "1", AS(pdf)))', 'CREATEPDF']]) {
    const result = convert(formula);
    // The rest of the app is published; the report says what is wrong first.
    assert.notEqual(result.report.status, 'blocked');
    assert.match(result.report.warnings[0], /^ERROR: page "front/);
    assert.match(links(result)[0], new RegExp(`page "front.*${word} names page "gone", which this app does not have`));
  }
});

test('a print template cannot be opened as a screen or be the start page', () => {
  assert.match(links(convert('SCREEN(a_paper, popup)'))[0], /SCREEN opens "a_paper", a print template/);
  assert.match(links(convert('', {}, { homePages: { desktop: 'a_paper' } }))[0], /start page "a_paper" is a print template/);
});

// The database, answered by hand: one app version that lists only `front`
// and `loose` (a page without a saved type), and templates it leaves out.
const saved = {
  front: { type: 'App Page' }, loose: { type: null },
  mine: { type: 'Print Template', in_app: true, shared: false },
  shared_used: { type: 'Print Template', in_app: false, shared: true },
  shared_unused: { type: 'Print Template', in_app: false, shared: true },
  other_app: { type: 'Print Template', in_app: false, shared: false },
};
const client = {
  async query(sql, params = []) {
    const names = Object.keys(saved);
    const layouts = (row) => params[1].flatMap((id, i) => row(id, params[2][i], params[3][i]));
    const answers = new Map([
      [Q.TENANT_QUERY, () => [{ id: params[0], slug: 't', name: 'T' }]],
      [Q.APP_QUERY, () => [{ app_id: 'a1', api_name: 'shop', label: 'Shop' }]],
      [Q.APP_VERSION_QUERY, () => [{ version: 3, published: true, error_count: 0 }]],
      [Q.APP_VERSION_PAGES_QUERY, () => ['front', 'loose'].map((page_api) =>
        ({ page_api, layout_variant: 'Desktop', page_version: 1 }))],
      [Q.PAGE_DEFINITIONS_QUERY, () => names.filter((n) => params[1].includes(n))
        .map((n) => ({ id: n, api_name: n, title: n, enabled: true, page_type: saved[n].type, status: 'Active' }))],
      [Q.PRINT_TEMPLATES_QUERY, () => names.filter((n) => saved[n].type === 'Print Template')
        .map((n) => ({ api_name: n, status: 'Active', in_app: saved[n].in_app, shared: saved[n].shared }))],
      [Q.LAYOUT_HEADS_QUERY, () => params[1].map((page_id) => ({ page_id, variant: 'Desktop', published_version: 1 }))],
      [Q.LAYOUT_VERSIONS_QUERY, () => layouts((page_id, variant, version) => [{ page_id, variant, version }])],
      [Q.LAYOUT_NODES_QUERY, () => []],
      [Q.LAYOUT_PROPERTIES_QUERY, () => layouts((page_id, variant, version) => (page_id === 'front'
        ? [{ page_id, variant, version, component_key: 'b', value_text: 'PRINT(shared_used, "1")' }] : []))],
    ]);
    return { rows: answers.get(sql)?.() ?? [] };
  },
};

test('the database reader adds the print templates the version list leaves out', async () => {
  const bundle = await readBundle(client, { tenantId: 't1', appApi: 'shop' });
  const types = Object.fromEntries(Object.values(bundle.pages).map((p) => [p.apiName, p.pageType]));
  assert.deepEqual(types, {
    front: 'App Page', mine: 'Print Template', shared_used: 'Print Template' });
  assert.ok(bundle.source.warnings.includes('page loose has no page type saved; left out'));
});

test('a layout the app version names but the database lost is the published one', async () => {
  const lost = { async query(sql, params) {
    const { rows } = await client.query(sql, params);
    if (sql === Q.LAYOUT_HEADS_QUERY) return { rows: rows.map((row) => ({ ...row, published_version: 7 })) };
    if (sql === Q.LAYOUT_VERSIONS_QUERY) return { rows: rows.filter((row) => row.version === 7) };
    return { rows };
  } };
  const bundle = await readBundle(lost, { tenantId: 't1', appApi: 'shop' });
  assert.equal(bundle.pages['front.Desktop'].version, 7);
  assert.ok(bundle.source.warnings.some((w) => /front\.Desktop: layout version 1 .* published layout 7 is used/.test(w)));
  assert.ok(!bundle.source.warnings.some((w) => /ships empty/.test(w)));
});
