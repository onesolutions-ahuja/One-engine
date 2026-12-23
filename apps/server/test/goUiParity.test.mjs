// The GO app must show what the published app shows: same settings in, same UI out.
// ui-parity.json lists what does not match yet; this keeps that list honest.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LEDGER, uiParityGaps, unknownNamesInCode } from '../src/go-codegen/ui-parity.mjs';

const ledger = JSON.parse(readFileSync(LEDGER, 'utf8'));
const flat = (gaps) => new Map(Object.entries(gaps).flatMap(([type, keys]) =>
  Object.entries(keys).map(([key, why]) => [`${type}.${key}`, why])));

test('no component setting lost its match in GO, or was added without one', () => {
  const known = flat(ledger.gaps);
  const fresh = [...flat(uiParityGaps())].filter(([key, why]) => known.get(key) !== why);
  assert.deepEqual(fresh, [], 'GO does not match the published app for these settings: '
    + 'support them in apps/flutter/smart_widgets (see ui-parity.mjs)');
});

test('a fixed setting leaves the gap list', () => {
  const now = flat(uiParityGaps());
  assert.deepEqual([...flat(ledger.gaps).keys()].filter((key) => !now.has(key)), [],
    'these match now: run node apps/server/src/go-codegen/ui-parity.mjs --write');
});

test('platform code reads no component setting the converter has never heard of', async () => {
  const known = new Set(ledger.notSettings);
  const fresh = Object.entries(await unknownNamesInCode()).filter(([key]) => !known.has(key));
  assert.deepEqual(fresh, [], 'new names read from component properties: add a real setting to '
    + 'go-converter/catalog.mjs and the widget, or list a non-setting with --write');
});
