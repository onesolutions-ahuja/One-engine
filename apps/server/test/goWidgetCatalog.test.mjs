// The settings list the Dart writer uses is exactly what each GO widget's
// constructor accepts, name and type: one wrong entry and no app that saved
// it can be built.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMPONENT_WIDGETS } from '../src/go-codegen/index.mjs';

const DIR = new URL('../../flutter/smart_widgets/lib/src/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('../src/go-codegen/widget-catalog.json', import.meta.url), 'utf8'));

/** What the widget's own constructor passes on, with the type of each. */
function accepted(type, widget) {
  const own = readFileSync(new URL(`${type}.dart`, DIR), 'utf8');
  const props = readFileSync(new URL(`${type}.props.g.dart`, DIR), 'utf8');
  const start = own.search(new RegExp(`const ${widget}\\(\\{`));
  const constructor = own.slice(start, own.indexOf('});', start));
  const body = own.slice(start, own.indexOf('\n}\n', start));
  const types = Object.fromEntries([...`${props}\n${body}`.matchAll(/^ {2}final (.+?) (\w+);$/gm)].map((m) => [m[2], m[1]]));
  return Object.fromEntries([...constructor.matchAll(/\b(?:super|this)\.(\w+)/g)].map((m) => m[1])
    .filter((name) => name !== 'key').sort().map((name) => [name, types[name]]));
}

for (const [type, widget] of Object.entries(COMPONENT_WIDGETS)) {
  test(`${widget}: every listed setting is one it accepts`, () => {
    const listed = Object.fromEntries(Object.entries(catalog[widget]).sort(([a], [b]) => (a < b ? -1 : 1)));
    assert.deepEqual(listed, accepted(type, widget));
  });
}
