/**
 * The converted app is built from reusable components, not copied markup:
 *
 *  - every component type of the Builder (and the page and popup shells) has ONE React
 *    component and its own CSS file,
 *  - a page instance is that component with props and a class name of its own,
 *  - the templates compile with strict TypeScript,
 *  - positions become rows, columns and gaps; only real overlaps and popups stay absolute,
 *  - the theme file holds the variables (tenant brand included) and the width breakpoints.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {COMPONENTS, componentClassName, componentFor, componentTemplates, definitionOf,
  renderComponent} from '../src/page-compiler/standalone/components/index.js';
import {themeCss, themeVariables} from '../src/page-compiler/standalone/css.js';
import {layoutTree, type LayoutNode} from '../src/page-compiler/standalone/layout.js';
import {PLAIN_COMPONENTS, baseType} from '../src/page-compiler/standalone/tags.js';
import type {PageComponentLike} from '../src/page-compiler/source/generatePageSource.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LIBRARIES = readdirSync(path.join(ROOT, 'apps/web/src/component-libraries'))
  .filter(name => name.startsWith('smart_'))
  .sort();
/** Every type the converter must cover: the 30 libraries, the page and the popup. */
const TYPES = [...LIBRARIES, 'page', 'popup'];

/** A saved component, as the page metadata holds it. */
const component = (id: string, type: string, position: Record<string, number>, properties: Record<string, unknown> = {}): PageComponentLike => ({
  id, type, label: id, properties: {...properties}, position,
});

const childrenOf = (node: LayoutNode): LayoutNode[] => (node.kind === 'component' ? node.children : node.children);
const ids = (node: LayoutNode): string[] => node.kind === 'component'
  ? [String(node.component.id)]
  : node.children.flatMap(ids);

test('every component type has one React component with its own CSS', () => {
  assert.equal(LIBRARIES.length, 30, 'Expected the Builder\'s 30 component libraries');
  assert.equal(TYPES.length, 32);
  for (const type of TYPES) {
    const base = baseType(type);
    const definition = definitionOf(type);
    assert.ok(definition, 'No component for ' + type);
    assert.equal(definition.name, PLAIN_COMPONENTS[base]?.component,
      type + ' uses ' + definition.name + ', but tags.ts says ' + PLAIN_COMPONENTS[base]?.component);
    assert.equal(componentFor(type), definition.name);
    const files = componentTemplates(new Set([type]));
    const tsx = files.find(file => file.path === 'components/' + definition.name + '.tsx');
    const css = files.find(file => file.path === 'components/' + definition.name + '.css');
    assert.ok(tsx, type + ' has no components/' + definition.name + '.tsx');
    assert.ok(css, type + ' has no components/' + definition.name + '.css');
    assert.match(tsx.content, new RegExp('export default function ' + definition.name + '\\b'));
    assert.match(tsx.content, /export type \w+Props\b/, type + ' has no typed props');
    assert.ok(css.content.includes('var(--'), type + ' CSS uses no shared variables');
    assert.match(css.content, new RegExp('\\.' + componentClassName(definition.name)), type + ' CSS has no class');
    assert.ok(!/\bune\b/i.test(tsx.content + css.content), type + ' mentions the builder');
    assert.ok(!/GENERATED|data-library-component-id|builder/i.test(tsx.content + css.content),
      type + ' carries a builder marker');
  }
  console.log('component types covered: ' + TYPES.length + ' of ' + TYPES.length);
});

test('one component per type is used with props, not copied per instance', () => {
  const pay = renderComponent(
    component('a', 'Custom:smart_button', {x: 0, y: 0, width: 180, height: 48}, {caption: 'Pay'}),
    'PayButton', '', {props: {}, handlers: {onClick: '() => void pay(ctx, go)'}},
  );
  assert.match(pay, /^<Button /);
  assert.match(pay, /className="pay-button"/);
  assert.match(pay, /label="Pay"/);
  assert.match(pay, /onClick=\{\(\) => void pay\(ctx, go\)\}/);
  assert.match(pay, /\/>$/);
  // A second button of the same type is the same component with its own class and words.
  const back = renderComponent(
    component('b', 'Custom:smart_button', {x: 0, y: 60, width: 180, height: 48}, {caption: 'Back'}),
    'BackButton', '', {props: {}, handlers: {}},
  );
  assert.match(back, /^<Button /);
  assert.match(back, /className="back-button"/);
  assert.match(back, /label="Back"/);
});

