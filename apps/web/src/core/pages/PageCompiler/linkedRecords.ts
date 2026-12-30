import type {ObjectMetadata} from '../../metadata/Definitions/metadata';
import {withDependentObjects,type PageMutationDetail} from '../PageRuntime/pageMutationScope';
import {onPermissionsChanged} from '../PageRuntime/permissionRefresh';
import {referencedMentionPaths,resolveCollectionMentionRows} from '../../../component-libraries/shared/primitives/SmartFieldInput/smartFieldMentions';
import {isLiveConnected,subscribeLiveChanges,type LiveEvent} from './liveChanges';

/**
 * Values a list row shows of the record it points at (@Product.Price on a stock row) follow that
 * record: saved on this page, in a popup, on another page of this window, or anywhere else (live
 * stream). Only the related values are read again, behind the page: the list keeps its own rows,
 * its place and the values of before until the new ones are here.
 */
type Row=Record<string,unknown>;
/** `ids` null: some records of the Object, not known which. */
export type LinkedChange={object:string;ids:readonly string[]|null};
/** `calculated`: Objects (lower case) whose roll-ups and formulas may have changed with it.
 * `changes` null: anything may have changed (stream back after a drop, a Flow, permissions). */
export type LinkedNews={changes:readonly LinkedChange[]|null;calculated:ReadonlySet<string>};
const NONE:ReadonlySet<string>=new Set();
const ALL:LinkedNews={changes:null,calculated:NONE};
/** Longer than a read page is reused (recordPageCoalescer): after a live change it is read past that. */
const RECENT_MS=60_000;

export type LinkedRecords={
 watch(listener:(news:LinkedNews)=>void):()=>void;
 /** Saved lately: a copy read before that is not to be trusted. */
 recent(object:string):boolean;
 start():()=>void;
};
/** What this page hears about saved records, from this window and from the live stream. */
export function createLinkedRecords(objects:readonly ObjectMetadata[],pageSessionKey:string,
 sources:{subscribe?(listener:(event:LiveEvent)=>void):()=>void;connected?():boolean;target?:Pick<Window,'addEventListener'|'removeEventListener'>}={}):LinkedRecords{
 const listeners=new Set<(news:LinkedNews)=>void>();
 const savedAt=new Map<string,number>();
 let allAt=-Infinity;
 const dependents=new Map<string,ReadonlySet<string>>();
 const calculatedWith=(names:readonly string[])=>{
  const key=[...new Set(names)].sort().join(',');
  let found=dependents.get(key);
  if(!found){
   const own=new Set(names);
   found=new Set((withDependentObjects(names,objects)??[]).filter(name=>!own.has(name)).map(name=>name.toLowerCase()));
   if(dependents.size>200)dependents.clear();
   dependents.set(key,found);
  }
  return found;
 };
 const tell=(news:LinkedNews)=>{
  const now=Date.now();
  if(!news.changes)allAt=now;
  else for(const object of [...news.changes.map(change=>change.object.toLowerCase()),...news.calculated])savedAt.set(object,now);
  for(const listener of [...listeners])listener(news);
 };
 const tellSaved=(changes:readonly LinkedChange[])=>{
  if(changes.length)tell({changes,calculated:calculatedWith(changes.map(change=>change.object))});
 };
 const onSaved=(event:Event)=>{
  const detail=(event as CustomEvent<PageMutationDetail|undefined>).detail;
  // A prediction is not a save: the real one follows.
  if(!detail||detail.optimistic)return;
  const names=detail.objectApiNames;
  if(!names){
   // Not said what was saved. Another page's: the live stream names it.
   if(detail.pageSessionKey===pageSessionKey||!(sources.connected??isLiveConnected)())tell(ALL);
   return;
  }
  tellSaved(names.map(object=>{
   const ids=detail.savedIds?.[object]??detail.recordChanges?.filter(change=>change.objectApiName===object).map(change=>String(change.record.Id??''));
   return {object,ids:ids?.length?ids:null};
  }));
 };
 const onLive=(event:LiveEvent)=>{
  if(event.kind==='resync')tell(ALL);
  else if(event.kind==='change')tellSaved([{object:event.change.object,
   ids:event.change.ids.length&&event.change.count<=event.change.ids.length?event.change.ids:null}]);
  // Another screen's tap, saved: its database notice may be skipped here as already drawn.
  else if(event.kind==='settled'&&event.tap.ok){
   const byObject=new Map<string,string[]>();
   for(const change of event.tap.changes)byObject.set(change.objectApiName,[...byObject.get(change.objectApiName)??[],String(change.record.Id)]);
   tellSaved([...byObject].map(([object,ids])=>({object,ids})));
  }
 };
 return {
  watch(listener){listeners.add(listener);return ()=>{listeners.delete(listener);};},
  recent(object){return Date.now()-Math.max(allAt,savedAt.get(object.toLowerCase())??-Infinity)<RECENT_MS;},
  start(){
   const target=sources.target??window;
   target.addEventListener('metadrive:page-flow-mutated',onSaved);
   const stopLive=(sources.subscribe??subscribeLiveChanges)(onLive);
   const stopPermissions=onPermissionsChanged(()=>tell(ALL));
   return ()=>{target.removeEventListener('metadrive:page-flow-mutated',onSaved);stopLive();stopPermissions();};
  }
 };
}

