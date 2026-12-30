/**
 * The sandbox of the LEGACY page runtime (`$`, F.*, O.*): page code that is not a standalone
 * build (a re-converted page of the Page Builder, the steps after a WAIT, a page published as
 * code files).
 *
 * Same three walls as script-sandbox.ts, which runs a standalone page's `page.server.js`:
 *  - the code is CHECKED with `checkScriptCode` before it runs (no `process`, no `Function`,
 *    no `constructor`, no member read built from an expression);
 *  - it runs in its OWN V8 isolate: another heap, another thread, a memory limit, and a time
 *    limit that stops a loop even after an `await`;
 *  - NO HOST VALUE IS PUT IN IT. The formula library (F, O) is bundled INSIDE the isolate from
 *    its own source text, `$` is made in there out of JSON, and the only thing of the server
 *    reachable from page code is one function that takes a name and a JSON string and answers
 *    with a JSON string — a host function, object, Promise or Error in the context would be a
 *    way out (`x.constructor.constructor("return process")()`).
 *
 * Why a run is a loop: a step that reaches SQL (`$.create`, `$.getRecord`, …) must run on the
 * host, in the caller's transaction. A host function called FROM the isolate runs outside that
 * transaction (the async context is not carried into the isolate's callback), so no database is
 * reached from in there at all: the isolate RECORDS the step it needs and stops, the host runs
 * exactly that step inside its own transaction, and the code runs again with the answer in hand
 * (`__une_memo`). Every step is executed exactly once, in the order the code asked for it; a
 * step that comes back different from the one recorded stops the action with nothing saved.
 *
 * Reads that never touch SQL (`$.session`, `$.state`, `$.f`, `$.row`, …) are answered while the
 * code runs: they cost no pass and change nothing on the host.
 */
import ivm from 'isolated-vm';
import {randomBytes} from 'node:crypto';
import {buildSync} from 'esbuild';
import {checkScriptCode,compiledSlot,takeSandboxSlotNow,withSandboxSlot,SANDBOX_MEMORY_MB,
 SANDBOX_TIMEOUT_MS} from './script-sandbox.js';

/** Steps one action may take: each one is a pass of the code. */
const MAX_PASSES=400;

/**
 * `$` methods that read what the host already holds: no SQL, no record write, so they answer
 * while the code runs. `setValue`/`setProperty`/`setState` change the page only (the browser
 * shows it), never a record.
 */
const READS=['session','tenant','permission','state','till','device','event','f','m','componentState',
 'property','pageValue','timeZone','carried','connected','setValue','setProperty','setState','component'];

/** `$` methods that reach SQL or the page: run by the host, one pass each. */
const STEPS=['sql','getRecord','list','count','sum','average','min','max','agg','create','update',
 'remove','createLater','updateLater','removeWhere','verifyPin','pinStatus','changePin','ui','service','loadSet','applyRows'];

/**
 * A file path from a module URL. `node:url` is not used here: the web build type-checks this file
 * too, and it has no Node types. A Windows URL (`file:///C:/…`) loses its leading slash.
 */
function pathOf(url:string):string{
 const path=decodeURIComponent(new URL(url).pathname);
 return /^\/[a-zA-Z]:/.test(path)?path.slice(1):path;
}

/** The formula library's own source, bundled once: F and O are made inside the isolate. */
let libraryText:string|null=null;
function formulaLibrary():string{
 if(libraryText===null){
  // No extension: esbuild finds formulaLibrary.ts from source and formulaLibrary.js in the
  // production build (dist-system has only the .js), so the isolate works in both.
  const library='formulaLibrary';
  libraryText=buildSync({stdin:{contents:'export * from "./'+library+'";',loader:'ts',
   resolveDir:pathOf(new URL('../page-compiler/code/',import.meta.url).href)},
   bundle:true,write:false,format:'cjs',platform:'neutral',target:'es2022',
   logLevel:'silent'}).outputFiles[0]!.text;
 }
 return libraryText;
}

