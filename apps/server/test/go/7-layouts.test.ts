import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoInput } from '../../src/go/steps/1-read-file.js';
import { layoutSource, pickLayout, planLayouts } from '../../src/go/steps/7-layouts.js';
import { sampleInput } from './fixtures.js';

test('step 7: the width rule picks Mobile, Tablet, Custom and Desktop as before', () => {
  const available = ['Custom', 'Tablet', 'Desktop', 'Mobile'] as const;
  assert.equal(pickLayout(available, 500), 'Mobile');
  assert.equal(pickLayout(available, 900), 'Tablet');
  assert.equal(pickLayout(available, 1920), 'Custom');
  assert.equal(pickLayout(['Tablet', 'Desktop', 'Mobile'], 1920), 'Desktop');
  assert.equal(pickLayout(['Custom'], 900), 'Custom');
});

test('step 7: a layout with no components is never picked while another has some', () => {
  // The SmartTill pages: components only in Custom, Tablet empty, so below 1200px
  // the width rule alone picked Tablet and the app rendered blank.
  const available = ['Custom', 'Tablet'] as const;
  const counts = { Custom: 344, Tablet: 0 };
  assert.equal(pickLayout(available, 944, 320, 10000, counts), 'Custom');
  assert.equal(pickLayout(available, 704, 320, 10000, counts), 'Custom');
  assert.equal(pickLayout(available, 1920, 320, 10000, counts), 'Custom');
});

test('step 7: the fallback prefers Custom, then Desktop, then the fullest layout', () => {
  const available = ['Custom', 'Desktop', 'Tablet', 'Mobile'] as const;
  assert.equal(pickLayout(available, 900, 320, 10000, { Custom: 0, Desktop: 90, Tablet: 0, Mobile: 5 }), 'Desktop');
  assert.equal(pickLayout(available, 900, 320, 10000, { Custom: 0, Desktop: 0, Tablet: 0, Mobile: 5 }), 'Mobile');
  assert.equal(pickLayout(available, 900, 320, 10000, { Custom: 0, Desktop: 0, Tablet: 0, Mobile: 0 }), 'Tablet');
});

test('step 7: the plan records the component count and says when a layout falls back', () => {
  const input = readGoInput(sampleInput);
  const login = input.pages[0]!;
  input.pages.push({ ...login, key: 'login.Tablet', layout: 'Tablet', components: [] });
  const plan = planLayouts(input);
  const entries = plan.pages.get('login')!;
  assert.equal(entries.find(entry => entry.layout === 'Custom')!.components, 4);
  assert.equal(entries.find(entry => entry.layout === 'Tablet')!.components, 0);
  assert.ok(plan.issues.some(issue => issue.code === 'layout.empty-fallback'));
});

test('step 7: the generated picker has the same fallback', () => {
  const source = layoutSource();
  assert.match(source, /counts\?/);
  assert.match(source, /withComponents/);
  assert.match(source, /useLayout\(available: readonly string\[\], customMin = 320, customMax = 10000, counts\?/);
});
