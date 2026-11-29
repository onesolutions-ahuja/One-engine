import * as React from 'react';
import {isRendererModulePath,loadRendererModule} from './componentRuntimeModule';
/** Content-hashed, release-trusted runtime asset. No tenant JSX or metadata enters this cache.
 * Gives the renderer (code, or the key of its loaded ES module) and the shared Smart stylesheet. */
export type SharedSmartRenderer={compiledJs:string;scopedCss:string};
const inflight=new Map<string,Promise<SharedSmartRenderer>>();
const allowed=/^component-library\/components\/smart_runtime\.[a-f0-9]{16}\.json$/;
export async function loadSharedSmartRenderer(path:unknown,baseUrl:string):Promise<SharedSmartRenderer>{
 if(typeof path!=='string'||!allowed.test(path))throw Error('Invalid shared runtime path');
 let loading=inflight.get(path);
 if(!loading){
  loading=fetch(baseUrl+path,{cache:'force-cache'})
   .then(async response=>{
    if(!response.ok)throw Error('Shared renderer unavailable');
    const payload:unknown=await response.json();
    if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid shared renderer content');
    const entry=payload as {compiledJs?:unknown;scopedCss?:unknown;modulePath?:unknown};
    const scopedCss=typeof entry.scopedCss==='string'?entry.scopedCss:'';
    if(isRendererModulePath(entry.modulePath))
     return {compiledJs:await loadRendererModule(entry.modulePath,baseUrl,React),scopedCss};
    if(typeof entry.compiledJs!=='string'||!entry.compiledJs)throw Error('Invalid shared renderer content');
    return {compiledJs:entry.compiledJs,scopedCss};
   })
   .catch(error=>{inflight.delete(path);throw error;});
  inflight.set(path,loading);
  if(inflight.size>8)inflight.delete(inflight.keys().next().value!);
 }
 return loading;
}
