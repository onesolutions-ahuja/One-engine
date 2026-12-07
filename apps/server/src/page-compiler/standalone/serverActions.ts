/**
 * The converter's server half: the actions that read or write records become ONE server
 * action, run in ONE transaction, instead of a step-by-step run in the browser.
 *
 *   page.server.ts
 *     export const actions = {
 *       "payButton.click": async (db, input) => { const {ctx, effects, go} = actionScope(db, input); … },
 *     }
 *
 * The file is plain TypeScript with no imports: only `db` (the record API, inside the action's
 * transaction) and `input` (the page's values, the record, the tap) are given. Every UI step is
 * an effect the browser applies in order ({go}, {print}, {set}, {dialog}, …). A step that is a
 * call on the server (a PIN, a staff sign-in, a device job) is `db.<step>` there, in that same
 * transaction (standalone/serverSteps.ts). Only a step the device or the time after the save
 * owns (a callout, a message, the print frame, the pairing box) keeps the action in the browser.
 *
 * The runtime (the page values, `ctx`, `effects`, `go`, …) and the plain helpers an action uses
 * are written ONCE per file, inside `actionScope(db, input)`; every action keeps only its own
 * steps. A page with forty actions used to repeat the whole runtime forty times (a 431 KB
 * page.server.ts); now its size grows with its steps alone.
 */
import {transform} from 'esbuild';
import {helperSource} from './helpers.js';

/** One action of a page, as the page.server.ts generator reads it. */
export type ServerActionInput={
 /** "payButton.click": the component's name and the event. */
 key:string;
 /** The exported function's name in page.logic.ts. */
 name:string;
 /** The statements compiled for the server (db + effects). */
 lines:string[];
 helpers:ReadonlySet<string>;
 /** It reads or writes records: it runs on the server. */
 data:boolean;
};

/** One entry of a page.server.ts file: its key and its own steps (no runtime, no helpers). */
export type ServerActionEntry={key:string;code:string;
 /** The plain helpers this action calls; the file writes their code once. */
 helpers?:readonly string[]};

/**
 * Steps that must stay in the browser: the device's own work (the pairing box with its camera,
 * another screen, the till's USB/Serial printer), a staff sign-in (the device's session), and a
 * WAIT (the rest of the formula is a scheduled job the converter does not split). An action with
 * one stays a browser action; serverSteps.ts says why, step by step.
 *
 * VERIFYPIN is NOT here: it is db.verifyPin (serverSteps.ts) inside the action's one transaction.
 * Nor are CALLOUT, EMAIL/WHATSAPP/SMS, FLOW, CREATEPDF and GUESTLINK: they are db.<step> calls the
 * action collects and the SERVER runs after the commit (serverActionRuntime.ts).
 */
const BROWSER_STEPS:ReadonlyArray<string>=['WAIT','PAIRDISPLAY','PAIRGUEST','RUNONPAGE','DEVICE',
 'PAGEVALUE','SIGNIN'];
/** The steps that keep an action in the browser (the report reads this). */
export const browserSteps=():ReadonlyArray<string>=>BROWSER_STEPS;

/** The step that keeps this formula in the browser ('' when it can run on the server). */
export function browserOnlyStep(source:string):string{
 for(const name of BROWSER_STEPS)
  if(new RegExp('\\b'+name+'\\s*\\(','i').test(source))return name;
 return '';
}

