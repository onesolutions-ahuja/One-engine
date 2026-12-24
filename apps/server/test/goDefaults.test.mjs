import test from 'node:test';
import assert from 'node:assert/strict';
import { componentDefaults } from '../src/go-converter/defaults.mjs';

test('a saved value that only repeats the default counts as unset, as in the published app', () => {
  const repeated = componentDefaults('smart_cart', { rowTextSize: 16, cartColumn1TextSize: 16 }, undefined);
  assert.equal(repeated.values.cartColumn1TextSize, '', 'the title keeps its own small size');
  const own = componentDefaults('smart_cart', { rowTextSize: 16, cartColumn1TextSize: 20 }, undefined);
  assert.ok(!own.keys.includes('cartColumn1TextSize'), 'a size of its own stays');
});
