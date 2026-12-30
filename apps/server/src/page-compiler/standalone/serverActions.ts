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
import {batchLoops,rememberReads,sharedSteps} from './serverShape.js';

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
  | {lockscreen: true}
  /** CLOSESCREEN(): the browser closes the popup, never the till. */
  | {close: true}
  /** SCREEN(page, popup, …): the browser opens the page over this one. */
  | {popup: {to: string}}
  /** SCREEN of a paired display: that display shows the page, the till stays where it is. */
  | {display: {page: string; sub: string}};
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
  /** One batch: every record created (or updated) in ONE call, in order. */
  createMany(object: string, list: Where[]): Promise<Row[]>;
  updateMany(object: string, items: Array<{id: unknown; values: Where}>): Promise<number>;
  removeWhere(object: string, where: Where, values: Where): Promise<number>;
  /** serverSteps.ts: the PIN is checked here, in this same transaction. */
  verifyPin(pin: unknown, user?: unknown): Promise<boolean>;
  /** Why a person's PIN does not work (reason, message, tries left, minutes locked). */
  pinStatus(person: unknown, what?: unknown): Promise<string | number | boolean>;
  /** The staff member at work changes their own PIN, with the one they have. */
  changePin(old: unknown, pin: unknown, what?: unknown): Promise<string | number>;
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
 * ctx.page.set also writes the value into ctx.page.values: a later step of the same action reads
 * what the action set (uP.Value = @record.Price, then CartLine.UnitPrice = uP.Value), as the
 * Builder does. Before, it read the value the browser sent: the price of the item tapped before.
 *
 * The body of `actionScope(db, input)`: the page values, `ctx`, the effects, the navigation, and
 * the plain helpers an action uses. Written once per page.server.ts file; every action
 * destructures what it calls from it.
 */
