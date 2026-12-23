// GO Publish codegen tests: golden files on the sample package,
// determinism, clear failures for unsupported input, and (when a Go
// toolchain is on PATH) compiling the generated Go.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  statSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generate, CodegenError, uiGaps } from '../src/go-codegen/index.mjs';
import { buildApp, writeFiles } from '../src/go-codegen/build.mjs';
import { samplePackage } from '../src/go-codegen/sample.mjs';

const GOLDEN_DIR = new URL('../src/go-codegen/__golden__/sample/', import.meta.url);

function goldenFiles(dir = GOLDEN_DIR, prefix = '') {
  const out = new Map();
  for (const name of readdirSync(dir).sort()) {
    const path = new URL(name, dir);
    if (statSync(path).isDirectory()) {
      for (const [key, value] of goldenFiles(new URL(`${name}/`, dir), `${prefix}${name}/`)) {
        out.set(key, value);
      }
    } else {
      out.set(prefix + name, readFileSync(path, 'utf8'));
    }
  }
  return out;
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test('sample package matches golden files', () => {
  const files = generate(samplePackage());
  const golden = goldenFiles();
  assert.deepEqual([...files.keys()], [...golden.keys()],
    'generated file list differs from golden (regenerate __golden__/sample)');
  for (const [path, content] of files) {
    assert.equal(content, golden.get(path), `golden mismatch: ${path}`);
  }
});

test('generation is deterministic and sorted', () => {
  const first = generate(samplePackage());
  const second = generate(samplePackage());
  assert.deepEqual([...first.entries()], [...second.entries()]);
  assert.deepEqual([...first.keys()], [...first.keys()].sort());
});

test('generated Go: page permission, shared query, function effect', () => {
  const files = generate(samplePackage());
  const page = files.get('app/pages/home.go');
  assert.match(page, /services\.Permissions\.Require\(ctx, session, "App:TILL", engine\.PermissionRead\)/);
  assert.match(page, /Object: "Product"/);
  assert.match(page, /Filter: &engine\.Filter\{Operator: engine\.FilterOperator\("gt"\), Field: "Price", Value: 0\}/);
  assert.equal(page.match(/services\.Data\.QueryMany/g).length, 1, 'preload must be one QueryMany');
  const fn = files.get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /Kind: engine\.EffectInfoScreen, Message: formula\.TextValue\("Paid"\)/);
  assert.match(files.get('go.mod'), /module gopublish\/demo-stores\/till-app/);
  assert.match(files.get('app/permissions.go'), /"Till\.Discount"/);
  assert.match(files.get('engine/engine.go'), /STUB engine API/);
});

test('generated Dart: one page file, smart widgets, binding keys', () => {
  const files = generate(samplePackage());
  const page = files.get('web/lib/pages/home_page.dart');
  assert.match(page, /class HomePage extends StatefulWidget/);
  assert.match(page, /SmartButton\(/);
  // A formula shows the server's answer, never its own text.
  assert.match(page, /textSource: GeneratedFormula\.text\('home\/title\/textSource'\)/);
  assert.doesNotMatch(page, /=@Product\.Name/);
  assert.match(page, /onClick: \(value\) => page\.run\(/);
  assert.match(files.get('web/pubspec.yaml'), /smart_widgets:/);
  assert.match(files.get('web/smart_widgets/lib/smart_widgets.dart'),
    /STUB smart_widgets package/);
});

test('unsupported component type fails clearly', () => {
  const pkg = clone(samplePackage());
  pkg.ui.pages[0].components[0].children[0].type = 'smart_mystery';
  assert.throws(() => generate(pkg),
    (error) => error instanceof CodegenError && /smart_mystery/.test(error.message));
});

test('unsupported action step fails clearly, never a placeholder', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    { name: 'NOSUCHSTEP', object: '', values: [] },
  ];
  assert.throws(() => generate(pkg), /unsupported action step NOSUCHSTEP/);
});

test('raw data call in an expression fails clearly', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/title/textSource'] = {
    kind: 'expression',
    expression: { kind: 'call', name: 'SUMIFS', args: [{ kind: 'literal', value: 'Product' }] },
  };
  assert.throws(() => generate(pkg), /SUMIFS is a data call/);
});

