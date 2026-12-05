/**
 * The sandbox a tenant's code runs in on the server.
 *
 * The code of a page comes from formulas people type in Page Builder, so it is treated as
 * untrusted even after the converter has compiled it: it is CHECKED before it runs (no
 * `process`, no `require`, no `Function`, no `this`, no `x["constructor"]`), it runs in a fresh
 * node:vm context that holds ONLY what it is given, and every run has a time limit.
 *
 * Two walls, on purpose:
 *  - the check refuses the words that reach the server (`process`, `require`, `constructor`, …)
 *    and any member read whose key is built by an expression (`x["con" + "structor"]`);
 *  - the context has no `process`, no `require` and no string code generation at all
 *    (`codeGeneration.strings: false`), so even a miss in the check cannot make a function or
 *    reach the host.
 */
import vm from 'node:vm';
import {parse} from 'acorn';

/** How long one piece of page code may run: a loop stops instead of freezing the server. */
export const SANDBOX_TIMEOUT_MS=5000;

/**
 * Names a module may never mention. `module` and `exports` stay allowed: they are the module
 * wrapper's own objects, made INSIDE the context by `runSandboxModule`.
 */
const BANNED=new Set(['process','global','globalThis','require','eval','Function','constructor',
 'prototype','__proto__','Reflect','Proxy']);

type Node={type:string;[key:string]:unknown};

const refuse=(what:string):never=>{
 throw new Error('This code cannot run on the server: it uses '+what);
};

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
   break;
  case 'Literal':
   // A banned name written as a string is refused wherever it is (a key, an argument to a
   // helper that reads a field, …).
   if(typeof node.value==='string'&&BANNED.has(node.value))refuse('"'+node.value+'"');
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

/** A fresh context: only what is given, no string code generation (no Function, no eval). */
export function openSandbox(globals:Readonly<Record<string,unknown>>={},name='une-page'):vm.Context{
 const context=vm.createContext(Object.create(null) as Record<string,unknown>,
  {name,codeGeneration:{strings:false,wasm:false}});
 for(const [key,value] of Object.entries(globals))
  Object.defineProperty(context,key,{value,writable:true,enumerable:true,configurable:false});
 return context;
}

export type SandboxedModule={
 exports:Record<string,unknown>;
 /** Call a function this module made: the call itself runs inside the time limit. */
 call:<T=unknown>(fn:(...args:unknown[])=>unknown,args:readonly unknown[],
  timeoutMs?:number)=>T;
 context:vm.Context};

/** Compile (once) a module that was already checked: the same code, many runs. */
export function compileSandboxModule(code:string,filename='page server code'):vm.Script{
 checkScriptCode(code,filename);
 return new vm.Script(code,{filename});
}

/**
 * Load a checked module in a NEW context: the code of one action run cannot see another's
 * leftovers, and the context dies with the run.
 */
export function runSandboxModule(script:vm.Script,
 globals:Readonly<Record<string,unknown>>={},timeoutMs=SANDBOX_TIMEOUT_MS):SandboxedModule{
 const context=openSandbox(globals);
 // The module wrapper's own objects, and the slot a generated page module fills.
 vm.runInContext('var module = { exports: {} }; var exports = module.exports; var __une_exports;',
  context);
 script.runInContext(context,{timeout:timeoutMs});
 const exports=vm.runInContext(
  'typeof __une_exports !== "undefined" && __une_exports ? __une_exports : module.exports',
  context) as Record<string,unknown>;
 return {
  exports,
  context,
  call:<T=unknown>(fn:(...args:unknown[])=>unknown,args:readonly unknown[],
   limit=timeoutMs):T=>{
   const holder={fn,args};
   Object.defineProperty(context,'__sandbox_call',{value:holder,configurable:true,
    writable:true,enumerable:false});
   try{
    return vm.runInContext('__sandbox_call.fn.apply(undefined, __sandbox_call.args)',context,
     {timeout:limit}) as T;
   }finally{
    Object.defineProperty(context,'__sandbox_call',{value:undefined,configurable:true,
     writable:true,enumerable:false});
   }
  },
 };
}

/** Check + compile + load in one call (a module that is run once). */
export function loadSandboxModule(code:string,globals:Readonly<Record<string,unknown>>={},
 filename='page server code',timeoutMs=SANDBOX_TIMEOUT_MS):SandboxedModule{
 return runSandboxModule(compileSandboxModule(code,filename),globals,timeoutMs);
}

/**
 * A value the converter generated (an expression such as `async ($) => {…}`) -> a function
 * that runs in its own context. Its free names come from `globals`; every call is timed.
 */
export function sandboxedFunction(js:string,globals:Readonly<Record<string,unknown>>={},
 filename='page action',timeoutMs=SANDBOX_TIMEOUT_MS):(...args:unknown[])=>unknown{
 checkScriptCode(js,filename);
 const context=openSandbox(globals);
 const fn=vm.runInContext('('+js+')',context,{timeout:timeoutMs,filename}) as
  (...args:unknown[])=>unknown;
 if(typeof fn!=='function')refuse('an expression that is not a function');
 return (...args:unknown[])=>{
  const holder={fn,args};
  Object.defineProperty(context,'__sandbox_call',{value:holder,configurable:true,
   writable:true,enumerable:false});
  try{
   return vm.runInContext('__sandbox_call.fn.apply(undefined, __sandbox_call.args)',context,
    {timeout:timeoutMs,filename});
  }finally{
   Object.defineProperty(context,'__sandbox_call',{value:undefined,configurable:true,
    writable:true,enumerable:false});
  }
 };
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
