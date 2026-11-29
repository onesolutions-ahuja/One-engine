import {pageReferencesIn,savedValueKey} from '../expression-engine/PageReferences.js';
import {Parser,type Expression} from '../expression-engine/FormulaParser.js';
import {tokenize,PAGE_FORMULA_LIMITS} from '../expression-engine/FormulaTokenizer.js';
import {compileActionPlan,isActionPlan,splitServerDataActionPlan,type ActionStep} from '../expression-engine/ActionFormulas.js';
import {SQL_RECORD_AGGREGATES,serializeFormulaSqlExpression} from '../expression-engine/FormulaCategories.js';
import {implicitPageStateKeys,pageComponentReadObjectNames,activePageRecordFilters,
 needsMetadataComponentRuntime,parseActionFormulaAssignment} from './pageCompilerSupport.js';

/** The page metadata the compiler reads (browser and server shapes both fit). */
export type CompilerPageComponent={id:string;type:string;label:string;parentId?:string;region?:string;
 properties?:Record<string,unknown>};
export type CompilerPage={apiName:string;label:string;pageType:string;layoutMode:string;targetObject?:string;
 components?:readonly CompilerPageComponent[];draftRevision?:number|null;revision?:number|null;publishedRevision?:number|null};
export type CompilerObject={apiName:string;fields?:ReadonlyArray<{apiName:string;dataType?:string;
 relationship?:{targetObject?:string}|null}>};

/**
 * Page compiler. Runs ONCE per saved page version (Builder save, Preview open,
 * script download) instead of inside every component on every redraw.
 *
 * Output is a plain, serialisable plan:
 *  - every formula parsed once (syntax errors are reported at save time);
 *  - one shared data source per Object + filter, however many components use it;
 *  - who-reads-what indexes, so a change redraws only the components that read it;
 *  - every action compiled to its step list, with the server (one request,
 *    one SQL transaction) part already split off.
 *
 * Metadata in SQL stays the source of truth. The plan is rebuilt from it and
 * never stored, so editing a page always reloads formulas from metadata.
 */
export const PAGE_COMPILER_VERSION=1;

export type CompiledFormula={
 property:string;source:string;ast:Expression|null;error?:string;
 /** Field, state, session and component references used by the formula. */
 references:string[];functions:string[];
};
export type CompiledActionKind='Formula'|'ActionPlan'|'PageState'|'Navigate'|'AdjustNumber'|'Flow'|'SetFilter'|'Other';
export type CompiledAction={
 event:string;kind:CompiledActionKind;formula?:string;stateKey?:string;flowApiName?:string;
 /** The authored action settings, as saved (the compiled file passes them to the runtime). */
 binding:Record<string,unknown>;
 /** `@ThisPage.Button1.x := …`, `@navigate.page := …`, `@filter.x := …`: value formula parsed once. */
 assignment?:{kind:'state'|'filter'|'navigate';key:string;value:string;ast:Expression|null;functions:string[];references:string[]};
 steps:Array<{name:string;object:string}>;
 /** Leading steps that run on the server in ONE request and ONE SQL transaction. */
 serverDataSteps:number;totalSteps:number;
 writesObjects:string[];writesState:string[];error?:string;
};
export type CompiledComponentMode=
 /** Draws from its properties only (no data, no state, no actions). */
 'static'|
 /** Runs on the compiled runtime: shared store, shared data source. */
 'compiled'|
 /** Uses a feature the compiled runtime does not cover yet; runs on the previous runtime. */
 'legacy';
export type CompiledComponent={
 id:string;type:string;label:string;parentId?:string;region?:string;
 libraryApiName:string;objectApiName:string;mode:CompiledComponentMode;legacyReasons:string[];
 formulas:CompiledFormula[];actions:CompiledAction[];
 stateReads:string[];stateWrites:string[];
 /** null = reads cannot be determined statically: refresh on any Object write. */
 objectReads:string[]|null;
 dataSourceId?:string;
 /** Lower-case authored text, for state keys only known at run time (STATE() results). */
 searchText:string;
};
/** Which parent record scopes a list (a cart shows only its own lines). */
export type CompiledRecordScope=
 |{kind:'none'}
 /** Parent id from a page state key (Related list: relatedFilterKey). */
 |{kind:'key';key:string;field:string}
 /** Active parent from page state (activeCartId…), else the parent owned by this page session. */
 |{kind:'auto'}
 /** A cart picked by @ThisPage.Device.MirrorKey (a customer display): while the screen follows
  * the mirrored device's current sale it is scoped like `auto` to that sale; otherwise unscoped. */
 |{kind:'mirror'};