/**
 * Runs once in a new context, before any page code: it makes F, O and `$` in there from the
 * bridge and the JSON it is given, and deletes the bridge's global name.
 */
const PRELUDE=`(function () {
 var read = __une_read;
 delete globalThis.__une_read;
 var lib = (function () {
  var module = { exports: {} };
  var exports = module.exports;
@@LIBRARY@@
  return module.exports;
 })();
 var F = lib.F, O = lib.O;
 globalThis.F = F;
 globalThis.O = O;
 globalThis.une_formula_library = lib;
 var pause = new Error('This step needs the server');
 var $ = {};
 // A SYNCHRONOUS call into the host (applySync): the name and the JSON go out, the JSON comes
 // back while the code waits. Nothing but text crosses the wall.
 function call(method, args) { return read.applySync(undefined, [method, JSON.stringify(args)]); }
 function value(method, args) {
  var answer = JSON.parse(call(method, args));
  if (!answer || answer.ok !== true) throw new Error(answer && answer.error && answer.error.message
   ? answer.error.message : 'The action failed');
  return answer.value;
 }
 // The isolate has no crypto of its own: RANDBETWEEN (a gift-card PIN) reads the
 // host's secure source through the bridge. Bytes are kept by call order and the
 // order restarts each pass, so a replayed pass gets the same numbers it first
 // got and its recorded steps still match.
 var randomKept = [], randomAt = 0;
 globalThis.__une_random_reset = function () { randomAt = 0; };
 globalThis.crypto = { getRandomValues: function (array) {
  var length = array && array.byteLength;
  if (!length || length > 65536) throw new Error('getRandomValues needs 1 to 65536 bytes');
  var at = randomAt++;
  var kept = randomKept[at];
  if (!kept || kept.length !== length) {
   kept = value('randomBytes', [length]);
   randomKept[at] = kept;
  }
  new Uint8Array(array.buffer, array.byteOffset, length).set(kept);
  return array;
 } };
 function step(method, args) {
  if (__une_need) throw pause;
  var at = __une_calls++;
  if (at < __une_memo.length) {
   var held = __une_memo[at];
   if (held.m !== method || held.a !== JSON.stringify(args))
    throw new Error('This page changed while the action ran; nothing was saved');
   return JSON.parse(held.v);
  }
  __une_need = {index: at, method: method, args: args};
  throw pause;
 }
@@READS@@@@STEPS@@
 // A loop's saves: the field values are worked out HERE, one row at a time (they may be
 // functions of the row, which cannot cross the wall), and only data goes to the host.
 async function rowsOf(rows, given) {
  var names = Object.keys(given || {}), out = [];
  for (var at = 0; at < (rows || []).length; at += 1) {
   var row = rows[at], values = {};
   for (var i = 0; i < names.length; i += 1) {
    var make = given[names[i]];
    values[names[i]] = typeof make === 'function' ? await make(row) : make;
   }
   out.push({id: row && row.Id !== undefined && row.Id !== null ? row.Id : '', values: values});
  }
  return out.slice(0, 500);
 }
 $.createFrom = async function (object, rows, given) {
  return step('applyRows', [{object: object, kind: 'create', rows: await rowsOf(rows, given)}]);
 };
 $.updateWhere = async function (object, rows, given) {
  return step('applyRows', [{object: object, kind: 'update', rows: await rowsOf(rows, given)}]);
 };
 $.now = function () { return new Date(value('now', [])); };
 Object.defineProperty($, 'row', {enumerable: true, get: function () { return value('row', []); }});
 Object.defineProperty($, 'sessionId', {enumerable: true, get: function () { return value('sessionId', []); }});
 Object.defineProperty($, 'tenantId', {enumerable: true, get: function () { return value('tenantId', []); }});
 Object.defineProperty($, 'userId', {enumerable: true, get: function () { return value('userId', []); }});
 globalThis.__une_scope = $;
 return true;
})()`;

