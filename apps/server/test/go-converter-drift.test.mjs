// Drift guard: anything the runtime accepts must not block PublishGO.
// Enumerates runtime lists from source and fails if converter lists lag:
// system fields, formula functions/actions, component/property manifest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SYSTEM_FIELDS } from '../src/go-converter/system-fields.mjs';
import { COMPONENT_WIDGETS, SAVED_PROPERTIES } from '../src/go-converter/catalog.mjs';

const root = join(import.meta.dirname, '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const quoted = (block) => [...block.matchAll(/'([A-Za-z][A-Za-z0-9_.]*)'/g)].map((m) => m[1]);

test('drift: runtime system fields all known to converter', () => {
  const known = new Set(SYSTEM_FIELDS.map((f) => f.toLowerCase()));
  const sources = [
    ['apps/server/src/object-engine/SystemFields.ts', 'systemRecordFields'],
    ['apps/server/src/page-compiler/code/checkPageFormulas.ts', 'SYSTEM_FIELDS'],
  ];
  for (const [path, marker] of sources) {
    const src = read(path);
    const block = src.slice(src.indexOf('[', src.indexOf(marker)),
      src.indexOf(']', src.indexOf(marker)));
    for (const field of quoted(block)) {
      assert.ok(known.has(field.toLowerCase()),
        `${path}: system field ${field} missing from converter SYSTEM_FIELDS`);
    }
  }
  // Record shape fields runtime returns on every record.
  for (const field of ['Id', 'Name', 'CreatedAt', 'CreatedDate', 'LastModifiedDate',
    'OwnerId', 'RecordTypeId']) {
    assert.ok(known.has(field.toLowerCase()), `record field ${field} missing`);
  }
});

test('drift: runtime formula functions/actions all in converter catalog', () => {
  const catalog = JSON.parse(read('apps/server/src/go-converter/formula-catalog.json'));
  const registry = read('apps/server/src/expression-engine/FormulaFunctionRegistry.ts');
  const inputs = registry.slice(registry.indexOf('const inputs'));
  const names = [...inputs.matchAll(/\[\s*'([A-Z][A-Z0-9_]*)'\s*,\s*\d+\s*,\s*\d+/g)]
    .map((m) => m[1]);
  assert.ok(names.length > 50, `registry parse found ${names.length}`);
  for (const name of names) {
    assert.ok(catalog.functions[name],
      `runtime function ${name} missing from converter formula catalog (would block)`);
  }
  const actionsSrc = read('apps/server/src/expression-engine/FormulaActions.ts');
  const actions = [...actionsSrc.matchAll(/name\s*:\s*'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]);
  assert.ok(actions.length > 10, `actions parse found ${actions.length}`);
  for (const name of actions) {
    assert.ok(catalog.actions[name] || catalog.functions[name],
      `runtime action ${name} missing from converter catalog (would block)`);
  }
});

test('drift: runtime component/property manifest all known to converter', () => {
  const manifestTxt = read(
    'apps/web/src/component-libraries/smart/shared/savedPropertyManifest.mjs');
  const manifest = JSON.parse(
    manifestTxt.slice(manifestTxt.indexOf('{'), manifestTxt.lastIndexOf('}') + 1));
  for (const [type, props] of Object.entries(manifest)) {
    assert.ok(COMPONENT_WIDGETS[type] || SAVED_PROPERTIES[type],
      `runtime component ${type} unknown to converter (would block)`);
    const known = new Set(SAVED_PROPERTIES[type] ?? []);
    for (const prop of Object.keys(props)) {
      assert.ok(known.has(prop),
        `runtime property ${type}.${prop} missing from converter catalog (would block)`);
    }
  }
  const componentManifest = JSON.parse(
    read('apps/web/src/component-libraries/manifest.json'));
  const types = JSON.stringify(componentManifest).match(/smart_[a-z_]+/g) ?? [];
  for (const type of new Set(types)) {
    assert.ok(COMPONENT_WIDGETS[type] || SAVED_PROPERTIES[type],
      `manifest component ${type} unknown to converter (would block)`);
  }
});
