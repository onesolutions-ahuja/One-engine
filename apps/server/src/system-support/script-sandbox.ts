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
import {parse} from 'acorn';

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


/**
 * Names a module may never mention. `module` and `exports` stay allowed: they are the module
 * wrapper's own objects, made INSIDE the isolate by the generated code itself.
 */
const BANNED=new Set(['process','global','globalThis','require','eval','Function','constructor',
 'prototype','__proto__','Reflect','Proxy']);

type Node={type:string;[key:string]:unknown};

export const refuse=(what:string):never=>{
 throw new Error('This code cannot run on the server: it uses '+what);
};

/**
 * The sandbox's own names (`__une_call`, `__une_input`, …) may not be named by page code. The
 * ONE exception is the slot the generated module writes its own exports into: it is the
 * module's own object, and naming it cannot reach the server.
 */
const sandboxName=(name:string):boolean=>name.startsWith('__une_')&&name!=='__une_exports';

/** Names that are safe when read as a property (`x.length`), refused as an identifier. */
const bannedKey=(node:Node|undefined):string=>{
 if(!node)return '';
 if(node.type==='Identifier'&&BANNED.has(String(node.name)))return String(node.name);
 if(node.type==='Literal'&&typeof node.value==='string'&&BANNED.has(node.value))return node.value;
 return '';
};

/**
 * A computed key must be plain: a variable, a number, or a string literal that is not one of
 * the names above. A key BUILT by an expression (`["con" + "structor"]`, a template, a call) is
 * refused, which is what stops a banned name being assembled out of pieces.
 */
function computedKeyIsPlain(node:Node|undefined,scopes:Scopes):boolean{
 if(!node)return false;
 // A name that was BUILT somewhere (`k = "con" + "structor"`) may never be a key.
 if(node.type==='Identifier')return !isTainted(scopes,String(node.name));
 if(node.type==='Literal')return typeof node.value==='number'||
  (typeof node.value==='string'&&!BANNED.has(node.value));
 if(node.type==='UnaryExpression'&&node.operator==='-')
  return (node.argument as Node|undefined)?.type==='Literal'
   &&typeof (node.argument as Node).value==='number';
 return false;
}

/** `Object.prototype` and nothing else: the compiler's own module wrapper uses it. */
function ownPrototypeOfObject(object:Node|undefined):boolean{
 return object?.type==='Identifier'&&object.name==='Object';
}

/** One scope's names: true when the value there was built, false when it came in whole. */
type Scope=Map<string,boolean>;
type Scopes=Scope[];
const FUNCTIONS=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);

/** A value that is not built by an expression: a plain name, a literal, or nothing. */
const isPlainValue=(node:Node|undefined):boolean=>
 !node||node.type==='Identifier'||node.type==='Literal';

/** The names of one function (or of the module): its parameters, and what its own code builds. */
function scopeOf(params:ReadonlyArray<Node>,body:Node|undefined):Scope{
 const scope:Scope=new Map();
 for(const param of params)if(param.type==='Identifier')scope.set(String(param.name),false);
 const declare=(id:unknown,built:boolean)=>
  {const target=id as Node|undefined;
   if(target?.type==='Identifier')scope.set(String(target.name),built);};
 const visit=(value:unknown,depth=0):void=>{
  if(!value||typeof value!=='object'||depth>200)return;
  if(Array.isArray(value)){for(const item of value)visit(item,depth+1);return;}
  const node=value as Node;
  // A nested function has names of its own: they are its scope's business.
  if(FUNCTIONS.has(node.type))return;
  if(node.type==='VariableDeclarator')declare(node.id,!isPlainValue(node.init as Node|undefined));
  else if(node.type==='AssignmentExpression')
   declare(node.left,!isPlainValue(node.right as Node|undefined));
  else if(node.type==='ForOfStatement'||node.type==='ForInStatement'){
   // `for (const k of Object.keys(x))` is a name from a call; `of [a + b]` is a built one.
   const right=node.right as Node|undefined;
   const whole=right&&['Identifier','MemberExpression','CallExpression'].includes(right.type);
   const declaration=node.left as Node|undefined;
   const names=declaration?.type==='VariableDeclaration'
    ?((declaration.declarations as Node[]|undefined)??[]):[];
   for(const item of names)declare(item.id,!whole);
  }else if(node.type==='CatchClause'){
   const param=node.param as Node|undefined;
   if(param?.type==='Identifier')scope.set(String(param.name),false);
  }
  for(const [name,child] of Object.entries(node))
   if(name!=='type'&&name!=='start'&&name!=='end'&&name!=='loc')visit(child,depth+1);
 };
 visit(body);
 return scope;
}