let preludeSource:string|null=null;
function preludeText():string{
 if(preludeSource!==null)return preludeSource;
 const lines=(names:readonly string[],call:'value'|'step')=>names.map(name=>
  ' $.'+name+' = function () { return '+call+'('+JSON.stringify(name)
  +', Array.prototype.slice.call(arguments)); };').join('\n');
 return preludeSource=PRELUDE.replace('@@LIBRARY@@',()=>formulaLibrary())
  .replace('@@READS@@',()=>lines(READS,'value'))
  .replace('@@STEPS@@',()=>lines(STEPS,'step'));
}

/** One run of the code. `entry` is the function, as an expression, and answers with JSON. */
/** The state of ONE pass, on the isolate's global object: the prelude's steps read it there. */
const PASS_START=`globalThis.__une_memo = JSON.parse(__une_memo_json);
 globalThis.__une_calls = 0;
 globalThis.__une_need = null;
 if (globalThis.__une_random_reset) globalThis.__une_random_reset();`;

const ASYNC_DRIVER=`(async function () {
${'@@PASS@@'}
 var fn = (@@ENTRY@@);
 var args = JSON.parse(@@ARGS@@);
 args.unshift(__une_scope);
 var out;
 try { out = await fn.apply(undefined, args); }
 catch (error) {
  if (!__une_need) return JSON.stringify({ok: false, error: {message: String(
   error && error.message ? error.message : 'The action failed')}});
 }
 if (__une_need) return JSON.stringify({ok: true, need: __une_need});
 return JSON.stringify({ok: true, value: out === undefined ? null : out});
})()`;

/** The same, for code that must answer before the call returns (a record set's criteria). */
const SYNC_DRIVER=`(function () {
${'@@PASS@@'}
 var fn = (@@ENTRY@@);
 var args = JSON.parse(@@ARGS@@);
 args.unshift(__une_scope);
 var out;
 try { out = fn.apply(undefined, args); }
 catch (error) { return JSON.stringify({ok: false, error: {message: String(
  error && error.message ? error.message : 'The action failed')}}); }
 return JSON.stringify({ok: true, value: out === undefined ? null : out});
})()`;

/**
 * Several of those at once, each on its own: one that fails gives its error and the others still
 * answer. Every entry starts with no step taken, exactly as in an isolate of its own.
 */
const BATCH_DRIVER=`(function () {
 var entries = [@@ENTRIES@@];
 var answers = [];
 for (var at = 0; at < entries.length; at += 1) {
  globalThis.__une_memo = [];
  globalThis.__une_calls = 0;
  globalThis.__une_need = null;
  if (globalThis.__une_random_reset) globalThis.__une_random_reset();
  try {
   var out = entries[at]()(__une_scope);
   answers.push(JSON.stringify({ok: true, value: out === undefined ? null : out}));
  } catch (error) {
   answers.push(JSON.stringify({ok: false, error: {message: String(
    error && error.message ? error.message : 'The action failed')}}));
  }
 }
 return JSON.stringify(answers);
})()`;

/** What the module text of a page (published as code files) exports. */
const DESCRIBE=`(function () {
 var described = {entries: [], recordSets: []};
 function meta(entry, path) {
  return {path: path,
   key: typeof entry.key === 'string' && entry.key ? entry.key : undefined,
   component: typeof entry.component === 'string' && entry.component ? entry.component : undefined,
   event: typeof entry.event === 'string' && entry.event ? entry.event : undefined,
   data: entry.data === true,
   reads: Array.isArray(entry.reads) ? entry.reads.map(String) : [],
   writes: Array.isArray(entry.writes) ? entry.writes.map(String) : [],
   ui: Array.isArray(entry.ui) ? entry.ui.map(String) : [],
   js: String(entry.run)};
 }
 var actions = __une_exports && __une_exports.actions;
 if (actions && typeof actions === 'object')
  for (var group in actions) {
   var held = actions[group];
   if (!held || typeof held !== 'object') continue;
   if (String(group).indexOf(':') >= 0) {
    if (typeof held.run === 'function') {
     var flat = meta(held, [group, '']);
     flat.flat = true;
     flat.group = String(group);
     flat.part = '';
     described.entries.push(flat);
    }
    continue;
   }
   for (var part in held) {
    var entry = held[part];
    if (!entry || typeof entry !== 'object' || typeof entry.run !== 'function') continue;
    var one = meta(entry, [group, part]);
    one.flat = false;
    one.group = String(group);
    one.part = String(part);
    described.entries.push(one);
   }
  }
 var sets = __une_exports && __une_exports.recordSets;
 if (Array.isArray(sets))
  for (var at = 0; at < sets.length; at += 1) {
   var set = sets[at];
   if (!set || typeof set !== 'object' || typeof set.criteria !== 'function') continue;
   described.recordSets.push({key: String(set.key), object: String(set.object),
    parent: set.parent && typeof set.parent === 'object'
     ? {key: String(set.parent.key), field: String(set.parent.field)} : null,
    fields: Array.isArray(set.fields) ? set.fields.map(String) : null, text: String(set.criteria)});
  }
 return JSON.stringify(described);
})()`;

