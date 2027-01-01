import type {CompiledPage,CompiledDataSource} from './compilePage';
import {notePageRows} from './pageTimings';
import {noteOwnWrites} from './liveChanges';
import {applySavedRecordMutations,movedSessionParent,withDependentObjects,type PageMutationDetail,type SessionParentFilter} from '../PageRuntime/pageMutationScope';
import {applyPageSelection,changedPageStateNames,type PageStateDependencies} from '../PageRuntime/pageStateDependencies';
import type {ListView,ViewedSource} from './compiledSourceLoader';
import {withComponentProperties} from '../../../../../server/src/expression-engine/FormulaComponentState.js';

/**
 * ONE store and ONE data layer per compiled page (not one per component).
 *
 * - State: a change notifies only the components that read that key.
 * - Data: each compiled data source is loaded once and shared. Lists load
 *   50 rows, then 50 more when the user scrolls near the end. A save patches
 *   rows in place when the result is exact, else reloads only the sources
 *   that read the written Object.
 */
type Listener=()=>void;
type State=Readonly<Record<string,unknown>>;

const isWord=(c:number)=>(c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122)||c===95;
function mentionsWord(text:string,word:string):boolean{
 const needle=word.toLowerCase();
 let at=text.indexOf(needle);
 while(at>=0){
  if(!isWord(text.charCodeAt(at-1))&&!isWord(text.charCodeAt(at+needle.length)))return true;
  at=text.indexOf(needle,at+1);
 }
 return false;
}

/** True when a patch adds rows or changes a row's sort value (its place may move). */
function movesInSort(before:readonly Record<string,unknown>[],after:readonly Record<string,unknown>[],field:string):boolean{
 const was=new Map(before.map(row=>[String(row.Id),row]));
 return after.some(row=>{
  const old=was.get(String(row.Id));
  return !old||JSON.stringify(old[field]??null)!==JSON.stringify(row[field]??null);
 });
}

export function createCompiledPageStore(compiled:CompiledPage,initial:State={},
 dependencies:PageStateDependencies=new Map()){
 let state:State={...initial};
 const byComponent=new Map<string,Set<Listener>>();
 const anyListeners=new Set<Listener>();
 const keyListeners=new Set<{keys:ReadonlySet<string>;listener:Listener}>();
 // Keys only known at run time (Flow outputs, collection
 // names): resolve their readers once, then cache.
 const readers=new Map<string,string[]>(Object.entries(compiled.stateReaders));
 const readersOf=(key:string):string[]=>{
  const known=readers.get(key);
  if(known)return known;
  const found=compiled.components.filter(item=>item.mode!=='static'&&mentionsWord(item.searchText,key)).map(item=>item.id);
  readers.set(key,found);
  return found;
 };
 const notify=(keys:readonly string[])=>{
  const ids=new Set(keys.flatMap(readersOf));
  for(const id of ids)byComponent.get(id)?.forEach(listener=>listener());
  if(keys.length)anyListeners.forEach(listener=>listener());
  if(keys.length)for(const entry of keyListeners)
   if(keys.some(key=>entry.keys.has(key.toLowerCase())))entry.listener();
 };
 const commit=(next:State):string[]=>{
  if(next===state)return [];
  const changed=changedPageStateNames(state,next);
  state=next;
  notify(changed);
  return changed;
 };
 return {
  get:():State=>state,
  /** Apply several changes, then notify each affected reader once. */
  merge(changes:ReadonlyArray<{key:string;value:unknown}>):string[]{
   if(!changes.some(change=>!Object.is(state[change.key],change.value)))return [];
   const next={...state};
   for(const change of changes)next[change.key]=change.value;
   return commit(next);
  },
  set(key:string,value:unknown):boolean{return this.merge([{key,value}]).length>0;},
  /** A selection (state key or named collection) also clears selections that depend on it. */
  select(kind:'state'|'collection',key:string,value:unknown):string[]{
   return commit(applyPageSelection(state,{kind,key,value} as Parameters<typeof applyPageSelection>[1],dependencies));
  },
  reset(next:State={}){
   const keys=[...new Set([...Object.keys(state),...Object.keys(next)])];
   state={...next};
   notify(keys);
  },
  /** Disabled / Caption / Visible of one component: given by an action ('set') or worked out
   * by the page ('auto'). Only that component and the formulas naming it redraw. */
  setProperties(name:string,componentId:string|undefined,part:'set'|'auto',values:Readonly<Record<string,unknown>>):boolean{
   const next=withComponentProperties(state,name,part,values);
   if(next===state)return false;
   state=next;
   const ids=new Set(readersOf(name));
   if(componentId)ids.add(componentId);
   for(const id of ids)byComponent.get(id)?.forEach(listener=>listener());
   for(const entry of keyListeners)if(entry.keys.has(name.toLowerCase()))entry.listener();
   return true;
  },
  /** Redraw these components (a value given to them by an action). */
  redraw(ids:readonly string[]){for(const id of ids)byComponent.get(id)?.forEach(listener=>listener());},
  subscribeComponent(id:string,listener:Listener):()=>void{
   const set=byComponent.get(id)??new Set<Listener>();
   set.add(listener);byComponent.set(id,set);
   return ()=>{set.delete(listener);};
  },
  subscribeAll(listener:Listener):()=>void{anyListeners.add(listener);return ()=>{anyListeners.delete(listener);};},
  /** Called when one of these state keys (lower-case) changes. */
  subscribeKeys(keys:readonly string[],listener:Listener):()=>void{
   const entry={keys:new Set(keys.map(key=>key.toLowerCase())),listener};
   keyListeners.add(entry);
   return ()=>{keyListeners.delete(entry);};
  },
  readersOf
 };
}
export type CompiledPageStore=ReturnType<typeof createCompiledPageStore>;

