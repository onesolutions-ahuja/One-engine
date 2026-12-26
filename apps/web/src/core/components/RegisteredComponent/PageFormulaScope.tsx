import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {sameFormulaSnapshot} from './pageFormulaSnapshot';
import {gatedSubscribe,useTabGate} from '../../pages/PageRuntime/keptTabs';
import {componentInstanceNames,type NamedComponent} from '../../../../../server/src/system-support/page-component-names';
import type {LibraryComponentMetadata} from '../../metadata/Definitions/metadata';
import {resolveFieldText,getAuthenticatedFormulaBindingContext} from './fieldExpressionRuntime';
import {isSelectedSqlFormula} from '../../../component-libraries/shared/formulaKinds.js';
import {convertedFormula} from '../../../component-libraries/shared/formulaCodeLookup.js';
import {componentReaderKey} from '../../../component-libraries/shared/formulaKeys.js';
import {tokenize} from '../../../../../server/src/expression-engine/FormulaTokenizer.js';
import {componentStateName} from '../../../../../server/src/expression-engine/FormulaComponentState.js';
import {pageReferencesIn,parsePageReference,withoutPageValues} from '../../../../../server/src/expression-engine/PageReferences.js';
const componentRead=(value:string)=>{try{const page=parsePageReference(value);return page?.kind==='component'?page:null;}catch{return null;}};

type Scalar=string|number|boolean;
type Entry={id:string;name:string;token:string;keys:string[];typeLabel:string};
type Scope={
 entries:Entry[];
 read:(name:string,key:string)=>Scalar;
 publish:(id:string,values:Record<string,Scalar>|null)=>void;
 subscribe:(dependencies:readonly string[],listener:()=>void)=>()=>void;
 version:(dependencies:readonly string[])=>string;
};
const Context=createContext<Scope|null>(null);
/** Live user input (typed text, selections) published by the page runtime's onChange. */
export const componentInputEvent='metadrive:component-input';
export function publishComponentInput(componentId:string,value:unknown){
 window.dispatchEvent(new CustomEvent(componentInputEvent,{detail:{componentId,value}}));
}
export const usePageFormulaScope=()=>useContext(Context);
const safeKey=/^[A-Za-z_][A-Za-z0-9_]*$/;
// Preserve simple names. Reserve a prefix for reversible encoding of legacy names.
// Formula name: spaces and hyphens become _ (@ThisPage.My_Box.value), the same
// rule as component selections, so one name works for every page value.
function nameToken(name:string){
 const plain=componentStateName(name);
 if(plain&&!plain.startsWith('__n_'))return plain;
 return safeKey.test(name)&&!name.startsWith('__n_')?name:
  '__n_'+Array.from(name,char=>char.codePointAt(0)!.toString(16)).join('_');
}
/** Subscribe only to the named component properties actually referenced by a binding.
 * A change in one Text or Cart component must not rerender all page components.
 */
// Runtime inputs that are data or metadata, never authored bindings. Scanning
// them (all Objects' field metadata, rows, page state) on every render ran
// String.matchAll ~12,000 times per component: ~5 ms each, ~0.4 s for a page
// of 50 formula boxes after every tap.
const nonBindingKeys=new Set(['objects','records','items','record','currentRecord','recordData',
 'pageState','apps','pages','reports','pageComponents','recordPagination']);
const dependencyCache=new WeakMap<object,string[]>();
/** What one formula text, and one part of a component's settings, reads. Every redraw makes a new
 * props object with the same parts in it: reading them all again took a quarter of each tap. */