/** Quick repeated changes are one read; on a page out of sight they wait a little longer. */
export const LINKED_WAIT_MS=30;
export const LINKED_HIDDEN_WAIT_MS=500;
/** A read that failed (no network) is tried again after these; then at the next change. */
const RETRY_MS=[2_000,5_000,15_000];
type Gate={readonly paused:boolean;subscribe(listener:()=>void):()=>void};

/** Reads again when a record of an Object in `reads` that is pointed at was saved. One read at a time. */
export function followLinked(options:{
 /** Objects pointed at (lower case); true: a roll-up or formula of it is shown. */
 reads():ReadonlyMap<string,boolean>;
 pointsAt(id:string):boolean;
 /** false: it failed, what is on screen stays. */
 read():Promise<boolean>;
 gate?:Gate|null;waitMs?:number;hiddenWaitMs?:number;retryMs?:readonly number[];
}):{/** Hears until the returned stop. */start(watch:LinkedRecords['watch']):()=>void;during<T>(work:Promise<T>):Promise<T>}{
 let timer:ReturnType<typeof setTimeout>|null=null,due=false,running=false,stopped=true,failed=0,open=0;
 /** Heard while a read was on its way: which records are pointed at may only be known after it. */
 let heard:LinkedNews[]=[];
 const matches=(news:LinkedNews)=>{
  const reads=options.reads();
  if(!reads.size)return false;
  if(!news.changes)return true;
  return [...news.calculated].some(object=>reads.get(object)===true)||news.changes.some(change=>
   reads.has(change.object.toLowerCase())&&(!change.ids||change.ids.some(id=>options.pointsAt(id))));
 };
 const plan=(wait:number)=>{if(!timer&&!stopped)timer=setTimeout(run,wait);};
 const soon=()=>plan(options.gate?.paused?options.hiddenWaitMs??LINKED_HIDDEN_WAIT_MS:options.waitMs??LINKED_WAIT_MS);
 const during=async<T>(work:Promise<T>):Promise<T>=>{
  open++;
  try{return await work;}
  finally{
   if(!--open){
    const missed=heard;heard=[];
    if(!due&&missed.some(matches)){due=true;if(!running)soon();}
   }
  }
 };
 const run=()=>{
  timer=null;
  if(stopped||running||!due)return;
  due=false;running=true;
  void during(options.read().catch(()=>false)).then(ok=>{
   running=false;
   if(stopped)return;
   const retry=options.retryMs??RETRY_MS;
   if(ok)failed=0;
   else if(failed<retry.length){due=true;plan(retry[failed++]);return;}
   else failed=0;
   if(due)soon();
  });
 };
 const forget=()=>{if(timer)clearTimeout(timer);timer=null;};
 const hear=(news:LinkedNews)=>{
  if(matches(news)){
   due=true;
   // Not after the long wait of a failed read: something new came.
   if(failed)forget();
   failed=0;
   if(!running)soon();
  }else if(open)heard.push(news);
 };
 return {
  start(watch){
   stopped=false;
   const stopHearing=watch(hear);
   const stopGate=options.gate?.subscribe(()=>{
    // Opened before the quiet read: now.
    if(options.gate!.paused||!due||running)return;
    forget();run();
   });
   return ()=>{stopped=true;due=false;heard=[];stopHearing();stopGate?.();forget();};
  },
  during
 };
}

type Paths=ReturnType<typeof referencedMentionPaths>;
/** The Objects (lower case) these references read; true: a roll-up or formula of it. `root`: count the record itself too. */
export function linkedReads(paths:Paths,root=''):Map<string,boolean>{
 const reads=new Map<string,boolean>();
 for(const path of paths){
  const targets=[root,...path.steps.map(step=>step.target)],last=targets.length-1;
  targets.forEach((target,at)=>{
   const name=target.toLowerCase();
   if(name)reads.set(name,reads.get(name)===true||at===last&&Boolean(path.field.formula||path.field.rollup));
  });
 }
 return reads;
}