export type SourceSnapshot={records:Record<string,unknown>[];total:number;loading:boolean;error:string;
 /** More rows exist on the server; loadMore fetches the next page. */
 hasMore:boolean;loadingMore:boolean;
 /** Filters as resolved for the last load (used to predict saved rows). */
 serverFilters?:ReadonlyArray<{field:string;operator:string;value:string}>;
 relatedFilter?:SessionParentFilter;predictable:boolean;version:number;
 /** Keyset cursor of the next page (no OFFSET re-scan on the server). */
 nextCursor?:string};
export type SourceLoadResult={records:Record<string,unknown>[];total:number;
 serverFilters?:ReadonlyArray<{field:string;operator:string;value:string}>;predictable:boolean;
 relatedFilter?:SessionParentFilter;
 /** The loader could not page (client-side filter): rows are all it will return. */
 paged:boolean;
 nextCursor?:string};
export type SourceLoad=((source:CompiledDataSource,state:State,window:{offset:number;limit:number;fresh?:boolean;cursor?:string})=>
 Promise<SourceLoadResult|null>)&{invalidate?(objectApiNames?:readonly string[]):void;
 /** The rows as an open screen already holds them, or null. */
 held?(source:ViewedSource,state:State):SourceLoadResult|null;
 /** The filters the list asks for now when all of them must hold, else null. */
 filtersOf?(source:ViewedSource,state:State):ReadonlyArray<{field:string;operator:string;value:string|string[]}>|null};

/** Rows per page while scrolling. */
export const SOURCE_PAGE_SIZE=50;
/** A complete (collection) source never loads more than this. */
export const COMPLETE_SOURCE_LIMIT=200;
/** Hidden lists start once the screen has been quiet this long, then follow with this gap. */
const HIDDEN_LIST_WAIT_MS=1500;
const HIDDEN_LIST_GAP_MS=150;
/** Record API maximum per request. */
const API_LIMIT=100;
const emptySnapshot:SourceSnapshot=Object.freeze({records:[],total:0,loading:true,error:'',hasMore:false,
 loadingMore:false,predictable:false,version:0}) as SourceSnapshot;

/** Local copy (localCopy.ts): who the rows belong to and what else they depend on
 * (session, followed till). Without it nothing is kept in the browser. */
export type LocalCopyOptions={owner():string|undefined;context():unknown;
 read<T>(owner:string|undefined,key:string):Promise<T|undefined>;write(owner:string|undefined,key:string,value:unknown):void;
 fingerprint(value:unknown):string};
/** Values of a row, also one hop away (Product.Category of a stock row), from records this page holds;
 * undefined: not here. `read`: fetch the records those rows point at. */
export type RowValues={value(object:string,row:Readonly<Record<string,unknown>>,field:string):unknown;
 read(object:string,rows:ReadonlyArray<Record<string,unknown>>,fields:readonly string[]):Promise<void>};
/** A long list is fetched whole once (quietly) up to this many rows, so its categories open at once. */
const WHOLE_LIST_LIMIT=1000;
const WHOLE_LIST_WAIT_MS=2000;
/** All a list's filter can read under this name: a page variable, what was picked in the component
 * of that name (a category tab, a search box) and a value an action gave it. */
function stateInput(state:Readonly<Record<string,unknown>>,key:string):unknown{
 const lower=key.toLowerCase(),picked=(state.collectionSelections??{}) as Record<string,unknown>;
 return [state,picked].flatMap(from=>Object.keys(from).filter(name=>name.toLowerCase()===lower||name.toLowerCase()==='componentvalues.'+lower)
  .sort().map(name=>[name,from[name]??null]));
}
type Saved={records:Record<string,unknown>[];total:number;hasMore:boolean;predictable:boolean;
 serverFilters?:SourceSnapshot['serverFilters'];relatedFilter?:SourceSnapshot['relatedFilter']};

