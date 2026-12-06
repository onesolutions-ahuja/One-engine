/**
 * The sandbox of the LEGACY page runtime (`$`, F.*, O.*): page-code actions of a page that
 * was not converted to a standalone app.
 *
 * These calls hand the runtime's own `$` object and the formula library to the code, and a host
 * object inside an isolate is a way out of it, so this code cannot run in an isolate of its own
 * until `$` itself is a JSON bridge.
 * What it keeps, unchanged, is the other wall: the code is CHECKED with `checkScriptCode` before
 * it is compiled, and every call is timed. Standalone apps never come here: their page.server.js
 * runs with `runSandboxedAction` (script-sandbox.ts) in a V8 isolate with no host value in it.
 */
import vm from 'node:vm';
import {checkScriptCode,refuse,SANDBOX_TIMEOUT_MS} from './script-sandbox.js';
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

