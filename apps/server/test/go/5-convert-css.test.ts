import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoInput } from '../../src/go/steps/1-read-file.js';
import { convertCss, cssPath, shadowCss } from '../../src/go/steps/5-convert-css.js';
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
  button.properties.labelAlignment = 'center';
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*text-align:center/);
  button.properties.labelAlignment = '';
  button.properties.align = 'end';
  assert.match(convertCss(copy).css, /\.c-login-Key1 \{[^}]*text-align:right/);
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

test('step 5: the stylesheet file of a page is named after it', () => {
  assert.equal(cssPath('login', 'Custom'), 'src/styles/login.css');
  assert.equal(cssPath('login', 'Desktop'), 'src/styles/login-Desktop.css');
});