export function createCompiledDataLayer(compiled:CompiledPage,load:SourceLoad,getState:()=>State,
 objects?:Parameters<typeof withDependentObjects>[1],local?:LocalCopyOptions,rowValues?:RowValues){
 const snapshots=new Map<string,SourceSnapshot>();
 const listeners=new Map<string,Set<Listener>>();
 const requests=new Map<string,number>();
 // Sources re-reading right now. Refreshing is silent: subscribers redraw only if the rows really change.
 const refreshing=new Set<string>();
 // A source as read now: its compiled definition plus the view a component asked for (setView).
 const baseSources=new Map(compiled.dataSources.map(source=>[source.id,source]));
 const sources=new Map<string,ViewedSource>(baseSources);
 const componentReads=new Map(compiled.components.map(item=>[item.id,item.objectReads]));
 let loads=0;
 // Shown first (start({shownFirst:true})): only lists a mounted component draws are read as the
 // page opens. A till page has ~35 lists on hidden tabs (reports, kitchen, stock); reading them all
 // at once made the products wait for the slowest report. The others follow one at a time.
 const shown=new Map<string,number>();
 const inFlight=new Set<string>();
 let shownFirst=false,active=false,quiet:ReturnType<typeof setTimeout>|undefined;
 const unread=new Set<string>();
 /** Not read yet: nothing on screen to refresh. Its first read brings the rows of that moment. */
 const cold=(id:string)=>shownFirst&&unread.has(id);
 /** Lists on tabs nobody looks at whose rows were changed by a save: read again when their tab
  * opens. A till page has ~35 of them, and every item rung up used to read them all again. */
 const stale=new Set<string>();
 const hidden=(id:string)=>shownFirst&&active&&!((shown.get(id)??0)>0)&&!inFlight.has(id);
 const sameRows=(a:readonly Record<string,unknown>[],b:readonly Record<string,unknown>[]):boolean=>{
  if(a===b)return true;
  if(a.length!==b.length)return false;
  try{return JSON.stringify(a)===JSON.stringify(b);}catch{return false;}
 };
 /** What each list showed for a choice made before (a category, a search), while the page is open:
  * going back to it shows its rows at once; they are read again behind it. */
 const chosen=new Map<string,{id:string;snapshot:SourceSnapshot}>();
 const CHOSEN_LIMIT=60;
 const choiceKey=(source:ViewedSource)=>{
  const state=getState() as Record<string,unknown>;
  return JSON.stringify([source.id,source.sortField,source.sortDirection,source.rangeFilters,source.stateInputs.map(key=>stateInput(state,key))]);
 };
 /** Whole lists (every row of the widest choice, "All") read quietly when they are longer than a page. */
 const whole=new Map<string,SourceSnapshot>();
 let wholeTimer:ReturnType<typeof setTimeout>|undefined;
 const isWhole=(snapshot:SourceSnapshot)=>!snapshot.loading&&!snapshot.error&&!snapshot.hasMore&&snapshot.records.length===snapshot.total;
 /** The fields across a lookup its filter reads (Product.Category). */
 const getWholeFields=(id:string):string[]=>{
  const source=sources.get(id),own=source?source.objectApiName+'.':'';
  return [...new Set((source?.filterFormula??'').match(/@?[A-Za-z]\w*(?:\.[A-Za-z]\w*)+/g)??[])]
   .filter(name=>name.startsWith('@'+own)).map(name=>name.slice(own.length+1)).filter(name=>name.includes('.'));
 };
 const readWhole=(id:string)=>{
  if(!rowValues||!load.filtersOf||!getWholeFields(id).length&&!snapshots.get(id)?.hasMore)return;
  clearTimeout(wholeTimer);
  wholeTimer=setTimeout(()=>{
   const source=sources.get(id),filters=source&&load.filtersOf!(source,getState());
   if(!active||!source||!filters)return;
   if(inFlight.size){readWhole(id);return;}
   const fields=getWholeFields(id),now=whole.get(id)??snapshots.get(id);
   // Every row is here: only what they point at may be missing (nothing is asked for what is held).
   if(now&&isWhole(now)){void rowValues.read(source.objectApiName,now.records,fields).catch(()=>undefined);return;}
   const choice=choiceKey(source);
   void readRows(source,WHOLE_LIST_LIMIT).then(async result=>{
    if(!result||result.records.length<result.total)return;
    await rowValues.read(source.objectApiName,result.records,fields);
    if(choice===choiceKey(source))whole.set(id,{...emptySnapshot,records:result.records,total:result.total,loading:false,serverFilters:result.serverFilters});
   }).catch(()=>undefined);
  },WHOLE_LIST_WAIT_MS);
 };
 /** The rows of a choice not made before, out of a wider one this page has whole (Wine out of All):
  * shown with the tap; the server is asked behind it as ever. Null: something is not known here. */
 const fromHeld=(id:string):SourceSnapshot|null=>{
  const source=sources.get(id);
  if(!source||!rowValues||!load.filtersOf)return null;
  let wanted:ReturnType<NonNullable<SourceLoad['filtersOf']>>=null;
  try{wanted=load.filtersOf(source,getState());}catch{return null;}
  if(!wanted)return null;
  const asked=new Map(wanted.map(filter=>[JSON.stringify([filter.field,filter.operator,filter.value]),filter]));
  const wider=[whole.get(id),...[...chosen.values()].filter(item=>item.id===id).map(item=>item.snapshot)];
  for(const from of wider){
   if(!from||!isWhole(from)||!from.serverFilters)continue;
   const extra=new Map(asked);
   if(!from.serverFilters.every(filter=>extra.delete(JSON.stringify([filter.field,filter.operator,filter.value]))))continue;
   if([...extra.values()].some(({operator,value})=>typeof value!=='string'||operator!=='eq'&&operator!=='contains'))continue;
   let known=true;
   const rows=from.records.filter(row=>known&&[...extra.values()].every(filter=>{
    const value=rowValues.value(source.objectApiName,row,filter.field);
    if(value===undefined||typeof value==='object'&&value!==null){known=false;return false;}
    const said=String(value??'');
    return filter.operator==='eq'?said===filter.value:said.toLowerCase().includes(String(filter.value).toLowerCase());
   }));
   if(!known)continue;
   const records=rows.slice(0,source.complete?rows.length:SOURCE_PAGE_SIZE);
   return {...emptySnapshot,records,total:rows.length,loading:false,hasMore:records.length<rows.length,
    serverFilters:wanted as SourceSnapshot['serverFilters'],version:(snapshots.get(id)?.version??0)+1};
  }
  return null;
 };
 /** What this page has of the choice made now: as it was shown before, or out of a wider one. */
 const showChoice=(id:string):void=>{
  const known=chosen.get(choiceKey(sources.get(id)!)),current=snapshots.get(id);
  const next=known?(known.snapshot===current?null:{...known.snapshot,version:(current?.version??0)+1}):fromHeld(id);
  if(next&&!(current&&!current.loading&&sameRows(current.records,next.records)&&current.total===next.total))publish(id,next,true);
 };
 const forgetChosen=(written?:ReadonlySet<string>)=>{
  for(const id of whole.keys()){
   const source=baseSources.get(id)!;
   if(!written||written.has(source.objectApiName.toLowerCase())||unknownReads(source)||filterHopWritten(source,written))whole.delete(id);
  }
  if(!written){chosen.clear();return;}
  for(const [key,{id}] of chosen){
   const source=baseSources.get(id)!;
   if(written.has(source.objectApiName.toLowerCase())||unknownReads(source)||filterHopWritten(source,written))chosen.delete(key);
  }
 };
 /** The local-copy key of a source: its definition, the state it reads, session and till. */
 const localKey=(source:CompiledDataSource)=>{
  const state=getState() as Record<string,unknown>;
  const inputs=source.stateInputs.map(key=>[key,stateInput(state,key)]);
  return 'source|'+compiled.apiName+'|'+source.id+'|'+local!.fingerprint([source,inputs,local!.context()]);
 };
 const publish=(id:string,next:SourceSnapshot,fromLocal=false)=>{
  snapshots.set(id,next);
  if(!next.loading&&!next.error)notePageRows(compiled.apiName,fromLocal?'local':'server');
  listeners.get(id)?.forEach(listener=>listener());
  // Keep what the server answered (and live patches) for the next time the page opens.
  const source=sources.get(id);
  if(local&&source&&!fromLocal&&!next.loading&&!next.loadingMore&&!next.error)
   local.write(local.owner(),localKey(source),{records:next.records,total:next.total,hasMore:next.hasMore,
    predictable:next.predictable,serverFilters:next.serverFilters,relatedFilter:next.relatedFilter} satisfies Saved);
 };
 /** Page open: draw the rows kept from last time while the server is asked. */
 const fromLocal=async(id:string):Promise<void>=>{
  const source=sources.get(id);
  if(!local||!source)return;
  const saved=await local.read<Saved>(local.owner(),localKey(source)).catch(()=>undefined);
  const current=snapshots.get(id);
  // The server answered first, or nothing kept: nothing to do.
  if(!saved||!Array.isArray(saved.records)||(current&&!current.loading))return;
  publish(id,{records:saved.records,total:saved.total,hasMore:saved.hasMore,predictable:saved.predictable,
   serverFilters:saved.serverFilters,relatedFilter:saved.relatedFilter,loading:false,loadingMore:false,error:'',
   version:(current?.version??0)+1},true);
 };
 /** Read rows [0, count) in Record API sized pages. */
 const readRows=async(source:CompiledDataSource,count:number,fresh=false):Promise<SourceLoadResult|null>=>{
  const state=getState();
  let merged:SourceLoadResult|null=null;
  for(let offset=0;offset<count;){
   loads++;
   const cursor:string|undefined=merged?merged.nextCursor:undefined;
   const page:SourceLoadResult|null=await load(source,state,{offset,limit:Math.min(API_LIMIT,count-offset),...(fresh?{fresh:true}:{}),
    ...(cursor?{cursor}:{})});
   if(!page)return null;
   merged=merged?{...page,records:[...merged.records,...page.records]}:page;
   if(!page.paged||page.records.length===0||merged.records.length>=page.total)break;
   offset=merged.records.length;
  }
  if(merged&&source.complete&&merged.total>COMPLETE_SOURCE_LIMIT)
   throw Error(source.objectApiName+' has more records than a collection can safely load; narrow its filters');
  return merged;
 };
 /** `fresh`: skip the short-lived read cache (rows another device may have changed). */
 const reload=async(id:string,fresh=false):Promise<void>=>{
  const source=sources.get(id);
  if(!source)return;
  const request=(requests.get(id)??0)+1;
  requests.set(id,request);
  unread.delete(id);stale.delete(id);
  const previous=snapshots.get(id)??emptySnapshot;
  // Keep showing current rows while the same source refreshes: no blank flash and,
  // unlike before, no redraw of every reader just because a re-read started.
  if(!previous.loading)refreshing.add(id);
  inFlight.add(id);
  const key=source.stateInputs.length?choiceKey(source):'';
  // A refresh keeps as many rows as the user has already scrolled through.
  const count=source.complete?COMPLETE_SOURCE_LIMIT:Math.max(SOURCE_PAGE_SIZE,previous.records.length);
  try{
   const result=await readRows(source,count,fresh);
   if(requests.get(id)!==request)return;
   refreshing.delete(id);
   const next:SourceSnapshot=result
    ?{records:result.records,total:result.total,loading:false,loadingMore:false,error:'',serverFilters:result.serverFilters,relatedFilter:result.relatedFilter,
      hasMore:result.paged&&result.records.length<result.total,predictable:result.predictable,version:previous.version+1,
      ...(result.nextCursor?{nextCursor:result.nextCursor}:{})}
    :{records:[],total:0,loading:false,loadingMore:false,error:'',hasMore:false,predictable:false,version:previous.version+1};
   // Refresh by value: identical rows keep the same snapshot, so nothing redraws.
   const latest=snapshots.get(id);
   if(latest&&!latest.loading&&!latest.loadingMore&&!latest.error&&sameRows(latest.records,next.records)
     &&latest.total===next.total&&latest.hasMore===next.hasMore&&latest.predictable===next.predictable
     &&JSON.stringify(latest.serverFilters??null)===JSON.stringify(next.serverFilters??null)
     &&JSON.stringify(latest.relatedFilter??null)===JSON.stringify(next.relatedFilter??null)){
    // As it was: the same rows, kept as the answer to this choice (they may have been the local copy's).
    if(source.stateInputs.length&&key===choiceKey(source)){chosen.set(key,{id,snapshot:latest});readWhole(id);}
    return;
   }
   publish(id,next);
   if(source.stateInputs.length)readWhole(id);
   if(source.stateInputs.length&&key===choiceKey(source)){
    chosen.delete(key);chosen.set(key,{id,snapshot:next});
    if(chosen.size>CHOSEN_LIMIT)chosen.delete(chosen.keys().next().value as string);
   }
  }catch(error){
   if(requests.get(id)!==request)return;
   refreshing.delete(id);
   publish(id,{...(snapshots.get(id)??previous),loading:false,loadingMore:false,error:error instanceof Error?error.message:'Unable to load records',
    version:(snapshots.get(id)??previous).version+1});
  }finally{if(requests.get(id)===request)inFlight.delete(id);}
 };
 const loadMore=async(id:string):Promise<void>=>{
  const source=sources.get(id);
  const current=snapshots.get(id);
  if(!source||!current||!current.hasMore||current.loading||current.loadingMore||refreshing.has(id))return;
  const request=requests.get(id)??0;
  publish(id,{...current,loadingMore:true});
  try{
   loads++;
   const page=await load(source,getState(),{offset:current.records.length,limit:SOURCE_PAGE_SIZE,
    ...(current.nextCursor?{cursor:current.nextCursor}:{})});
   // A reload started meanwhile owns the rows now.
   if(requests.get(id)!==request)return;
   const latest=snapshots.get(id)!;
   if(!page){publish(id,{...latest,loadingMore:false,hasMore:false});return;}
   const seen=new Set(latest.records.map(row=>row.Id));
   const records=[...latest.records,...page.records.filter(row=>!seen.has(row.Id))];
   publish(id,{...latest,records,total:page.total,loadingMore:false,nextCursor:page.nextCursor,
    hasMore:page.paged&&page.records.length>0&&records.length<page.total,version:latest.version+1});
  }catch(error){
   const latest=snapshots.get(id)??current;
   publish(id,{...latest,loadingMore:false,error:error instanceof Error?error.message:'Unable to load more records'});
  }
 };
 const readsObject=(source:CompiledDataSource,objects:readonly string[]):boolean=>
  objects.includes(source.objectApiName)||source.components.some(id=>{
   const reads=componentReads.get(id);
   return reads===null||Boolean(reads?.some(name=>objects.includes(name)));
  });
 /** A component whose Object reads could not be worked out (objectReads=null):
  * any write may change what it shows, so its list refreshes on every write. */
 const unknownReads=(source:CompiledDataSource):boolean=>
  source.components.some(id=>!componentReads.has(id)||componentReads.get(id)===null);
 /** Objects a list's FILTER reads through a lookup hop (@Product.Category.Name,
  * or a dotted Category.Name filter field): saving that Object can move rows
  * in or out of the list even though no row of the list's own Object changed.
  * A display formula reading another Object (a badge SUMIFS over CartLine) is
  * not a filter hop, so it never reloads the list. */
 const filterHopWritten=(source:CompiledDataSource,writtenLower:ReadonlySet<string>):boolean=>{
  const targets=new Set<string>();
  const addLookupField=(fieldName:string)=>{
   const field=objects?.find(object=>object.apiName===source.objectApiName)?.fields
    ?.find(item=>item.apiName===fieldName);
   if(field){
    const target=field.relationship?.targetObject
     ??field.dataType?.match(/^Lookup\(([^)]+)\)$/i)?.[1];
    if(target)targets.add(target.toLowerCase());
    return;
   }
   // No field metadata: a lookup field is usually named for its target
   // (Category, CategoryId). A hop filter only compiles over a lookup, so
   // treating the name as the target can only refresh, never go stale.
   targets.add(fieldName.toLowerCase());
   targets.add(fieldName.replace(/(Id|__c)$/i,'').toLowerCase());
  };
  for(const match of (source.filterFormula??'')
    .matchAll(/@([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\.[A-Za-z][A-Za-z0-9_]*/g))
   if(match[1].toLowerCase()===source.objectApiName.toLowerCase())addLookupField(match[2]);
  const dotted=(field:unknown)=>{
   if(typeof field==='string'&&field.includes('.'))addLookupField(field.split('.')[0]);
  };
  if(Array.isArray(source.filters))
   for(const filter of source.filters as Array<{field?:unknown}>)dotted(filter?.field);
  for(const filter of snapshots.get(source.id)?.serverFilters??[])dotted(filter.field);
  for(const filter of sources.get(source.id)?.rangeFilters?.filters??[])dotted(filter.field);
  return [...writtenLower].some(name=>targets.has(name));
 };
 /** The rows an open screen holds, as this list's first snapshot. */
 const heldSnapshot=(id:string):SourceSnapshot|null=>{
  const source=sources.get(id),now=snapshots.get(id);
  if(!source||now&&!now.loading)return null;
  try{
   const held=load.held?.(source,getState());
   return held?{records:held.records,total:held.total,loading:false,loadingMore:false,error:'',hasMore:false,
    serverFilters:held.serverFilters,predictable:held.predictable,version:(now?.version??0)+1}:null;
  }catch{return null;}
 };
 const open=(id:string):Promise<void>=>{
  const held=heldSnapshot(id);
  if(held)publish(id,held,true);
  else void fromLocal(id);
  return reload(id);
 };
 /** Its rows may have changed: read now when it is on screen, else when its tab opens. */
 const refresh=(id:string,fresh:boolean):Promise<void>=>{
  if(!hidden(id))return reload(id,fresh);
  stale.add(id);
  return Promise.resolve();
 };
 /** The lists on hidden tabs, one at a time, only while nothing on screen is being read: a tab
  * opened later has its rows ready, as before. */
 const readHidden=(wait=HIDDEN_LIST_WAIT_MS)=>{
  if(quiet!==undefined)clearTimeout(quiet);
  quiet=undefined;
  if(!active||!shownFirst)return;
  quiet=setTimeout(()=>{
   quiet=undefined;
   if(!active)return;
   if(inFlight.size){readHidden();return;}
   const next=[...sources.keys()].find(cold);
   if(next!==undefined)void open(next).finally(()=>readHidden(HIDDEN_LIST_GAP_MS));
  },wait);
 };
 return {
  get:(id:string):SourceSnapshot=>snapshots.get(id)??emptySnapshot,
  /** `watching`: the page itself follows the list (held rows); that alone does not read it. */
  subscribe(id:string,listener:Listener,watching=false):()=>void{
   const set=listeners.get(id)??new Set<Listener>();
   set.add(listener);listeners.set(id,set);
   if(!watching){
    shown.set(id,(shown.get(id)??0)+1);
    // A tab opened (or a component drawn after the page started): its list is read now.
    if(active&&cold(id)&&sources.has(id)){void open(id);readHidden();}
    // Its rows of before show at once, and are read again now.
    else if(active&&stale.has(id))void reload(id,true);
   }
   return ()=>{
    set.delete(listener);
    if(!watching)shown.set(id,Math.max(0,(shown.get(id)??0)-1));
   };
  },
  /** Before the page's first paint: the lists an open screen already holds (Pay over the till). */
  prime(){for(const id of sources.keys()){const held=heldSnapshot(id);if(held)snapshots.set(id,held);}},
  /** Load every source once, in parallel. `shownFirst`: the lists on screen now, the others when
   * their component is drawn or, one at a time, once the screen has its rows. */
  start(options:{shownFirst?:boolean}={}):Promise<void>{
   shownFirst=options.shownFirst===true;active=true;stale.clear();chosen.clear();
   const now=[...sources.keys()].filter(id=>!shownFirst||(shown.get(id)??0)>0);
   // A new page session starts the hidden lists again too: rows of the old one are not kept.
   for(const id of sources.keys())if(!now.includes(id)){
    unread.add(id);snapshots.delete(id);inFlight.delete(id);refreshing.delete(id);
    if(requests.has(id))requests.set(id,requests.get(id)!+1);
   }
   const work=Promise.all(now.map(open)).then(()=>undefined);
   readHidden();
   return work;
  },
  /** The page closed: hidden lists not read yet are not needed. */
  stop(){active=false;clearTimeout(wholeTimer);if(quiet!==undefined)clearTimeout(quiet);quiet=undefined;},
  cold,
  reload,loadMore,
  /** The source as it is read now (with its view). */
  source:(id:string):ViewedSource|undefined=>sources.get(id),
  /** A component's view of its list, run by the server: a sort (table header) or a range
   * (calendar's visible week/month). The list is read again only when the view changes. */
  setView(id:string,view:ListView):Promise<void>{
   const base=baseSources.get(id);
   if(!base)return Promise.resolve();
   const next:ViewedSource={...base,
    ...(view.sortField?{sortField:view.sortField,sortDirection:view.sortDirection==='desc'?'desc' as const:'asc' as const}:{}),
    ...(view.rangeFilters?.filters.length?{rangeFilters:view.rangeFilters}:{})};
   if(JSON.stringify(next)===JSON.stringify(sources.get(id)))return Promise.resolve();
   sources.set(id,next);
   return reload(id);
  },
  /** Lists on screen that read these state keys, as far as this page has their rows (each key typed in a
   * search box); stateChanged follows and asks the server. */
  showHeld(keys:readonly string[]):void{
   const changed=new Set(keys.map(key=>key.toLowerCase()));
   for(const source of compiled.dataSources)
    if(!cold(source.id)&&!hidden(source.id)&&source.stateInputs.some(key=>changed.has(key.toLowerCase())))showChoice(source.id);
  },
  /** Only sources whose filter reads a changed state key reload. */
  stateChanged(keys:readonly string[]):Promise<void>{
   const changed=new Set(keys.map(key=>key.toLowerCase()));
   const due=compiled.dataSources.filter(source=>!cold(source.id)&&source.stateInputs.some(key=>changed.has(key.toLowerCase())));
   const later=due.filter(source=>hidden(source.id));
   // On a tab nobody looks at: other rows than it had, read when the tab opens or the screen is quiet.
   for(const {id} of later){unread.add(id);stale.delete(id);snapshots.delete(id);requests.set(id,(requests.get(id)??0)+1);}
   if(later.length)readHidden();
   return Promise.all(due.filter(source=>!later.includes(source)).map(source=>{
    showChoice(source.id);
    return reload(source.id);
   })).then(()=>undefined);
  },
  /** A save (or a prediction of one): patch rows in place when exact, else reload only readers. */
  saved(detail:PageMutationDetail):Promise<void>{
   // Roll-up and cross-object formula parents change on the server too: their readers reload.
   const own=detail.objectApiNames;
   const written=withDependentObjects(own,objects);
   const work:Promise<void>[]=[];
   // A new or deleted parent (a cart) is rediscovered on the next read.
   if(!detail.optimistic)load.invalidate?.(written);
   forgetChosen(written&&new Set(written.map(name=>name.toLowerCase())));
   // This window saved these records: their live echo needs no second read here.
   // (Not for rows another screen saved: their next change must still be drawn here.)
   if(!detail.optimistic&&!detail.live&&detail.recordChanges)noteOwnWrites(detail.recordChanges.map(change=>change.record?.Id));
   // A tap made the session's new parent (a new sale): its child lists move to it now.
   for(const source of compiled.dataSources){
    const current=snapshots.get(source.id);
    const moved=current&&!current.loading?movedSessionParent(current.relatedFilter,detail):null;
    if(!moved)continue;
    publish(source.id,{...current!,records:moved.keepRows?current!.records:[],total:moved.keepRows?current!.total:0,
     hasMore:moved.keepRows?current!.hasMore:false,relatedFilter:{...current!.relatedFilter!,value:moved.value},version:current!.version+1});
   }
   const writtenLower=new Set((written??[]).map(name=>name.toLowerCase()));
   for(const source of compiled.dataSources){
    if(cold(source.id))continue;
    // Only a save of the list's own rows (or a roll-up parent of them, in
    // `written`) can change which rows the list shows or their order. A
    // display formula reading another Object — a quantity badge
    // SUMIFS over the cart lines on a product grid — redraws from the page
    // code's held rows and server totals, so the product list itself must
    // not reload: reloading it on every tap reset its loaded window and
    // scroll under fast taps (the grid looked shuffled; order never changed).
    // Two exceptions refresh on another Object's save: a component whose
    // reads are unknown (objectReads=null — anything may feed it), and a
    // filter that hops through a lookup (@Product.Category.Name — renaming
    // the Category moves products in or out of the list).
    const hop=Boolean(written)&&filterHopWritten(source,writtenLower);
    if(hop&&!detail.optimistic){work.push(refresh(source.id,Boolean(detail.live)));continue;}
    if(written&&!written.includes(source.objectApiName)){
     if((unknownReads(source)||hop)&&!detail.optimistic)
      work.push(refresh(source.id,Boolean(detail.live)));
     continue;
    }
    // Reads only a roll-up parent of what was saved: re-read it after the real save.
    if(own&&written&&!readsObject(source,own)){
     if(!detail.optimistic)work.push(refresh(source.id,Boolean(detail.live)));
     continue;
    }
    const current=snapshots.get(source.id);
    const reads=source.components.map(id=>componentReads.get(id));
    const fullyLoaded=Boolean(current&&!current.hasMore&&current.records.length===current.total);
    const patched=written&&current&&!current.loading&&!refreshing.has(source.id)
     ?applySavedRecordMutations(current.records,source.objectApiName,detail,{
       // Inserts and deletes are exact only when every row is on screen.
       total:current.total,offset:0,pageSize:fullyLoaded?current.total+1:0,
       readObjectApiNames:reads.some(item=>item===null)?null:[...new Set(reads.flat() as string[])],
       filters:current.serverFilters,relatedFilter:current.relatedFilter,hasUnpredictableFilter:!current.predictable}):null;
    // A sorted list keeps the server's order: after a real save, a new row or a row whose
    // sort value changed is placed by a fresh read (the database decides ties and collation).
    // A prediction still shows at once; the real save that follows puts it in its place.
    const sortField=sources.get(source.id)?.sortField;
    if(patched&&!detail.optimistic&&sortField&&movesInSort(current!.records,patched.records,sortField)){
     work.push(refresh(source.id,Boolean(detail.live)));
     continue;
    }
    if(patched){
     // Same rows after the patch: no new snapshot, no redraw.
     if(patched.total!==current!.total||!sameRows(current!.records,patched.records))
      publish(source.id,{...current!,records:patched.records,total:patched.total,version:current!.version+1});
     continue;
    }
    // A prediction the list cannot show exactly is skipped; the real save follows.
    if(detail.optimistic)continue;
    work.push(refresh(source.id,Boolean(detail.live)));
   }
   return Promise.all(work).then(()=>undefined);
  },
  /** Someone saved records of `object` (a live change). Lists over it are read again,
   * except a list that shows all its rows and none of the deleted ones (a delete cannot
   * add rows; an update could move a row into the list, so it always re-reads). */
  live(change:{object:string;ids:readonly string[];count:number;operation:string}):Promise<void>{
   const object=change.object.toLowerCase();
   const exact=change.operation==='delete'&&change.ids.length>0&&change.count<=change.ids.length;
   const changed=new Set(change.ids);
   const work:Promise<void>[]=[];
   // Same dependent expansion as saved(): roll-up parents and cross-object
   // formula readers of the changed Object hold values the server just
   // recalculated, so their lists re-read too.
   const written=withDependentObjects([change.object],objects)??[change.object];
   const writtenLower=new Set(written.map(name=>name.toLowerCase()));
   load.invalidate?.(written);
   forgetChosen(writtenLower);
   for(const source of compiled.dataSources){
    if(cold(source.id))continue;
    // Same rule as saved(): a change to another Object a display formula
    // reads (the cart lines behind a product grid's quantity badge) redraws
    // that formula from held rows/totals; it does not re-read this list.
    // Unknown reads (objectReads=null) and lookup-hop filters refresh, as in
    // saved().
    const ownObject=source.objectApiName.toLowerCase()===object;
    const unknown=unknownReads(source);
    const hop=filterHopWritten(source,writtenLower);
    if(!writtenLower.has(source.objectApiName.toLowerCase())&&!unknown&&!hop)continue;
    const current=snapshots.get(source.id);
    const fullyLoaded=Boolean(current&&!current.loading&&!current.hasMore&&current.records.length===current.total);
    if(exact&&ownObject&&!unknown&&!hop&&fullyLoaded&&!current!.records.some(row=>changed.has(String(row.Id))))continue;
    work.push(refresh(source.id,true));
   }
   return Promise.all(work).then(()=>undefined);
  },
  stats:()=>({loads,sources:sources.size})
 };
}
export type CompiledDataLayer=ReturnType<typeof createCompiledDataLayer>;