/** A value the code reads: answered by the host while the code runs, never SQL. */
export type LegacyRead=(method:string,args:readonly unknown[])=>unknown;
/** A step of the code: run by the host, in the caller's transaction. */
export type LegacyStep=(method:string,args:readonly unknown[])=>Promise<unknown>;

/** `begin`: called before every pass. The code runs again from the top on each pass, so what it
 * set on the page in an earlier pass (`@ThisPage.X.Value = …`) is undone first: a read must see
 * the page as it was when the action started, or a field the action clears later would change
 * an earlier step and the replay would not match. */
export type LegacyHost={read:LegacyRead;step:LegacyStep;begin?:()=>void};

/** The host side of `$` for one scope: the real ServerScope answers both halves. */
export function legacyHost(scope:unknown):LegacyHost{
 const target=scope as Record<string,unknown>;
 const member=(method:string):((...args:unknown[])=>unknown)=>{
  const found=target[method];
  if(typeof found!=='function')throw new Error('$.'+method+' is not available here');
  return (found as (...args:unknown[])=>unknown).bind(target);
 };
 return {
  read:(method,args)=>{
   // Plain values of the scope (a property, not a method).
   if(method==='row'||method==='sessionId'||method==='tenantId'||method==='userId')return target[method];
   return member(method)(...args);
  },
  step:(method,args)=>Promise.resolve(member(method)(...args)),
  // The page as it was when this run started, put back before every later pass.
  begin:(()=>{
   let start:unknown;
   return ()=>{
    if(typeof target.pageSnapshot!=='function'||typeof target.restorePage!=='function')return;
    if(start===undefined)start=(target.pageSnapshot as ()=>unknown).call(target);
    else (target.restorePage as (saved:unknown)=>void).call(target,start);
   };
  })(),
 };
}

/**
 * A piece of the converter's own action code (`async ($) => {…}`) as a function that runs it in
 * an isolate: the steps after a WAIT take the same path as a tap.
 */
export function legacyExpression(js:string,filename='page action'):(scope:unknown)=>Promise<unknown>{
 checkScriptCode(js,filename);
 return (scope:unknown)=>runLegacyAction({entry:'('+js+')',host:legacyHost(scope),filename});
}

export type LegacyRunOptions={
 /** Script text that runs before the entry (a page module, the page code object). */
 code?:string;
 /** The function to run, as an expression of the code above (`__une_page.actions["pay:click"].run`). */
 entry:string;
 /** Arguments after `$`. */
 args?:readonly unknown[];
 host:LegacyHost;
 timeoutMs?:number;
 memoryMb?:number;
 filename?:string;
};

type Answer={ok?:boolean;value?:unknown;need?:{index:number;method:string;args:unknown[]};
 error?:{message?:string}};
type Memo=Array<{m:string;a:string;v:unknown}>;

type OpenOptions=Pick<LegacyRunOptions,'code'|'host'|'timeoutMs'|'memoryMb'|'filename'>;
/**
 * Compile text in an isolate. V8's code cache of the first compile is kept (per text, as
 * script-sandbox.ts does for a page module), so later isolates skip the parse.
 */
