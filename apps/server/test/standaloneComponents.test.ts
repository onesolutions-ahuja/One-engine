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
  isEditableText, pageLookCss, renderComponent} from '../src/page-compiler/standalone/components/index.js';
import {themeCss, themeVariables} from '../src/page-compiler/standalone/css.js';
import {layoutTree, sizeRules, type LayoutNode} from '../src/page-compiler/standalone/layout.js';
import {PLAIN_COMPONENTS, baseType} from '../src/page-compiler/standalone/tags.js';
import type {PageComponentLike} from '../src/page-compiler/source/generatePageSource.js';
import {componentCss, compositeProps, dynamicLookKeys, lookSelector, propertyTarget}
  from '../src/page-compiler/standalone/components/properties.js';
import {applySmartBuilderPropertyParity, BUILDER_SMART_APIS}
  from '../src/system-support/smart-builder-property-parity.js';
import {CARD_PART_SLOTS, SUPPORTED_RIBBON_RULES, SUPPORTED_RIBBON_SLOTS}
  from '../src/system-support/smart-ribbon-supported-properties.js';
import {SMART_CHART_PROPERTY_SPECS} from '../src/system-support/smart-chart.js';
import {SMART_ID_CARD_PROPERTY_SPECS} from '../src/system-support/smart-id-card.js';
import {SMART_IOS_PROPERTY_SPECS} from '../src/system-support/smart-ios-keyboard-dock.js';
import {SMART_LINE_ITEMS_PROPERTY_SPECS} from '../src/system-support/smart-line-items.js';
import {multiPageIconProperties, multiPageLookProperties, multiPageProperties,
  pageIconProperty, pageKeyProperty} from '../src/system-support/smart-multipage.js';
import {PROFILE_IMAGE_SPECS} from '../src/system-support/smart-profile-grid.js';
import {mapProperties} from '../src/system-support/smart-spacemap.js';
import {SMART_TABLE_ROW_BUTTON_SPECS} from '../src/system-support/smart-table-row-buttons.js';
import {TICKET_BOARD_PROPERTY_SPECS} from '../src/system-support/smart-ticket-board.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LIBRARIES = readdirSync(path.join(ROOT, 'apps/web/src/component-libraries'))
  .filter(name => name.startsWith('smart_'))
  .sort();
/** Every type the converter must cover: the 32 libraries, the page and the popup. */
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
  assert.equal(LIBRARIES.length, 32, 'Expected the Builder\'s 32 component libraries');
  assert.equal(TYPES.length, 34);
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

