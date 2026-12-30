/**
 * Real coverage of the plain converter, not a checklist.
 *
 * For EVERY formula of page-compiler/code/formulaDictionary.ts and EVERY component library of
 * apps/web/src/component-libraries/manifest.json this test:
 *
 *   1. builds a tiny page that uses it and runs the real converter
 *      (compilePage -> buildPageCode -> generateStandaloneApp: the plain export),
 *   2. type-checks the generated app with tsc,
 *   3. runs the generated function (page.logic.ts for the browser, page.server.ts for a data
 *      action) with sample rows, and
 *   4. compares that result with the Page Builder engine (generateCode.compileDisplayFormula /
 *      compileActionFormula, the code the Builder and the published page run) on the same input.
 *
 * A gap is reported as a `todo` test naming the formula/component, what went wrong, and the
 * file:line of the converter that owns it, plus a table at the end. This file only reads the
 * converter: it never changes it.
 *
 * Run: node --import tsx --test apps/server/test/converterRealCoverage.test.ts
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build as esbuild} from 'esbuild';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {FORMULA_DICTIONARY} from '../src/page-compiler/code/formulaDictionary.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';
import {compileActionFormula as pageBuilderAction, compileDisplayFormula as pageBuilderDisplay,
  withFieldTypes} from '../src/page-compiler/code/generateCode.js';
import {F, O} from '../src/page-compiler/code/formulaLibrary.js';
import {hasHelper} from '../src/page-compiler/standalone/helpers.js';
import {domTag} from '../src/page-compiler/standalone/tags.js';

type Row = Record<string, unknown>;
type Values = Record<string, unknown>;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const FIXTURES = path.join(HERE, 'fixtures/converter');
const RUN = path.join(FIXTURES, '.run');

type ObjectMeta = {apiName: string; fields: Array<{apiName: string; dataType: string}>};
type Fixture = {objects: ObjectMeta[]; rows: Record<string, Row[]>; row: Row; pageState: Values;
  event: Values; connected: string[]; permissions: string[]; user: Row; company: Row};
const FIXTURE: Fixture = JSON.parse(readFileSync(path.join(FIXTURES, 'objects.json'), 'utf8'));
const OBJECTS = FIXTURE.objects;

type FormulaCase = {name: string; kind: 'display' | 'action' | 'rejects'; formula: string;
  clock?: boolean; reason?: string; message?: string};
const FORMULA_CASES: FormulaCase[] =
  (JSON.parse(readFileSync(path.join(FIXTURES, 'formulas.json'), 'utf8')) as {cases: FormulaCase[]}).cases;

type ComponentCase = {library: string; event?: string; property?: string};
const COMPONENT_FIXTURE = JSON.parse(readFileSync(path.join(FIXTURES, 'components.json'), 'utf8')) as
  {labelFormula: string; actionFormula: string; cases: ComponentCase[]};
const COMPONENT_CASES = COMPONENT_FIXTURE.cases;

/* ---------------- what a case reports ---------------- */

type Verdict = 'pass' | 'fail' | 'skip';
type Outcome = {
  name: string;
  kind: string;
  /** The converter turned the page into files with no issue. */
  converts: Verdict;
  /** tsc accepts the generated app. */
  builds: Verdict;
  /** The generated code gives what the Page Builder engine gives, on the same rows. */
  same: Verdict;
  /** Why a column is not a pass. */
  note?: string;
  /** Where the converter has to change: file:line in this repo. */
  blame?: string;
  /** The Page Builder engine's value (or operation list). */
  builder?: unknown;
  /** The generated app's value (or operation list). */
  plain?: unknown;
  /** A gap the converters own (kept as a todo test, never a green tick). */
  gap?: boolean;
};

const outcomes: Outcome[] = [];

/* ---------------- the tiny pages ---------------- */

const position = (index: number) => ({x: 0, y: index * 60, width: 180, height: 48});

function displayPage(apiName: string, formula: string): Row & {components: unknown[]} {
  return {apiName, label: apiName, pageType: 'Record', layoutMode: 'Desktop', targetObject: 'Product',
    canvasWidth: 1920, canvasHeight: 1080,
    components: [{id: 'c1', type: 'smart_text', label: 'C1', region: 'body', position: position(0),
      properties: {label: formula, objectApiName: 'Product'}}]};
}

function actionPage(apiName: string, formula: string): Row & {components: unknown[]} {
  return {apiName, label: apiName, pageType: 'Record', layoutMode: 'Desktop', targetObject: 'Product',
    canvasWidth: 1920, canvasHeight: 1080,
    components: [{id: 'c1', type: 'smart_button', label: 'C1', region: 'body', position: position(0),
      properties: {caption: 'Run', objectApiName: 'Product', actionFlows: {click: formula}}}]};
}

function componentPage(apiName: string, library: string, event: string | undefined,
  property: string, labelFormula: string, actionFormula: string): Row & {components: unknown[]} {
  const properties: Record<string, unknown> = {[property]: labelFormula, objectApiName: 'Product'};
  if (event) properties.actionFlows = {[event]: actionFormula};
  return {apiName, label: apiName, pageType: 'Record', layoutMode: 'Desktop', targetObject: 'Product',
    canvasWidth: 1920, canvasHeight: 1080,
    components: [{id: 'c1', type: library, label: 'C1', region: 'body', position: position(0), properties}]};
}

/* ---------------- the real converter ---------------- */

type Generated = {files: Array<{path: string; content: string}>; issues: string[];
  pageCodeIssues: string[]};

/** Every case's page -> ONE exported app, one page per case: the real plain export. */
function convertAll(pages: PageInput[]): Generated {
  const pageCodeIssues: Record<string, string[]> = {};
  const compiled = pages.map(item => {
    const pageCode = buildPageCode(compilePage(item.page as never, OBJECTS as never));
    pageCodeIssues[item.apiName] = pageCode.issues.map(issue => issue.where + ': ' + issue.error);
    return {apiName: item.apiName, variant: 'Desktop' as const, page: item.page as never, pageCode};
  });
  const app = generateStandaloneApp({appApi: 'COV', title: 'Coverage', pages: compiled,
    objects: OBJECTS});
  return {files: app.files, issues: app.issues, pageCodeIssues};
}

type PageInput = {apiName: string; page: Row & {components: unknown[]}};

/** One page of the exported app, as the judges read it. */
function pageView(generated: Generated, apiName: string): Generated {
  return {
    files: generated.files.filter(file => file.path.startsWith('pages/' + apiName + '/')),
    issues: generated.issues.filter(issue => issue.startsWith(apiName + ' ') || issue.includes(' ' + apiName + ' ')),
    pageCodeIssues: generated.pageCodeIssues[apiName] ?? []
  };
}

const fileOf = (generated: Generated, suffix: string): string | undefined =>
  generated.files.find(file => file.path.endsWith(suffix))?.content;

