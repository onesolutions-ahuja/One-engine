import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  applyFillGradients, fillGradientCss, fillStyle, fillWrite, formatFillGradient,
  gradientKeyOf, isFillPropertyKey, parseFillGradient,
} from '../src/component-libraries/smart/shared/fillGradient.mjs';
import manifest from '../src/component-libraries/smart/shared/savedPropertyManifest.mjs';

test('gradient companion saves beside the flat fill and parses back', () => {
  assert.equal(gradientKeyOf('headerBodyColor'), 'headerBodyColorGradient');
  assert.equal(formatFillGradient({angle: 180, from: '#2B3D55', to: '#101A28'}), '180:#2b3d55:#101a28');
  assert.deepEqual(parseFillGradient('135:#2b3d55:#101a28'), {angle: 135, from: '#2b3d55', to: '#101a28'});
  assert.equal(fillGradientCss('90:#000000:#ffffff'), 'linear-gradient(90deg,#000000,#ffffff)');
  // Anything else is not a gradient: solid pages and bad values stay flat.
  for (const bad of ['', null, undefined, '#2b3d55', '12:#000000:#ffffff', '180:red:#ffffff', '=Formula'])
    assert.equal(parseFillGradient(bad), null, String(bad));
});

test('picker write: gradient keeps first stop as flat fallback, solid/no-fill clears companion', () => {
  assert.deepEqual(fillWrite('#44546a', {angle: 180, from: '#2b3d55', to: '#101a28'}),
    {colour: '#2b3d55', gradient: '180:#2b3d55:#101a28'});
  assert.deepEqual(fillWrite('#44546a', null), {colour: '#44546a', gradient: null});
  assert.deepEqual(fillWrite('transparent', null), {colour: 'transparent', gradient: null});
});

test('every part fill is a fill property; text, border, icon and shadow colours are not', () => {
  for (const key of ['backgroundColor', 'headerBodyColor', 'badgeBodyColor', 'footerBackgroundColor',
    'supportingBackgroundColor', 'rowBackgroundColor', 'summaryBackgroundColor', 'tableBackgroundColor',
    'gridBackgroundColor', 'imageBackgroundColor', 'plotBackgroundColor', 'cardButtonFill',
    'customButton1Fill', 'customButton4Fill', 'numpadKeyFill', 'numpadFocusedFill',
    'qtyIncreaseFill', 'qtyDecreaseFill', 'cartColumn3HeaderFill', 'cartColumn5CellFill',
    'field7BackgroundColor', 'selectedCardColor', 'selectedRowColor', 'selectedTabColor',
    'tabColor', 'accentColor', 'shapeFill', 'cardBackgroundColor',
    'calendarEventColor', 'calendarFreeColor', 'calendarBlockedColor', 'chartColor1', 'chartColor6'])
    assert.equal(isFillPropertyKey(key), true, key);
  for (const key of ['borderColor', 'headerBorderColor', 'badgeBorderColor', 'labelColor',
    'headerTextColor', 'badgeTextColor', 'customButton1TextColor', 'defaultValueColor',
    'iconFillColor', 'imageIconColor', 'multiPageIconColor', 'multiPageSelectedIconColor',
    'calendarShadowColor', 'rowLabelColor', 'selectedTextColor', 'backgroundColorGradient', ''])
    assert.equal(isFillPropertyKey(key), false, key);
});

test('every colour property in the saved manifest is classified', () => {
  const colourKeys = new Set();
  for (const plan of Object.values(manifest))
    for (const [key, [, control]] of Object.entries(plan))
      if (control === 'color') colourKeys.add(key);
  const fills = [...colourKeys].filter(isFillPropertyKey);
  // Header/body/badge/button/key/tab/row/column/field fills across all components.
  assert.ok(fills.length >= 50, 'fill properties: ' + fills.length);
  for (const key of ['headerBodyColor', 'badgeBodyColor', 'customButton1Fill', 'numpadKeyFill'])
    assert.ok(fills.includes(key), key);
});

test('rendering: gradient wins over flat, flat fallback, saved object untouched', () => {
  const saved = {kind: 'smart_cart', headerBodyColor: '#255d9d',
    headerBodyColorGradient: '180:#2b3d55:#101a28', badgeBodyColor: '#007aff',
    label: '=SUM(CartLine.Total)'};
  const drawn = applyFillGradients(saved);
  assert.equal(drawn.headerBodyColor, 'linear-gradient(180deg,#2b3d55,#101a28)');
  assert.equal(drawn.badgeBodyColor, '#007aff');
  assert.equal(drawn.label, '=SUM(CartLine.Total)');
  // Saved properties are never mutated by drawing.
  assert.equal(saved.headerBodyColor, '#255d9d');
  // No gradient keys: same object back, old pages draw exactly as before.
  const flat = {backgroundColor: '#ffffff', headerBodyColor: '#255d9d'};
  assert.equal(applyFillGradients(flat), flat);
  // A gradient companion on a non-fill key is ignored.
  const stray = {labelColor: '#111111', labelColorGradient: '180:#000000:#ffffff'};
  assert.equal(applyFillGradients(stray), stray);
});

test('flat fills keep backgroundColor exactly; gradients paint through background', () => {
  assert.deepEqual(fillStyle('#255d9d'), {backgroundColor: '#255d9d'});
  assert.deepEqual(fillStyle(undefined), {backgroundColor: undefined});
  assert.deepEqual(fillStyle('linear-gradient(180deg,#2b3d55,#101a28)'),
    {background: 'linear-gradient(180deg,#2b3d55,#101a28)'});
});

test('picker offers Solid|Gradient only for fill, ribbon layout unchanged', () => {
  const picker = readFileSync(new URL(
    '../src/core/builders/PageBuilder/RibbonColorPalette.tsx', import.meta.url), 'utf8');
  assert.match(picker, /const canGradient=kind==='fill'&&typeof onGradientChange==='function'/);
  assert.match(picker, /Fill:<\/b>/);
  assert.match(picker, />Solid<\/button>/);
  assert.match(picker, />Gradient<\/button>/);
  assert.match(picker, /Theme colours/);
  assert.match(picker, /Standard colours/);
  assert.match(picker, /More colours…/);
  const ribbon = readFileSync(new URL(
    '../src/core/builders/PageBuilder/SmartRibbon.tsx', import.meta.url), 'utf8');
  assert.match(ribbon, /isFillPropertyKey\(key\)/);
  assert.match(ribbon, /gradient=\{fillGradient\} onGradientChange=\{writeGradient\}/);
});

test('runtime, standalone compiler and Go converter all paint the gradient', () => {
  const runtime = readFileSync(new URL(
    '../src/component-libraries/smart/shared/SmartRuntime.jsx', import.meta.url), 'utf8');
  assert.match(runtime, /applyFillGradients\(smartRenderProperties\(rawProperties\)\)/);
  const standalone = readFileSync(new URL(
    '../../server/src/page-compiler/standalone/components/properties.ts', import.meta.url), 'utf8');
  assert.match(standalone, /key\.endsWith\('Gradient'\)/);
  assert.match(standalone, /fillGradientCss/);
  const go = readFileSync(new URL(
    '../../server/src/go/properties.ts', import.meta.url), 'utf8');
  assert.match(go, /key\.endsWith\('Gradient'\)/);
  assert.match(go, /fillGradientCss/);
});