test('blocked data, secret values and non-deny permissions fail', () => {
  const blocked = clone(samplePackage());
  blocked.data.blocked = [{ key: 'home/grid', reason: 'unknown field' }];
  assert.throws(() => generate(blocked), /data\.json has 1 blocked/);

  const secret = clone(samplePackage());
  secret.manifest.password = 'hunter2';
  assert.throws(() => generate(secret), /secret value at package\.manifest\.password/);

  const open = clone(samplePackage());
  open.permissions.denyByDefault = false;
  assert.throws(() => generate(open), /denyByDefault/);
});

test('record steps, IF, LET and FOREACH generate readable Go', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    { name: 'LET', object: 'total', values: [{ kind: 'literal', value: 0 }] },
    {
      name: 'GETRECORD', object: 'Product', alias: 'product',
      fields: [{ field: 'Name', value: { kind: 'literal', value: 'Tea' } }],
    },
    {
      name: 'IF', object: '',
      values: [{
        kind: 'binary', operator: '>',
        left: { kind: 'reference', scope: 'variable', path: ['product', 'Price'], raw: 'product.Price' },
        right: { kind: 'literal', value: 0 },
      }],
      body: [{
        name: 'CREATERECORD', object: 'Sale', alias: 'sale',
        fields: [{ field: 'Total', value: { kind: 'reference', scope: 'variable', path: ['product', 'Price'], raw: 'product.Price' } }],
      }],
      elseBody: [{
        name: 'INFOSCREEN', object: '',
        message: { kind: 'literal', value: 'No price' }, body: [],
      }],
    },
    {
      name: 'FOREACH', object: 'Product', alias: 'item', fields: [],
      body: [{
        name: 'LET', object: 'total',
        values: [{
          kind: 'binary', operator: '+',
          left: { kind: 'reference', scope: 'variable', path: ['total'], raw: 'total' },
          right: { kind: 'reference', scope: 'variable', path: ['item', 'Price'], raw: 'item.Price' },
        }],
      }],
    },
  ];
  const fn = generate(pkg).get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /values\["total"\] = 0/);
  assert.match(fn, /services\.Data\.First\(ctx, session, "Product"/);
  assert.match(fn, /if formula\.Bool\(formula\.Greater\(formula\.Get\(values, "product", "Price"\), 0\)\)/);
  assert.match(fn, /services\.Records\.Create\(ctx, session, "Sale"/);
  assert.match(fn, /for _, item := range records \{/);
});

test('CONFIRMSCREEN is an effect with yes/no branch functions', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [{
    name: 'CONFIRMSCREEN', object: '',
    message: { kind: 'literal', value: 'Sure?' },
    body: [{ name: 'INFOSCREEN', object: '', message: { kind: 'literal', value: 'Yes' }, body: [] }],
    elseBody: [{ name: 'INFOSCREEN', object: '', message: { kind: 'literal', value: 'No' }, body: [] }],
  }];
  const files = generate(pkg);
  const fn = files.get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /Kind: engine\.EffectConfirmScreen/);
  assert.doesNotMatch(fn, /NeedsConfirm/);
  const answer = (name) => files.get([...files.keys()].find((path) =>
    path.startsWith('app/functions/home_pay_action_flows_click') && path.endsWith(`_${name}.go`)));
  assert.match(answer('yes'), /"Yes"/);
  assert.match(answer('no'), /"No"/);
  assert.match(files.get('app/app.go'), /"click__box1__yes"/);
});

