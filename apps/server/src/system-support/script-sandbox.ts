/**
 * The sandbox a tenant's code runs in on the server.
 *
 * The code of a page comes from formulas people type in Page Builder, so it is treated as
 * untrusted even after the converter has compiled it.
 *
 * Three walls, on purpose:
 *  - the code is CHECKED before it runs: no `process`, no `require`, no `Function`, no `this`,
 *    no `x["constructor"]`, and no member read whose key is built by an expression
 *    (`x["con" + "structor"]`);
 *  - it runs in its OWN V8 ISOLATE (isolated-vm: another heap, another thread, a memory limit),
 *    so nothing of the server is reachable from inside it;
 *  - NO HOST VALUE EVER ENTERS IT: `db` is built inside the isolate around ONE reference that
 *    takes a name and a JSON string and answers with a JSON string, `input` is parsed in there
 *    from JSON text, and the effects come back as JSON. A host function, object, Promise or
 *    Error in the isolate would be a way out (`x.constructor.constructor("return process")()`),
 *    so none is ever put there — even a hole in the check reaches nothing.
 *
 * The time limit covers code AFTER an `await` too (the isolate is stopped when it runs out), and
 * the server keeps answering while an action runs.
 */
import ivm from 'isolated-vm';
import {checkScriptCode} from './script-check.js';

export {checkScriptCode,refuse} from './script-check.js';

/** How long one piece of page code may run: a loop stops instead of freezing the server. */
export const SANDBOX_TIMEOUT_MS=5000;
/** How much memory one run may take: an allocate-forever loop dies, the server does not. */
export const SANDBOX_MEMORY_MB=64;

/**
 * How many SQL connections the pool holds: the same setting SqlPersistence reads
 * (system-files/sql-persistence.ts:28-38), 20 unless `METADRIVE_DB_POOL_MAX` says 1-50. Parsed
 * here because the web build typechecks this file too (the page code editor shares `pageCode.ts`);
 * it must not import the database.
 */
function sqlPoolSize(host:{env?:Record<string,string|undefined>}|undefined):number{
 const raw=host?.env?.METADRIVE_DB_POOL_MAX?.trim()??'';
 if(!/^[1-9][0-9]*$/.test(raw))return 20;
 const value=Number(raw);
 return Number.isSafeInteger(value)&&value<=50?value:20;
}

/**
 * How many isolates may run at once: half the free memory, at 64 MB each (at least 8), but never
 * more than half the SQL connection pool. `METADRIVE_SANDBOX_MAX_ISOLATES` sets it by hand, and
 * is capped too. A tap that finds them all busy WAITS for one (it never fails): the queue is the
 * whole point, a peak of taps is not a peak of errors.
 *
 * Half the pool, because a PIN check inside an action takes a SECOND connection for its own
 * transaction (serverSteps.ts verifyPin -> SqlPersistence.transactionIsolated: a wrong try is
 * counted even when the action rolls back). With more running actions than half the pool,
 * every one would hold a connection and wait for a second that no other action can give back:
 * 30 PIN taps would fill the pool and all time out. The slot is also taken BEFORE the action's
 * transaction (withSandboxSlot), so a tap waiting for its turn holds no connection at all.
 */
export function sandboxIsolateLimit():number{
 // No `node:` import and no bare `process` here: the web build typechecks this file too (the page
 // code editor shares `pageCode.ts`), and it has no node types. A runtime without them answers 0
 // and the limit falls back to its minimum.
 const host=(globalThis as {process?:{env?:Record<string,string|undefined>;
  getBuiltinModule?:(id:string)=>unknown}}).process;
 const configured=Number(host?.env?.METADRIVE_SANDBOX_MAX_ISOLATES??'');
 const os=host?.getBuiltinModule?.('node:os') as {freemem?:()=>number}|undefined;
 const freeMb=os?.freemem?os.freemem()/1024/1024:0;
 const memory=Math.max(8,Math.floor((freeMb*0.5)/SANDBOX_MEMORY_MB));
 const wanted=Number.isFinite(configured)&&configured>=1?Math.floor(configured):memory;
 const poolCap=Math.max(1,Math.floor(sqlPoolSize(host)/2));
 return Math.max(1,Math.min(wanted,poolCap));
}

