// GO UI parity check: every setting the platform's components have, against
// what the converter, the generator and the Flutter widgets do with it.
//
//   node apps/server/src/go-codegen/ui-parity.mjs            print the gaps
//   node apps/server/src/go-codegen/ui-parity.mjs --write    save them (ui-parity.json)
//
// ui-parity.json is the agreed list of what does NOT match yet. The test
// (apps/server/test/goUiParity.test.mjs) fails when the platform gets a setting
// GO does not handle, and when a gap is fixed but still listed. The list may only
// shrink: fix the widget, then --write. Never add a line to make the test pass
// without telling the owner.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyProperty, RUNTIME_SAVED_PROPERTIES } from '../go-converter/catalog.mjs';
import { COMPONENT_WIDGETS, droppedClassification } from './dart.mjs';
import { NO_EFFECT, noEffect } from './no-effect.mjs';

export { NO_EFFECT };

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const LEDGER = join(HERE, 'ui-parity.json');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const TYPES = Object.keys(COMPONENT_WIDGETS);
// Saved as the component's position, not as settings.
const POSITION_KEYS = new Set(['x', 'y']);

/** component -> its settings: saved manifest, property audit and the Page Builder ribbon. */
export function platformSettings() {
  const all = Object.fromEntries(TYPES.map((type) => [type, new Set()]));
  const add = (type, key) => {
    if (all[type] && /^[A-Za-z]\w*$/.test(key ?? '') && !POSITION_KEYS.has(key)) all[type].add(key);
  };
  for (const [type, keys] of Object.entries(RUNTIME_SAVED_PROPERTIES)) {
    for (const key of Object.keys(keys)) add(type, key);
  }
  for (const line of read('apps/web/test/fixtures/component-property-audit.csv').split('\n').slice(1)) {
    const [type, key] = line.split(',');
    add(type, key);
  }
  for (const row of JSON.parse(read('apps/web/test/fixtures/ribbon-catalog.json'))) {
    add(row.component_api, row.value_key || row.property_key);
  }
  return all;
}

// Settings that choose the DATA, not the look: the GO server uses them
// (go-converter/data, engine/pagebindings.go, engine/queryscope.go).
export const DATA_SETTINGS = new Set(['objectApiName', 'contextApiName', 'autoRecordScope',
  'collectionFormula', 'selectorOptionsFormula', 'selectorPicklistField', 'boundField',
  // Shown text / held value / list worked out by the server for these.
  'smart_toggle.textSource', 'smart_lookup.textSource', 'smart_selector.textSource', 'smart_table.textSource',
  'smart_lookup.lookupValueFormula', 'smart_selector.itemDisabledWhen', 'smart_tabs.itemDisabledWhen',
  // Older key spacing: becomes Gap in the generated app (dart.mjs savedProperties).
  'smart_dock.numpadGap', 'smart_keyboard.numpadGap', 'smart_numpad.numpadGap',
  // The component's own box: the page layout uses it.
  'smart_label.height']);

/** How GO handles one setting: null when it matches or is no part of the look. */
function gapOf(type, key, widgets, source) {
  const kind = classifyProperty(type, key, 'x');
  if (kind === 'builder' || key === 'actionFlows') return null;
  if (DATA_SETTINGS.has(key) || DATA_SETTINGS.has(`${type}.${key}`) || noEffect(type, key)) return null;
  if (kind === null) return 'unknown';
  if (key in (widgets[COMPONENT_WIDGETS[type]] ?? {}))
    return new RegExp(`\\b${key}\\b`).test(source) ? null : 'not drawn';
  const dropped = droppedClassification(`${type}.${key}`);
  if (dropped === 'host-handled') return null;
  return dropped === 'needs widget' ? 'no widget setting' : 'dropped';
}

