import test from 'node:test';
import assert from 'node:assert/strict';
import { convertFormula } from '../src/go-converter/formula/convert.mjs';
import { convertBindingValue } from '../src/go-converter/formula/bindings.mjs';
import { newStats } from '../src/go-converter/formula/convert.mjs';

test('a "show when" that starts with a page value compares it, never sets it', () => {
  for (const source of ['=@ThisPage.Kind.Value = "Segment"', '@ThisPage.Device.MirrorKey = @ThisPage.Device.Key']) {
    const converted = convertBindingValue('visibleFormula', source, newStats());
    assert.equal(converted.kind, 'expression', source);
    assert.equal(converted.expression.operator, '=');
  }
});

test('the same text in an action sets the value', () => {
  assert.equal(convertFormula('@ThisPage.Kind.Value = "Segment"', { context: 'action', stats: newStats() }).kind, 'action');
});