/** Secure bytes for one action's isolate crypto pool, from the host's crypto.
 * Loaded by name like node:os above: the web build type-checks this file too. */
function entropyPool():number[]{
 const host=(globalThis as {process?:{getBuiltinModule?:(id:string)=>unknown}}).process;
 const crypto=host?.getBuiltinModule?.('node:crypto') as
  {randomBytes?:(size:number)=>Iterable<number>}|undefined;
 if(!crypto?.randomBytes)throw new Error('Secure random source unavailable');
 return [...crypto.randomBytes(4096)];
}

let sandboxLimit=0;
let sandboxRunning=0;
const sandboxWaiting:Array<()=>void>=[];

/** The slot's release: it hands the slot straight to the next tap in the queue (no jump ahead). */
function releaseSlot(){
 let free=false;
 return ()=>{
  if(free)return;
  free=true;
  const next=sandboxWaiting.shift();
  if(next)next();
  else sandboxRunning-=1;
 };
}

type ContextRunner=<T>(run:()=>T)=>T;
let asyncHooks:Promise<{snapshot?:()=>ContextRunner}|null>|undefined;
/**
 * The async context this call was made in (AsyncLocalStorage.snapshot(), Node 22.7+). It is loaded
 * by name: the web build type-checks this file with no Node types, and must keep passing.
 */
async function callerContext():Promise<ContextRunner|undefined>{
 asyncHooks??=import('node:'+'async_hooks').then(
  (hooks:{AsyncLocalStorage?:{snapshot?:()=>ContextRunner}})=>{
   const store=hooks.AsyncLocalStorage;
   return store&&typeof store.snapshot==='function'
    ?{snapshot:store.snapshot.bind(store)}:null;
  },()=>null);
 return (await asyncHooks)?.snapshot?.();
}

/** One slot of the isolate limit: a tap WAITS (in order) while every slot is taken. */
async function isolateSlot():Promise<()=>void>{
 if(!sandboxLimit)sandboxLimit=sandboxIsolateLimit();
 if(sandboxRunning<sandboxLimit){
  sandboxRunning+=1;
  return releaseSlot();
 }
 await new Promise<void>(resolve=>sandboxWaiting.push(resolve));
 return releaseSlot();
}

/** How many isolates run now, the limit, and how many taps wait: for the load test. */
export function sandboxStats(){
 if(!sandboxLimit)sandboxLimit=sandboxIsolateLimit();
 return {running:sandboxRunning,limit:sandboxLimit,waiting:sandboxWaiting.length};
}

/**
 * Run `run` while holding one sandbox slot. `runSandboxedAction` is then told the slot is already
 * held (`slotHeld`), so it does not ask for a second one. Taking the slot BEFORE the action's
 * transaction is what keeps a tap that is waiting for its turn from holding a connection: ten
 * running actions each take one connection plus one for a PIN check, and the taps still queued
 * hold none.
 */
export async function withSandboxSlot<T>(run:()=>Promise<T>):Promise<T>{
 const release=await isolateSlot();
 try{return await run();}finally{release();}
}

/**
 * A slot for code that must answer NOW and cannot wait for one (a record set's criteria): a free
 * slot when there is one, otherwise none — the caller then runs its isolate anyway, bounded by the
 * isolate's own timeout, because the answer cannot be deferred. Never exceeds the limit either way.
 */
export function takeSandboxSlotNow():(()=>void)|null{
 if(!sandboxLimit)sandboxLimit=sandboxIsolateLimit();
 if(sandboxRunning>=sandboxLimit)return null;
 sandboxRunning+=1;
 return releaseSlot();
}