const SCOPE=`  /** The page's values: the browser sends "Pin.Value" as Pin_DOT_Value (appFiles.ts serverValues). */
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
        Object.assign(ctx.page.values, Object.fromEntries([[component + '.' + property, value]]));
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

/** The most code one tab's server file holds before its actions go on in a second file. */
const MAX_SERVER_CHARS=28000;

/** A server action, and the area (a tab's folder) of the component it belongs to. */
export type PlacedServerEntry=ServerActionEntry&{area?:{dir:string;name:string}};

/**
 * An action that reads the same thing twice reads through this: each answer is kept until the
 * action writes (a write may change any total), so the same read is made once.
 */
const REMEMBERED=`/** The same read twice in one action is read once: kept until the action writes. */
export function remembered(db: ServerDb): ServerDb {
  const one = new Map<string, Promise<Row>>();
  const many = new Map<string, Promise<Row[]>>();
  const totals = new Map<string, Promise<number>>();
  const keep = <T>(kept: Map<string, Promise<T>>, key: unknown[], read: () => Promise<T>): Promise<T> => {
    const name = JSON.stringify(key);
    const found = kept.get(name);
    if (found) return found;
    const made = read();
    kept.set(name, made);
    return made;
  };
  const wrote = <T>(write: Promise<T>): Promise<T> => {
    one.clear();
    many.clear();
    totals.clear();
    return write;
  };
  return {
    ...db,
    get: (object, where) => keep(one, [object, where], () => db.get(object, where)),
    list: (object, where) => keep(many, [object, where], () => db.list(object, where)),
    count: (object, where) => keep(totals, ['count', object, where], () => db.count(object, where)),
    sum: (object, field, where) => keep(totals, ['sum', object, field, where], () => db.sum(object, field, where)),
    average: (object, field, where) => keep(totals, ['average', object, field, where], () => db.average(object, field, where)),
    min: (object, field, where) => keep(totals, ['min', object, field, where], () => db.min(object, field, where)),
    max: (object, field, where) => keep(totals, ['max', object, field, where], () => db.max(object, field, where)),
    create: (object, values) => wrote(db.create(object, values)),
    update: (object, id, values) => wrote(db.update(object, id, values)),
    remove: (object, id) => wrote(db.remove(object, id)),
    updateWhere: (object, where, values) => wrote(db.updateWhere(object, where, values)),
    removeWhere: (object, where, values) => wrote(db.removeWhere(object, where, values)),
    createMany: (object, list) => wrote(db.createMany(object, list)),
    updateMany: (object, items) => wrote(db.updateMany(object, items)),
  };
}`;

const camelOf=(name:string):string=>{
 // A space in a display name cleans away (Products List -> productsList), but an underscore
 // the owner wrote stays (My_Sub -> my_Sub, never mySub): it is a valid code name as written.
 const clean=String(name??'').replace(/[^A-Za-z0-9_]+(.)?/g,(_m,next:string|undefined)=>next?next.toUpperCase():'');
 const given=/^[A-Za-z_]/.test(clean)?clean:'area'+clean;
 return given.charAt(0).toLowerCase()+given.slice(1);
};
const kebabOf=(name:string):string=>String(name??'').replace(/([a-z0-9])([A-Z])/g,'$1-$2')
 .replace(/[^A-Za-z0-9]+/g,'-').replace(/^-+|-+$/g,'').toLowerCase()||'area';

/**
 * A page's server files: `<page>.server.ts` (its own actions, the runtime every action uses, the
 * steps several actions share) and one `<tab>.server.ts` per tab folder with that tab's actions.
 * The build joins them into the one module the server runs (joinServerFiles). Paths are from the
 * page's folder.
 */
export function pageServerFiles(input:{pageApi:string;pageFile:string;
 entries:ReadonlyArray<PlacedServerEntry>}):Array<{path:string;content:string}>{
 const seen=new Set<string>();
 const entries=input.entries.filter(entry=>{
  if(seen.has(entry.key))return false;
  seen.add(entry.key);
  return true;
 });
 if(!entries.length)return [];
 const helpers=new Set<string>();
 for(const entry of entries)for(const name of entry.helpers??[])helpers.add(name);
 // A loop of single writes is one batch; a read made twice is made once.
 const lean=entries.map(entry=>({...entry,code:rememberReads(batchLoops(entry.code))}));
 // Steps several actions repeat word for word: one shared function of the page.
 const shared=sharedSteps(lean,new Set([...SCOPE_NAMES,...helpers]));
 const byArea=new Map<string,{name:string;entries:Array<{key:string;code:string}>}>();
 // A tab's actions past ~900 formatted lines (about 28,000 characters) go on in a second file.
 const sizes=new Map<string,number>();
 shared.entries.forEach((entry,index)=>{
  const area=lean[index]!.area;
  const base=area?.dir??'';
  let part=1;
  while(base&&(sizes.get(base+'#'+part)??0)+entry.code.length>MAX_SERVER_CHARS&&(sizes.get(base+'#'+part)??0)>0)part++;
  sizes.set(base+'#'+part,(sizes.get(base+'#'+part)??0)+entry.code.length);
  const dir=base&&part>1?base+'#'+part:base;
  const group=byArea.get(dir)??{name:(area?.name??'')+(part>1?String(part):''),entries:[]};
  group.entries.push(entry);
  byArea.set(dir,group);
 });
 const usesRemembered=shared.entries.some(entry=>entry.code.includes('remembered(db)'));
 const sharedNames=[...shared.functions.join('\n').matchAll(/^export async function ([A-Za-z0-9_]+)/gm)].map(match=>match[1]!);
 // Every layout variant's tabs land in this one module, so a tab name two layouts share
 // (Products in Custom and in Desktop) must not declare the same variable twice: the layout
 // folder prefixes the name (customProductsActions, desktopProductsActions). These names are
 // internal to the generated module (the tab file's export, the page file's import and spread,
 // all written here), so prefixing them changes nothing a caller can see. A name still taken
 // (same layout, same tab name; or the page's own pageActions for a tab named Page) gets a
 // number: page2Actions, customProducts2Actions.
 const taken=new Set(['actions','pageActions','pageApi','actionScope','remembered',
  ...sharedNames,...helpers]);
 const tabs=[...byArea].filter(([key])=>key).map(([key,group])=>{
  const dir=key.replace(/#\d+$/,'');
  const area=camelOf(group.name||dir.split('/').pop()!);
  const layout=dir.includes('/')?camelOf(dir.split('/')[0]!):'';
  const base=layout?layout+area.charAt(0).toUpperCase()+area.slice(1):area;
  let variable=base+'Actions';
  for(let part=2;taken.has(variable);part++)variable=base+part+'Actions';
  taken.add(variable);
  const file=dir+'/'+kebabOf(group.name||dir.split('/').pop()!)+'.server.ts';
  const code=group.entries.map(entry=>entry.code).join('\n');
  const pageFrom=posixRelative(dir,input.pageFile.replace(/\.ts$/,''));
  const runtimeFrom=posixRelative(dir,'../../server/runtime');
  const names=['actionScope',...(code.includes('remembered(')?['remembered']:[]),
   ...sharedNames.filter(name=>new RegExp('\\b'+name+'\\(').test(code))];
  return {dir,variable,path:file,content:['/** The server actions of the '+(group.name||dir)+' tab: one call, one transaction each. */',
   'import type { ServerAction, ServerActionInput, ServerDb } from "'+runtimeFrom+'";',
   'import { '+names.join(', ')+' } from "'+pageFrom+'";','',
   'export const '+variable+': Record<string, ServerAction> = {',code,'};',''].join('\n')};
 });
 const own=byArea.get('')?.entries??[];
 const page=['/** The server types are declared once, in server/runtime.ts. */',
  'import type { Effect, PageState, Row, ServerAction, ServerActionInput, ServerDb, Where } from "'+'../..'+'/server/runtime";',
  ...tabs.map(tab=>'import { '+tab.variable+' } from "./'+tab.path.replace(/\.ts$/,'')+'";'),'',
  scopeSource(helpers),'',
  ...(shared.functions.length?['/** What every action is given: the scope a shared step reads. */',
   'export type ActionScope = ReturnType<typeof actionScope>;','',...shared.functions]:[]),
  ...(usesRemembered?[REMEMBERED,'']:[]),
  '/** This page, as the server knows it. */',
  'export const pageApi = '+JSON.stringify(input.pageApi)+';','',
  ...(own.length||!tabs.length?['/** The actions of the page itself. */',
   'const pageActions: Record<string, ServerAction> = {',own.map(entry=>entry.code).join('\n'),'};','']:[]),
  '/** Every action of this page that reads or writes records: one call, one transaction. */',
  'export const actions: Record<string, ServerAction> = { '+[...(own.length||!tabs.length?['...pageActions']:[]),
   ...tabs.map(tab=>'...'+tab.variable)].join(', ')+' };',''].join('\n');
 return [{path:input.pageFile,content:page},...tabs.map(tab=>({path:tab.path,content:tab.content}))];
}

/** The page's server module as ONE file (its tabs' files joined in), or null when it has none. */
export function pageServerSource(input:{pageApi:string;entries:ReadonlyArray<PlacedServerEntry>}):string|null{
 const files=pageServerFiles({pageApi:input.pageApi,pageFile:'page.server.ts',entries:input.entries});
 if(!files.length)return null;
 return joinServerFiles(files[0]!.content,module=>files.find(file=>file.path===module)?.content);
}

/** `from` folder -> `to` module, as an import says it (both from the page's folder). */
function posixRelative(from:string,to:string):string{
 const up=from.split('/').filter(Boolean).map(()=>'..');
 const path=[...up,...to.split('/').filter(part=>part&&part!=='.')].join('/');
 return path.startsWith('.')?path:'./'+path;
}

/**
 * The one module the server runs for a page: its page.server.ts with each tab's server file
 * put in before its `actions` (their imports taken out: it is all one file now).
 */
export function joinServerFiles(page:string,read:(module:string)=>string|undefined):string{
 const tabs:string[]=[];
 const kept=page.replace(/^import \{ ([A-Za-z0-9_]+) \} from ["'](\.\/[^"']+\.server)["'];\n/gm,(_line,_name:string,module:string)=>{
  const text=read(module.slice(2)+'.ts');
  if(text)tabs.push(text.replace(/^import\b[\s\S]*?from\s+["'][^"']+["'];\n/gm,''));
  return '';
 });
 if(!tabs.length)return page;
 const at=kept.indexOf('/** Every action of this page that reads or writes records');
 return at<0?kept+'\n'+tabs.join('\n'):kept.slice(0,at)+tabs.join('\n')+'\n'+kept.slice(at);
}