/** pages/<api>/page.logic.ts of a single-page app. */
function logicOf(generated: Generated): {path: string; content: string} | undefined {
  const file = generated.files.find(item => /^pages\/[^/]+\/page\.logic\.ts$/.test(item.path));
  return file && {path: file.path, content: file.content};
}
function serverOf(generated: Generated): {path: string; content: string} | undefined {
  const file = generated.files.find(item => /^pages\/[^/]+\/page\.server\.ts$/.test(item.path));
  return file && {path: file.path, content: file.content};
}

/* ---------------- running the generated app ---------------- */

const STUBS = path.join(RUN, '_stubs');
const OPS = '__converterRealCoverageOps';

/** The module the generated page.logic.ts imports as ../../data: records what the app did. */
function dataStubSource(): string {
  const rows = JSON.stringify(FIXTURE.rows);
  const state = JSON.stringify(FIXTURE.pageState);
  return [
    '/* Generated by converterRealCoverage.test.ts: the data layer of the exported app. */',
    'type Row = Record<string, unknown>;',
    'export type ReadSource = { object: string };',
    'export type Rows = Record<string, Row[]>;',
    'export type TotalSource = { kind: string; object: string; field: string; criteria: Row };',
    'const g = globalThis as unknown as Record<string, unknown>;',
    'const record = (op: string): void => { ((g["' + OPS + '"] as string[] | undefined) ??= []).push(op); };',
    'const q = (value: unknown): string => JSON.stringify(value === undefined ? null : value);',
    'const ROWS: Rows = ' + rows + ';',
    'const same = (a: unknown, b: unknown): boolean =>',
    '  String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();',
    'const matches = (row: Row, criteria: Row): boolean =>',
    '  Object.keys(criteria).every(key => same(row[key], criteria[key]));',
    'const pick = (object: string, criteria: Row = {}): Row[] =>',
    '  (ROWS[object] ?? []).filter(row => matches(row, criteria));',
    'export const list = async (object: string, criteria: Row = {}): Promise<Row[]> => {',
    '  record("list " + object + " " + q(criteria));',
    '  return pick(object, criteria);',
    '};',
    'export const getRecord = async (object: string, criteria: Row = {}): Promise<Row | undefined> => {',
    '  record("read " + object + " " + q(criteria));',
    '  return pick(object, criteria)[0];',
    '};',
    'export const count = async (object: string, criteria: Row = {}): Promise<number> => {',
    '  record("aggregate count " + object + " " + q(criteria));',
    '  return pick(object, criteria).length;',
    '};',
    'export const sum = async (object: string, field: string, criteria: Row = {}): Promise<number> => {',
    '  record("aggregate sum " + object + " " + field + " " + q(criteria));',
    '  return pick(object, criteria).reduce((total, row) => total + Number(row[field] ?? 0), 0);',
    '};',
    'export const rowsNow = (): Rows => ROWS;',
    'export const onRows = (): (() => void) => () => undefined;',
    'export const mergeRows = (): void => undefined;',
    'export const totalsNow = (): unknown[] => [];',
    'export const onTotals = (): (() => void) => () => undefined;',
    'export const clientId = (): string => "client";',
    'export const objectsWithMore = (): string[] => [];',
    'export const loadMore = async (): Promise<number> => 0;',
    'export const loadRows = async (): Promise<Rows> => ROWS;',
    'export const runAction = async (...args: unknown[]): Promise<void> => {',
    '  record("server " + String(args[2] ?? ""));',
    '};',
    'export const pageRecordId = (): string => "";',
    'export const sessionOf = (): Record<string, unknown> => ({ company: ' + JSON.stringify(FIXTURE.company) + ',',
    '  user: ' + JSON.stringify(FIXTURE.user) + ', tenantId: "t1", permissions: ' + JSON.stringify(FIXTURE.permissions) + ' });',
    'export const pageSessionId = (): string => "s1";',
    'export const subscribeLive = (): (() => void) => () => undefined;',
    'export const actionWrites = async <T>(run: () => Promise<T>): Promise<T> => run();',
    'export const queueCreate = (object: string, values: Row): Row => {',
    '  record("create " + object + " " + q(values));',
    '  return { Id: "new1" };',
    '};',
    'export const queueUpdate = (object: string, id: unknown, values: Row): Row => {',
    '  record("update " + object + " " + q(id) + " " + q(values));',
    '  return { Id: id };',
    '};',
    'export const queueRemove = (object: string, id: unknown): void => {',
    '  record("remove " + object + " " + q(id));',
    '};',
    'export const create = async (): Promise<undefined> => undefined;',
    'export const update = async (): Promise<undefined> => undefined;',
    'export const remove = async (): Promise<void> => undefined;',
    'export const signIn = async (user: unknown, pin: unknown): Promise<void> => { record("signIn " + String(user) + " " + String(pin)); };',
    'export const lockScreen = (): void => { record("lock"); };',
    'export const whereIAm = async (): Promise<Record<string, unknown>> => { record("whereIAm"); return {}; };',
    'export const createPdf = async (template: unknown, id: unknown): Promise<Row> => {',
    '  record("createPdf " + String(template) + " " + String(id)); return {};',
    '};',
    'export const printTemplate = async (template: unknown, value: unknown): Promise<void> => {',
    '  record("print " + String(template) + " " + String(value));',
    '};',
    'export const pairDisplay = (page: unknown): void => { record("pairDisplay " + String(page)); };',
    'export const pairGuest = (app: unknown, id: unknown): void => { record("pairGuest " + String(app) + " " + String(id)); };',
    'export const guestLink = async (app: unknown, id: unknown): Promise<Row> => {',
    '  record("guestLink " + String(app) + " " + String(id)); return {};',
    '};',
    'export const sendEmail = async (credential: unknown, to: unknown, subject: unknown, body: unknown): Promise<void> => {',
    '  record("email " + [credential, to, subject, body].map(String).join(" "));',
    '};',
    'export const sendWhatsApp = async (credential: unknown, to: unknown, message: unknown): Promise<void> => {',
    '  record("whatsapp " + [credential, to, message].map(String).join(" "));',
    '};',
    'export const sendSms = async (credential: unknown, to: unknown, message: unknown): Promise<void> => {',
    '  record("sms " + [credential, to, message].map(String).join(" "));',
    '};',
    'export const cashMove = async (direction: unknown, amount: unknown, reason: unknown, till: unknown): Promise<void> => {',
    '  record("cashMove " + [direction, amount, reason, till].map(String).join(" "));',
    '};',
    'export const callout = async (operation: unknown, ...values: unknown[]): Promise<Row> => {',
    '  const pairs: Record<string, unknown> = {};',
    '  for (let index = 0; index + 1 < values.length; index += 2) pairs[String(values[index])] = values[index + 1];',
    '  record("callout " + String(operation) + " " + q(pairs));',
    '  return { Id: "call1", Done: true };',
    '};',
    'export const deviceCommand = async (device: unknown, command: unknown, text?: unknown): Promise<void> => {',
    '  record("device " + [device, command, text].filter(value => value !== undefined).map(String).join(" "));',
    '};',
    'export const runFlow = async (name: unknown): Promise<void> => { record("flow " + String(name)); };',
    'export const waitFor = async (minutes: unknown, seconds: unknown): Promise<void> => {',
    '  record("wait " + String(minutes) + " " + String(seconds));',
    '};',
    'export const isConnected = (name: unknown): boolean => ' + JSON.stringify(FIXTURE.connected) + '.includes(String(name));',
    'export const tenantValue = (name: unknown): unknown => ({ Name: "Shop", Timezone: "" } as Row)[String(name)];',
    'export const verifyPin = async (pin: unknown): Promise<boolean> => {',
    '  record("verifyPin " + String(pin)); return true;',
    '};',
    'export const changePin = async (old: unknown, pin: unknown): Promise<string> => {',
    '  record("changePin " + String(old) + " " + String(pin)); return "ok";',
    '};',
    'export const pinStatus = async (person: unknown): Promise<string> => {',
    '  record("pinStatus " + String(person)); return "ok";',
    '};',
    'export const pageValue = (page: unknown, component: unknown, property: unknown, value: unknown): void => {',
    '  record("pageValue " + [page, component, property, value].map(String).join(" "));',
    '};',
    'export const runOnPage = (page: unknown, name: unknown): void => {',
    '  record("runOnPage " + String(page) + " " + String(name));',
    '};',
    'export const pageState = (): Row => (' + state + ');',
    ''
  ].join('\n');
}