/** The types every action of a page.server.ts file uses: written once. */
const TYPES=`export type Row = Record<string, unknown>;
export type Where = Record<string, unknown>;
/** The page's kept values (a helper reads them by "<Component>.<Property>"). */
export type PageState = {values: Record<string, unknown>;
 set: (component: string, property: string, value: unknown) => void};
/** One step the browser applies, in the order the action ran it. */
export type Effect = {go: string | number}
  | {print: {template: string; value: unknown}}
  | {set: {component: string; property: string; value: unknown}}
  | {dialog: {kind: 'info'; message: string}}
  | {lockscreen: true};
/** The record API, inside this action's one transaction (the user's rights apply). */
export type ServerDb = {
  get(object: string, where: Where): Promise<Row>;
  list(object: string, where: Where): Promise<Row[]>;
  count(object: string, where: Where): Promise<number>;
  sum(object: string, field: string, where: Where): Promise<number>;
  average(object: string, field: string, where: Where): Promise<number>;
  min(object: string, field: string, where: Where): Promise<number>;
  max(object: string, field: string, where: Where): Promise<number>;
  create(object: string, values: Where): Promise<Row>;
  update(object: string, id: unknown, values: Where): Promise<Row>;
  remove(object: string, id: unknown): Promise<void>;
  updateWhere(object: string, where: Where, values: Where): Promise<number>;
  removeWhere(object: string, where: Where, values: Where): Promise<number>;
  /** serverSteps.ts: the PIN is checked here, in this same transaction. */
  verifyPin(pin: unknown, user?: unknown): Promise<boolean>;
  /** Post-commit list (serverActionRuntime.ts): collected now, done on the server after COMMIT. */
  sendEmail(credential: unknown, to: unknown, subject: unknown, body: unknown,
    attachment?: unknown): Promise<{queued: true}>;
  sendWhatsApp(credential: unknown, to: unknown, message: unknown): Promise<{queued: true}>;
  sendSms(credential: unknown, to: unknown, message: unknown): Promise<{queued: true}>;
  runFlow(name: unknown): Promise<{queued: true}>;
  createPdf(template: unknown, recordId: unknown): Promise<{queued: true}>;
  guestLink(app: unknown, recordId: unknown): Promise<{queued: true}>;
  /** Rolls back, runs outside the transaction, and the action starts again with its answer. */
  callout(operation: unknown, ...values: unknown[]): Promise<unknown>;
};
/** What the page sends: its values, the record it shows, the tap, its session and device. */
export type ServerActionInput = {
  values?: Record<string, unknown>;
  recordId?: string;
  rowObject?: string;
  /** The tapped row, read again on the server with the user's rights. */
  row?: Row;
  event?: {value?: unknown; index?: unknown; label?: unknown};
  sessionId?: string;
  deviceKey?: string;
  user?: Row;
  company?: Row;
  tenantId?: string;
  permissions?: string[];
  till?: Row;
  connections?: {systemAvailable?: string[]; systemConnected?: string[]; customConnected?: string[]};
  answers?: Record<string, unknown>;
  device?: Record<string, unknown>;
};
export type ServerAction = (db: ServerDb, input: ServerActionInput) => Promise<{effects: Effect[]}>;`;

/**
 * The body of `actionScope(db, input)`: the page values, `ctx`, the effects, the navigation, and
 * the plain helpers an action uses. Written once per page.server.ts file; every action
 * destructures what it calls from it.
 */
