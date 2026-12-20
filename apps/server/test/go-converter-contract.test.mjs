// Contract guard: docs/go-publish/CONTRACT.md describes the package the
// converter emits today, and docs/go-publish/sample/*.json is that package
// generated from the test fixtures. If converter output changes shape,
// this fails until CONTRACT.md + sample are regenerated in the same change.
// Run: node --test test/go-converter-contract.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateSample } from '../../../docs/go-publish/sample/generate.mjs';

const sampleDir = join(import.meta.dirname, '..', '..', '..', 'docs', 'go-publish', 'sample');
const readSample = (file) => JSON.parse(readFileSync(join(sampleDir, file), 'utf8'));

test('contract sample: committed sample matches converter output exactly', () => {
  const generated = generateSample();
  for (const [file, data] of Object.entries(generated)) {
    assert.deepEqual(readSample(file), data,
      `${file} drifted: regenerate with node docs/go-publish/sample/generate.mjs `
      + 'and update docs/go-publish/CONTRACT.md');
  }
});

test('contract sample: package headers + cross-file keys agree', () => {
  const ui = readSample('ui.json');
  const functions = readSample('functions.json');
  const data = readSample('data.json');
  const permissions = readSample('permissions.json');
  const manifest = readSample('manifest.json');
  for (const [pkg, kind] of [
    [ui, 'go-publish-ui-package'],
    [functions, 'go-publish-functions-package'],
    [data, 'go-publish-data-package'],
    [permissions, 'go-publish-permissions-package'],
  ]) {
    assert.equal(pkg.schemaVersion, 1);
    assert.equal(pkg.kind, kind);
    assert.equal(pkg.tenantId, manifest.tenantId);
    assert.equal(pkg.appId, manifest.appId);
    assert.equal(pkg.version, manifest.version);
  }
  assert.equal(manifest.status, 'ok');
  assert.deepEqual(manifest.packages,
    ['ui.json', 'permissions.json', 'functions.json', 'data.json']);
  // Every ui binding wrapper resolves to a functions.json binding.
  const walk = (component) => {
    for (const value of Object.values(component.properties)) {
      if (value?.kind === 'binding') {
        assert.ok(functions.bindings[value.functionsKey],
          `missing functions binding ${value.functionsKey}`);
      }
    }
    component.children.forEach(walk);
  };
  ui.pages.forEach((page) => page.components.forEach(walk));
  // Every shared query id referenced by bindings/preload exists.
  const queryIds = new Set(data.queries.map((q) => q.id));
  for (const binding of data.queryBindings) assert.ok(queryIds.has(binding.sharedId));
  for (const plan of data.preload) {
    for (const id of [...plan.preload, ...plan.onDemand]) assert.ok(queryIds.has(id));
  }
  assert.equal(permissions.denyByDefault, true);
  assert.deepEqual(data.blocked, []);
  assert.deepEqual(permissions.blocked, []);
});