export type LinkedView={key:string;root:string;rows:readonly Row[];properties:Readonly<Record<string,unknown>>};
const CHUNK=100;
const gone=(error:unknown)=>[403,404,410].includes(Number((error as {status?:unknown}|null)?.status));
const valuesOf=(row:Row)=>(row as {__mentionValues?:unknown}).__mentionValues;

/** The related values of one component's rows: read when its rows change, and again when a record
 * they point at is saved. */
export function createLinkedValues(deps:{
 objects:readonly ObjectMetadata[];
 /** Records by Id; `fresh`: not from a copy read before. */
 getRecords(object:string,ids:readonly string[],fresh:boolean):Promise<readonly Row[]>;
 getRecord(object:string,id:string):Promise<Row|undefined>;
 recent(object:string):boolean;
 /** Values by row Id, as last read. */
 values:Map<string,unknown>;
 limit:number;
 draw(shown:{key:string;rows:Row[]}):void;
 failed(error:unknown):void;
 gate?:Gate|null;waitMs?:number;hiddenWaitMs?:number;retryMs?:readonly number[];
}){
 let view:LinkedView|null=null,started=0,drawn=0;
 let reads:ReadonlyMap<string,boolean>=new Map(),pointed=new Set<string>();
 /** Reads the rows' values; `again`: null when it could not (the network), instead of blanks. */
 const read=async(of:LinkedView,again:boolean):Promise<Row[]|null>=>{
  let broken=false;
  const asked=pointed;
  const getRecords=async(object:string,ids:readonly string[])=>{
   for(const id of ids)asked.add(id);
   if(broken)return [];
   try{return await deps.getRecords(object,ids,again||deps.recent(object));}
   catch(error){if(again&&!gone(error))broken=true;throw error;}
  };
  const getRecord=async(object:string,id:string)=>{
   asked.add(id);
   if(broken)return undefined;
   try{return await deps.getRecord(object,id);}
   catch(error){if(again&&!gone(error))broken=true;throw error;}
  };
  const parts=await Promise.all(Array.from({length:Math.ceil(of.rows.length/CHUNK)},(_,at)=>
   resolveCollectionMentionRows(deps.objects,of.root,of.rows.slice(at*CHUNK,(at+1)*CHUNK),of.properties,getRecord,getRecords)));
  return broken?null:parts.flat();
 };
 /** `turn`: an answer older than the one on screen is dropped. */
 const show=(of:LinkedView,turn:number,rows:Row[])=>{
  if(view!==of||turn<drawn)return;
  drawn=turn;
  const {values}=deps;
  // Nothing on screen is different: no redraw.
  const same=rows.every(row=>{
   const id=String(row.Id??'');
   return values.has(id)&&JSON.stringify(values.get(id))===JSON.stringify(valuesOf(row));
  });
  if(values.size>deps.limit)values.clear();
  for(const row of rows)values.set(String(row.Id??''),valuesOf(row));
  if(!same||turn===first)deps.draw({key:of.key,rows});
 };
 let first=0;
 const follow=followLinked({gate:deps.gate,waitMs:deps.waitMs,hiddenWaitMs:deps.hiddenWaitMs,retryMs:deps.retryMs,
  reads:()=>view?.rows.length?reads:new Map(),
  pointsAt:id=>pointed.has(id),
  async read(){
   const of=view;
   if(!of)return true;
   const turn=++started,rows=await read(of,true);
   if(!rows)return false;
   show(of,turn,rows);
   return true;
  }});
 return {
  /** These rows are on screen now. */
  show(next:LinkedView):()=>void{
   const paths=referencedMentionPaths(next.properties,deps.objects,next.root).filter(path=>path.steps.length);
   view=next;pointed=new Set();
   for(const path of paths)
    for(const row of next.rows){const id=row[path.steps[0].lookupField];if(typeof id==='string'&&id)pointed.add(id);}
   reads=linkedReads(paths);
   if(paths.length&&next.rows.length){
    const turn=first=++started;
    void follow.during(read(next,false)).then(rows=>{if(rows)show(next,turn,rows);})
     .catch(error=>{if(view===next)deps.failed(error);});
   }
   return ()=>{if(view===next)view=null;};
  },
  start:follow.start
 };
}