test('an instance only gets props its component declares', () => {
  const jsx = renderComponent(
    component('a', 'Custom:smart_text', {x: 0, y: 0, width: 200, height: 24}, {
      textSource: 'Welcome', mystery: 'ignored', visibleFormula: '=TRUE',
    }),
    'WelcomeText', '', {props: {text: '"Hello"', nonsense: '42'}, handlers: {}},
  );
  assert.match(jsx, /^<Text /);
  assert.match(jsx, /text=\{"Hello"\}/);
  assert.doesNotMatch(jsx, /mystery|nonsense|visibleFormula|=TRUE/);
});

test('a formula property is left to page logic', () => {
  const jsx = renderComponent(
    component('a', 'Custom:smart_text', {x: 0, y: 0, width: 200, height: 24}, {textSource: '=SUM(total)'}),
    'TotalText', '', {props: {}, handlers: {}},
  );
  assert.doesNotMatch(jsx, /SUM/);
  assert.doesNotMatch(jsx, /text=/);
});

test('a container holds the boxes inside it', () => {
  const tree = layoutTree([
    component('card', 'Custom:smart_container', {x: 0, y: 0, width: 600, height: 300}),
    component('title', 'Custom:smart_text', {x: 16, y: 16, width: 300, height: 32}, {layoutParentId: 'card'}),
    component('amount', 'Custom:smart_text', {x: 332, y: 16, width: 240, height: 32}, {layoutParentId: 'card'}),
  ]);
  assert.equal(tree.length, 1);
  const root = tree[0]!;
  assert.equal(root.kind, 'component');
  assert.equal(root.kind === 'component' ? root.children.length : 0, 1);
  const inside = childrenOf(root)[0]!;
  assert.equal(inside.kind, 'row');
  assert.equal(ids(inside).join(','), 'title,amount');
});

test('an image is written without a closing tag, a box with its children', () => {
  const image = renderComponent(component('logo', 'Custom:smart_image', {x: 0, y: 0, width: 80, height: 80},
    {imageSource: '/logo.png'}), 'Logo', '<Text text="x" />', {props: {}, handlers: {}});
  assert.match(image, /^<Image .*\/>$/);
  assert.match(image, /src="\/logo.png"/);
  const container = renderComponent(component('card', 'Custom:smart_container', {x: 0, y: 0, width: 200, height: 200}),
    'Card', '<Text text="x" />', {props: {}, handlers: {}});
  assert.match(container, /<Container [^>]*>\n  <Text text="x" \/>\n<\/Container>$/);
});

test('boxes in a line become a row with a gap', () => {
  const tree = layoutTree([
    component('a', 'Custom:smart_button', {x: 0, y: 100, width: 180, height: 48}),
    component('b', 'Custom:smart_button', {x: 200, y: 100, width: 180, height: 48}),
    component('c', 'Custom:smart_button', {x: 400, y: 100, width: 180, height: 48}),
  ]);
  assert.equal(tree.length, 1);
  const row = tree[0]!;
  assert.equal(row.kind, 'row');
  assert.equal(row.kind === 'row' ? row.gap : -1, 20);
  assert.equal(ids(row).join(','), 'a,b,c');
});

test('boxes above each other become a column with a gap', () => {
  const tree = layoutTree([
    component('a', 'Custom:smart_button', {x: 40, y: 100, width: 200, height: 50}),
    component('b', 'Custom:smart_button', {x: 40, y: 170, width: 200, height: 50}),
    component('c', 'Custom:smart_button', {x: 40, y: 240, width: 200, height: 50}),
  ]);
  const column = tree[0]!;
  assert.equal(column.kind, 'column');
  assert.equal(column.kind === 'column' ? column.gap : -1, 20);
  assert.equal(ids(column).join(','), 'a,b,c');
});

test('a grid becomes a column of rows', () => {
  const tree = layoutTree([
    component('a', 'Custom:smart_button', {x: 0, y: 0, width: 180, height: 48}),
    component('b', 'Custom:smart_button', {x: 200, y: 0, width: 180, height: 48}),
    component('c', 'Custom:smart_button', {x: 0, y: 100, width: 180, height: 48}),
    component('d', 'Custom:smart_button', {x: 200, y: 100, width: 180, height: 48}),
  ]);
  const grid = tree[0]!;
  assert.equal(grid.kind, 'column');
  assert.equal(grid.kind === 'column' ? grid.gap : -1, 52);
  assert.equal(grid.kind === 'column' ? grid.children.map(child => child.kind).join(',') : '', 'row,row');
  assert.equal(grid.kind === 'column' ? grid.children.flatMap(ids).join(',') : '', 'a,b,c,d');
});