/** The name's value in the innermost scope that declares it. */
function isTainted(scopes:Scopes,name:string):boolean{
 for(let at=scopes.length-1;at>=0;at--){
  const scope=scopes[at]!;
  if(scope.has(name))return scope.get(name)===true;
 }
 return false;
}

function walk(value:unknown,scopes:Scopes,depth=0):void{
 if(!value||typeof value!=='object'||depth>200)return;
 if(Array.isArray(value)){for(const item of value)walk(item,scopes,depth+1);return;}
 const node=value as Node;
 switch(node.type){
  case 'Identifier':
   if(BANNED.has(String(node.name)))refuse('"'+String(node.name)+'"');
   // The sandbox's own names are not the code's business: no `__une_*` anywhere, except the
   // one slot the generated module writes its own exports into.
   if(sandboxName(String(node.name)))refuse('the sandbox name "'+String(node.name)+'"');
   break;
  case 'Literal':
   // A banned name written as a string is refused wherever it is (a key, an argument to a
   // helper that reads a field, …).
   if(typeof node.value==='string'&&BANNED.has(node.value))refuse('"'+node.value+'"');
   if(typeof node.value==='string'&&sandboxName(node.value))
    refuse('the sandbox name "'+node.value+'"');
   break;
  case 'ThisExpression':refuse('"this"');
  case 'Super':refuse('"super"');
  case 'MetaProperty':refuse('import.meta / new.target');
  case 'ImportExpression':refuse('"import"');
  case 'FunctionDeclaration':case 'FunctionExpression':case 'ArrowFunctionExpression':{
   const params=[...((node.params as Node[]|undefined)??[])];
   scopes.push(scopeOf(params,node.body as Node|undefined));
   for(const param of params)walk(param,scopes,depth+1);
   if(node.body)walk(node.body,scopes,depth+1);
   scopes.pop();
   return;
  }
  case 'MemberExpression':{
   const computed=node.computed===true;
   const property=node.property as Node|undefined;
   if(computed){if(!computedKeyIsPlain(property,scopes))refuse('a computed member read');}
   else{
    const name=bannedKey(property);
    // The ONE exception, and it is harmless: the module wrapper the compiler writes reads
    // `Object.prototype.hasOwnProperty`. `.constructor` is still refused, so this cannot be
    // turned into a Function, and every computed key is checked too.
    if(name&&!(name==='prototype'&&ownPrototypeOfObject(node.object as Node|undefined)))
     refuse('.'+name);
   }
   break;
  }
  case 'Property':{
   const computed=node.computed===true;
   const key=node.key as Node|undefined;
   if(computed){if(!computedKeyIsPlain(key,scopes))refuse('a computed property key');}
   else{
    const name=bannedKey(key);
    if(name)refuse('the property "'+name+'"');
   }
   break;
  }
 }
 // A member's name and an object literal's key are checked above (as names, not as identifiers):
 // they are not walked again, so `x.prototype` is judged by the member rule alone.
 const keyName=node.type==='MemberExpression'?'property'
  :node.type==='Property'||node.type==='MethodDefinition'||node.type==='PropertyDefinition'
   ?'key':'';
 for(const [name,child] of Object.entries(node))
  if(name!=='type'&&name!=='start'&&name!=='end'&&name!=='loc'&&name!==keyName)
   walk(child,scopes,depth+1);
}

/**
 * Refuse code before it is compiled: it is parsed (acorn), and every name, member read and
 * property key is checked. Throws with the reason; returns nothing when the code may run.
 */
export function checkScriptCode(code:string,filename='page code'):void{
 let tree:unknown;
 try{
  tree=parse(code,{ecmaVersion:'latest',sourceType:'script',allowHashBang:false});
 }catch(error){
  throw new Error('The code of '+filename+' does not parse: '
   +(error instanceof Error?error.message:String(error)));
 }
 const program=tree as Node;
 walk(program,[scopeOf([],program.type==='Program'?program:undefined)],0);
}

/** The record API an action is given, made INSIDE the isolate: one call = one JSON pair. */
const DB_METHODS=['get','list','count','sum','average','min','max','create','update','remove',
 'updateWhere','removeWhere','verifyPin',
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
 */
function compiledSlot(code:string):CompiledSlot{
 let hash=0;
 for(let at=0;at<code.length;at+=1)hash=(hash*31+code.charCodeAt(at))|0;
 const key=code.length+':'+hash;
 const hit=compiledCache.get(key);
 if(hit){hit.uses+=1;return hit;}
 const slot:CompiledSlot={uses:1};
 compiledCache.set(key,slot);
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