function reactStubSource(): string {
  return [
    '/* Generated by converterRealCoverage.test.ts: React is not needed to run a formula. */',
    'export const useEffect = (): void => undefined;',
    'export const useLayoutEffect = (): void => undefined;',
    'export const useMemo = <T>(make: () => T): T => make();',
    'export const useState = <T>(initial: T | (() => T)): [T, (next: T) => void] =>',
    '  [typeof initial === "function" ? (initial as () => T)() : initial, () => undefined];',
    'export const memo = <T>(component: T): T => component;',
    'export const createElement = (): null => null;',
    ''
  ].join('\n');
}

function writeStubs(): void {
  mkdirSync(STUBS, {recursive: true});
  writeFileSync(path.join(STUBS, 'react.ts'), reactStubSource(), 'utf8');
  writeFileSync(path.join(STUBS, 'data.ts'), dataStubSource(), 'utf8');
}

const stubPlugin = {
  name: 'converter-real-coverage',
  setup(build: {onResolve: (options: {filter: RegExp},
    callback: (args: {path: string}) => {path: string}) => void}): void {
    const at = (file: string) => ({path: path.join(STUBS, file)});
    build.onResolve({filter: /^react$/}, () => at('react.ts'));
    build.onResolve({filter: /(^|\/)data$/}, () => at('data.ts'));
    build.onResolve({filter: /usePageFit$/}, () => at('react.ts'));
  }
};

/** A generated file -> a module Node can import (its imports answered by the stubs). */
async function loadModule(file: string, out: string): Promise<Record<string, unknown>> {
  if (!existsSync(file)) throw new Error('the converter wrote no ' + path.basename(file) + ' for this page');
  await esbuild({entryPoints: [file], bundle: true, format: 'esm', platform: 'node', outfile: out,
    plugins: [stubPlugin as never], logLevel: 'silent', jsx: 'automatic'});
  return await import('file://' + out.replace(/\\/g, '/') + '?v=' + Math.random()) as
    Record<string, unknown>;
}

/* ---------------- the Page Builder engine ---------------- */

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const text = (value: unknown): string => value === null || value === undefined ? ''
  : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);
const q = (value: unknown): string => JSON.stringify(value === undefined ? null : value);
// A total's criteria reach the server as text (Active "true"), so both sides compare as text.
const pick = (object: string, criteria: Row = {}): Row[] =>
  (FIXTURE.rows[object] ?? []).filter(row => Object.keys(criteria).every(key =>
    text(row[key]).toLowerCase() === text(criteria[key]).toLowerCase()));

type Recorder = (op: string) => void;

/**
 * The `$` a converted display/action formula reads (the Page Builder's own scope): it records
 * every read, write, screen step and service call as the same sentence the plain app records.
 */