export type CompiledDataSource={
 id:string;objectApiName:string;components:string[];scope:CompiledRecordScope;
 /** Load every row (bounded): a COLLECTION/TABLE over these rows needs all of them.
  * Otherwise rows load 50 at a time as the user scrolls. */
 complete:boolean;
 filters:unknown;filterLogic:'AND'|'OR';filterFormula?:string;
 /** Optional record order (component properties sortField / sortDirection), e.g. tabs by SortOrder. */
 sortField?:string;sortDirection?:'asc'|'desc';
 /** Page state keys the filter reads: the source reloads only when one changes. */
 stateInputs:string[];
};
/** One distinct record aggregate (SUMIFS, COUNTIFS, ...) used on the page. However many
 * components and outer formulas use it, the runtime asks the server for it ONCE. */
export type CompiledAggregate={id:string;formula:string;objects:string[];uses:number;components:string[]};
export type CompiledPage={
 compilerVersion:number;apiName:string;label:string;pageType:string;layoutMode:string;targetObject:string;
 revision:number|null;
 components:CompiledComponent[];
 dataSources:CompiledDataSource[];
 /** state key → component ids that redraw when it changes. */
 stateReaders:Record<string,string[]>;
 /** Object → component ids that redraw when one of its records is saved. */
 objectReaders:Record<string,string[]>;
 /** Components whose Object reads are unknown: any write refreshes them. */
 anyObjectReaders:string[];
 stateKeys:string[];
 diagnostics:Array<{componentId:string;level:'error'|'info';message:string}>;
 /** Distinct aggregates over the whole page (computed once at compile time). */
 aggregates:CompiledAggregate[];
 stats:{components:number;compiled:number;legacy:number;static:number;formulas:number;
  actions:number;dataSources:number;componentsWithData:number;
  /** Aggregate calls written on the page vs. distinct ones actually asked for. */
  aggregateCalls:number;distinctAggregates:number};
};

const identifier=/^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const unique=(values:Iterable<string>)=>[...new Set(values)].sort();

export function parseFormulaOnce(source:string):{ast:Expression|null;error?:string}{
 try{return {ast:new Parser(tokenize(source.trim().replace(/^=\s*/,''),PAGE_FORMULA_LIMITS),PAGE_FORMULA_LIMITS.tokens).parse()};}
 catch(error){return {ast:null,error:error instanceof Error?error.message:String(error)};}
}
export function formulaReferences(ast:Expression|null):{references:string[];functions:string[]}{
 const references=new Set<string>(),functions=new Set<string>();
 const visit=(node:Expression):void=>{
  if(node.kind==='reference')references.add(node.value);
  else if(node.kind==='call'){functions.add(node.name);node.args.forEach(visit);}
  else if(node.kind==='unary')visit(node.value);
  else if(node.kind==='binary'){visit(node.left);visit(node.right);}
 };
 if(ast)visit(ast);
 return {references:unique(references),functions:unique(functions)};
}
/** A component formula: an Excel-style "=..." value or a bare @mention. */
export function isFormulaText(value:unknown):value is string{
 if(typeof value!=='string')return false;
 const text=value.trim();
 return text.startsWith('=')&&text.length>1||/^@[A-Za-z][A-Za-z0-9_.]*$/.test(text);
}
function collectFormulas(properties:Readonly<Record<string,unknown>>):CompiledFormula[]{
 const found:CompiledFormula[]=[];
 const seen=new WeakSet<object>();
 const visit=(path:string,value:unknown,depth:number)=>{
  if(depth>6||found.length>400)return;
  if(isFormulaText(value)){
   // Action formulas are compiled as actions, not display formulas.
   if(/^actionFlows\./.test(path))return;
   const source=value.trim();
   const parsed=parseFormulaOnce(source);
   found.push({property:path,source,ast:parsed.ast,...(parsed.error?{error:parsed.error}:{}),
    ...formulaReferences(parsed.ast)});
   return;
  }
  if(!value||typeof value!=='object'||seen.has(value))return;
  seen.add(value);
  for(const [key,child] of Array.isArray(value)?value.map((v,i)=>[String(i),v] as const):Object.entries(value))
   visit(path?path+'.'+key:key,child,depth+1);
 };
 for(const [key,value] of Object.entries(properties)){
  if(['objects','records','items','pageState','pagePropertyContract'].includes(key))continue;
  visit(key,value,0);
 }
 return found;
}
function collectAggregates(ast:Expression|null,found:Map<string,{node:Expression;uses:number}>):number{
 let calls=0;
 const visit=(node:Expression):void=>{
  if(node.kind==='call'){
   if(SQL_RECORD_AGGREGATES.has(node.name)){
    calls++;
    const key=JSON.stringify(node);
    const entry=found.get(key);
    if(entry)entry.uses++;else found.set(key,{node,uses:1});
   }
   node.args.forEach(visit);
  }else if(node.kind==='unary')visit(node.value);
  else if(node.kind==='binary'){visit(node.left);visit(node.right);}
 };
 if(ast)visit(ast);
 return calls;
}
const stepList=(steps:readonly ActionStep[]):Array<{name:string;object:string}>=>
 steps.flatMap(step=>[{name:step.name,object:step.object},...stepList(step.body??[])]);