test('boxes on top of each other stay absolute', () => {
  const tree = layoutTree([
    component('photo', 'Custom:smart_image', {x: 0, y: 0, width: 300, height: 200}),
    component('badge', 'Custom:smart_label', {x: 20, y: 20, width: 300, height: 200}),
  ]);
  const overlay = tree[0]!;
  assert.equal(overlay.kind, 'overlay');
  assert.equal(overlay.kind === 'overlay' ? overlay.children.every(node => node.kind === 'component' && node.absolute) : false, true);
});

test('a popup is drawn over the page, never in its flow', () => {
  const tree = layoutTree([
    component('a', 'Custom:smart_button', {x: 0, y: 0, width: 180, height: 48}),
    component('b', 'Custom:smart_button', {x: 200, y: 0, width: 180, height: 48}),
    component('box', 'Custom:smart_popup', {x: 100, y: 100, width: 600, height: 400}),
  ]);
  assert.equal(tree.length, 2);
  assert.equal(tree[0]!.kind, 'row');
  const over = tree[1]!;
  assert.equal(over.kind, 'overlay');
  assert.deepEqual(over.kind === 'overlay' ? over.children.map(node => node.kind === 'component' && node.absolute) : [], [true]);
});

test('the theme holds the variables, the tenant brand and the width breakpoints', () => {
  const css = themeCss({PrimaryColour: '#ff6600', radius: '14px', fontFamily: 'Inter'});
  assert.match(css, /--color-brand: #ff6600;/);
  assert.match(css, /--radius-md: 14px;/);
  assert.match(css, /--font-family: Inter;/);
  assert.match(css, /--font-size-md: 16px;/);
  assert.match(css, /@media \(max-width: 1024px\)/);
  assert.match(css, /@media \(max-width: 768px\)/);
  assert.match(css, /--color-on-brand: #ffffff;/);
  // A brand value cannot leave its declaration.
  const injected = themeCss({brandColor: 'red;} body {display:none}', fontFamily: 'x<script>'});
  assert.doesNotMatch(injected, /display:none|<script>/);
  assert.match(injected, /--color-brand: #2563eb;/);
  // A light brand gets dark text on it.
  assert.equal(themeVariables({brandColor: '#ffffff'})['--color-on-brand'], '#101828');
});

test('every component template compiles with strict TypeScript', () => {
  const dir = path.join(ROOT, 'apps/server/test/.tmp-components-' + String(process.pid));
  rmSync(dir, {recursive: true, force: true});
  try {
    mkdirSync(path.join(dir, 'components'), {recursive: true});
    const types = new Set(TYPES);
    for (const file of componentTemplates(types)) writeFileSync(path.join(dir, file.path), file.content);
    writeFileSync(path.join(dir, 'css.d.ts'), "declare module '*.css';\n");
    const imports = COMPONENTS.map(definition => "import " + definition.name + " from './components/" + definition.name + "';");
    const uses = COMPONENTS.map(definition => {
      if (definition.name === 'Table') return '      <Table rows={rows} columns={columns} />';
      if (definition.name === 'LineItems') return '      <LineItems lines={rows} columns={columns} />';
      return '      <' + definition.name + ' />';
    });
    writeFileSync(path.join(dir, 'usage.tsx'), [
      ...imports,
      '',
      "const rows = [{id: '1', total: 2}];",
      "const columns = [{key: 'id' as const, label: 'ID'}];",
      '',
      'export function All() {',
      '  return (',
      '    <div>',
      ...uses,
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'));
    writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2022', lib: ['ES2022', 'DOM', 'DOM.Iterable'], module: 'ESNext',
        moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true, skipLibCheck: true,
        noEmit: true, types: [], esModuleInterop: true, allowSyntheticDefaultImports: true,
      },
      include: ['components/**/*.tsx', 'usage.tsx', 'css.d.ts'],
    }, null, 2));
    const tsc = path.join(ROOT, 'node_modules/typescript/bin/tsc');
    try {
      execFileSync(process.execPath, [tsc, '-p', dir], {cwd: ROOT, stdio: 'pipe', timeout: 120_000});
    } catch (error) {
      const output = String((error as {stdout?: Buffer}).stdout?.toString() ?? error);
      assert.fail('The generated components do not compile with strict TypeScript:\n' + output);
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
  // The generated files are clean: no builder word survives into the app.
  const all = componentTemplates(new Set(TYPES)).map(file => file.content).join('\n');
  assert.ok(!/\bune\b/i.test(all));
  assert.ok(!/GENERATED|data-library-component-id/i.test(all));
});