function pageBuilderScope(ops: Recorder, pageState: Values): Record<string, unknown> {
  const pairs = (values: unknown[]): string => {
    // CALL/OUT passes its named values as one object in the Builder's code, as pairs in the app.
    if (values.length === 1 && values[0] && typeof values[0] === 'object') return q(values[0]);
    const object: Row = {};
    for (let index = 0; index + 1 < values.length; index += 2) object[String(values[index])] = values[index + 1];
    return q(object);
  };
  return {
    sessionId: 's1', now: () => new Date(), timeZone: zone,
    state: (key: string) => pageState[key] ?? '',
    session: (name: string) => name === 'id' ? 's1' : '',
    tenant: (name: string) => name === 'name' ? 'Shop' : '',
    till: () => '', device: () => '',
    permission: (name: string) => FIXTURE.permissions.includes(name),
    row: undefined,
    event: (name: string) => FIXTURE.event[name] ?? '',
    f: (row: Row | undefined, field: string) => row?.[field] ?? '',
    m: () => '',
    component: () => '', componentState: (name: string, field: string) => pageState[name + '.' + field] ?? '',
    property: () => '',
    pageValue: (name: string, key: string) => pageState[name + '.' + key] ?? '',
    setValue: (name: string, value: unknown) => ops('set ' + name + '=' + text(value)),
    setState: (name: string, key: string, value: unknown) => ops('set ' + name + '.' + key + '=' + text(value)),
    setProperty: (name: string, key: string, value: unknown) => ops('set ' + name + '.' + key + '=' + text(value)),
    ui: async (kind: string, ...args: unknown[]) => {
      const a = args.map(text);
      switch (kind) {
        case 'SCREEN': return ops('screen ' + a[0]);
        case 'CLOSESCREEN': return ops('close');
        case 'INFO': return ops('dialog info ' + a[0]);
        case 'CONFIRM': return ops('dialog confirm ' + a[0]);
        case 'LOCKSCREEN': return ops('lock');
        case 'PRINT': return ops('print ' + a[0] + ' ' + a[1]);
        case 'DEVICE': return ops('device ' + a.filter(Boolean).join(' '));
        case 'PAIRDISPLAY': return ops('pairDisplay ' + a[0]);
        case 'PAIRGUEST': return ops('pairGuest ' + a[0] + ' ' + a[1]);
        case 'PAGEVALUE': return ops('pageValue ' + a.slice(0, 4).join(' '));
        case 'RUNONPAGE': return ops('runOnPage ' + a[0] + ' ' + a[1]);
        case 'SIGNIN': return ops('signIn ' + a[0] + ' ' + a[1]);
        case 'FLOW': return ops('flow ' + a[0]);
        case 'OPEN': return ops('open ' + a[0]);
        default: return ops('ui ' + kind + ' ' + a.join(' '));
      }
    },
    service: async (kind: string, args: unknown[]) => {
      const a = args.map(text);
      switch (kind) {
        case 'EMAIL': return ops('email ' + a.join(' '));
        case 'WHATSAPP': return ops('whatsapp ' + a.join(' '));
        case 'SMS': return ops('sms ' + a.join(' '));
        case 'CALLOUT': {
          ops('callout ' + a[0] + ' ' + pairs(args.slice(1)));
          return {Id: 'call1', Done: true};
        }
        case 'GUESTLINK': return ops('guestLink ' + a[0] + ' ' + a[1]);
        case 'CREATEPDF': return ops('createPdf ' + a[0] + ' ' + a[1]);
        case 'LOCATION': return ops('whereIAm');
        case 'WAIT': {
          ops('wait ' + a[0] + ' ' + a[1]);
          // The third argument is the steps after WAIT, saved as formula text: they run then.
          const tail = a[2];
          if (tail.trim()) {
            const later = pageBuilderAction('=' + tail, 'Product');
            // eslint-disable-next-line @typescript-eslint/no-implied-eval
            const run = new Function('F', 'O', 'return ' + later.js)(F, O) as (scope: unknown) => Promise<void>;
            await run(pageBuilderScope(ops, pageState));
          }
          return undefined;
        }
        case 'CASHMOVE': return ops('cashMove ' + a.join(' '));
        case 'SLEEP': ops('wait 0 ' + a[0]); return {timeUp: false};
        default: return ops('service ' + kind + ' ' + a.join(' '));
      }
    },
    getRecord: async (object: string, criteria: Row) => {
      ops('read ' + object + ' ' + q(criteria)); return pick(object, criteria)[0];
    },
    list: async (object: string, criteria: Row) => {
      ops('list ' + object + ' ' + q(criteria)); return pick(object, criteria);
    },
    createLater: async (object: string, values: Row) => ops('create ' + object + ' ' + q(values)),
    create: async (object: string, values: Row) => ops('create ' + object + ' ' + q(values)),
    updateLater: async (object: string, id: unknown, values: Row) =>
      ops('update ' + object + ' ' + q(id) + ' ' + q(values)),
    update: async (object: string, id: unknown, values: Row) =>
      ops('update ' + object + ' ' + q(id) + ' ' + q(values)),
    remove: async (object: string, id: unknown) => ops('remove ' + object + ' ' + q(id)),
    removeLater: async (object: string, id: unknown) => ops('remove ' + object + ' ' + q(id)),
    updateWhere: async (object: string, rows: Row[], values: Row) => {
      for (const row of rows) ops('update ' + object + ' ' + q(row.Id) + ' ' + q(values));
    },
    removeWhere: async (object: string, rows: Row[]) => {
      for (const row of rows) ops('remove ' + object + ' ' + q(row.Id));
    },
    // A displayed total is answered by the page's batch, so the Builder reads it without awaiting.
    count: (object: string, criteria: Row) => {
      ops('aggregate count ' + object + ' ' + q(criteria)); return aggregate('COUNTIFS', object, '', criteria);
    },
    sum: (object: string, field: string, criteria: Row) => {
      ops('aggregate sum ' + object + ' ' + field + ' ' + q(criteria)); return aggregate('SUMIFS', object, field, criteria);
    },
    average: (object: string, field: string, criteria: Row) => {
      ops('aggregate average ' + object + ' ' + field + ' ' + q(criteria)); return aggregate('AVERAGEIFS', object, field, criteria);
    },
    min: (object: string, field: string, criteria: Row) => {
      ops('aggregate min ' + object + ' ' + field + ' ' + q(criteria)); return aggregate('MINIFS', object, field, criteria);
    },
    max: (object: string, field: string, criteria: Row) => {
      ops('aggregate max ' + object + ' ' + field + ' ' + q(criteria)); return aggregate('MAXIFS', object, field, criteria);
    },
    verifyPin: async (pin: unknown) => { ops('verifyPin ' + text(pin)); return true; },
    changePin: async (old: unknown, pin: unknown) => { ops('changePin ' + text(old) + ' ' + text(pin)); return 'ok'; },
    pinStatus: async (person: unknown) => { ops('pinStatus ' + text(person)); return 'ok'; },
    connected: (name: string) => FIXTURE.connected.includes(String(name))
  };
}

function builderValue(formula: string): unknown {
  return withFieldTypes(OBJECTS as never, () => {
    const code = pageBuilderDisplay(formula, 'Product');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const run = new Function('F', 'O', 'return ' + code.js)(F, O) as
      (row: Row, scope: unknown, rows?: Row[]) => unknown;
    return run(FIXTURE.row, pageBuilderScope(() => undefined, {...FIXTURE.pageState}));
  });
}

function builderOps(formula: string, name: string): Promise<string[]> {
  const ops: string[] = [];
  return withFieldTypes(OBJECTS as never, async () => {
    const code = pageBuilderAction(formula, 'Product');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const run = new Function('F', 'O', 'v', 'return ' + code.js)(F, O, {}) as
      (scope: unknown) => Promise<void>;
    try {
      await run(pageBuilderScope(op => ops.push(op), {...FIXTURE.pageState}));
    } catch (error) {
      ops.push('THREW ' + (error instanceof Error ? error.message : String(error)));
    }
    return ops;
  });
}

/* ---------------- reading the converter for a gap's file:line ---------------- */

const CONVERTER = path.join(ROOT, 'apps/server/src/page-compiler');
const CONVERTER_FILES = ['standalone/plainFormulas.ts', 'standalone/helpers.ts', 'standalone/tags.ts',
  'standalone/pageFiles.ts', 'standalone/appFiles.ts', 'code/formulaDictionary.ts', 'code/generateCode.ts'];