export function compileComponentAction(event:string,raw:unknown):CompiledAction|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const binding=raw as Record<string,unknown>;
 const base={event,binding:JSON.parse(JSON.stringify(binding)) as Record<string,unknown>,
  steps:[] as Array<{name:string;object:string}>,serverDataSteps:0,totalSteps:0,
  writesObjects:[] as string[],writesState:[] as string[]};
 const type=String(binding.actionType??'');
 if(type==='PageState'){
  const key=String(binding.stateKey??'');
  return {...base,kind:'PageState',stateKey:key,writesState:identifier.test(key)?[key]:[],
   ...(identifier.test(key)?{}:{error:'Page state action requires a valid state key'})};
 }
 if(type==='Navigate')return {...base,kind:'Navigate'};
 if(type==='SetFilter')return {...base,kind:'SetFilter'};
 if(type==='AdjustNumber')return {...base,kind:'AdjustNumber',
  writesObjects:typeof binding.objectApiName==='string'?[binding.objectApiName]:[]};
 // An explicit actionType wins over a stale flowApiName left behind on the binding
 // (same rule as pageDependencies.ts): a Formula click must stay a Formula.
 if(type==='Flow'||type===''&&typeof binding.flowApiName==='string'&&binding.flowApiName)
  return {...base,kind:'Flow',flowApiName:String(binding.flowApiName??''),
   writesState:binding.outputs&&typeof binding.outputs==='object'&&!Array.isArray(binding.outputs)
    ?Object.values(binding.outputs as Record<string,unknown>).filter((k):k is string=>typeof k==='string'&&identifier.test(k)):[]};
 if(type!=='Formula')return {...base,kind:'Other'};
 const formula=String(binding.formula??'').trim();
 // An event whose formula was left empty does nothing; it is not a formula error.
 if(!formula||formula==='=')return null;
 try{
  const assignment=parseActionFormulaAssignment(formula);
  if(assignment){
   const parsed=parseFormulaOnce(assignment.value);
   return {...base,
    kind:assignment.kind==='filter'?'SetFilter':assignment.kind==='navigate'?'Navigate':'Formula',
    formula,writesState:assignment.kind==='state'?[assignment.key]:[],
    assignment:{...assignment,ast:parsed.ast,...formulaReferences(parsed.ast)},
    ...(parsed.error?{error:parsed.error}:{})};
  }
 }catch(error){return {...base,kind:'Formula',formula,error:error instanceof Error?error.message:String(error)};}
 if(!isActionPlan(formula)){
  const parsed=parseFormulaOnce(formula);
  return {...base,kind:'Formula',formula,...(parsed.error?{error:parsed.error}:{})};
 }
 try{
  const steps=stepList(compileActionPlan(formula));
  let split:ReturnType<typeof splitServerDataActionPlan>=null;
  try{split=/\bFOREACH\s*\(/i.test(formula)?null:splitServerDataActionPlan(formula);}catch{split=null;}
  const writes=steps.filter(step=>['CREATERECORD','UPDATERECORD','DELETERECORD'].includes(step.name)).map(step=>step.object);
  // STATE(key, …) and STATE("key", …) both write Page State key: take it from the
  // compiled steps (the unquoted form was missed, so readers never refreshed).
  const stateWrites=steps.filter(step=>step.name==='STATE'&&identifier.test(step.object)).map(step=>step.object);
  return {...base,kind:'ActionPlan',formula,steps,serverDataSteps:split?.dataSteps??0,totalSteps:steps.length,
   writesObjects:unique(writes),writesState:unique(stateWrites)};
 }catch(error){
  return {...base,kind:'ActionPlan',formula,error:error instanceof Error?error.message:String(error)};
 }
}

