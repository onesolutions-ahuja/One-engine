import type * as React from 'react';

/**
 * Compile an already-authorised component source in the execution context
 * selected by the caller. Trusted package sources run in the host; tenant
 * sources MUST be invoked only inside the isolated sandbox frame.
 *
 * This helper does not make arbitrary JSX safe: the trust boundary is enforced
 * by RegisteredComponent and ComponentSandbox, not by this compiler.
 */
export function compileComponentModule(
  compiledJs: string,
  react: typeof React
): React.ComponentType<Record<string, unknown>> {
  if (typeof compiledJs !== 'string' || !compiledJs.trim()) {
    throw new Error('Missing registered component source');
  }
  // A renderer already loaded as a real ES module (no new Function).
  if (compiledJs.startsWith(MODULE_KEY)) {
    const loaded = moduleComponents.get(compiledJs);
    if (!loaded) throw new Error('Registered component module is not loaded');
    return loaded;
  }
  const module: { exports: { default?: unknown } } = { exports: {} };
  const execute = new Function('React', 'module', 'exports', compiledJs) as (
    runtime: typeof React, componentModule: typeof module, exports: typeof module.exports
  ) => void;
  execute(react, module, module.exports);
  if (typeof module.exports.default !== 'function') {
    throw new Error('The registered default export is not a React component');
  }
  return module.exports.default as React.ComponentType<Record<string, unknown>>;
}

/* ---------- Renderers as real ES modules ---------- */
const MODULE_KEY='module:';
const MODULE_PATH=/^component-library\/components\/[A-Za-z][A-Za-z0-9_]*\.[0-9a-f]{16}\.js$/;
const moduleComponents=new Map<string,React.ComponentType<Record<string,unknown>>>();
const moduleLoads=new Map<string,Promise<string>>();
export const isRendererModulePath=(path:unknown):path is string=>typeof path==='string'&&MODULE_PATH.test(path);
/**
 * Load a release-built, content-hashed renderer module with import(): allowed by a strict CSP
 * (script-src 'self'), cached by the browser for a year, and its compiled code is kept by the
 * browser between visits. Returns the key to use as compiledJs. A browser that cannot import()
 * reads the same file as text (the old way).
 */
export function loadRendererModule(path:string,baseUrl:string,react:typeof React):Promise<string>{
 if(!isRendererModulePath(path))return Promise.reject(new Error('Invalid renderer module path'));
 const key=MODULE_KEY+path;
 if(moduleComponents.has(key))return Promise.resolve(key);
 let loading=moduleLoads.get(key);
 if(!loading){
  const url=baseUrl+path;
  loading=(async()=>{
   let factory:unknown;
   try{factory=(await import(/* @vite-ignore */ url)).default;}
   catch{
    const response=await fetch(url,{cache:'force-cache'});
    if(!response.ok)throw new Error('Renderer module unavailable');
    const text=(await response.text()).replace(/^\s*export\s+default\s+/,'').replace(/;?\s*$/,'');
    factory=new Function('return ('+text+')')();
   }
   if(typeof factory!=='function')throw new Error('Invalid renderer module');
   const component=(factory as (r:typeof React)=>unknown)(react);
   if(typeof component!=='function')throw new Error('The registered default export is not a React component');
   moduleComponents.set(key,component as React.ComponentType<Record<string,unknown>>);
   return key;
  })().catch(error=>{moduleLoads.delete(key);throw error;});
  moduleLoads.set(key,loading);
 }
 return loading;
}
