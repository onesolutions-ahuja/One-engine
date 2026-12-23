// Publish GO, any app: whatever is broken inside the app, the app is
// published and the broken part is named (owner, 2026-12-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertApp } from '../src/go-converter/converter.mjs';
import { generate } from '../src/go-codegen/index.mjs';

const schema = { objects: { Product: ['Id', 'Name', 'Price'] } };
const flow = (formula) => ({ actionType: 'Formula', formula });
const convert = (components, extra = {}) => convertApp({
  tenant: { id: 't1' }, app: { id: 'a1', apiName: 'shop', label: 'Shop' }, ...extra,
  'front.Desktop': { apiName: 'front', variant: 'Desktop', label: 'Front', pageType: 'App Page',
    layoutMode: 'free-canvas', canvasWidth: 800, canvasHeight: 600, components },
}, { memory: true, version: 1, schema });
const publish = (components, extra) => {
  const result = convert(components, extra);
  assert.equal(result.status, 'ok', JSON.stringify(result.report.unsupportedGrouped));
  const broken = [];
  const options = { onBroken: (reason) => broken.push(reason) };
  let files;
  try { files = generate(result.packages, options); } catch (error) {
    broken.push(error.message);
    files = generate(result.packages, { ...options, go: false });
  }
  const errors = [...result.report.warnings.filter((w) => w.startsWith('ERROR: ')), ...broken];
  return { packages: result.packages, files, errors, queries: JSON.stringify([result.packages.data.queries, result.packages.data.queryBindings]) };
};
const item = (type, properties, id = 'x') => ({ id, type, label: `The ${id}`, visible: true, properties });

const BROKEN = {
  'an unknown action': item('smart_button', { actionFlows: { click: flow('Nothing()') } }),
  'an action on a missing object': item('smart_button', { actionFlows: { click: flow('CREATERECORD(Gone, Name, "a")') } }),
  'an action on a missing field': item('smart_button', { actionFlows: { click: flow('CREATERECORD(Product, Gone, "a")') } }),
  'an action that is not a formula': item('smart_button', { actionFlows: { click: { actionType: 'Something' } } }),
  'a text with a missing field': item('smart_label', { text: '=TEXT(@Product.Gone)' }),
  'a total of a missing object': item('smart_label', { text: '=SUMIFS(Gone, Total)' }),
  'a text with an unknown function': item('smart_label', { text: '=NOSUCH(1)' }),
  'a list of a missing object': item('smart_card_grid', { objectApiName: 'Gone', titleField: 'Name' }),
  'a list with a missing column': item('smart_card_grid', { objectApiName: 'Product', titleField: 'Gone' }),
  'a list sorted by a missing field': item('smart_card_grid', { objectApiName: 'Product', titleField: 'Name', tableSort: 'Gone desc' }),
  'a list with a broken filter': item('smart_card_grid', { objectApiName: 'Product', titleField: 'Name', filterFormula: '=NOSUCH(1)' }),
  'a list filtered by a missing field': item('smart_card_grid', { objectApiName: 'Product', titleField: 'Name', filterFormula: '=@Product.Gone = "a"' }),
  'an unknown component': item('Custom:magic', {}),
};

for (const [what, component] of Object.entries(BROKEN)) {
  test(`${what} is named and the app is published`, () => {
    const good = item('smart_button', { actionFlows: { click: flow('CREATERECORD(Product, Name, "a")') } }, 'good');
    const { errors, packages, files } = publish([component, good]);
    assert.ok(errors.length, 'the report names it');
    assert.ok(files.size > 10);
    assert.equal(packages.functions.bindings['front.Desktop/good/actionFlows'].events.click.steps[0].name, 'CREATERECORD',
      'the rest of the page still works');
  });
}

test('a list whose rows cannot be chosen safely stays empty', () => {
  for (const what of ['a list with a broken filter', 'a list filtered by a missing field', 'a list of a missing object']) {
    const { queries, packages } = publish([BROKEN[what]]);
    assert.equal(queries.includes('front.Desktop/x'), false, what);
    assert.equal(packages.ui.pages[0].components[0].properties.objectApiName, undefined, what);
  }
  const { packages } = publish([BROKEN['a list with a missing column']]);
  assert.equal(packages.data.queries.length, 1, 'only that column is empty');
});

test('only the broken action of a component stops; its other actions work', () => {
  const { packages } = publish([item('smart_button', { actionFlows: {
    click: flow('CREATERECORD(Gone, Name, "a")'), change: flow('CREATERECORD(Product, Name, "a")') } })]);
  const { events } = packages.functions.bindings['front.Desktop/x/actionFlows'];
  assert.match(events.click.steps[0].message.value, /^This action cannot run: unknown object Gone/);
  assert.equal(events.change.steps[0].name, 'CREATERECORD');
});

test('all of it together, with broken flows, is still published', () => {
  const { errors } = publish(Object.values(BROKEN).map((c, i) => ({ ...c, id: `x${i}` })), {
    flows: [{ apiName: 'Broken', builder: { elements: [{ id: 1, type: 'Teleport', config: {} }], connectors: [] } }, {}],
  });
  assert.ok(errors.length >= Object.keys(BROKEN).length, errors.join('\n'));
});