/** Same rule as the previous runtime: an explicit related key wins; carts (or
 * autoRecordScope) follow the active/session parent; everything else is unscoped.
 * A cart whose own filter already picks its rows by device (a customer display:
 * `DeviceKey = @ThisPage.Device.MirrorKey`) shows ANOTHER screen's sale, so it must not
 * also be narrowed to this page's own session cart, which a display never has. */
export function recordScope(type:string,properties:Readonly<Record<string,unknown>>,filters?:unknown):CompiledRecordScope{
 const key=typeof properties.relatedFilterKey==='string'?properties.relatedFilterKey:'';
 if(key&&identifier.test(key))return {kind:'key',key,field:String(properties.relatedFieldApiName??'')};
 if(properties.autoRecordScope===true)return {kind:'auto'};
 const cart=properties.autoRecordScope!==false&&['smart_cart','Custom:smart_cart'].includes(type);
 return !cart?{kind:'none'}:filtersByDevice(filters)?{kind:'mirror'}:{kind:'auto'};
}
/** True when a record filter picks rows by the device this screen mirrors
 * (@ThisPage.Device.MirrorKey). A till's own cart (@ThisPage.Device.Key) keeps its session scope. */
import {filtersByDevice} from './runtimeHelpers.js';
export {filtersByDevice};
export function usesCollections(properties:Readonly<Record<string,unknown>>,formulas:readonly CompiledFormula[]):boolean{
 return Boolean(typeof properties.collectionFormula==='string'&&properties.collectionFormula.trim()
  ||formulas.some(f=>f.functions.includes('COLLECTION')||f.functions.includes('TABLE')||f.functions.includes('SUM'))
  ||typeof properties.filterKey==='string'&&properties.filterKey.trim()
  ||typeof properties.categoryFieldApiName==='string'&&properties.categoryFieldApiName.trim()
  // Grouping rows into tickets needs every row: a ticket must never be cut across pages.
  ||typeof properties.ticketGroupField==='string'&&properties.ticketGroupField.trim());
}
function wordIn(text:string,word:string):boolean{
 const needle=word.toLowerCase();
 let at=text.indexOf(needle);
 const isWord=(c:number)=>(c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122)||c===95;
 while(at>=0){
  if(!isWord(text.charCodeAt(at-1))&&!isWord(text.charCodeAt(at+needle.length)))return true;
  at=text.indexOf(needle,at+1);
 }
 return false;
}
function filterStateInputs(filters:unknown,formula:unknown):string[]{
 const keys=new Set<string>();
 if(Array.isArray(filters))for(const entry of filters){
  const value=entry&&typeof entry==='object'?(entry as {value?:unknown}).value:undefined;
  if(!value||typeof value!=='object'||Array.isArray(value))continue;
  const source=value as {source?:unknown;key?:unknown};
  if(source.source==='PageState'&&typeof source.key==='string'&&identifier.test(source.key))keys.add(source.key);
  // A collection selection is published under the collection's own name.
  const named=source.source==='CollectionState'&&typeof source.key==='string'
   ?/^([A-Za-z][A-Za-z0-9_]{0,79})\.state\./.exec(source.key):null;
  if(named)keys.add(named[1]);
 }
 if(typeof formula==='string')
  for(const reference of pageReferencesIn(formula)){
   // Saved values by key; @ThisPage.Tabs1.Selected.Id under the component's name.
   const key=reference.kind==='selected'?reference.name:savedValueKey(reference);
   if(key&&identifier.test(key))keys.add(key);
  }
 return unique(keys);
}
function stableHash(text:string):string{
 let h=2166136261;
 for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}
 return (h>>>0).toString(36);
}