function compileKept(isolate:ivm.Isolate,text:string,filename:string):ivm.Script{
 const slot=compiledSlot(text);
 const script=isolate.compileScriptSync(text,slot.cached
  ?{filename,cachedData:new ivm.ExternalCopy(slot.cached) as never}
  :{filename,produceCachedData:true});
 if(!slot.cached){
  // Copied out as plain bytes and released: a live ExternalCopy keeps the isolate's thread alive.
  const produced=(script as unknown as {cachedData?:{copy:()=>ArrayBuffer;release?:()=>void}}).cachedData;
  if(produced){slot.cached=produced.copy();produced.release?.();}
 }
 return script;
}

/**
 * One isolate for the whole run: it is disposed when the action ends (a timeout disposes it
 * from the host's clock, so a loop that starts after an `await` stops too).
 */
function openIsolate(options:OpenOptions){
 const isolate=new ivm.Isolate({memoryLimit:options.memoryMb??SANDBOX_MEMORY_MB});
 const context=isolate.createContextSync();
 context.global.setSync('__une_read',new ivm.Reference((method:unknown,argsJson:unknown)=>{
  try{
   const args=JSON.parse(String(argsJson)) as unknown[];
   // Secure random for the isolate's crypto (see the prelude): host-generated,
   // never the page scope's, and bounded like the web API.
   const value=String(method)==='randomBytes'
    ?[...randomBytes(Math.max(1,Math.min(65536,Math.trunc(Number(args[0]))||1)))]
    :options.host.read(String(method),args);
   return JSON.stringify({ok:true,value:value===undefined?null:value});
  }catch(error){
   return JSON.stringify({ok:false,error:{message:error instanceof Error?error.message:String(error)}});
  }
 }));
 try{
  compileKept(isolate,preludeText(),'une-legacy-sandbox')
   .runSync(context,{timeout:options.timeoutMs??SANDBOX_TIMEOUT_MS});
  if(options.code)compileKept(isolate,options.code,options.filename??'page code')
   .runSync(context,{timeout:options.timeoutMs??SANDBOX_TIMEOUT_MS});
 }catch(error){
  try{isolate.dispose();}catch{/* already stopped */}
  throw error;
 }
 return {isolate,context};
}

function driverText(options:LegacyRunOptions,sync:boolean):string{
 return (sync?SYNC_DRIVER:ASYNC_DRIVER)
  .replace('@@PASS@@',()=>PASS_START)
  .replace('@@ENTRY@@',()=>options.entry)
  .replace('@@ARGS@@',()=>JSON.stringify(JSON.stringify(options.args??[])));
}

function answerOf(text:unknown):Answer{
 try{return JSON.parse(String(text)) as Answer;}
 catch{throw new Error('The action did not answer');}
}

/** The answers this pass already has: JSON text, parsed inside the isolate by the pass itself. */
function arm(context:ivm.Context,memo:Memo):void{
 context.global.setSync('__une_memo_json',JSON.stringify(memo));
}

const stopped=/(script execution timed out|abandoned|has been disposed)/i;

/** A fresh isolate for code that answers NOW (a record set's criteria): disposed on return. */
export function runLegacyValue(options:LegacyRunOptions):unknown{
 const timeout=options.timeoutMs??SANDBOX_TIMEOUT_MS;
 // Same concurrency cap as a page action: a free slot, or none (this answer cannot wait).
 const release=takeSandboxSlotNow();
 const {isolate,context}=openIsolate(options);
 try{
  arm(context,[]);
  const script=isolate.compileScriptSync(driverText(options,true),{filename:'une-legacy-sandbox'});
  const answer=answerOf(script.runSync(context,{timeout}));
  if(answer.ok!==true)throw new Error(answer.error?.message||'The action failed');
  return answer.value;
 }catch(error){
  if(error instanceof Error&&stopped.test(error.message))
   throw new Error('The action took too long and was stopped');
  throw error;
 }finally{
  try{isolate.dispose();}catch{/* a timeout already stopped it */}
  release?.();
 }
}