/** The record API an action is given, made INSIDE the isolate: one call = one JSON pair. */
const DB_METHODS=['get','list','count','sum','average','min','max','create','update','remove',
 'updateWhere','removeWhere','createMany','updateMany','verifyPin','pinStatus','changePin',
 // After the save commits (serverActionRuntime.ts): messages, a Flow, a PDF, a guest link, and
 // a callout (which runs outside the transaction and starts the action again with its answer).
 'sendEmail','sendWhatsApp','sendSms','runFlow','createPdf','guestLink','callout'];

export type SandboxHostCall=(method:string,args:unknown[])=>Promise<unknown>;

export type SandboxedActionOptions={
 /** The page's code: the module text the build made (it fills `__une_exports`). */
 code:string;
 /** "<component>.<event>": the action of that module to run. */
 action:string;
 /** The action's source, read inside the isolate before it runs (the permissions it names). */
 prepare?:(source:string)=>Promise<unknown>;
 /** What the action is given when there is no `prepare` (values, the row, the user, the till). */
 input?:unknown;
 /** The host's record API: called from the isolate, arguments and results as JSON only. */
 call:SandboxHostCall;
 timeoutMs?:number;
 memoryMb?:number;
 /** The check is a wall of its own; only its own test switches it off (to prove the isolate). */
 check?:boolean;
 /** The caller already holds a slot (withSandboxSlot): do not take or release another. */
 slotHeld?:boolean;
 filename?:string;
};

export type SandboxedActionAnswer={effects:unknown[]};

/**
 * Reads the action's own source (the runtime asks RBAC for the permissions it names), so the
 * input can be built before it runs. Answers with JSON.
 */
const DESCRIBE=`(function () {
 var actions = __une_exports && __une_exports.actions;
 var action = actions && actions[__une_action];
 if (typeof action !== "function") return JSON.stringify({ok: false});
 return JSON.stringify({ok: true, source: String(action)});
})()`;

/**
 * The driver. It builds `db` and `input` INSIDE the isolate (from JSON text), runs the action
 * there, and answers with JSON. `__une_host` is the only thing of the server in here, and it is
 * one function that takes a name and a string and answers with a string.
 */
/**
 * Runs once, before any page code: it takes the bridge into a closure and deletes the global it
 * was put in, so `__une_bridge` is not on the sandbox's global object when the page's code runs.
 */
const BRIDGE=`(function () {
 var host = __une_bridge;
 delete globalThis.__une_bridge;
 // The isolate has no crypto: the host hands in secure bytes (JSON, like every
 // other value) and getRandomValues serves from that pool. RANDBETWEEN makes
 // gift-card PINs, so Math.random alone is not enough on the server.
 var pool = JSON.parse(__une_entropy);
 delete globalThis.__une_entropy;
 var poolAt = 0;
 globalThis.crypto = { getRandomValues: function (array) {
  var length = array && array.byteLength;
  if (!length || length > 65536) throw new Error('getRandomValues needs 1 to 65536 bytes');
  if (poolAt + length > pool.length) throw new Error('Random source exhausted for this action');
  new Uint8Array(array.buffer, array.byteOffset, length).set(pool.slice(poolAt, poolAt + length));
  poolAt += length;
  return array;
 } };
 globalThis.__une_call = function (method, argsJson) {
  return host.apply(undefined, [method, argsJson],
   {arguments: {copy: true}, result: {promise: true, copy: true}});
 };
 return true;
})()`;

const DRIVER=`(async function () {
 var call = function (method, args) {
  return __une_call(method, JSON.stringify(args)).then(function (text) {
   var answer = JSON.parse(text);
   if (answer && answer.ok) return answer.value;
   var error = new Error(answer && answer.error ? answer.error.message : "The action failed");
   if (answer && answer.error && answer.error.needs) error.needs = answer.error.needs;
   throw error;
  });
 };
 var db = {};
 var names = JSON.parse(__une_names);
 for (var at = 0; at < names.length; at += 1) (function (name) {
  db[name] = function () { return call(name, Array.prototype.slice.call(arguments)); };
 })(names[at]);
 var input = JSON.parse(__une_input);
 var actions = __une_exports && __une_exports.actions;
 var action = actions && actions[__une_action];
 if (typeof action !== "function")
  return JSON.stringify({ok: false, error: {message: "This action is not a server action", needs: null}});
 var answer;
 try { answer = await action(db, input); }
 catch (error) {
  var needs = error && error.needs;
  return JSON.stringify({ok: false, error: {
   message: String(error && error.message ? error.message : "The action failed").slice(0, 500),
   needs: needs && typeof needs === "object"
    ? {kind: String(needs.kind || "").slice(0, 40), message: String(needs.message || "").slice(0, 500)}
    : null}});
 }
 return JSON.stringify({ok: true, effects: answer && answer.effects ? answer.effects : [],
  source: String(action)});
})()`;