test('REPEAT, STATE, TABLE, COLLECTION and nested formulas generate plain logic', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    { name: 'STATE', object: 'lastSale', values: [{ kind: 'literal', value: 'S1' }] },
    {
      name: 'REPEAT', object: '',
      values: [
        { kind: 'literal', value: true },
        { kind: 'literal', value: 2 },
        { kind: 'literal', value: 5 },
      ],
      body: [{ name: 'LET', object: 'tried', values: [{ kind: 'literal', value: 1 }] }],
    },
    {
      name: 'LET', object: 'items',
      values: [{
        kind: 'call', name: 'COLLECTION',
        args: [{ kind: 'literal', value: 'sizes' }, { kind: 'literal', value: 'S' }, { kind: 'literal', value: 'M' }],
      }],
    },
  ];
  pkg.data.tables = [{
    id: 't1', key: 'home/grid/table', kind: 'table', object: 'Product',
    columns: [{ field: 'Name', relationshipPath: ['Name'] }],
  }];
  pkg.data.tableBindings = [{ key: 'home/grid/table', sharedId: 't1' }];
  pkg.data.collections = [{
    key: 'home/grid/collection', kind: 'collection', name: 'sizes',
    items: [{ kind: 'literal', value: 'S' }],
  }];
  pkg.functions.bindings['home/grid/customButtons'] = {
    kind: 'nested',
    value: [{ label: 'Tea', action: 'INFOSCREEN("Tea")' }],
    converted: [{
      label: 'Tea',
      action: {
        kind: 'action',
        steps: [{ name: 'INFOSCREEN', object: '', message: { kind: 'literal', value: 'Tea' }, body: [] }],
      },
      price: {
        kind: 'expression',
        expression: { kind: 'reference', scope: 'object', path: ['Product', 'Price'], raw: 'Product.Price' },
      },
    }],
  };
  pkg.ui.pages[0].components[0].children[2].properties.customButtons = {
    kind: 'binding', phase: 'data', functionsKey: 'home/grid/customButtons',
  };
  const files = generate(pkg);
  const fn = files.get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /formula\.SetState\(values, "lastSale", "S1"\)/);
  assert.match(fn, /most := formula\.RepeatLimit\(5\)/);
  assert.match(fn, /55\*time\.Second/);
  assert.match(fn, /formula\.Collection\("S", "M"\)/);
  const page = files.get('app/pages/home.go');
  assert.match(page, /services\.Data\.Query\(ctx, session, engine\.Query\{ID: "t1", Object: "Product"/);
  assert.match(page, /values\["sizes"\] = formula\.Collection\("S"\)/);
  assert.match(page, /"home\/grid\/customButtons#0\.action"/);
  assert.ok([...files.keys()].some((path) => path.includes('custom_buttons')),
    'nested action gets its own function file');
  const dart = files.get('web/lib/pages/home_page.dart');
  assert.match(files.get('web/PARITY.md'), /smart_card_grid\.customButtons/);
  assert.match(page, /home\/grid\/customButtons#0\.action/);
});

test('a setting GO does not draw is a named gap, not a blocked publish', () => {
  const pkg = clone(samplePackage());
  pkg.ui.pages[0].components[0].children[0].properties.totallyUnknownProp = 'x';
  assert.throws(() => generate(pkg, { blockOnNeedsWidget: true }),
    /publish blocked: 1 dropped properties need widget support: smart_\w+\.totallyUnknownProp/);
  const files = generate(pkg);
  assert.match(files.get('web/PARITY.md'), /Needs widget \(gap\)[\s\S]*totallyUnknownProp/);
  assert.ok(uiGaps().some(({ key, count }) => /totallyUnknownProp$/.test(key) && count === 1));
});

test('host-handled and runtime-ignored dropped keys do not block', () => {
  const pkg = clone(samplePackage());
  const props = pkg.ui.pages[0].components[0].children[0].properties;
  props.layoutParentId = 'parent-1';
  props.visibleFormula = 'TRUE()';
  props.filterFormula = 'TRUE()';
  props.glassBlur = 4;
  props.tabletColumns = 3;
  const files = generate(pkg);
  const parity = files.get('web/PARITY.md');
  assert.match(parity, /## Host-handled[\s\S]*layoutParentId/);
  assert.match(parity, /## Runtime ignores[\s\S]*glassBlur/);
  assert.doesNotMatch(parity, /Needs widget/);
  // visibleFormula results drive binding visible state (SmartPageSession).
  assert.match(files.get('web/lib/pages/home_page.dart'), /page\.start\(/);
});

test('SIGNIN, GUESTLINK, VERIFYPIN, FLOW and CREATEPDF use the new api.go', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    {
      name: 'SIGNIN', object: '',
      values: [
        { kind: 'literal', value: 'user1' },
        { kind: 'literal', value: '1234' },
        { kind: 'literal', value: 'home' },
      ],
    },
    {
      name: 'GUESTLINK', object: 'SelfOrder', alias: 'guest',
      values: [{ kind: 'literal', value: 'rec1' }],
    },
    {
      name: 'IF', object: '',
      values: [{
        kind: 'call', name: 'VERIFYPIN',
        args: [{ kind: 'literal', value: '1234' }, { kind: 'literal', value: 'Manager' }],
      }],
      body: [{ name: 'FLOW', object: 'SendReceipt', values: [] }],
      elseBody: [],
    },
    {
      name: 'CREATEPDF', object: 'Receipt', alias: 'pdf',
      id: { kind: 'literal', value: 'rec1' },
    },
    {
      name: 'INFOSCREEN', object: '', style: 'danger', size: 'large',
      message: { kind: 'literal', value: 'Done' }, body: [],
    },
  ];
  const fn = generate(pkg).get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /services\.Sessions\.SignInPerson/);
  assert.match(fn, /services\.Guests\.GuestLink/);
  assert.match(fn, /services\.Permissions\.VerifyPersonPIN/);
  assert.match(fn, /Kind: engine\.EffectFlow, FlowAPI: "SendReceipt"/);
  assert.match(fn, /engine\.NeedsCreatePDF/);
  assert.match(fn, /Style: "danger", Size: "large"/);
});

test('WAIT splits the action into WaitRequest continuation segments', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    { name: 'LET', object: 'before', values: [{ kind: 'literal', value: 1 }] },
    {
      name: 'WAIT', object: '',
      values: [{ kind: 'literal', value: 2 }, { kind: 'literal', value: 30 }],
    },
    { name: 'LET', object: 'after', values: [{ kind: 'literal', value: 2 }] },
  ];
  const fn = generate(pkg).get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /switch inputs\.Continuation/);
  assert.match(fn, /result\.Wait = &engine\.WaitRequest\{Seconds: formula\.Int\(2\)\*60 \+ formula\.Int\(30\), ResumeStep: "wait1"\}/);
  assert.match(fn, /case "wait1":/);
});

