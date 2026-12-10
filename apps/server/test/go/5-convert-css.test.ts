import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoInput } from '../../src/go/steps/1-read-file.js';
import { convertCss, cssPath, shadowCss } from '../../src/go/steps/5-convert-css.js';
import { baseCss } from '../../src/go/templates.js';
import type { GoIssue } from '../../src/go/types.js';
import { sampleInput } from './fixtures.js';

test('step 5: position, colours, sizes, radius and shadow become CSS', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const issues: GoIssue[] = [];
  const css = convertCss(page, issues);
  const rule = css.css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /left:10px/);
  assert.match(rule, /top:100px/);
  assert.match(rule, /width:80px/);
  assert.match(rule, /height:80px/);
  assert.match(rule, /background:#1E293B/);
  assert.match(rule, /border-radius:40px/);
  assert.equal(issues.length, 0);
});

test('step 5: every component gets its own class, even with the same name', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  copy.components[2]!.properties.navigatorName = 'ShopName';
  const css = convertCss(copy);
  const classes = [...css.classes.values()];
  assert.equal(new Set(classes).size, classes.length);
  assert.ok(classes.includes('c-login-ShopName'));
  assert.ok(classes.includes('c-login-ShopName-2'));
});

test('step 5: shadows of the design become valid CSS, and "none" disappears', () => {
  assert.equal(shadowCss('none'), '');
  assert.equal(shadowCss(undefined), '');
  assert.match(shadowCss('soft')!, /px/);
  assert.equal(shadowCss('0 2px 8px rgba(0,0,0,.2)'), '0 2px 8px rgba(0,0,0,.2)');
});

test('step 5: the shadow tokens are the Page Builder\'s tokens', () => {
  assert.equal(shadowCss('small'), '0 1px 3px rgba(15, 23, 42, .12)');
  assert.equal(shadowCss('medium'), '0 4px 12px rgba(15, 23, 42, .14)');
  assert.equal(shadowCss('large'), '0 10px 24px rgba(15, 23, 42, .17)');
});

test('step 5: a button label sits where the design says, not always in the centre', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const button = copy.components.find(component => component.library === 'smart_button')!;
  button.properties.labelAlignment = '';
  button.properties.align = 'start';
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*text-align:left/);
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*justify-content:flex-start/);
  button.properties.labelAlignment = 'center';
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*text-align:center/);
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*justify-content:center/);
  button.properties.labelAlignment = '';
  button.properties.align = 'end';
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*text-align:right/);
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*justify-content:flex-end/);
});

test('step 5: a toggle keeps the radius of the design, and its circle is not the box', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const toggle = copy.components.find(component => component.library === 'smart_button')!;
  toggle.library = 'smart_toggle';
  toggle.type = 'Custom:smart_toggle';
  toggle.properties.radius = 12;
  toggle.properties.shapeId = 'shape:circle';
  const rule = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /border-radius:12px/);
  assert.match(rule, /--go-toggle-radius:12px/);
  assert.ok(!rule.includes('border-radius:50%'), 'the toggle box is not cut into a circle');
});

test('step 5: an oval toggle keeps the radius of the design too', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const toggle = copy.components.find(component => component.library === 'smart_button')!;
  toggle.library = 'smart_toggle';
  toggle.type = 'Custom:smart_toggle';
  toggle.properties.radius = 12;
  toggle.properties.shapeId = 'shape:oval';
  const rule = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /border-radius:12px/);
  assert.match(rule, /--go-toggle-radius:12px/);
  assert.ok(!rule.includes('border-radius:50%'), 'the toggle box is not cut into an oval');
});

test('step 5: the saved padding is written, so it wins over the base button padding', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const button = copy.components.find(component => component.library === 'smart_button')!;
  button.properties.padding = 16;
  const rule = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /padding:16px/);
});

test('step 5: the saved glass blur becomes a backdrop filter', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const button = copy.components.find(component => component.library === 'smart_button')!;
  button.properties.glassBlur = 8;
  const rule = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /backdrop-filter:blur\(8px\)/);
});

test('step 5: a saved border width is honoured, and 0 takes the border away', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const button = copy.components.find(component => component.library === 'smart_button')!;
  button.properties.borderColor = '#E5E5EA';
  button.properties.borderWidth = 2;
  const wide = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(wide, /border:2px solid #E5E5EA/);
  button.properties.borderWidth = 0;
  const none = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.ok(!/^  border:/m.test(none), 'a 0 border width draws no border');
});

test('step 5: a row of tabs reads its font size from the design', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const tabs = copy.components.find(component => component.library === 'smart_button')!;
  tabs.library = 'smart_tabs';
  tabs.type = 'Custom:smart_tabs';
  tabs.properties.textSize = 15;
  const rule = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /--go-tab-size:15px/);
});

test('step 5: a dock writes its own tile radius, not the numpad key radius', () => {
  const page = readGoInput(sampleInput).pages[0]!;
  const copy = structuredClone(page);
  const dock = copy.components.find(component => component.library === 'smart_button')!;
  dock.library = 'smart_dock';
  dock.type = 'Custom:smart_dock';
  dock.properties.radius = 22;
  const rule = convertCss(copy).css.split('\n\n').find(block => block.startsWith('.c-login-Key1'))!;
  assert.match(rule, /--go-dock-radius:22px/);
  // The base stylesheet must read the dock's own radius for a tile, not the numpad
  // key radius, and the toggle track must read the design radius in both its rules.
  const base = baseCss();
  assert.match(base, /\.go-dock-item \{[^}]*border-radius: var\(--go-dock-radius/);
  assert.ok(!/\.go-dock-item \{[^}]*--go-key-radius/.test(base), 'a dock tile is not a numpad key');
  assert.ok(!/\.go-toggle-track \{[^}]*border-radius: 999px/.test(base), 'no fixed pill radius wins over the design radius');
});

test('step 5: the stylesheet file of a page is named after it', () => {
  assert.equal(cssPath('login', 'Custom'), 'src/styles/login.css');
  assert.equal(cssPath('login', 'Desktop'), 'src/styles/login-Desktop.css');
});
