// ui-parity.mjs NO_EFFECT says "the published component never draws this
// setting". This test proves it on the real web component: rendered with the
// setting changed, the output must not change. A control list of settings that
// do draw keeps the check itself honest.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { NO_EFFECT, platformSettings } from '../src/go-codegen/ui-parity.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(`${ROOT}apps/web/package.json`);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { buildBundledComponent } = await import('../../../scripts/component-catalog.mjs');

const object = { apiName: 'Item', fields: [
  { apiName: 'Name', dataType: 'TEXT' }, { apiName: 'Price', dataType: 'NUMBER' },
  { apiName: 'Quantity', dataType: 'NUMBER' }, { apiName: 'Photo', dataType: 'TEXT' }] };
const records = [
  { Id: 'r1', Name: 'Milk', Price: 2, Quantity: 3, Photo: 'https://example.com/a.png' },
  { Id: 'r2', Name: 'Bread', Price: 1, Quantity: 1, Photo: 'https://example.com/b.png' }];
const base = {
  objects: [object], objectApiName: 'Item', records, record: records[0], onAction() {},
  actionFlows: Object.fromEntries(['click', 'change', 'customButton1', 'customButton2', 'customButton3',
    'customButton4', 'qtyIncrease', 'qtyDecrease', 'qtyIcon'].map((event) => [event, 'flow'])),
  textSource: '@Item.Name', imageSource: '@Item.Photo', imageSourceMode: 'field', badgeText: '"New"',
  cardDescription: '"Desc"', cardValue: '"9.99"', cardButtonText: '"Buy"',
  customButton1Label: 'One', customButton2Label: 'Two', customButton1Visible: true, customButton2Visible: true,
  column2Source: '@Item.Price', column3Source: '@Item.Quantity', rowSupportingSource: '"sup"',
  cartSupportingSource: '"top"', subtotalValue: '1', totalValue: '2',
};
const scenes = [base,
  { ...base, textSource: undefined, label: 'Label', objectApiName: undefined },
  { ...base, value: 'r1', selectionMode: 'single' },
  { ...base, backgroundColor: '#fff', borderColor: '#000', items: ['a', 'b'], options: ['a', 'b'], tabs: ['T1', 'T2'] }];
const candidates = (key) => /Color$|Fill$/.test(key) ? ['#123456']
  : /Bold$|Visible$|WrapText$|^wrapText$|Upload$|mandatory|maskInput|Custom$/.test(key) ? [true, false]
    : /Alignment$/.test(key) ? ['left', 'center', 'right']
      : /Shadow$/.test(key) ? ['small', 'large']
        : /Shape$|shapeId/.test(key) ? ['shape:oval', 'shape:rectangle', 'shape:star']
          : /Size$|Width$|Height$|Radius$|^gap$|inputRows|PerRow/.test(key) ? [5, 37, 211]
            : key === 'selectionMode' ? ['single', 'none', 'multiple']
              : key === 'imageSource' ? ['https://example.com/z.png', '']
                : key === 'itemDisabledWhen' ? ['=TRUE', '@Item.Price>1'] : ['"zz"', 'zz', 'home', 'field'];

async function component(type) {
  const path = `${ROOT}apps/web/src/component-libraries/${type}/component.json`;
  if (!existsSync(path)) return null;
  const built = await buildBundledComponent(JSON.parse(readFileSync(path, 'utf8')));
  const sandbox = { React, module: { exports: {} }, Date, Intl, URL, crypto: globalThis.crypto,
    console, setTimeout, clearTimeout };
  vm.runInNewContext(built.compiledJs, sandbox);
  return (props) => renderToStaticMarkup(React.createElement(sandbox.module.exports.default, props))
    // The generated ids differ on every run.
    .replace(/ (?:id|aria-controls|data-numpad-id)="[^"]*"/g, '');
}
const changes = (render, key) => scenes.some((scene) => {
  const before = render(scene);
  return candidates(key).some((value) => render({ ...scene, [key]: value }) !== before);
});

test('settings listed as "changes nothing" change nothing in the published component', async () => {
  const wrong = [];
  for (const [type, saved] of Object.entries(platformSettings())) {
    const keys = [...NO_EFFECT['*'], ...(NO_EFFECT[type] ?? [])].filter((key) => saved.has(key));
    const render = keys.length ? await component(type) : null;
    if (!render) continue;
    for (const key of keys) if (changes(render, key)) wrong.push(`${type}.${key}`);
  }
  assert.deepEqual(wrong, [], 'the published component draws these: draw them in the Flutter widget');
});

test('the check sees settings that do draw', async () => {
  for (const [type, key] of [['smart_card_grid', 'footerBackgroundColor'], ['smart_image', 'imageShadow'],
    ['smart_table', 'rowWidth'], ['smart_navigation', 'textSize'], ['smart_label', 'labelColor'],
    ['smart_cart', 'headerBoxWidth'], ['smart_search', 'textSize'], ['smart_container', 'borderColor']])
    assert.ok(changes(await component(type), key), `${type}.${key}`);
});