test('saved text with quotes still builds: it goes in as an expression, not an attribute string', () => {
  // Live Quidtill: a hint reading `show as "No bacon" choices` was written
  // text="show as \"No bacon\" choices", which JSX cannot parse.
  const jsx = renderComponent(
    component('a', 'Custom:smart_button', {x: 0, y: 0, width: 180, height: 48},
      {caption: 'Say "hi" \\ now'}),
    'SayButton', '', {props: {}, handlers: {}},
  );
  assert.match(jsx, /label=\{"Say \\"hi\\" \\\\ now"\}/);
  assert.doesNotMatch(jsx, /label="Say \\"/);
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

test('every box keeps the width and height it was designed with', () => {
  const panel = component('panel', 'Custom:smart_container', {x: 0, y: 0, width: 960, height: 1080});
  const grid = component('grid', 'Custom:smart_card_grid', {x: 0, y: 0, width: 480, height: 810},
    {layoutParentId: 'panel'});
  const classes = new Map([[panel, 'sale-panel'], [grid, 'product-grid']]);
  const rules = sizeRules(layoutTree([panel, grid]), classes);
  // A top-level box is the whole design width, at the design's own ratio.
  assert.ok(rules.includes('.sale-panel { width: 100%; aspect-ratio: 960 / 1080; }'), rules.join('\n'));
  // A box inside it keeps its share of that box, so the size scales with the screen.
  assert.ok(rules.includes('.product-grid { width: 50%; aspect-ratio: 480 / 810; }'), rules.join('\n'));
  // The page's saved canvas is the design width, not the boxes' own extent.
  const wide = component('wide', 'Custom:smart_button', {x: 0, y: 0, width: 192, height: 48});
  assert.deepEqual(sizeRules(layoutTree([wide]), new Map([[wide, 'pay-button']]), {width: 1920}),
    ['.pay-button { width: 10%; aspect-ratio: 192 / 48; }']);
  // A box drawn at its own place is placed (and sized) by absoluteRules, never by a share.
  const buttons = [
    component('a', 'Custom:smart_button', {x: 0, y: 0, width: 180, height: 48}),
    component('b', 'Custom:smart_button', {x: 0, y: 0, width: 180, height: 48}),
    component('box', 'Custom:smart_popup', {x: 100, y: 100, width: 600, height: 400}),
  ];
  const floating = sizeRules(layoutTree(buttons),
    new Map([[buttons[0]!, 'a'], [buttons[1]!, 'b'], [buttons[2]!, 'popup-box']]));
  assert.ok(!floating.some(rule => rule.startsWith('.popup-box ')), floating.join('\n'));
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

test('a small box pinned over a bigger one stays absolute', () => {
  const tree = layoutTree([
    component('photo', 'Custom:smart_image', {x: 0, y: 0, width: 300, height: 200}),
    component('badge', 'Custom:smart_label', {x: 20, y: 20, width: 60, height: 24}),
  ]);
  const overlay = tree[0]!;
  assert.equal(overlay.kind, 'overlay');
  assert.equal(overlay.kind === 'overlay' ? overlay.children.every(node => node.kind === 'component' && node.absolute) : false, true);
});

test('two boxes of the same size are laid out, never stacked', () => {
  const tree = layoutTree([
    component('left', 'Custom:smart_container', {x: 0, y: 0, width: 300, height: 200}),
    component('right', 'Custom:smart_container', {x: 0, y: 0, width: 300, height: 200}),
  ]);
  assert.notEqual(tree[0]!.kind, 'overlay');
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

test('the theme holds fixed defaults and the width breakpoints; a tenant brand changes nothing', () => {
  const css = themeCss({PrimaryColour: '#ff6600', radius: '14px', fontFamily: 'Inter'});
  // No app-wide brand: what a tenant saves as its brand never repaints a component.
  assert.doesNotMatch(css, /#ff6600|Inter/);
  assert.match(css, /--color-brand: #2563eb;/);
  assert.match(css, /--radius-md: 10px;/);
  assert.match(css, /--font-size-md: 16px;/);
  assert.match(css, /@media \(max-width: 1024px\)/);
  assert.match(css, /@media \(max-width: 768px\)/);
  assert.match(css, /--color-on-brand: #ffffff;/);
  const injected = themeCss({brandColor: 'red;} body {display:none}', fontFamily: 'x<script>'});
  assert.doesNotMatch(injected, /display:none|<script>/);
  assert.deepEqual(themeVariables({brandColor: '#ffffff'}), themeVariables());
});

test('every component template compiles with strict TypeScript', () => {
  const dir = path.join(ROOT, 'apps/server/test/.tmp-components-' + String(process.pid));
  rmSync(dir, {recursive: true, force: true});
  try {
    mkdirSync(path.join(dir, 'components'), {recursive: true});
    const types = new Set(TYPES);
    for (const file of componentTemplates(types)) writeFileSync(path.join(dir, file.path), file.content);
    writeFileSync(path.join(dir, 'css.d.ts'), "declare module '*.css';\n");
    // The pictures read the app's data module, one folder up.
    writeFileSync(path.join(dir, 'data.ts'),
      'export function useAssetUrl(source: unknown, width?: number): string { return String(source ?? width ?? \'\'); }\n');
    const folder = 'components';
    const imports = COMPONENTS.map(definition =>
      "import " + definition.name + " from './" + folder + "/" + definition.name + "';");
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
      include: ['components/**/*.tsx', 'components/**/*.ts', 'usage.tsx', 'css.d.ts'],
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

/**
 * The Page Builder's property catalog, read from the same modules the Builder
 * itself installs: the parity slot mapping, the ribbon rules and slots, the card
 * parts and each component's own settings. It is the list a template must cover.
 */
async function builderCatalog(): Promise<Map<string, Set<string>>> {
  const byComponent = new Map<string, Set<string>>();
  const add = (api: string, key: string): void => {
    if (!api.startsWith('smart_') || !key) return;
    byComponent.set(api, (byComponent.get(api) ?? new Set()).add(key));
  };
  const calls: string[] = [];
  await applySmartBuilderPropertyParity({query: async (sql: string) => { calls.push(sql); }});
  for (const sql of calls) {
    for (const match of sql.matchAll(/\('smart_([^']+)','([^']+)','([^']+)','([^']+)'\)/g)) {
      add('smart_' + match[1], match[4]!);
    }
  }
  for (const api of BUILDER_SMART_APIS) for (const key of ['x', 'y', 'width', 'height']) add(api, key);
  for (const [api, property] of SUPPORTED_RIBBON_RULES) add(api, property);
  for (const [api, , , property] of SUPPORTED_RIBBON_SLOTS) add(api, property);
  for (const [api, , , property] of CARD_PART_SLOTS) add(api, property);
  const specs: Readonly<Record<string, ReadonlyArray<readonly [string, ...unknown[]]>>> = {
    smart_chart: SMART_CHART_PROPERTY_SPECS,
    smart_id_card: SMART_ID_CARD_PROPERTY_SPECS,
    smart_numpad: SMART_IOS_PROPERTY_SPECS,
    smart_line_items: SMART_LINE_ITEMS_PROPERTY_SPECS,
    smart_multipage: [...multiPageProperties, ...multiPageLookProperties,
      ...multiPageIconProperties, pageKeyProperty, pageIconProperty],
    smart_profile_grid: PROFILE_IMAGE_SPECS,
    smart_spacemap: mapProperties,
    smart_ticket_board: TICKET_BOARD_PROPERTY_SPECS,
  };
  for (const [api, list] of Object.entries(specs)) for (const spec of list) add(api, spec[0]);
  for (const row of SMART_TABLE_ROW_BUTTON_SPECS) add('smart_table', row[0]);
  return byComponent;
}

test('every Page Builder property maps to a template prop or a declared handling', async () => {
  const catalog = await builderCatalog();
  assert.equal(catalog.size, 31, 'Expected properties for the Builder\'s 31 libraries');
  const sample: Readonly<Record<string, unknown>> = {
    fill: '#2563eb', borderColor: '#e4e7ec', textColor: '#101828', radius: 10,
    width: 120, height: 44, textSize: 16, bold: true, wrap: true,
    alignment: 'left', shadow: 'small', shape: 'pill', gap: 8,
    maxHeight: 560, minHeight: 40, fontFamily: 'Inter',
  };
  const problems: string[] = [];
  let mapped = 0;
  let rules = 0;
  for (const [api, keys] of catalog) {
    const definition = definitionOf(api);
    if (!definition) {
      problems.push(api + ': no component');
      continue;
    }
    // A saved look is never a prop: it is a rule in page.css for this instance.
    if (definition.props.appearance !== undefined) {
      problems.push(api + ': still takes an appearance prop');
    }
    if (/\bappearance\b|partStyle\(/.test(definition.tsx)) {
      problems.push(api + ': the template still builds inline looks');
    }
    for (const key of keys) {
      mapped += 1;
      const target = propertyTarget(api, key);
      if (!target) {
        problems.push(api + '.' + key + ': no prop, CSS rule, logic or layout entry');
        continue;
      }
      if (target.kind === 'prop' && definition.props[target.prop] === undefined) {
        problems.push(api + '.' + key + ': template has no prop ' + target.prop);
      }
      if (target.kind === 'css') {
        const css = componentCss(api, 'instance', {[key]: sample[target.style]});
        if (css.length !== 1) problems.push(api + '.' + key + ': writes no CSS rule');
        else rules += 1;
      }
    }
  }
  assert.deepEqual(problems, [], 'Builder properties lost in conversion:\n' + problems.join('\n'));
  assert.ok(mapped >= 800, 'The catalog read only ' + mapped + ' properties');
  assert.ok(rules >= 550, 'Only ' + rules + ' looks became CSS');
  console.log(mapped + ' builder properties mapped across ' + catalog.size + ' libraries ('
    + rules + ' as page CSS)');
});

test('a saved component carries its looks and lists into the generated app', () => {
  const cart = definitionOf('cart')!;
  for (const prop of ['columns', 'columnVisibility', 'subtotalLabel', 'discountLabel', 'taxLabel',
    'totalLabel', 'actions', 'emptyTitle', 'emptySubtitle', 'supportingText', 'currencyCode',
    'onQuantity', 'onAction', 'totalLines']) {
    assert.ok(cart.props[prop] !== undefined, 'Cart lost the prop ' + prop);
  }
  const jsx = renderComponent(
    component('cart', 'Custom:smart_cart', {x: 0, y: 0, width: 600, height: 480}, {
      label: 'Sale', headerBodyColor: '#255d9d', headerRadius: '12', selectedRowColor: '#eef',
      subtotalLabel: 'Net', totalLabel: 'Due', customButton1Fill: '#111', customButton2Radius: '4',
    }),
    'Cart', '', {props: {}, handlers: {}},
  );
  assert.match(jsx, /title="Sale"/);
  assert.match(jsx, /subtotalLabel="Net"/);
  assert.match(jsx, /totalLabel="Due"/);
  // Point 7: a page with saved looks is plain JSX — no style attribute at all.
  assert.doesNotMatch(jsx, /style=/);
  assert.doesNotMatch(jsx, /appearance/);
  // The same looks are CSS for this instance's class and its parts.
  const css = componentCss('cart', 'sale-cart', {
    headerBodyColor: '#255d9d', headerRadius: 12, selectedRowColor: '#eef',
    customButton1Fill: '#111', customButton2Radius: 4, shadow: 'huge', headerShadow: '',
  });
  assert.ok(css.includes('.sale-cart .cart__header { background: #255d9d; border-radius: 12px; }'), css.join('\n'));
  assert.ok(css.includes('.sale-cart .cart__row { background: #eef; }'), css.join('\n'));
  assert.ok(css.includes('.sale-cart .cart__button { background: #111; }'), css.join('\n'));
  assert.ok(css.includes('.sale-cart .cart__button--2 { border-radius: 4px; }'), css.join('\n'));
  // A saved colour is written as saved: no app-wide brand colour can repaint it.
  assert.ok(componentCss('cart', 'c', {headerBodyColor: '#2563eb', headerRadius: 10})
    .includes('.c .cart__header { background: #2563eb; border-radius: var(--radius-md); }'));
  // A look saved as a formula changes with the data: it stays with page logic.
  assert.deepEqual(componentCss('cart', 'c', {headerBodyColor: '=ctx.row.colour'}), []);
  assert.deepEqual(dynamicLookKeys('cart', {headerBodyColor: '=ctx.row.colour'}), ['headerBodyColor']);
  assert.equal(lookSelector('cart', 'c', 'header'), '.c .cart__header');
  assert.deepEqual(compositeProps('chart', {chartColor1: '#1', chartColor2: '#2'}),
    [['colors', '["#1","#2"]']]);
  assert.deepEqual(compositeProps('table', {customButton1Label: 'View', customButton1Display: 'text'}),
    [['rowButtons', '[{"label":"View","icon":"","display":"text","placement":""}]']]);
});

test('a page with saved looks has no inline style, only rules for its classes', () => {
  const looks = {
    headerBodyColor: '#2563eb', headerRadius: 10, supportingTextColor: '#667085',
    badgeBodyColor: '#f4f6fa', footerBorderColor: '#e4e7ec', customButton1Fill: '#101828',
    customButton2Radius: 10, selectedRowColor: '#f4f6fa', rowShadow: 'small',
    focusedCardBorderColor: '#2563eb', plotBorderColor: '#e4e7ec', gridRadius: 10,
    imageRadius: 10, cardButtonFill: '#2563eb', qtyIncreaseFill: '#f4f6fa',
  };
  for (const type of TYPES) {
    const jsx = renderComponent(
      component('instance', type, {x: 0, y: 0, width: 320, height: 200}, looks),
      'Instance', '', {props: {}, handlers: {}},
    );
    assert.doesNotMatch(jsx, /style=/, type + ' writes an inline style');
    assert.doesNotMatch(jsx, /appearance/, type + ' still passes an appearance object');
  }
  const sale = component('sale', 'Custom:smart_cart', {x: 0, y: 0, width: 600, height: 480}, {
    headerBodyColor: '#255d9d', headerRadius: 12, supportingTextColor: '#667085',
  });
  const css = pageLookCss([sale], new Map([[sale, 'sale-cart']]));
  assert.match(css, /\.sale-cart \.cart__header \{ background: #255d9d; border-radius: 12px; \}/);
  assert.match(css, /\.sale-cart \.cart__supporting \{ color: #667085; \}/);
});

test('a switch shows its own saved colour when on, and its box draws nothing', () => {
  const css = componentCss('toggle', 'sw', {backgroundColor: '#ff3b30', shadow: 'large', radius: 12, borderColor: '#000'}).join('\n');
  assert.match(css, /\.sw \.switch__input:checked \+ \.switch__track \{ background: #ff3b30; \}/);
  assert.doesNotMatch(css, /^\.sw \{[^}]*background/m);
  assert.doesNotMatch(css, /box-shadow|border/);
  const template = componentTemplates(new Set(['Custom:smart_toggle'])).find(file => file.path.endsWith('.css'));
  assert.match(String(template?.content), /\.switch__input:checked \+ \.switch__track \{[^}]*background: #34c759/);
  assert.doesNotMatch(String(template?.content), /color-brand/);
});

test('a toggle never shows its checkbox: only the track and knob draw', () => {
  const files = componentTemplates(new Set(['smart_toggle']));
  const css = files.find(file => file.path === 'components/Switch.css');
  assert.ok(css, 'smart_toggle has no components/Switch.css');
  // The checkbox is the switch's real on/off value, but it must stay invisible:
  // clipped to 1px, fully transparent, and with no native checkbox look.
  assert.match(css.content, /\.switch__input \{[^}]*clip: rect\(0 0 0 0\)/);
  assert.match(css.content, /\.switch__input \{[^}]*opacity: 0/);
  assert.match(css.content, /\.switch__input \{[^}]*appearance: none/);
  const tsx = files.find(file => file.path === 'components/Switch.tsx');
  assert.ok(tsx, 'smart_toggle has no components/Switch.tsx');
  assert.match(tsx.content, /className="switch__input"/);
  assert.match(tsx.content, /className="switch__track"/);
});

/**
 * The Builder saves more settings than the converter used to know. Each saved key
 * must reach the app, and the app must draw it: a mapping to a prop no template
 * reads is as lost as no mapping at all.
 */
test('every saved Builder setting has a target, and every prop target exists', async () => {
  const manifest = (await import(
    '../../web/src/component-libraries/smart/shared/savedPropertyManifest.mjs'
  )).default as Record<string, Record<string, readonly [string, string]>>;
  const problems: string[] = [];
  let total = 0;
  for (const [api, keys] of Object.entries(manifest)) {
    const definition = definitionOf(api);
    if (!definition) {
      problems.push(api + ': no component');
      continue;
    }
    for (const key of Object.keys(keys)) {
      total += 1;
      const target = propertyTarget(api, key);
      if (!target) {
        problems.push(api + '.' + key + ': no target');
        continue;
      }
      if (target.kind === 'prop' && definition.props[target.prop] === undefined) {
        problems.push(api + '.' + key + ': the template has no prop ' + target.prop);
      }
    }
  }
  assert.deepEqual(problems, [], 'Saved settings lost in conversion:\n' + problems.join('\n'));
  assert.ok(total >= 1600, 'The saved setting list read only ' + total + ' keys');
});

test('a button draws its saved icon, and its shape is still a look', () => {
  const jsx = renderComponent(
    component('pay', 'Custom:smart_button', {x: 0, y: 0, width: 120, height: 44},
      {label: 'Pay', shapeId: 'lock'}),
    'Pay', '', {props: {}, handlers: {}},
  );
  assert.match(jsx, /icon="lock"/, 'the saved icon is not drawn: ' + jsx);
  assert.doesNotMatch(jsx, /style=/);
  // A shape token on the button is still a corner, never an icon.
  assert.deepEqual(componentCss('smart_button', 'pay', {shapeId: 'shape:round-rectangle'}),
    ['.pay { border-radius: 14px; }']);
  assert.deepEqual(componentCss('smart_button', 'pay', {shapeId: 'shape:rectangle'}),
    ['.pay { border-radius: 0; }']);
  assert.deepEqual(componentCss('smart_button', 'pay', {shapeId: 'shape:oval'}),
    ['.pay { border-radius: 50%; }']);
  // The glyph colour and a saved border width are rules, not dropped values.
  assert.ok(componentCss('smart_button', 'pay', {iconFillColor: '#fff'})
    .includes('.pay .button__glyph { color: #fff; }'));
  assert.ok(componentCss('cart', 'c', {customButton1BorderWidth: 2})
    .includes('.c .cart__button { border-width: 2px; border-style: solid; }'));
});

test('a container, a card button and an image keep their saved shape', () => {
  for (const [type, block] of [['smart_container', 'container'], ['smart_card_grid', 'card-grid'],
    ['smart_image', 'image']] as const) {
    const css = componentCss(type, 'box', {shapeId: 'shape:round-rectangle'});
    assert.ok(css.some(rule => rule.includes('border-radius: 14px')), type + ' lost its corner');
    const oval = componentCss(type, 'box', {shapeId: 'shape:oval'});
    assert.ok(oval.some(rule => rule.includes('border-radius: 50%')), type + ' lost its oval');
    void block;
  }
});

test('a dock item carries its icon and badge, not only its words', () => {
  const items = compositeProps('dock', {
    dockItem1Label: 'Home', dockItem1Icon: 'house', dockItem1Badge: '3',
    dockItem1Visible: true, dockItem2Label: 'Hidden', dockItem2Visible: false,
  });
  assert.deepEqual(JSON.parse(items[0]![1]), [
    {key: 'Home', slot: 1, label: 'Home', icon: 'house', badge: '3', visible: true},
  ]);
  const dockCss = filesOf('smart_dock');
  assert.match(dockCss.tsx, /item\.icon/, 'the dock template ignores the item icon');
  assert.match(dockCss.tsx, /item\.badge/, 'the dock template ignores the item badge');
  assert.match(dockCss.tsx, /<Icon name=\{item\.icon\}/, 'the dock template does not draw the icon');
});

test('the tab strip keeps its saved width, height and colours on one row', () => {
  const css = componentCss('tabs', 'strip', {
    tabWidth: 120, tabHeight: 48, tabColor: '#eef', selectedTabColor: '#123456',
  });
  assert.ok(css.includes('.strip .tabs__tab { min-width: 120px; min-height: 48px; background: #eef; }'),
    css.join('\n'));
  assert.ok(css.includes('.strip .is-selected { background: #123456; }'), css.join('\n'));
  const tabsCss = filesOf('smart_tabs');
  assert.match(tabsCss.css, /\.tabs__tab\.is-selected/, 'the page CSS targets a class the strip never uses');
  assert.match(tabsCss.css, /flex-wrap: nowrap/, 'the strip wraps onto a second row');
  assert.deepEqual(compositeProps('tabs', {tabs: ['Pizza', 'Drinks']}),
    [['items', '[{"key":"Pizza","label":"Pizza"},{"key":"Drinks","label":"Drinks"}]']]);
  assert.deepEqual(compositeProps('tabs', {tabs: '[{"label":"Pizza"}]'}),
    [['items', '[{"key":"Pizza","label":"Pizza"}]']]);
});

test('a cart keeps its column headings, alignment, bold text, size and extra buttons', () => {
  const props = compositeProps('cart', {
    cartColumn1Header: 'Item', cartColumn1Width: 240,
    cartColumn2Header: 'Price', cartColumn2Alignment: 'right',
    cartColumn2Bold: true, cartColumn2TextSize: 14,
    customButton1Label: 'Void', customButton2Label: 'Refund', customButton2Visible: true,
  });
  const columns = JSON.parse(props.find(([name]) => name === 'columns')?.[1] ?? '[]');
  assert.deepEqual(columns[0], {label: 'Item', align: '', width: 240, bold: false});
  assert.deepEqual(columns[1], {label: 'Price', align: 'right', bold: true, textSize: 14});
  const actions = JSON.parse(props.find(([name]) => name === 'actions')?.[1] ?? '[]');
  assert.deepEqual(actions.map((action: {key: string}) => action.key), ['customButton1', 'customButton2']);
});

test('a card grid keeps its columns, padding, image placement, badge and extra buttons', () => {
  const jsx = renderComponent(
    component('grid', 'Custom:smart_card_grid', {x: 0, y: 0, width: 800, height: 400}, {
      label: 'Menu', cardsPerRow: 4, cardsPerColumn: 2, cardPadding: 8,
      imagePlacement: 'left', badgeVisible: false, badgeAlignment: 'left',
      customButton1Label: 'Edit', customButton2Label: 'Hide',
    }),
    'MenuGrid', '', {props: {}, handlers: {}},
  );
  assert.match(jsx, /columns=\{4\}/, jsx);
  assert.match(jsx, /rows=\{2\}/, jsx);
  assert.match(jsx, /padding=\{8\}/, jsx);
  assert.match(jsx, /imagePlacement="left"/, jsx);
  assert.match(jsx, /badgeVisible=\{false\}/, jsx);
  assert.match(jsx, /badgeAlignment="left"/, jsx);
  assert.match(jsx, /actions=\{\[.*"customButton1".*\]\}/, jsx);
  assert.match(filesOf('smart_card_grid').tsx, /gridTemplateColumns/, 'the grid ignores its columns');
});

test('a ticket board keeps its two buttons and its row text size', () => {
  const actions = compositeProps('ticket_board', {customButton1Label: 'Done', customButton2Label: 'Void'});
  assert.deepEqual(JSON.parse(actions[0]![1]), [
    {key: 'customButton1', label: 'Done'}, {key: 'customButton2', label: 'Void'},
  ]);
  const rowCss = componentCss('ticket_board', 'board', {rowTextSize: 13});
  assert.ok(rowCss.some(rule => rule.startsWith('.board .ticket-board__row {')
    && rule.includes('font-size:')), rowCss.join('\n'));
  assert.match(filesOf('smart_ticket_board').tsx, /ticket-board__button--2/);
});

test('a table keeps its footer strip, sort and button placement', () => {
  const buttons = compositeProps('table', {customButton1Label: 'View', customButton1Placement: 'start'});
  assert.equal(JSON.parse(buttons[0]![1])[0].placement, 'start');
  const jsx = renderComponent(
    component('rows', 'Custom:smart_table', {x: 0, y: 0, width: 600, height: 300},
      {footerVisible: true, customButton1Label: 'View', customButton1Placement: 'start'}),
    'Rows', '', {props: {}, handlers: {}},
  );
  assert.match(jsx, /footerVisible=\{true\}/, jsx);
  assert.match(jsx, /rowButtons=\{\[.*"placement":"start".*\]\}/, jsx);
});

test('a search and a lookup show the saved placeholder, and a selector its multi-select', () => {
  const search = renderComponent(
    component('find', 'Custom:smart_search', {x: 0, y: 0, width: 300, height: 44},
      {label: 'Find a product', searchMinChars: 2}),
    'Find', '', {props: {}, handlers: {}},
  );
  assert.match(search, /placeholder="Find a product"/, search);
  assert.match(search, /minChars=\{2\}/, search);
  const lookup = renderComponent(
    component('pick', 'Custom:smart_lookup', {x: 0, y: 0, width: 300, height: 44},
      {label: 'Pick a customer'}),
    'Pick', '', {props: {}, handlers: {}},
  );
  assert.match(lookup, /placeholder="Pick a customer"/, lookup);
  const selector = renderComponent(
    component('size', 'Custom:smart_selector', {x: 0, y: 0, width: 300, height: 44},
      {selectorMultiSelect: true}),
    'Size', '', {props: {}, handlers: {}},
  );
  assert.match(selector, /multiSelect=\{true\}/, selector);
});

test('a text keeps its saved display mode', () => {
  // A display-mode text is never turned into a typed box, even when it holds a formula.
  assert.equal(isEditableText(component('total', 'Custom:smart_text', {x: 0, y: 0, width: 100, height: 24},
    {label: '=SUM(total)', displayMode: 'display'})), false);
  // An input marked false for Read Only stays an input, as the page saved it.
  assert.equal(isEditableText(component('total', 'Custom:smart_text', {x: 0, y: 0, width: 100, height: 24},
    {label: 'Total', readonly: false})), true);
  assert.equal(propertyTarget('smart_text', 'displayMode')?.kind, 'logic');
});

/** The generated source of one component, as the app gets it. */
function filesOf(type: string): {tsx: string; css: string} {
  const name = componentFor(type);
  const files = componentTemplates(new Set([type]));
  return {
    tsx: files.find(file => file.path === 'components/' + name + '.tsx')?.content ?? '',
    css: files.find(file => file.path === 'components/' + name + '.css')?.content ?? '',
  };
}

test('the till looks as in the Builder: tabs, dock highlight, bold buttons, icons and placeholders', () => {
  // Tabs: each tab is round, the selected words stay readable, the selected rule comes last.
  const tabs = componentCss('Custom:smart_tabs', 'status', {
    selectedTabColor: '#007AFF', tabColor: '#F2F2F7', radius: 12, tabWidth: 220,
  }).join('\n');
  assert.match(tabs, /\.status \.tabs__tab \{[^}]*border-radius: 12px/);
  assert.match(tabs, /\.status \.is-selected \{[^}]*color: #fff/);
  assert.ok(tabs.indexOf('.is-selected') > tabs.indexOf('.tabs__tab'), 'the selected rule is written last');
  assert.match(componentCss('Custom:smart_tabs', 'light', {selectedTabColor: '#E5F0FF'}).join('\n'),
    /\.is-selected \{[^}]*color: #1d1d1f/);
  assert.match(componentCss('Custom:smart_tabs', 'plain', {tabColor: '#fff'}).join('\n'),
    /\.is-selected \{[^}]*background: var\(--color-brand\)/);
  const strip = componentTemplates(new Set(['Custom:smart_tabs']))
    .find(file => file.path === 'components/Tabs.css')!.content;
  assert.match(strip, /\.tabs__tab \{[^}]*border-radius: 10px[^}]*\}/);
  assert.ok(!/border-bottom: 2px/.test(strip), 'no underline: the tabs are pills');

  // Dock: the active item is its place in the dock (1 = first), as the Builder saves it.
  const dock = compositeProps('Custom:smart_dock', {dockItemCount: 2, dockItem1Label: 'Till', dockItem2Label: 'Tables'});
  assert.match(dock[0]![1], /"slot":2/);
  const dockTsx = componentTemplates(new Set(['Custom:smart_dock']))
    .find(file => file.path === 'components/Dock.tsx')!.content;
  assert.match(dockTsx, /String\(item\.slot\) === String\(active\)/);

  // Button: Bold makes its words bold; a border width is kept.
  const button = componentCss('Custom:smart_button', 'pay', {headerBold: true, borderWidth: 2}).join('\n');
  assert.match(button, /\.pay \{[^}]*font-weight/);
  assert.match(button, /border-width: 2px/);

  // An unknown icon draws nothing, and there is one icon set.
  const icon = componentTemplates(new Set(['Custom:smart_icon']))
    .find(file => file.path === 'components/Icon.tsx')!.content;
  assert.ok(!/ICONS\['star'\]/.test(icon), 'no stand-in star');
  assert.match(icon, /"receipts-gbp": \(<g strokeWidth=\{1\.5\}>/);

  // Search: a saved placeholder wins over the label.
  const search = renderComponent(
    component('find', 'Custom:smart_search', {x: 0, y: 0, width: 300, height: 44},
      {label: 'Search', placeholder: 'Scan or type'}),
    'FindBox', '', {props: {}, handlers: {}},
  );
  assert.match(search, /placeholder="Scan or type"/);

  // Card grid and ticket board: an icon-only button draws its icon; a hidden one is left out.
  const grid = compositeProps('Custom:smart_card_grid', {
    customButton1Icon: 'printer', customButton2Label: 'Void', customButton2Visible: false,
  });
  assert.deepEqual(JSON.parse(grid.find(([prop]) => prop === 'actions')![1]),
    [{key: 'customButton1', label: '', icon: 'printer'}]);

  // Chart: the last N days; Table: the saved sort reaches the page's data step.
  assert.deepEqual(propertyTarget('smart_chart', 'chartDays'), {kind: 'prop', prop: 'days'});
  for (const key of ['libraryComponentId', 'multiPageNextTab', 'filterMode', 'pageIndex'])
    assert.equal(propertyTarget('smart_container', key)?.kind, 'logic', key);
});
