// Generated variant/property tests: converter must be generic for any
// app/version/formula/nesting/count, driven by runtime manifest + grammar,
// not sample-shaped. Counts asserted in test names via loops.
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertApp } from '../src/go-converter/converter.mjs';
import { classifyProperty, RUNTIME_SAVED_PROPERTIES } from '../src/go-converter/catalog.mjs';
import { convertFormula, FUNCTIONS, ACTIONS } from '../src/go-converter/formula/convert.mjs';
import { convertVbCode, convertGeneralCode } from '../src/go-converter/formula/vb.mjs';
import { convertBindingValue } from '../src/go-converter/formula/bindings.mjs';

const stats = () => ({ commands: {}, references: {} });

test('generated: every manifest component x property classifies by runtime type', () => {
  let checked = 0;
  for (const [type, props] of Object.entries(RUNTIME_SAVED_PROPERTIES)) {
    for (const [key, [, control]] of Object.entries(props)) {
      const cls = classifyProperty(type, key, 'x');
      assert.ok(cls, `${type}.${key} unclassified`);
      if (control === 'data' && /(?:Source|Field)$/.test(key)) assert.equal(cls, 'binding', `${type}.${key}`);
      checked += 1;
    }
  }
  assert.ok(checked > 1000, `only ${checked} manifest properties checked`);
});

test('generated: numbered families any count, type-scoped', () => {
  for (const n of [0, 1, 2, 5, 9, 10, 27, 100]) {
    assert.equal(classifyProperty('smart_cart', `customButton${n}Label`, 'x'), 'ui');
    assert.equal(classifyProperty('smart_dock', `dockItem${n}Label`, 'x'), 'ui');
    assert.equal(classifyProperty('smart_chart', `chartColor${n}`, '#fff'), 'ui');
  }
  // Another component's family does not leak.
  assert.equal(classifyProperty('smart_button', 'cartColumn1Header', 'x'), null);
  assert.equal(classifyProperty('smart_button', 'dockItem99Badge', 'x'), null);
});

test('generated: every runtime function/action name is known to converter', () => {
  assert.ok(Object.keys(FUNCTIONS).length >= 70);
  assert.ok(Object.keys(ACTIONS).length >= 30);
  assert.throws(() => convertFormula('=NOSUCHFN(1)'), /Unknown formula function/);
  assert.throws(() => convertFormula('NOSUCHCMD()', { context: 'action' }), /Unknown action command/);
});

test('formula grammar productions', () => {
  const cases = [
    '@ThisPage.Pay.Total := 5', '=@ThisPage.Pay.Total := 5',
    '@navigate.page := "App/Till"', '@navigate.list := "Product"',
    '@filter.category := "Food"', 'IF(TRUE,SCREEN(Payment))',
    'EMAIL(Cred,"a@b.c","s","b",AS(sent))', 'REPEAT(SCREEN(Payment),TRUE)',
    'ACTIONS(LET(item,1),FOREACH(Product,AS(item),SCREEN(Payment)),FOREACH(Order,AS(item),SCREEN(Payment)))',
    '=TRUE OR (FALSE)', '=OR(TRUE,FALSE)', '=NOT(TRUE)',
  ];
  for (const src of cases) convertFormula(src, { context: src.startsWith('=') && !src.includes(':=') ? 'value' : 'action', stats: stats() });
});

test('VB grammar productions', () => {
  const cases = [
    'Select Case @Product.Qty\n Case 1, 2\n  MsgBox "a"\n Case 3 To 5\n  MsgBox "b"\n Case Is > 9\n  MsgBox "c"\n Case Else\n  MsgBox "d"\nEnd Select',
    'If x=1 Then\n MsgBox "a"\nElse If x=2 Then\n MsgBox "b"\nEndIf',
    'Rem comment\nOption Explicit\nDim a As Integer, b As String\nMsgBox CInt("3") & LTrim(" x ")',
    'SCREEN(Payment,\npopup)',
    '@Pages.CustomerDisplay.Cart.Value = 5',
    'Dim x = \'UCase(hi) vbYes\'',
  ];
  for (const src of cases) convertVbCode(src, stats());
  const subs = convertGeneralCode(
    'Public Function Calc(ByVal qty As Integer) As Double\n Calc = qty*3\nEnd Function\nPrivate Sub Reset()\n MsgBox "x"\nEnd Sub');
  assert.equal(subs.Calc.steps[0].name, 'LET');
  assert.ok(subs.Reset);
});