test('flow definitions generate a Go state machine, not RunFlow', () => {
  const pkg = clone(samplePackage());
  pkg.functions.flows = [{
    apiName: 'AfterSale', label: 'After sale',
    elements: [
      { id: 1, type: 'Start', label: 'Start', config: {} },
      {
        id: 2, type: 'Assignment', label: 'Set total',
        config: {
          variable: 'Total',
          value: {
            kind: 'expression',
            expression: {
              kind: 'binary', operator: '*',
              left: { kind: 'reference', scope: 'object', path: ['Product', 'Price'], raw: 'Product.Price' },
              right: { kind: 'literal', value: 2 },
            },
          },
        },
      },
      { id: 3, type: 'End', label: 'End', config: {} },
    ],
    connectors: [
      { id: 'e0', from: 1, to: 2, kind: 'normal' },
      { id: 'e1', from: 2, to: 3, kind: 'normal' },
    ],
    resources: [{ name: 'Total', type: 'Variable', availableForOutput: true }],
    startConfig: {}, triggerSubscriptions: [],
  }];
  const flow = generate(pkg).get('app/flows/after_sale.go');
  assert.match(flow, /switch current/);
  assert.match(flow, /values\["Total"\] = formula\.Multiply/);
  assert.match(flow, /result\.Values\["Total"\] = values\["Total"\]/);
  assert.doesNotMatch(flow, /RunFlow/);
});

test('Dart pages use one SmartBindingController per component', () => {
  const page = generate(samplePackage()).get('web/lib/pages/home_page.dart');
  assert.match(page, /Map<String, SmartBindingController>/);
  assert.match(page, /binding: bindingFor\('pay'\)/);
  assert.match(page, /binding: bindingFor\('grid'\)/);
});

test('WAIT inside IF resumes only the taken branch, values snapshotted', () => {
  const pkg = clone(samplePackage());
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    { name: 'LET', object: 'before', values: [{ kind: 'literal', value: 1 }] },
    {
      name: 'IF', object: '',
      values: [{ kind: 'literal', value: true }],
      body: [
        {
          name: 'WAIT', object: '',
          values: [{ kind: 'literal', value: 1 }, { kind: 'literal', value: 0 }],
        },
        { name: 'LET', object: 'after', values: [{ kind: 'literal', value: 2 }] },
      ],
      elseBody: [{ name: 'LET', object: 'other', values: [{ kind: 'literal', value: 3 }] }],
    },
  ];
  const fn = generate(pkg).get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /__waitBranch1/);
  assert.match(fn, /for key, value := range values \{ result\.Values\[key\] = value \}/);
  assert.match(fn, /case "wait1":/);
});