/** What one entry of a batch gave: its value, or why it failed. */
export type LegacyAnswer={ok:true;value:unknown}|{ok:false;error:string};
/**
 * Several values of the SAME code in ONE isolate (the criteria of a page's record sets). A till
 * page holds about thirty sets: an isolate each was thirty compiles of the whole page after every
 * tap, on the server's main thread, so every other request waited for them too. Here the page is
 * loaded once and the entries run on the isolate's own thread.
 */
export async function runLegacyValues(options:OpenOptions&{entries:readonly string[]}):Promise<LegacyAnswer[]>{
 if(!options.entries.length)return [];
 const timeout=options.timeoutMs??SANDBOX_TIMEOUT_MS;
 const release=takeSandboxSlotNow();
 let isolate:ivm.Isolate|undefined;
 try{
  const opened=openIsolate(options);
  isolate=opened.isolate;
  const script=await isolate.compileScript(BATCH_DRIVER.replace('@@ENTRIES@@',()=>
   options.entries.map(entry=>'function () { return ('+entry+'); }').join(',\n')),{filename:'une-legacy-sandbox'});
  const texts=JSON.parse(String(await script.run(opened.context,{timeout,copy:true}))) as string[];
  return texts.map(text=>{
   const answer=answerOf(text);
   return answer.ok===true?{ok:true as const,value:answer.value}
    :{ok:false as const,error:answer.error?.message||'The action failed'};
  });
 }catch(error){
  if(error instanceof Error&&stopped.test(error.message))
   throw new Error('The action took too long and was stopped');
  throw error;
 }finally{
  try{isolate?.dispose();}catch{/* a timeout already stopped it */}
  release?.();
 }
}

/**
 * Run one function of the page code with `$` inside the isolate: every step it takes is run by
 * the host, in the caller's transaction, and the code runs again with the answer. It takes one
 * sandbox slot for the whole run, exactly like a tap (script-sandbox.ts withSandboxSlot), so
 * scheduled page code cannot open more isolates than the server allows.
 */
export function runLegacyAction(options:LegacyRunOptions):Promise<unknown>{
 return withSandboxSlot(()=>runLegacyActionInSlot(options));
}

async function runLegacyActionInSlot(options:LegacyRunOptions):Promise<unknown>{
 const timeout=options.timeoutMs??SANDBOX_TIMEOUT_MS;
 const ends=Date.now()+timeout*4;
 const {isolate,context}=openIsolate(options);
 try{
  const memo:Memo=[];
  for(let pass=0;pass<=MAX_PASSES;pass+=1){
   if(Date.now()>ends)throw new Error('The action took too long and was stopped');
   options.host.begin?.();
   arm(context,memo);
   const script=isolate.compileScriptSync(driverText(options,false),{filename:'une-legacy-sandbox'});
   let answer:Answer;
   try{answer=answerOf(await script.run(context,{promise:true,copy:true,timeout}));}
   catch(error){
    if(error instanceof Error&&stopped.test(error.message))
     throw new Error('The action took too long and was stopped');
    throw error;
   }
   if(!answer.need){
    if(answer.ok!==true)throw new Error(answer.error?.message||'The action failed');
    return answer.value;
   }
   const step=answer.need;
   if(step.index!==memo.length)throw new Error('This page changed while the action ran; nothing was saved');
   if(typeof step.method!=='string'||!step.method)throw new Error('The action asked for an unknown step');
   const args=Array.isArray(step.args)?step.args:[];
   const value=await options.host.step(step.method,args);
   // The answer is kept as JSON, taken now: a row the step returned is a copy (a later write
   // cannot change an answer an earlier pass already gave).
   memo.push({m:step.method,a:JSON.stringify(args),v:JSON.stringify(value===undefined?null:value)});
  }
  throw new Error('The action took too many steps and was stopped');
 }finally{
  try{isolate.dispose();}catch{/* a timeout already stopped it */}
 }
}

/** One action of a page published as code files: its code is bundled text, its `run` one call. */
export type IsolatedAction={key:string;component:string;event:string;data:boolean;reads:string[];
 writes:string[];ui:string[];js:string;run:(scope:unknown)=>Promise<unknown>};