const notPlain=(what:string):never=>{
 throw new Error('This action input is not plain data ('+what+'); nothing was saved');
};

type CompiledSlot={cached?:ArrayBuffer;uses:number};
const compiledCache=new Map<string,CompiledSlot>();
const MAX_COMPILED=50;

/**
 * One slot per page module (the same text compiles once per build): the V8 code cache the first
 * compile made is kept and handed to every tap, so a tap only pays for the isolate and the run.
 * Kept under the text itself, never a short hash of it: V8 only checks the text's length, so two
 * pages that shared a hash would have run each other's code.
 */
export function compiledSlot(code:string):CompiledSlot{
 const hit=compiledCache.get(code);
 if(hit){hit.uses+=1;return hit;}
 const slot:CompiledSlot={uses:1};
 compiledCache.set(code,slot);
 if(compiledCache.size>MAX_COMPILED)compiledCache.delete(compiledCache.keys().next().value!);
 return slot;
}

/**
 * Run ONE action of a page in ITS OWN V8 isolate: another heap, another thread, a memory limit,
 * and a time limit that stops a loop even when it comes after an `await`. The server keeps
 * answering while it runs.
 *
 * Nothing of the server is inside it: `db` and `input` are made in there, from JSON text, and
 * the effects come back as JSON. A host function, object, Promise or Error in the context would
 * be a way out (`x.constructor.constructor("return process")()`), so none is ever put there.
 */