export type CompileOptions={
 /** Report a fallback to the previous runtime as an error. Every component now
  * compiles, so this only guards against a future regression. */
 strictLegacy?:boolean;
};
/** The Objects a page was compiled with: the page code uses their field types (plain JavaScript). */
export const COMPILED_OBJECTS=new WeakMap<CompiledPage,readonly CompilerObject[]>();
/** The saved page each compiled page came from (its component properties, for publish-time conversion). */
export const COMPILED_SOURCE=new WeakMap<CompiledPage,CompilerPage>();
export function compilePage(page:CompilerPage,objects:readonly CompilerObject[],options:CompileOptions={}):CompiledPage{
 const diagnostics:CompiledPage['diagnostics']=[];
 const aggregateFound=new Map<string,{node:Expression;uses:number}>();
 const aggregateComponents=new Map<string,Set<string>>();
 let aggregateCalls=0;
 const sources=new Map<string,CompiledDataSource>();
 const components:CompiledComponent[]=[];
 const allStateWrites=new Set<string>();
 for(const component of page.components??[]){
  const properties=(component.properties??{}) as Record<string,unknown>;
  const libraryApiName=component.type.startsWith('Custom:')?component.type.slice(7):'';
  const objectApiName=String(properties.objectApiName||(needsMetadataComponentRuntime(properties)?page.targetObject:'')||'');
  const formulas=collectFormulas(properties);
  for(const formula of formulas)if(formula.error)
   diagnostics.push({componentId:component.id,level:'error',message:formula.property+': '+formula.error});
  for(const formula of formulas){
   aggregateCalls+=collectAggregates(formula.ast,aggregateFound);
   const own=new Map<string,{node:Expression;uses:number}>();
   collectAggregates(formula.ast,own);
   for(const key of own.keys()){
    const set=aggregateComponents.get(key)??new Set<string>();
    set.add(component.id);aggregateComponents.set(key,set);
   }
  }
  const actionFlows=properties.actionFlows;
  const actions=actionFlows&&typeof actionFlows==='object'&&!Array.isArray(actionFlows)
   ?Object.entries(actionFlows).map(([event,raw])=>compileComponentAction(event,raw))
     .filter((item):item is CompiledAction=>item!==null):[];
  for(const action of actions)if(action.error)
   diagnostics.push({componentId:component.id,level:'error',message:'Action '+action.event+': '+action.error});
  const runtime=libraryApiName!==''&&needsMetadataComponentRuntime(properties);
  // Every data/state/action component runs compiled: there is no fallback engine.
  const reasons:string[]=[];
  const mode:CompiledComponentMode=runtime?'compiled':'static';
  const stateWrites=unique(actions.flatMap(action=>action.writesState));
  stateWrites.forEach(key=>allStateWrites.add(key));
  const stateBindings=properties.stateBindings;
  if(stateBindings&&typeof stateBindings==='object'&&!Array.isArray(stateBindings))
   Object.values(stateBindings).forEach(key=>{if(typeof key==='string'&&identifier.test(key))allStateWrites.add(key);});
  let dataSourceId:string|undefined;
  if(mode==='compiled'&&objectApiName){
   const active=activePageRecordFilters(properties);
   const filterLogic=properties.filterLogic==='OR'?'OR':'AND';
   const filterFormula=typeof active.formula==='string'&&active.formula.trim()?active.formula.trim():undefined;
   const scope=recordScope(component.type,properties,[active.filters??null,filterFormula??'']);
   const sortField=typeof properties.sortField==='string'&&/^[A-Za-z][A-Za-z0-9_]*$/.test(properties.sortField.trim())
    ?properties.sortField.trim():undefined;
   const sortDirection:'asc'|'desc'=properties.sortDirection==='desc'?'desc':'asc';
   const key=JSON.stringify([objectApiName,active.filters??null,filterLogic,filterFormula??'',scope,
    ...(sortField?[sortField,sortDirection]:[])]);
   const id=objectApiName+'#'+stableHash(key);
   dataSourceId=id;
   const existing=sources.get(id);
   const complete=usesCollections(properties,formulas);
   if(existing){existing.components.push(component.id);existing.complete||=complete;}
   else{
    const fields=objects.find(object=>object.apiName===objectApiName)?.fields??[];
    const scopeInputs=scope.kind==='key'?[scope.key]:scope.kind==='auto'?implicitPageStateKeys(fields):[];
    sources.set(id,{id,objectApiName,components:[component.id],scope,complete,filters:active.filters??null,
     filterLogic,...(filterFormula?{filterFormula}:{}),...(sortField?{sortField,sortDirection}:{}),
     stateInputs:unique([...filterStateInputs(active.filters,filterFormula),...scopeInputs])});
   }
  }
  components.push({id:component.id,type:component.type,label:component.label,
   ...(component.parentId?{parentId:component.parentId}:{}),...(component.region?{region:component.region}:{}),
   libraryApiName,objectApiName,mode,legacyReasons:reasons,formulas,actions,
   stateReads:[],stateWrites,
   objectReads:mode==='static'?[]:pageComponentReadObjectNames(objectApiName,properties,objects as never),
   ...(dataSourceId?{dataSourceId}:{}),
   // Actions read the latest state when they run, so a key used only inside an
   // action never redraws the component (a product grid must not redraw on cart change).
   searchText:(JSON.stringify({...properties,actionFlows:undefined})
    // Tabs / Navigation / Selector show the selection their own change action
    // stores (=STATE(category, @value)), so another control can change it.
    +(['smart_tabs','smart_navigation','smart_selector'].includes(libraryApiName)?' '+stateWrites.join(' '):'')).toLowerCase()});
 }
 // State reads are resolved once the page's full set of state keys is known.
 const stateKeys=unique(allStateWrites);
 const stateReaders:Record<string,string[]>={};
 const objectReaders:Record<string,string[]>={};
 const anyObjectReaders:string[]=[];
 for(const item of components){
  if(item.mode==='static')continue;
  const fields=objects.find(object=>object.apiName===item.objectApiName)?.fields??[];
  const implicit=implicitPageStateKeys(fields);
  item.stateReads=unique([...stateKeys.filter(key=>wordIn(item.searchText,key)),
   ...implicit.filter(key=>stateKeys.includes(key))]);
  for(const key of item.stateReads)(stateReaders[key]??=[]).push(item.id);
  if(item.objectReads===null)anyObjectReaders.push(item.id);
  else for(const object of item.objectReads)(objectReaders[object]??=[]).push(item.id);
 }
 const dataSources=[...sources.values()];
 const aggregates:CompiledAggregate[]=[...aggregateFound.entries()].map(([key,entry])=>{
  const first=entry.node.kind==='call'?entry.node.args[0]:undefined;
  const object=first&&(first.kind==='reference'||first.kind==='literal')&&typeof first.value==='string'?first.value:'';
  return {id:'',formula:serializeFormulaSqlExpression(entry.node),objects:object?[object]:[],
   uses:entry.uses,components:[...(aggregateComponents.get(key)??[])].sort()};
 }).sort((a,b)=>b.uses-a.uses||a.formula.localeCompare(b.formula)).map((item,index)=>({...item,id:'agg'+(index+1)}));
 const count=(mode:CompiledComponentMode)=>components.filter(item=>item.mode===mode).length;
 const compiledPage:CompiledPage={compilerVersion:PAGE_COMPILER_VERSION,apiName:page.apiName,label:page.label,targetObject:page.targetObject??'',
  pageType:page.pageType,layoutMode:page.layoutMode,
  revision:page.draftRevision??page.revision??page.publishedRevision??null,
  components,dataSources,stateReaders,objectReaders,anyObjectReaders,stateKeys,diagnostics,aggregates,
  stats:{aggregateCalls,distinctAggregates:aggregates.length,components:components.length,compiled:count('compiled'),legacy:count('legacy'),static:count('static'),
   formulas:components.reduce((n,item)=>n+item.formulas.length,0),
   actions:components.reduce((n,item)=>n+item.actions.length,0),
   dataSources:dataSources.length,
   componentsWithData:dataSources.reduce((n,source)=>n+source.components.length,0)}};
 COMPILED_OBJECTS.set(compiledPage,objects);
 COMPILED_SOURCE.set(compiledPage,page);
 return compiledPage;
}