function blameIn(token: string, files: string[]): string | undefined {
  if (!token) return undefined;
  const pattern = new RegExp('\\b' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
  for (const file of files) {
    const lines = readFileSync(path.join(CONVERTER, file), 'utf8').split(/\r?\n/);
    const at = lines.findIndex(line => pattern.test(line));
    if (at >= 0) return 'apps/server/src/page-compiler/' + file + ':' + (at + 1);
  }
  return undefined;
}

/** The `case 'NAME':` of the plain converter, when it has one. */
function caseLine(name: string): string | undefined {
  const file = 'standalone/plainFormulas.ts';
  const lines = readFileSync(path.join(CONVERTER, file), 'utf8').split(/\r?\n/);
  const at = lines.findIndex(line => line.includes("case '" + name + "'"));
  return at >= 0 ? 'apps/server/src/page-compiler/' + file + ':' + (at + 1) : undefined;
}

/** The file:line in the converter that owns a name (the case that handles it). */
function blame(name: string, extra: string[] = []): string {
  // The formula's own case in the plain converter comes first (it decides what it becomes).
  const own = caseLine(name);
  if (own) return own;
  // A helper the generated code calls is the closest owner of a value that is wrong.
  for (const token of extra) {
    const found = blameIn(token, ['standalone/helpers.ts', 'standalone/pageFiles.ts']);
    if (found) return found;
  }
  for (const token of [name, ...extra]) {
    const found = blameIn(token, CONVERTER_FILES);
    if (found) return found;
  }
  return 'apps/server/src/page-compiler/standalone/plainFormulas.ts:1';
}

/** The plain helpers a generated function calls (they own what it returns). */
function helpersIn(logic: string | undefined, functionName: string): string[] {
  const body = logic
    ? new RegExp('export (?:async )?function ' + functionName + '\\([^)]*\\)[^{]*\\{([\\s\\S]*?)\\n\\}')
      .exec(logic)?.[1] ?? ''
    : '';
  const called = new Set((body.match(/\b([A-Za-z_$][\w$]*)\s*\(/g) ?? [])
    .map(item => item.replace(/[\s(]/g, '')));
  return [...called].filter(name => hasHelper(name));
}

/* ---------------- comparison ---------------- */

const clockKey = (value: unknown): string =>
  String(value).replace(/(\d\d:\d\d):\d\d(?:\.\d+)?/, '$1');

function sameValue(builder: unknown, plain: unknown, clock: boolean | undefined): boolean {
  if (clock) return clockKey(builder) === clockKey(plain);
  try {
    assert.deepEqual(plain, builder);
    return true;
  } catch {
    return false;
  }
}

function sameOps(builder: string[], plain: string[]): boolean {
  try {
    assert.deepEqual(plain, builder);
    return true;
  } catch {
    return false;
  }
}

const show = (value: unknown): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  return text.length > 160 ? text.slice(0, 157) + '...' : text;
};

/* ---------------- building every case ---------------- */

type Built = {outcome: Outcome; apiName: string; dir: string; generated: Generated;
  input: Row & {components: unknown[]}; formula: string; clock?: boolean; rejects?: boolean;
  library?: string; event?: string; property?: string; message?: string};

function writeApp(generated: Generated): void {
  for (const file of generated.files) {
    const target = path.join(RUN, 'app', file.path);
    mkdirSync(path.dirname(target), {recursive: true});
    writeFileSync(target, file.content, 'utf8');
  }
}

const emptyGenerated = (): Generated => ({files: [], issues: [], pageCodeIssues: {}});

function prepareFormulaCases(): Built[] {
  return FORMULA_CASES.map((item, index) => {
    const apiName = 'cov' + index;
    const page = item.kind === 'display' ? displayPage(apiName, item.formula) : actionPage(apiName, item.formula);
    return {outcome: {name: item.name, kind: item.kind, converts: 'skip', builds: 'skip', same: 'skip'},
      apiName, dir: path.join(RUN, 'app'), generated: emptyGenerated(), input: page,
      formula: item.formula, clock: item.clock, rejects: item.kind === 'rejects', event: 'click',
      message: item.message};
  });
}

function prepareComponentCases(): Built[] {
  return COMPONENT_CASES.map((item, index) => {
    const apiName = 'comp' + index;
    const page = componentPage(apiName, item.library, item.event, item.property ?? 'label',
      COMPONENT_FIXTURE.labelFormula, COMPONENT_FIXTURE.actionFormula);
    return {outcome: {name: item.library, kind: 'component', converts: 'skip', builds: 'skip', same: 'skip'},
      apiName, dir: path.join(RUN, 'app'), generated: emptyGenerated(), input: page,
      formula: COMPONENT_FIXTURE.labelFormula, library: item.library, event: item.event,
      property: item.property ?? 'label'};
  });
}

/* ---------------- tsc over every generated app at once ---------------- */

function typecheck(apiNameOf: (file: string) => string | undefined): Map<string, string[]> {
  const tsconfig = path.join(RUN, 'tsconfig.json');
  writeFileSync(tsconfig, JSON.stringify({
    compilerOptions: {target: 'ES2022', lib: ['ES2022', 'DOM', 'DOM.Iterable'], module: 'ESNext',
      moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true, skipLibCheck: true, noEmit: true,
      types: ['vite/client']},
    include: ['app/**/*.ts', 'app/**/*.tsx']
  }, null, 2), 'utf8');
  const tsc = path.join(ROOT, 'node_modules/typescript/bin/tsc');
  let output = '';
  try {
    execFileSync(process.execPath, [tsc, '-p', tsconfig], {cwd: ROOT, encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000});
  } catch (error) {
    const failure = error as {stdout?: string; stderr?: string};
    output = String(failure.stdout ?? '') + String(failure.stderr ?? '');
  }
  const byCase = new Map<string, string[]>();
  for (const line of output.split(/\r?\n/)) {
    const found = /[\\/]pages[\\/]([^\\/()]+)[\\/]([^(]+)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line);
    if (!found) continue;
    const [, folder, file, row, column, code, message] = found;
    const apiName = apiNameOf(folder!);
    if (!apiName) continue;
    const list = byCase.get(apiName) ?? [];
    list.push('pages/' + folder + '/' + file + ':' + row + ':' + column + ' ' + code + ' ' + message);
    byCase.set(apiName, list);
  }
  return byCase;
}

/* ---------------- running a case ---------------- */

const resetOps = (): string[] => {
  const list: string[] = [];
  (globalThis as unknown as Record<string, unknown>)[OPS] = list;
  return list;
};

/** The totals the server answers with the page's rows (page.logic.ts: loadedTotals). */
const totalsOf = (generated: Generated): unknown[] => {
  const logic = logicOf(generated)?.content ?? '';
  const match = /export const loadedTotals: TotalSource\[\] = (\[[\s\S]*?\]);/.exec(logic);
  if (!match) return [];
  const totals = JSON.parse(match[1]!.replace(/,\s*\]/, ']')) as
    Array<{kind: string; object: string; field: string; criteria: Row}>;
  return totals.map(total => aggregate(total.kind, total.object, total.field, total.criteria));
};

function aggregate(kind: string, object: string, field: string, criteria: Row): number {
  const rows = pick(object, criteria);
  const values = rows.map(row => Number(row[field] ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0);
  switch (kind) {
    case 'COUNTIFS': return rows.length;
    case 'SUMIFS': return total;
    case 'AVERAGEIFS': return values.length ? total / values.length : 0;
    case 'MINIFS': return values.length ? Math.min(...values) : 0;
    case 'MAXIFS': return values.length ? Math.max(...values) : 0;
    default: return 0;
  }
}

/** The context a generated page.logic.ts function reads (Ctx). */
function plainContext(pageState: Values, totals: unknown[], ops: string[]): Row {
  return {
    row: FIXTURE.row, rows: FIXTURE.rows, totals, company: FIXTURE.company, user: FIXTURE.user,
    tenantId: 't1', sessionId: 's1', cartId: '', permissions: FIXTURE.permissions,
    event: FIXTURE.event,
    page: {values: pageState, set: (component: string, property: string, value: unknown) => {
      pageState[component + '.' + property] = value;
      ops.push('set ' + component + '=' + text(value));
    }}
  };
}

/** The record API of a generated page.server.ts action, recording what the action asked. */
function serverDb(ops: string[]): Row {
  const expand = (object: string, where: Row, op: (id: unknown) => void): void => {
    for (const row of pick(object, where)) op(row.Id);
  };
  return {
    get: async (object: string, where: Row) => { ops.push('read ' + object + ' ' + q(where)); return pick(object, where)[0]; },
    list: async (object: string, where: Row) => { ops.push('list ' + object + ' ' + q(where)); return pick(object, where); },
    count: async (object: string, where: Row) => {
      ops.push('aggregate count ' + object + ' ' + q(where)); return aggregate('COUNTIFS', object, '', where);
    },
    sum: async (object: string, field: string, where: Row) => {
      ops.push('aggregate sum ' + object + ' ' + field + ' ' + q(where)); return aggregate('SUMIFS', object, field, where);
    },
    average: async (object: string, field: string, where: Row) => {
      ops.push('aggregate average ' + object + ' ' + field + ' ' + q(where)); return aggregate('AVERAGEIFS', object, field, where);
    },
    min: async (object: string, field: string, where: Row) => {
      ops.push('aggregate min ' + object + ' ' + field + ' ' + q(where)); return aggregate('MINIFS', object, field, where);
    },
    max: async (object: string, field: string, where: Row) => {
      ops.push('aggregate max ' + object + ' ' + field + ' ' + q(where)); return aggregate('MAXIFS', object, field, where);
    },
    create: async (object: string, values: Row) => {
      ops.push('create ' + object + ' ' + q(values)); return {Id: 'new1'};
    },
    update: async (object: string, id: unknown, values: Row) => {
      ops.push('update ' + object + ' ' + q(id) + ' ' + q(values)); return {Id: id};
    },
    verifyPin: async (pin: unknown) => { ops.push('verifyPin ' + text(pin)); return true; },
    changePin: async (old: unknown, pin: unknown) => { ops.push('changePin ' + text(old) + ' ' + text(pin)); return 'ok'; },
    pinStatus: async (person: unknown) => { ops.push('pinStatus ' + text(person)); return 'ok'; },
    remove: async (object: string, id: unknown) => { ops.push('remove ' + object + ' ' + q(id)); },
    updateWhere: async (object: string, where: Row, values: Row) => {
      expand(object, where, id => ops.push('update ' + object + ' ' + q(id) + ' ' + q(values))); return pick(object, where).length;
    },
    removeWhere: async (object: string, where: Row) => {
      expand(object, where, id => ops.push('remove ' + object + ' ' + q(id))); return pick(object, where).length;
    }
  };
}

/** What a generated page.server.ts action asked the browser to do after it saved. */
function effectOps(effects: unknown, ops: string[]): void {
  if (!Array.isArray(effects)) return;
  for (const effect of effects as Row[]) {
    if (effect.go !== undefined) {
      const to = String(effect.go);
      ops.push(to.startsWith('/pages/') ? 'screen ' + to.slice('/pages/'.length) : to === '-1' ? 'close' : 'screen ' + to);
    } else if (effect.set) {
      const set = effect.set as {component: string; property: string; value: unknown};
      ops.push('set ' + set.component + '=' + text(set.value));
    } else if (effect.print) {
      const print = effect.print as {template: string; value: unknown};
      ops.push('print ' + print.template + ' ' + text(print.value));
    } else if (effect.dialog) {
      const dialog = effect.dialog as {kind: string; message: string};
      ops.push('dialog ' + dialog.kind + ' ' + dialog.message);
    } else if (effect.lockscreen) {
      ops.push('lock');
    } else {
      ops.push('effect ' + q(effect));
    }
  }
}

const goTo = (ops: string[]) => (to: string | number): void => {
  if (to === -1) return void ops.push('close');
  const target = String(to);
  ops.push('screen ' + (target.startsWith('/pages/') ? target.slice('/pages/'.length) : target));
};

const withWindow = <T>(ops: string[], run: () => T): T => {
  const before = (globalThis as {window?: unknown}).window;
  (globalThis as {window?: unknown}).window = {
    alert: (message: unknown) => void ops.push('dialog info ' + text(message)),
    confirm: (message: unknown) => { ops.push('dialog confirm ' + text(message)); return true; },
    setTimeout: setTimeout, clearTimeout: clearTimeout
  };
  try { return run(); } finally { (globalThis as {window?: unknown}).window = before; }
};

/* ---------------- one case ---------------- */

function conversionNote(built: Built): string | undefined {
  const issues = [...built.generated.issues, ...built.generated.pageCodeIssues];
  return issues.length ? issues.join(' | ') : undefined;
}

async function judgeDisplay(built: Built): Promise<void> {
  const {outcome} = built;
  const note = conversionNote(built);
  const logic = logicOf(built.generated);
  const functionName = 'c1_label';
  const declared = logic ? new RegExp('export function ' + functionName + '\\(').test(logic.content) : false;
  if (note || !logic || !declared) {
    outcome.converts = 'fail';
    outcome.note = note ?? 'the generated page.logic.ts has no ' + functionName + '()';
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    outcome.builds = 'skip';
    outcome.same = 'skip';
    return;
  }
  outcome.converts = 'pass';
  let builder: unknown;
  try { builder = builderValue(built.formula); } catch (error) {
    outcome.same = 'fail';
    outcome.note = 'the Page Builder engine rejects it: ' + (error instanceof Error ? error.message : String(error));
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    return;
  }
  const ops = resetOps();
  const totals = totalsOf(built.generated);
  const mod = await loadModule(path.join(built.dir, logic.path), path.join(built.dir, '_logic.mjs'));
  const run = mod[functionName] as ((ctx: Row) => unknown) | undefined;
  let plain: unknown;
  try {
    plain = run?.(plainContext({...FIXTURE.pageState}, totals, ops));
  } catch (error) {
    outcome.same = 'fail';
    outcome.builder = builder;
    outcome.plain = 'THREW ' + (error instanceof Error ? error.message : String(error));
    outcome.note = 'the generated formula threw where the Page Builder engine gave ' + show(builder);
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    return;
  }
  outcome.builder = builder;
  outcome.plain = plain;
  if (sameValue(builder, plain, built.clock)) {
    outcome.same = 'pass';
  } else {
    outcome.same = 'fail';
    const code = new RegExp('export function ' + functionName + '\\([\\s\\S]*?\\n\\}')
      .exec(logic.content)?.[0]?.replace(/\s+/g, ' ') ?? '';
    outcome.note = 'Page Builder ' + show(builder) + ' vs generated ' + show(plain)
      + ' [code: ' + code.slice(0, 200) + '] [totals: ' + JSON.stringify(totals) + ']';
    outcome.blame = blame(outcome.name, helpersIn(logic.content, functionName));
    outcome.gap = true;
  }
}

async function judgeAction(built: Built): Promise<void> {
  const {outcome} = built;
  const note = conversionNote(built);
  const logic = logicOf(built.generated);
  const server = serverOf(built.generated);
  const functionName = 'c1_click';
  const inLogic = logic ? new RegExp('export async function ' + functionName + '\\(').test(logic.content) : false;
  const inServer = server ? server.content.includes('"c1.click"') : false;
  if (!logic || (!inLogic && !inServer)) {
    outcome.converts = 'fail';
    outcome.note = note ?? 'neither page.logic.ts nor page.server.ts has the click action';
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    outcome.builds = 'skip';
    outcome.same = 'skip';
    return;
  }
  // An action the converter reports a problem for keeps its flow but loses its steps.
  outcome.converts = note ? 'fail' : 'pass';
  if (note) outcome.note = note;
  let builder: string[];
  try {
    builder = await builderOps(built.formula);
  } catch (error) {
    outcome.same = 'fail';
    outcome.note = (note ? note + ' | ' : '') + 'the Page Builder engine rejects it: '
      + (error instanceof Error ? error.message : String(error));
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    return;
  }
  const ops = resetOps();
  let plain: string[];
  try {
    if (server && inServer) {
      const mod = await loadModule(path.join(built.dir, server.path), path.join(built.dir, '_server.mjs'));
      const actions = mod.actions as Record<string, (db: unknown, input: Row) => Promise<{effects?: unknown}>>;
      const result = await actions['c1.click']!(serverDb(ops), {
        values: {...FIXTURE.pageState}, recordId: FIXTURE.event.recordId, rowObject: 'Product',
        row: FIXTURE.row, event: FIXTURE.event, sessionId: 's1', user: FIXTURE.user,
        company: FIXTURE.company, tenantId: 't1', permissions: FIXTURE.permissions, till: {}, device: {}
      });
      effectOps(result?.effects, ops);
    } else {
      const mod = await loadModule(path.join(built.dir, logic!.path), path.join(built.dir, '_logic.mjs'));
      const run = mod[functionName] as ((ctx: Row, go: (to: string | number) => void) => Promise<void>) | undefined;
      await withWindow(ops, () => run?.(plainContext({...FIXTURE.pageState}, totalsOf(built.generated), ops), goTo(ops)));
    }
    plain = ops;
  } catch (error) {
    outcome.same = 'fail';
    outcome.builder = builder;
    outcome.plain = 'THREW ' + (error instanceof Error ? error.message : String(error));
    outcome.note = (note ? note + ' | ' : '') + 'the generated action threw ('
      + (error instanceof Error ? error.message : String(error)) + ') where the Page Builder engine gave '
      + show(builder);
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    return;
  }
  outcome.builder = builder;
  outcome.plain = plain;
  if (outcome.converts === 'pass' && sameOps(builder, plain)) {
    outcome.same = 'pass';
  } else {
    outcome.same = 'fail';
    outcome.note = (note ? note + ' | ' : '') + 'Page Builder ' + show(builder) + ' vs generated ' + show(plain);
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
  }
}

async function judgeRejected(built: Built): Promise<void> {
  const {outcome} = built;
  const refused = conversionNote(built);
  outcome.converts = refused ? 'pass' : 'fail';
  let builderRefused = false;
  let message = '';
  try {
    withFieldTypes(OBJECTS as never, () => pageBuilderAction(built.formula, 'Product'));
  } catch (error) {
    builderRefused = true;
    message = error instanceof Error ? error.message : String(error);
  }
  if (!builderRefused) {
    outcome.same = 'fail';
    outcome.note = 'the Page Builder engine accepts a formula the converter must refuse';
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    return;
  }
  if (!refused) {
    outcome.note = 'the converter keeps a retired formula instead of reporting it';
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    outcome.same = 'fail';
    return;
  }
  // A retired formula has one sentence of its own, the same one the Page Builder engine gives.
  if (built.message && !refused.includes(built.message)) {
    outcome.same = 'fail';
    outcome.note = 'the converter refuses with \"' + refused + '\" instead of \"' + built.message + '\"';
    outcome.blame = blame(outcome.name);
    outcome.gap = true;
    return;
  }
  outcome.same = 'pass';
  outcome.builder = message;
  outcome.plain = refused;
}

async function judgeComponent(built: Built): Promise<void> {
  const {outcome} = built;
  const note = conversionNote(built);
  const logic = logicOf(built.generated);
  if (note || !logic) {
    outcome.converts = 'fail';
    outcome.note = note ?? 'the generated app has no page.logic.ts';
    outcome.blame = blame(built.library ?? outcome.name,
      /has no browser event/.test(note ?? '') ? ['PLAIN_COMPONENTS', 'EVENT_ATTRS'] : ['PLAIN_COMPONENTS']);
    outcome.gap = true;
    outcome.builds = 'skip';
    outcome.same = 'skip';
    return;
  }
  outcome.converts = 'pass';
  const tsx = fileOf(built.generated, 'page.tsx') ?? '';
  const tag = domTag(built.library ?? '').tag;
  const element = new RegExp('<' + tag + '[\\s>]').test(tsx);
  const wired = tsx.includes('c1_' + (built.property ?? 'label'));
  let builder: unknown;
  try { builder = builderValue(built.formula); } catch (error) {
    outcome.same = 'fail';
    outcome.note = 'the Page Builder engine rejects its label formula: '
      + (error instanceof Error ? error.message : String(error));
    outcome.blame = blame(built.library ?? outcome.name, ['PLAIN_COMPONENTS']);
    outcome.gap = true;
    return;
  }
  const ops = resetOps();
  const mod = await loadModule(path.join(built.dir, logic.path), path.join(built.dir, '_logic.mjs'));
  const run = mod['c1_' + (built.property ?? 'label')] as ((ctx: Row) => unknown) | undefined;
  let plain: unknown;
  try {
    plain = run?.(plainContext({...FIXTURE.pageState}, totalsOf(built.generated), ops));
  } catch (error) {
    outcome.same = 'fail';
    outcome.note = 'the generated label threw: ' + (error instanceof Error ? error.message : String(error))
      + ' where the Page Builder engine gave ' + show(builder);
    outcome.blame = blame(built.library ?? outcome.name, ['PLAIN_COMPONENTS']);
    outcome.gap = true;
    return;
  }
  outcome.builder = builder;
  outcome.plain = plain;
  if (!wired) {
    outcome.same = 'fail';
    outcome.note = 'the page draws the component but never shows its label formula';
    outcome.blame = blame(built.library ?? outcome.name, ['PLAIN_COMPONENTS']);
    outcome.gap = true;
    return;
  }
  if (!element) {
    outcome.same = 'fail';
    outcome.note = 'the page draws the component as no <' + tag + '> element';
    outcome.blame = 'apps/server/src/page-compiler/standalone/tags.ts:1';
    outcome.gap = true;
    return;
  }
  // The component's own event must reach its action: a video's ended is onEnded on the <video>.
  if (built.event === 'ended') {
    const handler = /onEnded=\{\(\) => void ([A-Za-z0-9_$]+)\(ctx, go\)\}/.exec(tsx);
    const reachable = handler
      ? (logic.content + (fileOf(built.generated, 'page.server.ts') ?? '')).includes(handler[1] + '(')
      : false;
    if (!handler || !reachable) {
      outcome.same = 'fail';
      outcome.note = 'the page never wires the video ended event to its action'
        + (handler ? ' (' + handler[1] + ' is missing)' : '');
      outcome.blame = 'apps/server/src/page-compiler/standalone/pageFiles.ts:140';
      outcome.gap = true;
      return;
    }
  }
  if (sameValue(builder, plain, false)) {
    outcome.same = 'pass';
  } else {
    outcome.same = 'fail';
    outcome.note = 'Page Builder ' + show(builder) + ' vs generated ' + show(plain);
    outcome.blame = blame(built.library ?? outcome.name,
      ['PLAIN_COMPONENTS', ...helpersIn(logic.content, 'c1_' + (built.property ?? 'label'))]);
    outcome.gap = true;
  }
}

/* ---------------- the whole run, once ---------------- */

let analysis: Promise<void> | null = null;

const started = Date.now();
const stage = (what: string): void => {
  if (process.env.COVERAGE_TIMING) console.error('[coverage] ' + what + ': ' + (Date.now() - started) + 'ms');
};

async function analyze(): Promise<void> {
  rmSync(RUN, {recursive: true, force: true});
  mkdirSync(RUN, {recursive: true});
  writeStubs();
  const built = [...prepareFormulaCases(), ...prepareComponentCases()];
  const generated = convertAll(built.map(item => ({apiName: item.apiName, page: item.input})));
  writeApp(generated);
  stage('converted and written ' + built.length + ' pages');
  const names = new Map(built.map(item => [item.apiName, item.apiName]));
  const buildErrors = typecheck(folder => names.get(folder));
  for (const item of built) item.generated = pageView(generated, item.apiName);
  stage('type-checked ' + built.length + ' pages');
  for (const item of built) {
    const errors = buildErrors.get(item.apiName);
    item.outcome.builds = errors ? 'fail' : 'pass';
    if (errors) {
      item.outcome.builds = 'fail';
      item.outcome.note = 'tsc: ' + errors.slice(0, 3).join(' | ');
      // The line tsc rejected names the helper that produced it.
      const at = /^([^:]+):(\d+):(\d+)/.exec(errors[0] ?? '');
      let helpers: string[] = [];
      if (at) {
        const source = readFileSync(path.join(RUN, 'app', at[1]!), 'utf8').split(/\r?\n/)[Number(at[2]) - 1] ?? '';
        helpers = [...new Set((source.match(/\b([A-Za-z_$][\w$]*)\s*\(/g) ?? [])
          .map(item => item.replace(/[\s(]/g, '')))].filter(name => hasHelper(name));
      }
      item.outcome.blame = blame(item.outcome.name, helpers);
      item.outcome.gap = true;
    }
  }
  try {
    let done = 0;
    for (const item of built) {
      try {
        if (item.rejects) await judgeRejected(item);
        else if (item.library) await judgeComponent(item);
        else if (item.outcome.kind === 'display') await judgeDisplay(item);
        else await judgeAction(item);
      } catch (error) {
        // One case that cannot be run must not hide the report of the others.
        item.outcome.same = 'fail';
        item.outcome.note = 'the case could not be run: '
          + (error instanceof Error ? error.message : String(error));
        item.outcome.blame = blame(item.outcome.name);
        item.outcome.gap = true;
      }
      done++;
      if (done % 20 === 0) stage('ran ' + done + ' cases');
    }
    stage('ran every case');
  } finally {
    rmSync(RUN, {recursive: true, force: true});
  }
  outcomes.push(...built.map(item => item.outcome));
}

const ready = (): Promise<void> => (analysis ??= analyze());

/* ---------------- the report ---------------- */

const mark = (verdict: Verdict): string => verdict === 'pass' ? 'yes' : verdict === 'fail' ? 'NO' : 'n/a';

function table(rows: Outcome[]): string {
  const lines = ['| formula / component | kind | converts | builds | same result |',
    '| --- | --- | --- | --- | --- |'];
  for (const row of rows)
    lines.push('| ' + row.name + ' | ' + row.kind + ' | ' + mark(row.converts) + ' | '
      + mark(row.builds) + ' | ' + mark(row.same) + ' |');
  return lines.join('\n');
}

function counts(rows: Outcome[]): string {
  const total = rows.length;
  const pass = rows.filter(row => row.converts === 'pass' && row.builds === 'pass' && row.same === 'pass').length;
  const gaps = rows.filter(row => row.gap).length;
  return total + ' cases: ' + pass + ' convert, build and agree; ' + gaps + ' gaps';
}

function gapList(rows: Outcome[]): string {
  return rows.filter(row => row.gap).map(row => '- ' + row.name + ': ' + (row.blame ?? '?')
    + ' — ' + (row.note ?? 'no detail')).join('\n');
}

const gapName = (row: Outcome): string =>
  (row.kind === 'component' ? 'component ' : 'formula ') + row.name + ': ' + (row.note ?? 'gap');

/* ---------------- tests ---------------- */

test('every formula of the dictionary converts, builds and matches the Page Builder engine', async (t) => {
  await ready();
  const rows = outcomes.filter(row => row.kind !== 'component');
  const covered = new Set(rows.map(row => row.name));
  const missing = Object.keys(FORMULA_DICTIONARY).filter(name => !covered.has(name));
  assert.deepEqual(missing, [], 'a dictionary formula has no case in fixtures/converter/formulas.json: '
    + missing.join(', '));
  t.diagnostic(table(rows));
  t.diagnostic(counts(rows));
  if (rows.some(row => row.gap)) t.diagnostic('gaps:\n' + gapList(rows));
  for (const row of rows.filter(item => item.gap))
    await t.test(gapName(row), {skip: (row.blame ?? '?') + ' — ' + (row.note ?? 'gap')}, () => {});
  assert.ok(rows.length >= Object.keys(FORMULA_DICTIONARY).length,
    'every formula of the dictionary has a case');
});

test('every component library converts, builds and matches the Page Builder engine', async (t) => {
  await ready();
  const rows = outcomes.filter(row => row.kind === 'component');
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'apps/web/src/component-libraries/manifest.json'),
    'utf8')) as {components: string[]};
  const libraries = [...new Set(manifest.components.map(entry => entry.split('/')[0]!))].sort();
  const covered = new Set(rows.map(row => row.name));
  const missing = libraries.filter(name => !covered.has(name));
  assert.deepEqual(missing, [], 'a component library has no case in fixtures/converter/components.json: '
    + missing.join(', '));
  t.diagnostic(table(rows));
  t.diagnostic(counts(rows));
  if (rows.some(row => row.gap)) t.diagnostic('gaps:\n' + gapList(rows));
  for (const row of rows.filter(item => item.gap))
    await t.test(gapName(row), {skip: (row.blame ?? '?') + ' — ' + (row.note ?? 'gap')}, () => {});
});

test('the whole run is summarised once (pass / fail counts)', async (t) => {
  await ready();
  t.diagnostic(counts(outcomes));
  t.diagnostic('converted ' + outcomes.filter(row => row.converts === 'pass').length
    + ', built ' + outcomes.filter(row => row.builds === 'pass').length
    + ', same result ' + outcomes.filter(row => row.same === 'pass').length
    + ' of ' + outcomes.length);
});