/** component -> {setting: why GO does not match}. */
export function uiParityGaps() {
  const widgets = JSON.parse(readFileSync(join(HERE, 'widget-catalog.json'), 'utf8'));
  const out = {};
  for (const [type, keys] of Object.entries(platformSettings())) {
    const file = join(ROOT, `apps/flutter/smart_widgets/lib/src/${type}.dart`);
    // The widget's own drawing code: constructor lines and comments do not count.
    const source = existsSync(file) ? readFileSync(file, 'utf8')
      .replace(/^\s*super\.\w+,?$/gm, '').replace(/\/\/.*$/gm, '') : '';
    const gaps = {};
    for (const key of [...keys].sort()) {
      const gap = gapOf(type, key, widgets, source);
      if (gap) gaps[key] = gap;
    }
    if (Object.keys(gaps).length) out[type] = gaps;
  }
  return out;
}

const CODE = ['apps/web/src/component-libraries', 'apps/web/src/core/pages',
  'apps/web/src/core/components', 'apps/web/src/core/automation/FlowScreen',
  'apps/web/src/core/builders/PageBuilder', 'apps/web/src/core/builders/ComponentProperties'];

/** Names the platform code reads from a component's properties that no converter list knows. */
export async function unknownNamesInCode() {
  const ts = (await import('typescript')).default;
  const found = new Map();
  const bare = (node) => {
    let at = node;
    while (at && (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at)))
      at = at.expression;
    return at && ts.isBinaryExpression(at) ? bare(at.left) : at;
  };
  const isProperties = (node, component) => {
    const at = bare(node);
    if (!at) return false;
    const name = ts.isPropertyAccessExpression(at) ? at.name.text : ts.isIdentifier(at) ? at.text : '';
    return /properties$/i.test(name) || (component && /^(p|props)$/.test(name));
  };
  const scan = (path) => {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true,
      /x$/.test(path) ? ts.ScriptKind.TSX : undefined);
    const component = path.includes('component-libraries');
    const add = (key) => {
      if (!/^[a-z]\w+$/i.test(key) || key in Object.prototype || key in Array.prototype || key in String.prototype) return;
      if (!found.has(key)) found.set(key, relative(ROOT, path));
    };
    const visit = (node) => {
      if (ts.isPropertyAccessExpression(node) && isProperties(node.expression, component)) add(node.name.text);
      if (ts.isElementAccessExpression(node) && isProperties(node.expression, component)
        && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)) add(node.argumentExpression.text);
      if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer
        && isProperties(node.initializer, component))
        node.name.elements.forEach((item) => add((item.propertyName ?? item.name).getText()));
      if (ts.isObjectLiteralExpression(node)
        && node.properties.some((item) => ts.isSpreadAssignment(item) && isProperties(item.expression, component)))
        node.properties.forEach((item) => item.name && !ts.isComputedPropertyName(item.name)
          && add(item.name.getText().replace(/['"]/g, '')));
      ts.forEachChild(node, visit);
    };
    visit(file);
  };
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(tsx?|jsx?|mjs)$/.test(entry.name) && !/\.d\.|vendor|\.test\./.test(entry.name)) scan(path);
    }
  };
  CODE.forEach((dir) => walk(join(ROOT, dir)));
  const unknown = [...found].filter(([key]) => TYPES.every((type) => classifyProperty(type, key, 'x') === null));
  return Object.fromEntries(unknown.sort(([a], [b]) => (a < b ? -1 : 1)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gaps = uiParityGaps();
  const total = Object.values(gaps).reduce((sum, keys) => sum + Object.keys(keys).length, 0);
  const all = Object.values(platformSettings()).reduce((sum, keys) => sum + keys.size, 0);
  if (process.argv.includes('--write')) {
    writeFileSync(LEDGER, JSON.stringify({
      gaps, notSettings: Object.keys(await unknownNamesInCode()),
    }, null, 1) + '\n');
  } else {
    for (const [type, keys] of Object.entries(gaps))
      console.log(`${type}: ${Object.entries(keys).map(([key, why]) => `${key} (${why})`).join(', ')}`);
  }
  const idle = Object.entries(platformSettings()).reduce((sum, [type, keys]) =>
    sum + [...keys].filter((key) => noEffect(type, key)).length, 0);
  console.log(`${all - total} of ${all} component settings handled (${idle} of them change nothing in the published app), ${total} to fix`);
}
