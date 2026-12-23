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