test('every runtime flow element type generates', () => {
  const types = [
    'Start', 'Assignment', 'Decision', 'Create Records', 'CreateRecord',
    'HTTP Callout', 'Action', 'End', 'Get Records', 'Get Available Slots',
    'Update Records', 'Delete Records', 'Loop', 'Collection Filter',
    'Collection Sort', 'Transform', 'Parse JSON', 'Get Context',
    'Set Context', 'Clear Context', 'Subflow', 'Wait',
    'Roll Back Records', 'Custom Error', 'Publish Platform Event',
    'Orchestration Stage', 'Screen',
  ];
  const configFor = (type) => ({
    Assignment: { variable: 'Total', value: 1 },
    Decision: { outcomes: [] },
    'Create Records': { object: 'Product', fieldValues: [] },
    CreateRecord: { object: 'Product', fieldValues: [] },
    'HTTP Callout': { operation: 'Vendor.Create' },
    Action: { actionType: 'QuickAction' },
    'Get Records': { object: 'Product', outputVariable: 'found' },
    'Get Available Slots': { outputVariable: 'slots' },
    'Update Records': { object: 'Product', recordVariable: 'found', fieldValues: [{ field: 'Name', value: 'x' }] },
    'Delete Records': { object: 'Product', recordVariable: 'found' },
    Loop: { collection: 'found', loopVariable: 'item' },
    'Collection Filter': { collection: 'found', outputCollection: 'filtered', conditions: [{ field: 'Price', operator: 'GreaterThan', value: 0 }] },
    'Collection Sort': { collection: 'found', outputCollection: 'sorted', sortField: 'Price' },
    Transform: { collection: 'found', outputCollection: 'mapped', mappings: [{ sourceField: 'Name', targetField: 'Title' }] },
    'Parse JSON': { source: '{"a":1}', assignments: [{ path: 'a', outputVariable: 'parsed' }] },
    'Get Context': { contextApiName: 'Store', outputVariable: 'storeId' },
    'Set Context': { contextApiName: 'Store', recordId: 'abc' },
    'Clear Context': { contextApiName: 'Store' },
    Subflow: { flowApiName: 'Other' },
    Wait: { minutes: 1 },
    'Publish Platform Event': { eventApiName: 'SaleDone' },
    'Orchestration Stage': { statusVariable: 'stageStatus' },
    Screen: { page: 'home' },
    'Custom Error': { message: 'no' },
  }[type] ?? {});
  const pkg = clone(samplePackage());
  pkg.functions.flows = [{
    apiName: 'AllElements',
    elements: types.map((type, index) => ({
      id: index + 1, type, label: type, config: configFor(type),
    })),
    connectors: types.slice(0, -1).map((type, index) => ({
      id: `e${index}`, from: index + 1, to: index + 2, kind: 'normal',
    })),
    resources: [], startConfig: {}, triggerSubscriptions: [],
  }];
  const flow = generate(pkg).get('app/flows/all_elements.go');
  for (const type of types) assert.match(flow, new RegExp(`// ${type}`));
});

