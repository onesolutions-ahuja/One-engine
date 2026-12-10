import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoInput } from '../../src/go/steps/1-read-file.js';
import { resolveData } from '../../src/go/steps/3-resolve-data.js';
import { preparePage, writePage } from '../../src/go/steps/6-write-tsx.js';
import { dataTs } from '../../src/go/templates.js';
import type { GoIssue } from '../../src/go/types.js';
import { sampleInput } from './fixtures.js';

const build = (raw = sampleInput) => {
  const input = readGoInput(raw);
  const issues: GoIssue[] = [];
  const plan = resolveData(input, issues);
  const page = input.pages[0]!;
  const output = writePage(page.pageApi, [preparePage(page, issues)], plan);
  const tsx = output.files.find(file => file.path === 'src/pages/LoginPage.tsx')!;
  const actions = output.files.find(file => file.path === 'src/pages/LoginPage.actions.ts');
  return { input, output, tsx, actions, issues };
};

test('step 6: one .tsx per page, one .ts for its actions, one .css for its look', () => {
  const { output } = build();
  const paths = output.files.map(file => file.path).sort();
  assert.deepEqual(paths, [
    'src/pages/LoginPage.actions.ts',
    'src/pages/LoginPage.tsx',
    'src/styles/login.css'
  ]);
});

test('step 6: the page is plain React with a fixed canvas and its components', () => {
  const { tsx } = build();
  assert.match(tsx.content, /<FitCanvas width=\{1920\} height=\{1080\} fill="#F2F2F7">/);
  assert.match(tsx.content, /<SmartContainer className="c-login-LoginBg">/);
  assert.match(tsx.content, /<SmartText className="c-login-ShopName" text=\{tenant\["name"\]\} \/>/);
  assert.match(tsx.content, /<SmartCardGrid className="c-login-StaffGrid"/);
  assert.match(tsx.content, /filter=\{\(r\) => eq\(fld\(r, "Active"\), true\)\}/);
  assert.match(tsx.content, /onSelect=\{\(row\) => \{ p\.setObj\("StaffGrid.Selected", row\); actions\.staffGrid_click\(p, d\); \}\}/);
  assert.match(tsx.content, /import '\.\.\/styles\/login\.css';/);
  assert.ok(!tsx.content.includes('@ThisPage'), 'no binding syntax in the page');
});

test('step 6: only the components the design uses are imported and copied', () => {
  const { output } = build();
  assert.deepEqual([...output.used].sort(),
    ['smart_button', 'smart_card_grid', 'smart_container', 'smart_text']);
});

test('step 6: the table box uses the radius of the design, not the inner grid radius', () => {
  const raw = structuredClone(sampleInput) as Record<string, any>;
  raw['login.Custom'].components.push({
    id: 't1', type: 'Custom:smart_table', label: 'VendorTable', visible: true,
    position: { x: 0, y: 0, width: 800, height: 300 },
    properties: { navigatorName: 'VendorTable', objectApiName: 'Vendor', radius: 16, tableRadius: 8,
      tableColumns: [{ field: 'Name', header: 'Name' }] }
  });
  const { tsx } = build(raw);
  assert.match(tsx.content, /tableRadius=\{16\}/);
});

test('step 6: the cart box uses the radius of the design, not the inner grid radius', () => {
  const raw = structuredClone(sampleInput) as Record<string, any>;
  raw['login.Custom'].components.push({
    id: 'c9', type: 'Custom:smart_cart', label: 'SaleCart', visible: true,
    position: { x: 0, y: 0, width: 800, height: 300 },
    properties: { navigatorName: 'SaleCart', objectApiName: 'Cart', radius: 12, tableRadius: 0 }
  });
  const { tsx } = build(raw);
  assert.match(tsx.content, /tableRadius=\{12\}/);
});