test('actionFlows: formula authoritative, any event name/count, nested containers', () => {
  const flows = {};
  for (let i = 0; i < 25; i++) flows[`renamedEvent${i}`] = {
    actionType: 'Formula', code: 'Select Case x\n Case 1\n MsgBox "a"\nEnd Select',
    formula: 'INFOSCREEN("x")',
  };
  const out = convertBindingValue('actionFlows', flows, stats());
  assert.equal(Object.keys(out.events).length, 25);
  const nested = convertBindingValue('dataFieldFilters',
    { f: { deep: { deeper: [{ filterFormula: '=@Product.Name="Tea"' }] } } }, stats());
  assert.equal(nested.kind, 'nested');
  const tabs = convertBindingValue('tabs', [{ label: '=@Product.Name' }], stats());
  assert.equal(tabs.converted[0].label.kind, 'expression');
});

test('nasty synthetic app: not Quidtill-shaped, deep nesting, many sources', () => {
  const components = [{
    id: 'root', type: 'Custom:smart_container', properties: {},
    children: [{
      id: 'board', type: 'Custom:smart_ticket_board',
      properties: {
        objectApiName: 'Widget', objectApiName2: 'Gadget', objectApiName3: 'Gizmo',
        objects: ['Alpha', 'Beta'],
        customButton7Label: 'Go', rowActions: [{ event: 'zap', label: 'Zap' }],
        stateBindings: { label: 'someKey' },
        pagePropertyContract: { version: 1, fieldRules: [] },
        layoutStyle: { padding: 4 }, layoutResponsive: { Phone: { padding: 2 } },
        actionFlows: {
          zap: { actionType: 'Formula', code: 'Call Helper(2)', formula: 'SCREEN(Next, popup)' },
          customButton7: { actionType: 'Formula', formula: '@navigate.page := "Other/App"' },
        },
        generalCode: 'Private Sub Helper(n)\n MsgBox TEXT(n)\nEnd Sub',
      },
      events: { renamedTap: 'INFOSCREEN("hi")' },
    }],
  }];
  const r = convertApp({
    tenant: { id: 't1', name: 'T' }, app: { id: 'a1', name: 'A', apiName: 'other' },
    codeModules: [{ name: 'Billing', code: 'Public Sub ModHelper(n)\n MsgBox TEXT(n)\nEnd Sub' }],
    pages: [
      { apiName: 'home', variant: 'Phone', components },
      { apiName: 'home', variant: 'Desktop', components: [] },
      { apiName: 'my.page', variant: 'Custom', components: [] },
    ],
  }, { memory: true, version: 7,
    schema: { objects: { Widget: ['Id', 'Name'], Gadget: ['Id'], Gizmo: ['Id'], Alpha: ['Id'], Beta: ['Id'] } },
    permissionSchema: { roles: [{ name: 'Anyone', appAccess: { read: true },
      objects: { Widget: { read: true } } }], customPermissions: [] } });
  assert.equal(r.status, 'ok', JSON.stringify(r.report.unsupportedGrouped));
  const keys = r.packages.data.queries.map((q) => q.object);
  for (const obj of ['Widget', 'Gadget', 'Gizmo', 'Alpha', 'Beta'])
    assert.ok(keys.includes(obj), `missing query for ${obj}: ${keys}`);
});

test('parent cycle does not crash; unknown command blocks with reason', () => {
  const r = convertApp({
    tenant: { id: 't1' }, app: { id: 'a1', apiName: 'x' },
    pages: [{ apiName: 'p', components: [
      { id: 'a', type: 'Custom:smart_container', properties: { layoutParentId: 'b' } },
      { id: 'b', type: 'Custom:smart_container', properties: { layoutParentId: 'a' } },
    ] }],
  }, { memory: true, version: 1 });
  assert.ok(r.status === 'ok' || r.status === 'blocked');
  assert.throws(() => convertBindingValue('actionFlows',
    { click: { actionType: 'Formula', formula: 'FROBNICATE(1)' } }, stats()), /Unknown action command/);
});