/** The module's exports as the page runtime reads them: grouped by component, or flat. */
export type IsolatedModule={actions:Record<string,unknown>;
 recordSets:Array<{key:string;object:string;parent?:{key:string;field:string};fields?:string[];text?:string;
 criteria:(scope:unknown)=>unknown}>;
 /** The criteria of several record sets (by position), worked out in one isolate. */
 criteriaOf:(scope:unknown,positions:readonly number[])=>Promise<LegacyAnswer[]>};

const moduleCode=(code:string)=>'var module = { exports: {} };\nvar exports = module.exports;\n'
 +code+'\nglobalThis.__une_exports = module.exports;';

/**
 * Load a page's own module (the code files bundled for the server) and describe what it
 * exports: the names and the metadata leave the isolate, the functions stay in it. Each action
 * and each record set is then one run of that module with `$` inside.
 */
export async function loadIsolatedModule(code:string,filename='page code'):Promise<IsolatedModule>{
 checkScriptCode(code,filename);
 const shape=describeModule(code,filename);
 const module:IsolatedModule={actions:{},recordSets:[],
  criteriaOf:(scope,positions)=>runLegacyValues({code:moduleCode(code),host:legacyHost(scope),filename,
   entries:positions.map(at=>'__une_exports.recordSets['+at+'].criteria')})};
 for(const entry of shape.entries){
  const action:IsolatedAction={key:entry.key,component:entry.component,event:entry.event,
   data:entry.data,reads:entry.reads,writes:entry.writes,ui:entry.ui,js:entry.js,
   run:(scope:unknown)=>runLegacyAction({code:moduleCode(code),
    entry:'__une_exports.actions'+entry.path.map(step=>'['+JSON.stringify(step)+']').join('')+'.run',
    host:legacyHost(scope),filename})};
  if(entry.flat)module.actions[entry.group]=action;
  else{
   const held=(module.actions[entry.group]??={}) as Record<string,unknown>;
   held[entry.part]=action;
  }
 }
 shape.recordSets.forEach((set,index)=>{
  module.recordSets.push({key:String(set.key),object:String(set.object),
   ...(set.parent?{parent:{key:set.parent.key,field:set.parent.field}}:{}),
   ...(set.fields?{fields:set.fields}:{}),text:String(set.text??''),
   criteria:(scope:unknown)=>runLegacyValue({code:moduleCode(code),
    entry:'__une_exports.recordSets['+index+'].criteria',host:legacyHost(scope),filename})});
 });
 return module;
}

type ModuleEntry={path:string[];group:string;part:string;flat:boolean;key:string;component:string;
 event:string;data:boolean;reads:string[];writes:string[];ui:string[];js:string};
type ModuleShape={entries:ModuleEntry[];
 recordSets:Array<{key:string;object:string;parent:{key:string;field:string}|null;fields:string[]|null;text:string}>};

/** Run the module once and read what it exports (no host value is in there). */
function describeModule(code:string,filename:string):ModuleShape{
 const release=takeSandboxSlotNow();
 const loaded=openIsolate({host:{read:(method)=>{
  throw new Error('The page module reads nothing when it loads ('+method+')');
 },step:async()=>{throw new Error('The page module runs no step when it loads')}}});
 const {isolate,context}=loaded;
 try{
  isolate.compileScriptSync(moduleCode(code),{filename}).runSync(context,{timeout:SANDBOX_TIMEOUT_MS});
  const text=isolate.compileScriptSync(DESCRIBE,{filename:'une-legacy-sandbox'})
   .runSync(context,{timeout:SANDBOX_TIMEOUT_MS}) as string;
  const shape=JSON.parse(text) as ModuleShape;
  return {entries:Array.isArray(shape.entries)?shape.entries:[],
   recordSets:Array.isArray(shape.recordSets)?shape.recordSets:[]};
 }finally{
  try{isolate.dispose();}catch{/* nothing to free */}
  release?.();
 }
}