test('step 6: a multipage carries the design numbers of its tabs', () => {
  const raw = structuredClone(sampleInput) as Record<string, any>;
  raw['login.Custom'].components.push(
    {
      id: 'm1', type: 'Custom:smart_multipage', label: 'BillingPages', visible: true,
      position: { x: 0, y: 0, width: 800, height: 300 },
      properties: { navigatorName: 'BillingPages', libraryComponentId: 'smart_multipage' }
    },
    {
      id: 'm2', type: 'Custom:smart_container', label: 'Till', visible: true,
      position: { x: 0, y: 0, width: 800, height: 300 },
      properties: { navigatorName: 'Till', layoutParentId: 'm1', pageIndex: 0, libraryComponentId: 'smart_container' }
    },
    {
      id: 'm3', type: 'Custom:smart_container', label: 'Dashboard', visible: true,
      position: { x: 0, y: 0, width: 800, height: 300 },
      properties: { navigatorName: 'Dashboard', layoutParentId: 'm1', pageIndex: 5, libraryComponentId: 'smart_container' }
    },
    {
      id: 'm4', type: 'Custom:smart_container', label: 'Reports', visible: true,
      position: { x: 0, y: 0, width: 800, height: 300 },
      properties: { navigatorName: 'Reports', layoutParentId: 'm1', pageIndex: 9, libraryComponentId: 'smart_container' }
    }
  );
  const { tsx } = build(raw);
  assert.match(tsx.content, /tabs=\{\["Till", "Dashboard", "Reports"\]\}/);
  assert.match(tsx.content, /tabIndexes=\{\[0, 5, 9\]\}/);
});

test('step 6: the page passes how many components each layout draws to the picker', () => {
  const { tsx } = build();
  assert.match(tsx.content, /layoutCounts: Record<string, number> = \{\n  "Custom": 4\n\};/);
  assert.match(tsx.content, /useLayout\(Object\.keys\(layouts\), 320, 10000, layoutCounts\)/);
});

test('step 6: an unknown component type becomes a grey box, never a crash', () => {
  const raw = structuredClone(sampleInput) as Record<string, any>;
  raw['login.Custom'].components.push({
    id: 'z', type: 'Custom:smart_hologram', label: 'Holo', visible: true,
    position: { x: 0, y: 0, width: 10, height: 10 }, properties: { navigatorName: 'Holo' }
  });
  const { tsx, output } = build(raw);
  assert.match(tsx.content, /Not supported: smart_hologram/);
  assert.ok(output.issues.some(issue => issue.code === 'component.unsupported'));
});

test('step 6: a cart row line reads its own row, not the first record', () => {
  const raw = structuredClone(sampleInput) as Record<string, any>;
  raw['login.Custom'].components.push({
    id: 'cart', type: 'Custom:smart_cart', label: 'SaleCart', visible: true,
    position: { x: 20, y: 500, width: 400, height: 300 },
    properties: {
      navigatorName: 'SaleCart', layoutParentId: 'c1', objectApiName: 'CartLine',
      textSource: '@CartLine.Name', cartColumn2Source: '=FORMAT(@CartLine.UnitPrice, "£0.00")',
      rowSupportingSource: '=IF(@CartLine.Product.AgeRestricted, "Age restricted 18+", "")',
      libraryComponentId: 'smart_cart'
    }
  });
  const { tsx } = build(raw);
  // The line under a row is that row's product, so the app reads the row it is drawing.
  assert.match(tsx.content, /rowSupporting=\{\(r\) => \(fld\(r, "Product\.AgeRestricted"\) \? "Age restricted 18\+" : ""\)\}/);
});

test('step 6: the app data reads a relation field of a row', () => {
  const text = dataTs();
  assert.match(text, /const read = \(row: Row \| undefined, field: string\)/);
  assert.match(text, /eq\(read\(row, field\), wanted\)/);
});

test('step 6: the actions file holds plain functions and imports only what it calls', () => {
  const { actions } = build();
  assert.ok(actions);
  assert.match(actions!.content, /export function key1_click\(p: PageApi, d: DataApi, eventValue\?: any, event: EventContext = \{\}\)/);
  assert.match(actions!.content, /import \{ cat, gte, len \} from '\.\.\/lib\/formula';/);
  assert.ok(!actions!.content.includes('=IF('));
});