const textReads=new Map<string,readonly string[]>();
const partReads=new WeakMap<object,readonly string[]>();
const NOTHING_READ:readonly string[]=[];
const TEXT_READS_LIMIT=5000;
function readsOfText(text:string):readonly string[]{
 if(!/@ThisPage\./i.test(text))return NOTHING_READ;
 let reads=textReads.get(text);
 if(!reads){
  reads=pageReferencesIn(text).flatMap(reference=>reference.kind==='component'?[reference.name+'.'+reference.key]:[]);
  if(textReads.size>=TEXT_READS_LIMIT)textReads.clear();
  textReads.set(text,reads);
 }
 return reads;
}
export function componentFormulaDependencies(source:unknown):string[]{
 if(source&&typeof source==='object'){
  const cached=dependencyCache.get(source);
  if(cached)return cached;
 }
 const path=new Set<object>();
 // `whole`: nothing under this part was left out (too deep, or a loop), so it can be remembered.
 const visit=(value:unknown,depth:number,key?:string):{reads:readonly string[];whole:boolean}=>{
  if(value===null||value===undefined)return {reads:NOTHING_READ,whole:true};
  if(typeof value==='string')return depth>8?{reads:NOTHING_READ,whole:false}:{reads:readsOfText(value),whole:true};
  if(typeof value!=='object'||depth===1&&key&&nonBindingKeys.has(key))return {reads:NOTHING_READ,whole:true};
  // What a container holds (React elements) reads for itself; walking them went through the whole page.
  if('$$typeof' in value)return {reads:NOTHING_READ,whole:true};
  if(depth>8||path.has(value))return {reads:NOTHING_READ,whole:false};
  const known=partReads.get(value);
  if(known)return {reads:known,whole:true};
  path.add(value);
  let found:Set<string>|undefined,whole=true;
  for(const [childKey,child] of Array.isArray(value)?value.entries():Object.entries(value as Record<string,unknown>)){
   const part=visit(child,depth+1,String(childKey));
   whole&&=part.whole;
   for(const name of part.reads)(found??=new Set()).add(name);
  }
  path.delete(value);
  const reads=found?[...found]:NOTHING_READ;
  // Settings do not change in place; the props object itself is new on every redraw (kept below).
  if(whole&&depth)partReads.set(value,reads);
  return {reads,whole};
 };
 const result=[...new Set(visit(source,0).reads)].sort();
 if(source&&typeof source==='object')dependencyCache.set(source,result);
 return result;
}
export function useFormulaDependencyVersion(scope:Scope|null,source:unknown):string{
 const gate=useTabGate();
 const key=componentFormulaDependencies(source).join('|');
 const dependencies=useMemo(()=>key?key.split('|'):[],[key]);
 const subscribe=useCallback((listener:()=>void)=>
  scope?gatedSubscribe(gate,heard=>scope.subscribe(dependencies,heard),listener):()=>{},[scope,dependencies,gate]);
 const snapshot=useCallback(()=>scope?.version(dependencies)??'',[scope,dependencies]);
 return useSyncExternalStore(subscribe,snapshot,()=> '');
}
export function useComponentFormulaState(state:Record<string,unknown>,bindings?:unknown){
 const scope=usePageFormulaScope();
 const version=useFormulaDependencyVersion(scope,bindings);
 return useMemo(()=>scope?Object.assign({},state,{[componentReaderKey]:scope.read}):state,[state,scope,version]);
}
export function PageFormulaScope({components,catalog,children}:{
 components?:readonly NamedComponent[];catalog:readonly LibraryComponentMetadata[];children:ReactNode
}){
 const model=useMemo(()=>{
  const items=components??[];
  const names=componentInstanceNames(items);
  const entries:Entry[]=[];
  const edges=new Map<string,string[]>();
  for(const item of items){
   const definition=catalog.find(d=>'Custom:'+d.apiName===item.type);
   if(!definition)continue;
   const name=names.get(item.id)!;
   const token=nameToken(name);
   const authored=Object.keys(item.properties).filter(key=>['string','number','boolean'].includes(typeof item.properties[key]));
   const keys=Array.from(new Set([...authored,...(definition.propertyDefinitions??[])
    .filter(field=>field.kind!=='GROUP'&&field.kind!=='COLLECTION').map(field=>field.propertyKey)]))
    .filter(key=>safeKey.test(key)&&!['constructor','prototype','__proto__'].includes(key));
   // Every component exposes its live input as @ThisPage.Name.value (typed text, selection).
   if(!keys.includes('value'))keys.push('value');
   // ...and the one record it is bound to as @ThisPage.Name.recordId, so a
   // screen can say which of several carts it means: SCREEN(Pay,popup,@ThisPage.Cart2.recordId).
   if(!keys.includes('recordId'))keys.push('recordId');
   if(['smart_image','ui_image'].includes(definition.apiName)){
    for(const key of ['textSource','imageSource','badgeText'])if(!keys.includes(key))keys.push(key);
   }
   if(keys.includes('textSource')&&!keys.includes('text')){
    keys.push('text');
    edges.set(token+'.text',[token+'.textSource']);
   }
   entries.push({id:item.id,name,token,keys,typeLabel:definition.label||definition.apiName});
   for(const key of keys){
    const value=item.properties[key];
    if(typeof value!=='string'||!/@ThisPage\./i.test(value))continue;
    try{
     const refs=tokenize(value).filter(t=>t.kind!=='string').map(t=>componentRead(t.value)).filter(Boolean);
     edges.set(token+'.'+key,refs.map(ref=>ref!.name+'.'+ref!.key));
    }catch{/* The binding editor reports malformed expressions. */}
   }
  }
  const seen=new Set<string>(),active=new Set<string>(),cyclic=new Set<string>();
  function visit(path:string):boolean{
   if(active.has(path))return true;
   if(seen.has(path))return cyclic.has(path);
   active.add(path);
   if(edges.get(path)?.some(visit))cyclic.add(path);
   active.delete(path);seen.add(path);
   return cyclic.has(path);
  }
  for(const path of edges.keys())visit(path);
  return {entries,cyclic};
 },[components,catalog]);
 const values=useRef(new Map<string,Record<string,Scalar>>());
 const inputs=useRef(new Map<string,Scalar>());
 const revisions=useRef(new Map<string,number>());
 const listeners=useRef(new Set<{dependencies:readonly string[];listener:()=>void}>());
 const notify=useCallback((changed:ReadonlySet<string>)=>{
  if(!changed.size)return;
  for(const item of listeners.current)
   if(item.dependencies.some(key=>changed.has(key)))item.listener();
 },[]);
 const publish=useCallback((id:string,next:Record<string,Scalar>|null)=>{
  const previous=values.current.get(id);
  if(next===null&&!previous)return;
  if(next!==null&&sameFormulaSnapshot(previous,next))return;
  if(next===null)values.current.delete(id);else values.current.set(id,next);
  const entry=model.entries.find(item=>item.id===id);
  if(!entry)return;
  const changed=new Set<string>();
  for(const key of new Set([...Object.keys(previous??{}),...Object.keys(next??{})])){
   if(Object.is(previous?.[key],next?.[key]))continue;
   const name=entry.token+'.'+key;
   revisions.current.set(name,(revisions.current.get(name)??0)+1);
   changed.add(name);
  }
  notify(changed);
 },[model,notify]);
 useEffect(()=>{
  const byId=new Map(model.entries.map(entry=>[entry.id,entry.token]));
  const changed=(event:Event)=>{
   const detail=(event as CustomEvent<{componentId?:unknown;value?:unknown}>).detail;
   if(typeof detail?.componentId!=='string'||!byId.has(detail.componentId))return;
   const value=detail.value;
   const scalar:Scalar=typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)
    ?value:value==null?'':String(value);
   if(inputs.current.has(detail.componentId)&&Object.is(inputs.current.get(detail.componentId),scalar))return;
   inputs.current.set(detail.componentId,scalar);
   const name=byId.get(detail.componentId)!+'.value';
   revisions.current.set(name,(revisions.current.get(name)??0)+1);
   notify(new Set([name]));
  };
  window.addEventListener(componentInputEvent,changed);
  return ()=>window.removeEventListener(componentInputEvent,changed);
 },[model,notify]);
 const scope=useMemo<Scope>(()=>({...model,publish,
  subscribe(dependencies,listener){
   const item={dependencies,listener};
   listeners.current.add(item);
   return ()=>{listeners.current.delete(item);};
  },
  version(dependencies){
   return dependencies.map(key=>revisions.current.get(key)??0).join(',');
  },
  read(name:string,key:string){
   if(model.cyclic.has(name+'.'+key))throw Error('Circular component reference: '+name+'.'+key);
   const entry=model.entries.find(item=>item.token===name);
   if(!entry?.keys.includes(key))throw Error('Unknown component property: '+name+'.'+key);
   if(key==='value'&&inputs.current.has(entry.id))return inputs.current.get(entry.id)!;
   const row=values.current.get(entry.id);
   return row&&Object.hasOwn(row,key)?row[key]:'';
  }
 }),[model,publish]);
 return <Context.Provider value={scope}>{children}</Context.Provider>;
}
export function PublishedFormulaProperties({id,values,rendered}:{id?:string;values:Record<string,unknown>;rendered:Readonly<Record<string,string>>}){
 const scope=usePageFormulaScope();
 // The page's converted formulas (page code) are the only formula engine on a page.
 const codeFunctions=(values.__formulaCode as {functions?:unknown}|undefined)?.functions;
 const code=codeFunctions instanceof Map?codeFunctions as Map<string,(row:Record<string,unknown>)=>unknown>:null;
 const entry=scope?.entries.find(item=>item.id===id);
 const publish=scope?.publish;
 const output:Record<string,Scalar>=Object.create(null);
 const rows=Array.isArray(values.records)?values.records:[];
 const record=values.record??rows[0];
 for(const key of entry?.keys??[]){
  const source=key==='text'&&values.text===undefined?'textSource':key;
  if(Object.hasOwn(rendered,source)){output[key]=rendered[source];continue;}
  if(typeof values.fieldAllowed==='function'&&!values.fieldAllowed(source,record??{}))continue;
  let value=values[source];
  if(key==='recordId'&&(typeof value!=='string'||!value)){
   // Bound record first; a list exposes an Id only when it shows exactly one row.
   const bound=values.record&&typeof values.record==='object'?(values.record as Record<string,unknown>).Id:
    rows.length===1&&rows[0]&&typeof rows[0]==='object'?(rows[0] as Record<string,unknown>).Id:undefined;
   if(typeof bound==='string'&&bound)output[key]=bound;
   continue;
  }
  if(typeof value==='string'&&(/^(?:=|@)/.test(value)||/^[A-Z]+\(/i.test(value))){
   if(rows.length>1&&!values.record&&/@[A-Za-z]/.test(withoutPageValues(value))&&!['smart_image','ui_image'].includes(String(values.kind??'')))continue;
   const run=code?code.get(value.trim())??convertedFormula(code,value)??undefined:undefined;
   if(run){
    try{value=run((record??{}) as Record<string,unknown>);}catch{continue;}
   }else if(isSelectedSqlFormula(value))continue;
   else try{
    value=resolveFieldText(value,record,{...getAuthenticatedFormulaBindingContext(),
     rootObjectApiName:typeof values.objectApiName==='string'?values.objectApiName:undefined,
     pageState:values.pageState as Record<string,unknown>,readComponent:scope?.read,
     compile:(values.__formulaCode as {compile?:(text:unknown)=>((row:Record<string,unknown>)=>unknown)|null}|undefined)?.compile});
   }catch{continue;}
  }
  if(typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))output[key]=value;
 }
 const snapshot=JSON.stringify(output);
 useEffect(()=>{
  if(id&&entry&&publish)publish(id,JSON.parse(snapshot));
 },[id,entry?.token,publish,snapshot]);
 useEffect(()=>()=>{if(id&&publish)publish(id,null)},[id,publish]);
 return null;
}
