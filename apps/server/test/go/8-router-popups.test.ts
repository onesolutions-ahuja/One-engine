import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoInput } from '../../src/go/steps/1-read-file.js';
import { appShellSource, entryPage, popupRadius, routerSource } from '../../src/go/steps/8-router-popups.js';
import type { GoPage } from '../../src/go/types.js';
import { sampleInput } from './fixtures.js';

const page = (pageApi: string, pageType: string, componentCount: number): GoPage => ({
  key: pageApi + '.Custom', pageApi, layout: 'Custom', label: pageApi, pageType, devices: ['Custom'],
  canvasWidth: 1920, canvasHeight: 1080, canvasFillColor: '#ffffff', layoutMode: 'free-canvas',
  customTargetEnabled: false, customTargetMinWidth: 320, customTargetMaxWidth: 10000,
  components: Array.from({ length: componentCount }, (_, index) => ({
    id: 'c' + index, type: 'Custom:smart_text', library: 'smart_text', label: 'T' + index, visible: true,
    position: { x: 0, y: 0, width: 10, height: 10 }, properties: { navigatorName: 'T' + index }, actionFlows: {}
  }))
});

test('step 8: the app opens on the first page that has components, never an empty one', () => {
  // SmartTill's pages arrive in name order: kds first, with no components at all.
  const pages = [page('kds', 'App Page', 0), page('smart_till_billing_mp', 'App Page', 3)];
  assert.equal(entryPage(pages), 'smart_till_billing_mp');
  assert.match(routerSource(pages), /export const ENTRY = "smart_till_billing_mp"/);
});

test('step 8: a page with no components is still the entry when nothing else exists', () => {
  assert.equal(entryPage([page('kds', 'App Page', 0)]), 'kds');
  assert.equal(entryPage([]), 'home');
});

test('step 8: a popup without a full-canvas card keeps the plain 12px radius', () => {
  const input = readGoInput(sampleInput);
  const confirm = input.pages.find(page => page.pageApi === 'confirm')!;
  assert.equal(popupRadius(confirm), 12);
});

test('step 8: a popup takes the radius of its full-canvas background card', () => {
  const input = readGoInput(sampleInput);
  const confirm = structuredClone(input.pages.find(page => page.pageApi === 'confirm')!);
  confirm.components.push({
    id: 'bg', type: 'Custom:smart_container', library: 'smart_container', label: 'Bg', visible: true,
    position: { x: 0, y: 0, width: 560, height: 340 },
    properties: { navigatorName: 'Bg', radius: 28 },
    actionFlows: {}
  });
  assert.equal(popupRadius(confirm), 28);
  const source = routerSource(input.pages);
  assert.match(source, /"confirm": \{ width: 560, height: 340, fill: "#ffffff", radius: 12 \}/);
});

test('step 8: the app shell adds no close button to a popup', () => {
  const shell = appShellSource();
  assert.ok(!shell.includes('go-popup-close'), 'the design draws its own close buttons, or the dim closes the popup');
  assert.match(shell, /borderRadius: popupSize\.radius/);
});