const SCOPE=`  /**
   * The page's values. Its own keys carry a dot ("Pin.Value"); the request takes plain names, so
   * the browser writes the dot as _DOT_ (appFiles.ts serverValues) and it is read back here.
   */
  const pageValues = (values: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(values)
      .map(([name, value]) => [name.split('_DOT_').join('.'), value]));
  const effects: Effect[] = [];
  const company: Row = input.company ?? {};
  const user: Row = input.user ?? {};
  /** A step only the device can answer (a position, a question): the server asks, nothing is saved. */
  const needsStep = (kind: string, message = ''): never => {
    const error = Object.assign(new Error(message || kind), {needs: {kind, message}});
    throw error;
  };
  const tenantValue = (name: unknown): unknown => {
    const key = String(name ?? '').trim();
    if (!key) return undefined;
    const lower = key.toLowerCase();
    for (const [field, value] of Object.entries(company))
      if (field.toLowerCase() === lower) return value;
    return undefined;
  };
  const isConnected = (name: unknown): boolean => {
    const given = String(name ?? '').trim().toLowerCase().replace(/-/g, '_');
    const key = given.startsWith('onesys_') ? given.slice('onesys_'.length) : given;
    const found = input.connections ?? {};
    const system = given.startsWith('onesys_') || (found.systemAvailable ?? []).includes(key);
    return (system ? found.systemConnected ?? [] : found.customConnected ?? []).includes(key);
  };
  const ctx = {
    row: input.row as never,
    eventRecord: input.row as never,
    rows: {} as Record<string, Row[]>,
    totals: [] as unknown[],
    page: {
      values: pageValues(input.values ?? {}),
      set: (component: string, property: string, value: unknown): void => {
        effects.push({set: {component, property, value}});
      },
    },
    company,
    user,
    tenantId: String(input.tenantId ?? ''),
    sessionId: String(input.sessionId ?? ''),
    cartId: '',
    permissions: input.permissions ?? [],
    event: {value: input.event?.value, recordId: input.recordId, record: input.row,
      index: input.event?.index, label: input.event?.label},
  };
  const go = (to: unknown): void => { effects.push({go: to === -1 ? -1 : String(to)}); };
  const lockScreen = (): void => { effects.push({lockscreen: true}); };
  const printTemplate = async (template: unknown, value: unknown): Promise<void> => {
    effects.push({print: {template: String(template ?? ''), value}});
  };
  const whereIAm = async (): Promise<{latitude: number; longitude: number}> => {
    const given = (input.device ?? {}).LOCATION as {latitude: number; longitude: number} | undefined;
    if (!given) return needsStep('location', 'This action asks the device where it is');
    return given;
  };
  const ask = async (kind: string, message: string): Promise<boolean> => {
    const answer = (input.answers ?? {})[kind];
    if (typeof answer !== 'boolean') return needsStep(kind, message);
    return answer;
  };
  const tryOrAsync = async <T,>(value: () => Promise<T>, fallback: () => Promise<T>): Promise<T> => {
    try { return await value(); } catch { return fallback(); }
  };
  // WAIT(minutes, seconds) inside an action (a retry's pause): a plain timer on the server.
  const waitFor = (minutes: unknown, seconds: unknown): Promise<void> => new Promise<void>((resolve) => {
    setTimeout(resolve, (Number(minutes) || 0) * 60000 + (Number(seconds) || 0) * 1000);
  });`;

/** What `actionScope` returns: every name an action's steps may use. */
const SCOPE_NAMES:ReadonlyArray<string>=['effects','ctx','go','lockScreen','printTemplate',
 'whereIAm','ask','tryOrAsync','waitFor','company','user','tenantValue','isConnected','pageValues','needsStep'];

/** A helper's code for the server: the same plain function, without an export. */
/**
 * One helper, with the helpers it needs. `seen` is the SAME set for the whole file: a dependency
 * (text, number) shared by two helpers is written once, not once per helper that needs it.
 */
const helperText=(name:string,seen=new Set<string>()):string=>
 helperSource(name,new Set(),seen).replace(/^export /gm,'');

/** The runtime and the given helpers, written once. */
function scopeSource(helpers:Iterable<string>):string{
 const names=[...new Set(helpers)].sort();
 const seen=new Set<string>();
 const lines:Array<string>=[...names.map(name=>helperText(name,seen)).filter(Boolean)];
 return [`/**`,
  ` * The runtime of every action of this page: the page values, the context, the effects and the`,
  ` * plain formula helpers. It is written ONCE; each action destructures what it calls.`,
  ` */`,
  `export function actionScope(db: ServerDb, input: ServerActionInput) {`,
  SCOPE,
  ...(lines.length?['',...lines]:[]),
  `  return {effects, ctx, go, lockScreen, printTemplate, whereIAm, ask, tryOrAsync, waitFor, company, user,`,
  `    tenantValue, isConnected, pageValues, needsStep${names.length?', '+names.join(', '):''}};`,
  `}`].join('\n');
}

/** The steps of one action: a call of `actionScope`, the action's own lines, its effects. */
function entryCode(input:{key:string;lines:ReadonlyArray<string>;helpers:ReadonlyArray<string>}):string{
 const body=input.lines.join('\n');
 const provided=[...SCOPE_NAMES,...input.helpers];
 // The names the action's own steps use: nothing is destructured that it never calls.
 const used=provided.filter(name=>new RegExp('(?<![\\w$.])'+name+'\\b').test(body));
 if(!used.includes('effects'))used.push('effects');
 const lines=input.lines.map(line=>'    '+line).join('\n');
 return '  '+JSON.stringify(input.key)
  +': async (db: ServerDb, input: ServerActionInput) => {\n'
  +'    const {'+used.join(', ')+'} = actionScope(db, input);\n'
  +(lines?lines+'\n':'')
  +'    return {effects};\n  },';
}

