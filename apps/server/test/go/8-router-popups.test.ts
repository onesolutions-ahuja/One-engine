import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoInput } from '../../src/go/steps/1-read-file.js';
import { appShellSource, popupRadius, routerSource } from '../../src/go/steps/8-router-popups.js';
import { sampleInput } from './fixtures.js';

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
