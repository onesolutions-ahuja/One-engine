// Names of page parts and what a pick clears, as in the published app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertApp } from '../src/go-converter/converter.mjs';
import { componentInstanceNames, componentStateName } from '../src/go-converter/component-names.mjs';

const convert = (layoutMode, components) => convertApp({
  tenant: { id: 't1' }, app: { id: 'a1', apiName: 'shop', label: 'Shop' },
  'front.Desktop': { apiName: 'front', variant: 'Desktop', label: 'Front', pageType: 'App Page',
    layoutMode, canvasWidth: 400, canvasHeight: 300, components },
}, { memory: true, version: 1 });

test('unnamed parts are numbered by type after the names in use', () => {
  const names = componentInstanceNames([
    { id: '1', type: 'smart_button', properties: {} },
    { id: '2', type: 'smart_button', properties: { navigatorName: 'smartbutton4' } },
    { id: '3', type: 'Custom:smart_button', properties: { navigatorName: 'Pay Now' } },
  ]);
  assert.deepEqual([...names.values()].sort(), ['Pay Now', 'smartbutton4', 'smartbutton5']);
  assert.equal(componentStateName('Pay Now'), 'Pay_Now');
});

test('a list filtered by a pick is cleared with it, and so is what follows', () => {
  const { packages } = convert('free-canvas', [
    { id: 'a', type: 'smart_tabs', properties: { navigatorName: 'Cats' } },
    { id: 'b', type: 'smart_card_grid', properties: { navigatorName: 'Items',
      filterFormula: '=@Product.Category=@ThisPage.Cats.Selected.Id' } },
    { id: 'c', type: 'smart_card_grid', properties: { navigatorName: 'Options',
      filterFormula: '=@Option.Product=@ThisPage.Items.Selected.Id' } },
    { id: 'd', type: 'smart_label', properties: { navigatorName: 'Note',
      textSource: '=@ThisPage.Cats.Selected.Name' } },
  ]);
  assert.deepEqual(packages.ui.pages[0].clears, {
    'part:cats': ['part:items', 'part:options'], 'part:items': ['part:options'],
  });
});

test('a template page is named in the warnings and never blocks', () => {
  const parts = [{ id: 'd', type: 'smart_label', properties: { text: 'Hi' } }];
  const template = convert('template', parts).report;
  assert.ok(template.warnings.some((text) => /front.*template page/.test(text)));
  assert.notEqual(template.status, 'blocked');
  assert.ok(!convert('free-canvas', parts).report.warnings.some((text) => /template page/.test(text)));
});

test('a box that sets nothing itself takes the look of the box round it', () => {
  const box = (id, layoutParentId, properties = {}, type = 'smart_container') =>
    ({ id, type, position: { x: 0, y: 0, width: 100, height: 100 }, properties: { layoutParentId, layoutContainer: true, ...properties } });
  const { packages } = convert('free-canvas', [
    box('tabs', undefined, { radius: 0, borderWidth: 2, borderColor: '#112233', backgroundColor: '#eeeeee' }, 'smart_multipage'),
    box('page', 'tabs'),
    box('inner', 'page', { radius: 9, borderColor: '#445566' }),
    box('alone'),
    box('colour', undefined, { borderColor: '#778899' }),
    box('plain', 'colour'),
  ]);
  const found = {};
  const walk = (list) => list.forEach((node) => { found[node.id] = node.properties; walk(node.children); });
  walk(packages.ui.pages[0].components);
  const look = (id) => ['radius', 'borderWidth', 'borderColor', 'backgroundColor'].map((key) => found[id][key]);
  assert.deepEqual(look('page'), [0, 2, '#112233', '#eeeeee']);
  assert.deepEqual(look('inner'), [9, 2, '#445566', '#eeeeee']);
  assert.equal(found.alone.borderWidth, undefined);
  assert.notEqual(found.plain.borderColor, '#778899', 'a colour alone draws no line');
});

test('a MultiPage always draws: the published one has no Show when', () => {
  const { packages } = convert('free-canvas', [
    { id: 'mp', type: 'smart_multipage', position: { x: 0, y: 0, width: 100, height: 100 }, properties: { visibleFormula: '=FALSE' } },
    { id: 'text', type: 'smart_label', position: { x: 0, y: 0, width: 10, height: 10 }, properties: { visibleFormula: '=FALSE' } },
  ]);
  const [mp, text] = ['mp', 'text'].map((id) => packages.ui.pages[0].components.find((node) => node.id === id));
  assert.equal(mp.properties.visibleFormula, undefined);
  assert.ok(text.properties.visibleFormula);
});