/** The union of helpers every action of a page needs, in one list. */
export function serverHelpers(actions:ReadonlyArray<{helpers:ReadonlySet<string>}>):string[]{
 const names=new Set<string>();
 for(const action of actions)for(const name of action.helpers)names.add(name);
 return [...names].sort();
}

/**
 * The entries of one page's server module: one async action per data action, keyed
 * "<Component>.<event>". Each entry is only its own steps: the runtime and the helpers are
 * written once by pageServerSource (sharedServerSource below), not copied into every action.
 */
export function pageServerEntries(actions:ReadonlyArray<ServerActionInput>):ServerActionEntry[]{
 return actions.filter(action=>action.data&&action.lines.length).map(action=>({
  key:action.key,
  helpers:[...new Set(action.helpers)].sort(),
  code:entryCode({key:action.key,lines:action.lines,helpers:[...new Set(action.helpers)].sort()}),
 }));
}

/**
 * The shared half of every page.server.ts: the types and the runtime with the given helpers.
 * It is written once per file; `server/runtime.ts` (once per app) holds the same source for a
 * reader of the exported app.
 */
export function sharedServerSource(helpers:Iterable<string>=[]):string{
 return [TYPES,'',scopeSource(helpers)].join('\n');
}

/**
 * What is wrong with an edited page.server.ts: it imports nothing (no package, no file of the
 * app) and it runs on the server (no browser objects), the same rules as the page code files.
 * An empty answer means the file may run.
 */
export function serverModuleIssue(source:string):string{
 if(/^\s*import\s/m.test(source)||/\brequire\s*\(/.test(source))
  return 'page.server.ts cannot import anything: only db and input are given to it';
 if(/\bwindow\.|\bdocument\.|\blocalStorage\b/.test(source))
  return 'page.server.ts runs on the server: it cannot use browser objects';
 return '';
}

/**
 * The page.server.ts file as the plain JavaScript the endpoint loads: the types are removed,
 * nothing else is added (the code still imports nothing at all).
 */
export async function serverModuleJs(source:string):Promise<string>{
 // The two exports become a plain value the sandbox reads, so nothing of a module loader (and
 // none of a bundler's interop helpers) is in the code the server runs.
 const body=source.replace(/^(\s*)export\s+/gm,'$1');
 const result=await transform(body,{loader:'ts',target:'es2022'});
 return '__une_exports = (function () {\n'+result.code
  +'\nreturn {actions: typeof actions === "undefined" ? {} : actions,\n'
  +' pageApi: typeof pageApi === "undefined" ? "" : pageApi};\n})();\n';
}

/** The page.server.ts file of one page: plain TypeScript, its types from server/runtime.ts. */
export function pageServerSource(input:{pageApi:string;
 entries:ReadonlyArray<ServerActionEntry>}):string|null{
 const seen=new Set<string>();
 const entries=input.entries.filter(entry=>{
  if(seen.has(entry.key))return false;
  seen.add(entry.key);
  return true;
 });
 if(!entries.length)return null;
 const helpers=new Set<string>();
 for(const entry of entries)for(const name of entry.helpers??[])helpers.add(name);
 return ['/** The server types are declared once, in server/runtime.ts. */',
  'import type { Effect, PageState, Row, ServerAction, ServerActionInput, ServerDb, Where } from "'+'../..'+'/server/runtime";','',
  scopeSource(helpers),'',
  '/** This page, as the server knows it. */',
  'export const pageApi = '+JSON.stringify(input.pageApi)+';','',
  '/** Every action of this page that reads or writes records: one call, one transaction. */',
  'export const actions: Record<string, ServerAction> = {',
  entries.map(entry=>entry.code).join('\n'),'}',''].join('\n');
}