test('buildApp writes files and reports step timings', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'go-codegen-'));
  try {
    const { files, steps } = buildApp(samplePackage(), outDir,
      { skipGo: true, skipFlutter: true });
    assert.ok(files.size > 10);
    assert.deepEqual(steps.map((step) => step.name), ['generate']);
    assert.match(readFileSync(join(outDir, 'main.go'), 'utf8'), /app\.Register/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('buildApp fails clearly when a tool is missing', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'go-codegen-'));
  try {
    assert.throws(
      () => buildApp(samplePackage(), outDir,
        { skipFlutter: true, gofmt: 'definitely-not-a-real-binary' }),
      /gofmt failed: definitely-not-a-real-binary not found/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('absolute runtimePath is rejected, never emitted in go.mod', () => {
  assert.throws(
    () => generate(samplePackage(), { runtimePath: '/root/workspace/apps/go-runtime' }),
    /repo-relative/);
  assert.match(generate(samplePackage()).get('go.mod'),
    /replace .* => \.\/apps\/go-runtime/);
});

test('generated Go compiles and vets clean', (t) => {
  let goVersion;
  try {
    goVersion = execFileSync('go', ['version'], { encoding: 'utf8' });
  } catch {
    t.skip('go toolchain not on PATH');
    return;
  }
  assert.match(goVersion, /go1\./);
  const outDir = mkdtempSync(join(tmpdir(), 'go-codegen-'));
  try {
    // Generated go.mod replace is repo-relative (apps/go-runtime).
    // Link that path inside the output dir to the real runtime:
    // repo root in a merged clone, sibling worktree before merge.
    const repoRoot = new URL('../../../', import.meta.url).pathname;
    const runtimeDir = [
      join(repoRoot, 'apps/go-runtime'),
      join(repoRoot, '../One-engine-go-runtime/apps/go-runtime'),
    ].find((dir) => existsSync(join(dir, 'go.mod')));
    if (!runtimeDir) {
      t.skip('apps/go-runtime not present (pre-merge, no sibling worktree)');
      return;
    }
    writeFiles(generate(samplePackage()), outDir);
    assert.match(readFileSync(join(outDir, 'go.mod'), 'utf8'),
      /replace .* => \.\/apps\/go-runtime/);
    mkdirSync(join(outDir, 'apps'), { recursive: true });
    symlinkSync(runtimeDir, join(outDir, 'apps/go-runtime'), 'dir');
    execFileSync('gofmt', ['-l', '.'], { cwd: outDir, encoding: 'utf8' })
      .trim().split('\n').filter(Boolean)
      .forEach((file) => assert.fail(`gofmt would change ${file}`));
    execFileSync('go', ['vet', './...'], { cwd: outDir, encoding: 'utf8' });
    execFileSync('go', ['build', './...'], { cwd: outDir, encoding: 'utf8' });
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('page parts are named, tapped and recoloured by actions', () => {
  const pkg = clone(samplePackage());
  const parts = (list) => list.flatMap((item) => [item, ...parts(item.children ?? [])]);
  const pay = parts(pkg.ui.pages[0].components).find((item) => item.id === 'pay');
  pay.stateName = 'Pay_Button';
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [
    { name: 'PROPERTY', object: 'pay_button.Caption', values: [{ kind: 'literal', value: 'Paid' }] },
    { name: 'PROPERTY', object: 'pay_button.BackgroundColor', values: [{ kind: 'literal', value: '#000' }] },
  ];
  const page = generate(pkg).get('web/lib/pages/home_page.dart');
  assert.match(page, /'pay': 'Pay_Button',/);
  assert.match(page, /label: GeneratedFormula\.caption\('~home\/pay\/caption'\) \?\? 'Pay'/);
  assert.match(page, /backgroundColor: GeneratedFormula\.look\('~home\/pay\/backgroundcolor'\) \?\? '#16a34a'/);
});

test('SCREEN with a tab says whether it may open the page', () => {
  const pkg = clone(samplePackage());
  const screen = (modeGiven) => ({ name: 'SCREEN', object: 'home',
    screen: { page: 'home', mode: 'current', modeGiven, multiPage: 'Pages', tab: 3 } });
  pkg.functions.bindings['home/pay/actionFlows'].events.click.steps = [screen(false), screen(true)];
  const fn = generate(pkg).get('app/functions/home_pay_action_flows_click.go');
  assert.match(fn, /Page: "home", Component: "Pages", Tab: "3"/);
  assert.match(fn, /Page: "home", Mode: "current", Component: "Pages", Tab: "3"/);
});

test('start, Page Load, Public Subs and live lists belong to the page', () => {
  const pkg = clone(samplePackage());
  const parts = (list) => list.flatMap((item) => [item, ...parts(item.children ?? [])]);
  parts(pkg.ui.pages[0].components).find((item) => item.id === 'grid').properties.liveRefreshEnabled = true;
  const events = pkg.functions.bindings['home/pay/actionFlows'].events;
  for (const name of ['sub_Take', 'pageLoad', 'start']) events[name] = { steps: [] };
  const page = generate(pkg).get('web/lib/pages/home_page.dart');
  assert.match(page, /opens: <SmartPageAction>\[\s+SmartPageAction\('pay', 'home\/pay\/actionFlows', 'start'\),\s+SmartPageAction\('pay', 'home\/pay\/actionFlows', 'pageLoad'\)/);
  assert.match(page, /subs: <SmartPageAction>\[\s+SmartPageAction\('pay', 'home\/pay\/actionFlows', 'sub_Take'\)/);
  assert.match(page, /live: <String>\['grid'\]/);
});
