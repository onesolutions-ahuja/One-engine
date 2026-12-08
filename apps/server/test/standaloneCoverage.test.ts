/**
 * The standalone converter covers the whole Builder, not one app:
 *
 *  - every `$.` function the page generator can emit (page-compiler/code/*.ts),
 *  - every formula of formulaDictionary.ts,
 *  - every component library of apps/web/src/component-libraries.
 *
 * A gap fails here and is named, instead of ending up in an exported app that cannot run.
 */
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {AGGREGATE_METHODS} from '../src/page-compiler/code/generateCode.js';
import {FORMULA_DICTIONARY} from '../src/page-compiler/code/formulaDictionary.js';
import {PLAIN_SCOPES, missingFormulas, plainFormulaSupport} from '../src/page-compiler/standalone/coverage.js';
import {PLAIN_DATA_STEPS} from '../src/page-compiler/standalone/plainFormulas.js';
import {PLAIN_COMPONENTS} from '../src/page-compiler/standalone/tags.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (...parts: string[]): string => readFileSync(path.join(ROOT, ...parts), 'utf8');
const CODE_DIR = path.join(ROOT, 'apps/server/src/page-compiler/code');

/** The generated files a plain version lives in, as their generator's source. */
const WHERE: Record<string, string> = {
  'data.ts': ['auth','records','queries','values','writes','actions','screens','live']
    .map((name) => read('apps/server/src/page-compiler/standalone/dataRuntime/' + name + '.ts')).join('\n'),
  'page.logic.ts': read('apps/server/src/page-compiler/standalone/pageFiles.ts'),
  'helpers.ts': read('apps/server/src/page-compiler/standalone/helpers.ts'),
};

/** Every `$.name(` the page generator writes out, plus the set totals it builds by name. */
function emittedScopes(): string[] {
  const names = new Set<string>();
  for (const file of readdirSync(CODE_DIR)) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(path.join(CODE_DIR, file), 'utf8');
    for (const match of text.matchAll(/\$\.([A-Za-z][A-Za-z0-9]*)\(/g)) names.add(match[1]!);
  }
  // COUNTIFS -> $.count(…): the call name comes from AGGREGATE_METHODS, not from source text.
  for (const method of Object.values(AGGREGATE_METHODS)) names.add(method);
  return [...names].sort();
}

/** Every component library the Builder offers: the manifest, and the folders themselves. */
function componentLibraries(): string[] {
  const dir = path.join(ROOT, 'apps/web/src/component-libraries');
  const manifest = JSON.parse(read('apps/web/src/component-libraries/manifest.json')) as
    {components?: string[]};
  const names = new Set<string>();
  for (const entry of manifest.components ?? []) names.add(String(entry).split('/')[0]!);
  for (const entry of readdirSync(dir)) if (entry.startsWith('smart_')) names.add(entry);
  return [...names].sort();
}

test('every $. function the page generator emits has a plain version', () => {
  const scopes = emittedScopes();
  const missing = scopes.filter(name => !PLAIN_SCOPES[name]?.plain);
  assert.deepEqual(missing, [], 'No plain version for $.' + missing.join(', $.'));
  // The mapping names the code that does it: at least one name it mentions is in that file.
  for (const name of scopes) {
    const scope = PLAIN_SCOPES[name]!;
    const source = WHERE[scope.where] ?? '';
    const words = (scope.plain.match(/[A-Za-z_][A-Za-z0-9_]{3,}/g) ?? []).map(word => word.toLowerCase());
    assert.ok(words.some(word => source.toLowerCase().includes(word)),
      '$.' + name + ' says it is ' + scope.where + ', but that file never mentions it: ' + scope.plain);
  }
  console.log('$. functions covered: ' + scopes.length + ' of ' + scopes.length);
});

test('every formula of the formula dictionary has a plain version', () => {
  const names = Object.keys(FORMULA_DICTIONARY);
  const missing = missingFormulas(names);
  assert.deepEqual(missing, [], 'No plain version for: ' + missing.join(', '));
  // An action with its own case: the case is really in the step converter, not only in a list.
  const steps = read('apps/server/src/page-compiler/standalone/plainFormulas.ts');
  for (const [name, entry] of Object.entries(FORMULA_DICTIONARY)) {
    if (entry.kind !== 'action' || PLAIN_DATA_STEPS[name] || name === 'AS') continue;
    // A step is a case of the switch, or a check of its own name (ACTIONS runs its steps in order).
    assert.ok(steps.includes("case '" + name + "'") || steps.includes("node.name==='" + name + "'"),
      name + ' is listed as covered, but plainFormulas.steps() has no case for it');
  }
  const converted = names.filter(name => plainFormulaSupport(name) === 'converted');
  console.log('formulas covered: ' + converted.length + ' of ' + names.length);
});

test('every component library has a plain element', () => {
  const libraries = componentLibraries();
  const missing = libraries.filter(name => !PLAIN_COMPONENTS[name.replace(/^smart_/, '')]);
  assert.deepEqual(missing, [], 'No plain element for: ' + missing.join(', '));
  assert.ok(libraries.length >= 30, 'Expected the Builder\'s 30 component libraries, found '
    + libraries.length);
  console.log('component libraries covered: ' + libraries.length + ' of ' + libraries.length);
});