export async function runSandboxedAction(options:SandboxedActionOptions):
 Promise<SandboxedActionAnswer>{
 const {code,action,call}=options;
 const filename=options.filename??'page.server.js';
 // The first wall: the code is parsed and every name, member read and property key is checked.
 if(options.check!==false)checkScriptCode(code,filename);
 const timeout=options.timeoutMs??SANDBOX_TIMEOUT_MS;
 let input:unknown=options.input??null;
 if(!options.prepare){
  try{input=JSON.parse(JSON.stringify(input??null));}catch{notPlain('it cannot be copied');}
 }
 // A tap that finds every slot busy waits for one (in order) instead of failing. The slot is
 // released in `finally` whatever happens below, isolate or not: a thrown create cannot leak it.
 // A caller that already holds one (withSandboxSlot) keeps it and releases it itself.
 const release=options.slotHeld?()=>{}:await isolateSlot();
 let isolate:ivm.Isolate|undefined;
 let guard:ReturnType<typeof setTimeout>|undefined;
 try{
  isolate=new ivm.Isolate({memoryLimit:options.memoryMb??SANDBOX_MEMORY_MB});
  // The isolate's own timeout only covers the synchronous part of a run. A loop that starts
  // AFTER an `await` is stopped from here, on the host's clock, by disposing the isolate: the
  // server keeps answering meanwhile (the isolate is on its own thread).
  guard=setTimeout(()=>{try{isolate?.dispose();}catch{/* already stopped */}},
   Math.max(50,timeout));
  const context=isolate.createContextSync();
  // The only door: one function, a name and a JSON string in, a JSON string out. It is put in
  // as a global for ONE small script (BRIDGE), which copies it into a closure and deletes the
  // global again, so the page's code never finds a bridge on its global object.
  // The isolate runs on its OWN thread, which has none of this action's async context: without
  // putting it back, every record call the page makes would miss the action's transaction and
  // open a second connection and a second BEGIN of its own. With it, a tap is one transaction.
  const captured=await callerContext();
  const inActionContext=<T>(run:()=>T):T=>captured?captured(run):run();
  context.global.setSync('__une_bridge',new ivm.Reference(async(method:unknown,argsJson:unknown)=>
   inActionContext(async()=>{
   try{
    const value=await call(String(method),JSON.parse(String(argsJson)) as unknown[]);
    return JSON.stringify({ok:true,value:value===undefined?null:value});
   }catch(error){
    const needs=(error as {needs?:unknown}).needs;
    const step=needs&&typeof needs==='object'?(needs as {kind?:unknown;message?:unknown}):null;
    return JSON.stringify({ok:false,error:{
     message:error instanceof Error?error.message:String(error),
     needs:step?{kind:String(step.kind??'').slice(0,40),
      message:String(step.message??'').slice(0,500)}:null}});
   }
  })));
  context.global.setSync('__une_entropy',JSON.stringify(entropyPool()));
  isolate.compileScriptSync(BRIDGE,{filename:'une-sandbox'}).runSync(context,{timeout});
  context.global.setSync('__une_action',action);
  context.global.setSync('__une_names',JSON.stringify(DB_METHODS));
  // Compiled once per page build: the first compile produces V8's code cache, and every later
  // tap hands it back to V8 (the parse is skipped, only the isolate is new).
  const compiled=compiledSlot(code);
  const module=isolate.compileScriptSync(code,
   compiled.cached
    ?{filename,cachedData:new ivm.ExternalCopy(compiled.cached) as never}
    :{filename,produceCachedData:true});
  if(!compiled.cached){
   // The produced cache is copied OUT as plain bytes and its handle released: a live
   // ExternalCopy would keep this isolate's thread alive after the tap has finished.
   const produced=(module as unknown as {cachedData?:{copy:()=>ArrayBuffer;release?:()=>void}})
    .cachedData;
   if(produced){compiled.cached=produced.copy();produced.release?.();}
  }
  module.runSync(context,{timeout});
  if(options.prepare){
   const text=isolate.compileScriptSync(DESCRIBE,{filename:'une-sandbox'})
    .runSync(context,{timeout}) as string;
   const described=JSON.parse(text) as {ok?:boolean;source?:unknown};
   if(described.ok!==true)throw new Error('This action is not a server action');
   const prepared=await options.prepare(String(described.source??''));
   try{input=JSON.parse(JSON.stringify(prepared??null));}catch{notPlain('it cannot be copied');}
  }
  context.global.setSync('__une_input',JSON.stringify(input));
  const driver=isolate.compileScriptSync(DRIVER,{filename:'une-sandbox'});
  const text=await driver.run(context,{promise:true,copy:true,timeout}) as string;
  const answer=JSON.parse(text) as {ok?:boolean;effects?:unknown;
   error?:{message?:string;needs?:{kind:string;message?:string}|null}};
  if(answer.ok!==true){
   const error=new Error(answer.error?.message||'The action failed');
   if(answer.error?.needs)(error as {needs?:unknown}).needs=answer.error.needs;
   throw error;
  }
  return {effects:Array.isArray(answer.effects)?answer.effects as unknown[]:[]};
 }catch(error){
  if(error instanceof Error&&/script execution timed out|abandoned|has been disposed/i
   .test(error.message))
   throw new Error('The action took too long and was stopped');
  throw error;
 }finally{
  if(guard)clearTimeout(guard);
  try{isolate?.dispose();}catch{/* already stopped (a timeout, or a fatal error) */}
  release();
 }
}

export type SandboxDeadline={expired:()=>boolean;check:()=>void};

/**
 * The time limit for the whole of one action (it awaits between steps, and a vm timeout only
 * covers the synchronous part). Every record call checks it, so a loop that reads or writes
 * stops instead of holding a transaction open.
 */
export function sandboxDeadline(ms=SANDBOX_TIMEOUT_MS):SandboxDeadline{
 const ends=Date.now()+ms;
 const expired=()=>Date.now()>ends;
 return {expired,check:()=>{if(expired())throw new Error('The action took too long and was stopped');}};
}
