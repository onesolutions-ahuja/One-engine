import {createLateState} from './lateState';
import {reportPageError,reportedAs} from '../PageRuntime/pageErrorReporter';
import {formulaShape} from '../../../component-libraries/shared/formulaCodeLookup.js';
/**
 * Browser side of the page code (v2): runs the page's generated functions.
 *
 *  - Display formulas: plain functions over the row being drawn and the rows
 *    the page holds (record sets). Totals of rows already on screen (SUMIFS
 *    over the open cart) are worked out here: no request.
 *  - A tap: the action function runs FIRST on the held rows (the screen
 *    changes at once), then ONE request runs the same function on the server
 *    in one SQL transaction and returns the saved rows. If the save fails, the
 *    screen change is undone.
 *
 * There is no formula interpreter here: every formula is already JavaScript.
 */
import {F,O,aggregateRows,fieldValue,rowMatches,toPairs} from '../../../../../server/src/page-compiler/code/formulaLibrary.js';
import {fieldHidden,relatedHidden,HiddenValue} from './hiddenFields';
import {readComponentState,readComponentProperty,uiProperty,uiPropertyValue,withComponentProperties,COMPONENT_PROPERTIES} from '../../../../../server/src/expression-engine/FormulaComponentState.js';
import {COMPONENT_VALUES} from '../../../../../server/src/expression-engine/PageReferences.js';
import {isConnected} from '../../../../../server/src/expression-engine/FormulaConnections.js';
import {getTenantBrand} from '../../../component-libraries/shared/TenantBrand.js';
import {USER_FIELDS,type PageReference} from '../../../../../server/src/expression-engine/PageReferences.js';
import {hasExcelWildcardCriteria} from '../../../../../server/src/expression-engine/FormulaWildcard.js';
import {isOptimisticId,optimisticIdPrefix,rememberSavedId,savedIdOf,withSavedIds} from '../PageRuntime/optimisticIds';
import {startTap} from './pageTimings';
import {createReadAhead} from './readAhead';
import {createDrawnAnswers,type DrawnAnswers} from './drawnAnswers';
import {noteOwnBatch} from './liveChanges';
import {assertOnlineFor} from '../../security/offlineAccess';
import {businessTimeZone,formulaFunction,looksLikeFormula,nodeFunction,onFormulaCompilerReady,sessionValue,tenantValue,companySettingsKnown,permissionValue} from './formulaText';
import type {Expression} from '../../../../../server/src/expression-engine/FormulaParser.js';
import {deviceTillState,deviceTillValue,loadDeviceTill,mirrorDeviceKey,openerMirrorKey,subscribeDeviceTill,tillDeviceKey} from '../../authentication/TillDevice/deviceTill';

type Row=Record<string,unknown>;
type Criteria=Array<[string,unknown]>;
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
export type PageCodeAction={data:boolean;reads:string[];writes:string[];ui:string[];
 /** Object.Field names it reads or writes (pages published before this list have none). */
 fields?:string[];
 /** It writes a value the server keeps (pageValueRules.ts): always sent to the server. */
 server?:boolean;run:(scope:unknown)=>Promise<void>};
export type PageCodeSet={key:string;object:string;
 /** Every name this page's code uses: the fields its rows came with. */
 fields?:readonly string[];parent?:{key:string;field:string};criteria:(scope:unknown)=>Criteria|Record<string,unknown>};
export type PageCode={formulas:Record<string,(row:Row,scope:unknown,rows?:readonly Row[])=>unknown>;sources:Record<string,string>;
 actions:Record<string,PageCodeAction>;recordSets:PageCodeSet[]};
export type PageCodeModule={codeVersion?:number;createCode?:(f:typeof F,o:typeof O)=>PageCode};
export type RecordChange={objectApiName:string;operation:'create'|'update'|'delete';record:Row};
export type Effect={name:string;args:unknown[]};
type ServerResult={ok:boolean;stale?:boolean;error?:string;needs?:{name:string;args:unknown[];key:string};changes:RecordChange[];state:Record<string,unknown>;
 effects:Effect[];sets:Record<string,{rows:Row[];complete:boolean}>};

/** A lookup the held rows cannot answer exactly: no prediction (the server answers).
 * `object`/`criteria` say which read could not be answered (the miss the speed test shows). */
export class NotHeld extends Error {
 readonly notHeld=true;
 /** All the records of `object` the same step needs, when it is more than the one in `criteria`. */
 ids?:string[];
 via?:readonly [object:string,lookup:string];
 constructor(message:string,readonly object='',readonly criteria?:unknown){super(message);}
}
/** A value that arrives a moment after the page opens (Company settings, this device's Till). */
class StillArriving extends NotHeld {}
const stillArriving=(why:string):never=>{throw new StillArriving(why);};
/** A total the server could not give (shown as an error, never as 0). */
class TotalFailed{constructor(readonly message:string){}}
const notHeld=(why:string,object='',criteria?:unknown):never=>{throw new NotHeld(why,object,criteria);};
/** One row's values of a set-based loop step (a value may await, as in the loop it replaces). */
const rowPairs=async(fields:Array<[string,(row:Record<string,unknown>)=>unknown]>,row:Record<string,unknown>)=>{
 const pairs:Array<[string,unknown]>=[];
 for(const [field,make] of fields)pairs.push([field,await make(row)]);
 return pairs;
};
const identityKey=Symbol.for('une.authenticatedFormulaIdentity');
const identity=()=>(globalThis as Record<symbol,unknown>)[identityKey] as undefined|{
 user?:Record<string,unknown>;organization?:Record<string,unknown>;connections?:unknown};
const sessionUser:Record<string,string>={id:'Id',name:'Name',email:'Email',timeZone:'TimeZone',locale:'Locale',currencyIsoCode:'CurrencyIsoCode',
 managerId:'Manager',managerName:'ManagerName',staffId:'StaffId',staffName:'StaffName'};
/** @ThisPage.Session / user / cart and @ThisTenant values, as page code reads them
 * (shared with list filters, which run before a page code scope exists). */
export function signedInValue(page:PageReference,state:Readonly<Record<string,unknown>>,sessionId:string):unknown{
 const who=identity();
 if(page.kind==='session')return sessionId;
 if(page.kind==='cart'){const id=state.activeCartId;return typeof id==='string'?id:'';}
 if(page.kind==='till')return deviceTillValue(page.field);
 if(page.kind==='device')return page.field==='Key'?tillDeviceKey():page.field==='MirrorKey'?mirrorDeviceKey():'';
 if(page.kind==='user')return who?.user?.[sessionUser[USER_FIELDS[page.field]]]??'';
 if(page.kind==='userField')return sessionValue('user.field.'+page.field,state);
 if(page.kind==='permission')return permissionValue(page.name);
 if(page.kind==='company'){
  if(page.field==='Id')return who?.organization?.Id??'';
  if(page.field==='Name')return getTenantBrand().name||who?.organization?.Name||'';
  return tenantValue(page.field);
 }
 return '';
}
const same=(a:unknown,b:unknown)=>String(a??'')===String(b??'');
let batches=Math.floor(Math.random()*0x10000)*0x1000;

type TapIo={
 show(update:{changes:RecordChange[];state:Record<string,unknown>;optimistic?:string;replaces?:string;failed?:boolean}):void;
 effects(effects:Effect[]):Promise<void>;
 /** A device step the server asked for (LOCATION, CREATEPDF): its answer. */
 device?(step:{name:string;args:unknown[]}):Promise<unknown>;
};
export type PageCodeHost={
 request:Request;
 /** '/apps/:appId' (published) or '/pages/:apiName' (Builder Preview). */
 endpoint:string;
 /** Build id (published) / preview id: the server runs ITS copy of the same build. */
 build:{buildId?:string;previewId?:string};
 sessionId():string;
 state():Readonly<Record<string,unknown>>;
 readComponent?(component:string,property:string):unknown;
 /** All rows of an Object with these values (null: more than a page of them). */
 readRows?(object:string,criteria:ReadonlyArray<readonly [string,unknown]>):Promise<Record<string,unknown>[]|null>;
 /** Resolves when the Company settings have arrived (or could not be read). */
 company?():Promise<unknown>;
 /** Page name for speed timings (pageTimings.ts). */
 page?:string;
 /** Ids of the rows of `object` the page shows now (record sets held for shown rows). */
 shownRows?(object:string):string[];
 /** The record this screen was opened for (SCREEN(page, popup, recordId)), if any. */
 recordId?():string;
 /** The fields of an Object (what a borrowed row must have). */
 fieldsOf?(object:string):readonly string[]|undefined;
 /** The Object a lookup field points at (CartLine, Product -> Product). */
 lookupTarget?(object:string,field:string):string|undefined;
 /** This page hears saves made elsewhere (the live stream is open). When it does not, a tap's
  * answer brings every held set again, not only those over what the tap changed. */
 live?():boolean;
 /** Local copy of the held rows (localCopy.ts): drawn at page open while the server answers. */
 local?:{key():string|null;read<T>(key:string):Promise<T|undefined>;write(key:string,value:unknown):void};
};
/** Does this page code read these values ($.till, $.device)? Packing the app shortens names, so $ can be any name. */
const readsValue=(run:unknown,values:string):boolean=>new RegExp('[\\w$]\\.(?:'+values+')\\(').test(String(run));
/** Parent key of a set held for the rows of an Object the page shows (generateCode SHOWN_ROWS). */
const SHOWN_ROWS='@shown:';
/** A record's Id, by the server's own check. Not one: a blank, a word ("none"), or the all-zero Id
 * formulas use for "nobody" (BLANKVALUE(cart.Customer, "00000000-0000-4000-8000-000000000000")). */
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isRecordId=(id:string)=>uuid.test(id)&&!/^0{8}-0{4}-[1-8]0{3}-[89ab]0{3}-0{12}$/i.test(id);

/**
 * Record sets every open screen of this device shares: a popup (Pay) opens with the rows the
 * till already holds (the open sale), so its first step needs no server trip. Only sets whose
 * rows do not depend on the screen itself (signed-in session, device, till, user) are shared;
 * each screen still reads its own sets from the server right after it opens.
 */
type SharedSet={rows:Row[];complete:boolean;scope:string;set:PageCodeSet;pairs:Criteria};
const sharedSets=new Map<string,SharedSet>();
const SCREEN_OWN=/\$\.(?:componentState|state|pageValue|component|property|event|row)\b|@shown:/;
const shareable=(set:PageCodeSet|undefined,byKey:ReadonlyMap<string,PageCodeSet>):boolean=>{
 for(let at=set,hops=0;at&&hops<5;at=at.parent?byKey.get(at.parent.key):undefined,hops++){
  if(SCREEN_OWN.test(at.key))return false;
  if(at.parent&&!byKey.has(at.parent.key))return false;
 }
 return Boolean(set);
};
/** The sets of every page open now, kept up to date by their own pages. */
const openSets=new Set<HeldSets>();
class HeldSets extends Map<string,{rows:Row[];complete:boolean}>{
 private readonly byKey:ReadonlyMap<string,PageCodeSet>;
 /** Shared per app and session: another app or another sign-in never sees these rows. */
 private readonly scope:()=>string;
 constructor(code:PageCode,host:PageCodeHost){
  super();
  this.byKey=new Map(code.recordSets.map(set=>[set.key,set]));
  this.scope=()=>host.endpoint+'\u0000'+host.sessionId()+'\u0000';
  for(const set of code.recordSets){
   const held=shareable(set,this.byKey)?sharedSets.get(this.scope()+set.key):undefined;
   if(held?.complete)super.set(set.key,{rows:held.rows,complete:true});
  }
 }
 set(key:string,value:{rows:Row[];complete:boolean}){
  super.set(key,value);
  // (Map's constructor calls set before the fields exist: nothing is shared then.)
  if(this.byKey&&value?.complete&&shareable(this.byKey.get(key),this.byKey)){
   if(sharedSets.size>200)sharedSets.clear();
   const set=this.byKey.get(key)!;
   let pairs:Criteria|null=null;
   try{pairs=this.criteriaOf?.(set)??null;}catch{/* not known yet: shared under its own name only */}
   sharedSets.set(this.scope()+key,{...value,scope:this.scope(),set,pairs:pairs??[['',null]]});
  }
  return this;
 }
 /** A record another open page of this session holds, with this field: a record is the same record
  * in any set, so unlike `heldRows` the set it is in does not matter. */
 recordElsewhere(object:string,id:string,field:string):Row|undefined{
  for(const other of openSets){
   if(other===this||other.scope()!==this.scope())continue;
   for(const [key,held] of other){
    const set=other.byKey.get(key);
    if(set?.object!==object||!set.fields?.includes(field))continue;
    const row=held.rows.find(item=>item.Id===id);
    if(row)return row;
   }
  }
  return undefined;
 }
 private criteriaOf?:(set:PageCodeSet)=>Criteria;
 /**
  * Sets of this screen that another open screen's rows answer in full, though it asks for them in
  * other words: the till holds every cart of this sale, Pay asks for the open one.
  * `fieldsOf`: the Object's fields.
  */
 borrow(criteriaOf:(set:PageCodeSet)=>Criteria,fieldsOf:(object:string)=>readonly string[]|undefined){
  this.criteriaOf=criteriaOf;this.fieldsOf=fieldsOf;
  for(const set of this.byKey.values()){
   if(set.parent||this.has(set.key))continue;
   let pairs:Criteria;
   try{pairs=criteriaOf(set);}catch{continue;}
   const rows=this.heldRows(set.object,pairs);
   // By Map's own set: a borrowed copy is not shared again.
   if(rows)super.set(set.key,{rows,complete:true});
  }
 }
 private fieldsOf?:(object:string)=>readonly string[]|undefined;
 /** All rows matching `pairs`, when a screen of this session holds them with every field that is
  * used of them here (`uses`; without it: any name in this screen's code); else null. */
 heldRows(object:string,pairs:Criteria,uses?:(field:string)=>boolean):Row[]|null{
  const fields=this.fieldsOf?.(object),names=this.byKey.values().next().value?.fields;
  if(!pairs.length||!fields||!uses&&!names)return null;
  const reads=fields.filter(uses??(name=>names!.includes(name)));
  const id=pairs.find(([field])=>field==='Id')?.[1];
  for(const other of sharedSets.values()){
   if(other.scope!==this.scope()||other.set.object!==object||!other.complete||other.set.parent)continue;
   if(!reads.every(name=>other.set.fields?.includes(name)))continue;
   const whole=other.pairs.every(([field,value])=>pairs.some(([f,v])=>f===field&&same(v,value)));
   if(whole||id&&other.rows.some(row=>row.Id===id))return other.rows.filter(row=>rowMatches(row,pairs));
  }
  return this.heldTogether(object,pairs,reads);
 }
 /** Rows an open page's lists show (whole records). */
 listed?:(object:string)=>readonly Row[];
 /** The same when no one set has every field: the rest comes from what else the open pages hold of
  * those records. The sale's total was in one set and its points in another, and Pay opened with
  * no total at all until the save was done. */
 private heldTogether(object:string,pairs:Criteria,reads:readonly string[]):Row[]|null{
  const wanted=[...new Set([...reads,...pairs.map(([field])=>field)])];
  const id=pairs.find(([field])=>field==='Id')?.[1];
  const has=(row:Row,field:string)=>Object.prototype.hasOwnProperty.call(row,field);
  const open=[...openSets].filter(other=>other!==this&&other.scope()===this.scope());
  const fill=(found:Row,fields?:readonly string[]):Row|null=>{
   const row={...found};
   for(const field of wanted){
    if(has(row,field)||fields?.includes(field))continue;
    let known=false;
    for(const other of open){
     for(const [key,held] of other){
      const set=other.byKey.get(key);
      if(set?.object!==object)continue;
      const same=held.rows.find(item=>item.Id===row.Id);
      if(same&&(has(same,field)||set.fields?.includes(field))){row[field]=same[field]??null;known=true;break;}
     }
     if(known)break;
     const listed=other.listed?.(object).find(item=>item.Id===row.Id);
     if(listed){row[field]=listed[field]??null;known=true;break;}
    }
    if(!known)return null;
   }
   return row;
  };
  for(const other of sharedSets.values()){
   if(other.scope!==this.scope()||other.set.object!==object||!other.complete||other.set.parent)continue;
   const whole=other.pairs.every(([field,value])=>pairs.some(([f,v])=>f===field&&same(v,value)));
   if(!whole&&!(id&&other.rows.some(row=>row.Id===id)))continue;
   const candidates=id?other.rows.filter(row=>row.Id===id):other.rows;
   if(candidates.length>50)continue;
   const rows=candidates.map(row=>fill(row,other.set.fields));
   if(rows.every(row=>row!==null))return (rows as Row[]).filter(row=>rowMatches(row,pairs));
  }
  return null;
 }
}
/** Tests: forget the rows shared between screens. */
export function forgetSharedSets(){sharedSets.clear();}

/**
 * Saves whose popup is already open (Pay opens at once and saves behind). What that popup reads must
 * have the save in it - the total to pay is worked out by the tap that opened it - so its requests
 * wait for these. Null: nothing to wait for.
 */
const savesBehind=new Set<Promise<void>>();
export const saveBehindPopup=():Promise<void>|null=>savesBehind.size?Promise.all([...savesBehind]).then(()=>undefined):null;
/** Requests that start once `before` is over. */
export const requestAfter=(before:Promise<void>|null,request:Request):Request=>{
 const known:Request=(path,init)=>request(withSavedIds(path),typeof init?.body==='string'?{...init,body:withSavedIds(init.body)}:init);
 if(!before)return known;
 let over=false;
 void before.then(()=>{over=true;});
 return async(path,init)=>{if(!over)await before;return known(path,init);};
};

export function createPageCodeRuntime(code:PageCode,host:PageCodeHost){
 const sets=new HeldSets(code,host);
 /** Taps sent and not yet answered, in tap order. An answer is the saved state up to its own
  * tap: the predictions of taps still waiting are put back on top, so fast taps never step
  * back (5, 6, 7, 8 never shows 5 again) and the next tap counts from the newest number. */
 const waitingTaps:Array<{seq:number;scope:Scope|null}>=[];
 let tapSeq=0;
 /** The newest tap whose answer brought each set: an answer carries only the sets over what its own
  * tap changed, so an older answer arriving late still brings the sets the newer one did not. */
 const answeredSeq=new Map<string,number>();
 /** Taps answered and saved so far (a failed tap asks: did another one save since I was made?). */
 let savedTaps=0;
 /** Provisional Id -> saved Id, once a tap's new row is saved (a later tap may still name it). */
 const savedId=savedIdOf;
 const mapValue=(value:unknown)=>typeof value==='string'?savedId(value):value;
 const listeners=new Set<()=>void>();
 let version=0;
 /**
  * Redraw only the components that read what changed. While a component's formula runs, the
  * Objects it reads (held rows, totals) are noted. A change of some Objects bumps only those
  * components; any other change (page state, a tap) bumps all, as before. A component that
  * has not run yet follows every change.
  */
 let everything=0;
 const reads=new Map<string,Set<string>>();
 const componentChanges=new Map<string,number>();
 /** What a component's formulas answered when it was last drawn, so a change of rows it reads
  * redraws it only when one of them answers something else now (a tap used to draw ~20 parts of a
  * till page again with the very same texts, three times over). */
 const answers=new Map<string,DrawnAnswers>();
 /** Something these read changed: looked at when they are next asked (never on a hidden page). */
 const toCheck=new Set<string>();
 const answersOf=(componentId:string):DrawnAnswers=>{
  let drawn=answers.get(componentId);
  if(!drawn){drawn=createDrawnAnswers();answers.set(componentId,drawn);}
  return drawn;
 };
 const checked=(componentId:string):void=>{
  if(!toCheck.delete(componentId))return;
  const before=reading;reading=reads.get(componentId)??null;
  let same=false;
  try{same=answersOf(componentId).same();}finally{reading=before;}
  if(same)return;
  answers.delete(componentId);
  componentChanges.set(componentId,(componentChanges.get(componentId)??0)+1);
 };
 let reading:Set<string>|null=null;
 /** What taps missed before, read in quiet moments (readAhead.ts). */
 let ahead:ReturnType<typeof createReadAhead>|undefined;
 const touch=(object:string)=>{reading?.add(object.toLowerCase());};
 /** Records of these Objects (all without a list) were saved, here or elsewhere. */
 const forgetAhead=(objects?:Iterable<string>)=>ahead?.forget(objects&&new Set([...objects].map(name=>name.toLowerCase())));
 /** These records were saved, or are about to be. */
 const savedAhead=(object:string,records:Iterable<readonly [string,Row|null]>)=>ahead?.saved(object,[...records].map(([id,row])=>
  [savedId(id),row&&{...heldValues(object,savedId(id)),...Object.fromEntries(Object.entries(row).map(([field,value])=>[field,mapValue(value)]))}] as const));
 /** All this page knows of a record; a field without a value is not in its row, so it is given here. */
 const heldValues=(object:string,id:string):Row=>{
  const known:Row={};
  for(const set of code.recordSets)if(set.object.toLowerCase()===object.toLowerCase()){
   const row=sets.get(set.key)?.rows.find(item=>item.Id===id);
   if(row)for(const field of set.fields??[])known[field]=row[field]??'';
  }
  return known;
 };
 const changed=(given?:Iterable<string>)=>{
  const objects=given&&[...given];
  version++;
  // Drawing again (a total came, a list was read) is not a saved record: those are forgotten where
  // they are told of (forgetAhead). Without the live stream nobody tells.
  if(host.live?.()!==true)forgetAhead(objects);
  if(objects){
   const names=new Set(objects.map(name=>name.toLowerCase()));
   for(const [id,objectsRead] of reads)
    if([...objectsRead].some(name=>names.has(name)))toCheck.add(id);
  }else everything++;
  listeners.forEach(listener=>listener());
 };
 /** Run a component's formula noting what it reads. */
 const tracked=(componentId:string,run:(row:Row,rows?:readonly Row[])=>unknown)=>{
  const own=(row:Row,rows?:readonly Row[]):unknown=>{
   let objectsRead=reads.get(componentId);
   if(!objectsRead){objectsRead=new Set();reads.set(componentId,objectsRead);}
   const before=reading;reading=objectsRead;
   try{
    const value=run(row,rows);
    answersOf(componentId).note(own,run,row,rows,value);
    return value;
   }catch(error){answersOf(componentId).failed(own,run,row,rows,error);throw error;}
   finally{reading=before;}
  };
  return own;
 };
 // A formula text that was not converted at publish redraws once the converter has loaded.
 onFormulaCompilerReady(changed);
 const byKey=new Map(code.recordSets.map(set=>[set.key,set]));
 /** Objects whose shown rows have record sets held for them (option groups of shown products). */
 const shownObjects=[...new Set(code.recordSets.map(set=>set.parent?.key??'').filter(key=>key.startsWith(SHOWN_ROWS))
  .map(key=>key.slice(SHOWN_ROWS.length)))];
 /** Shown row Ids each such set was loaded for: a tap on another row asks the server. */
 const shownCoverage=new Map<string,ReadonlySet<string>>();
 /** Objects held only because shown rows point at them (`@shown:CartLine.Product`). */
 const lookupObjects=new Set(code.recordSets.filter(set=>set.parent?.key.startsWith(SHOWN_ROWS)&&set.parent.key.includes('.')).map(set=>set.object));
 /** Sets held for the records shown rows point at, and what hangs on them: never in a tap's answer. */
 const lookupSets=new Set(code.recordSets.filter(set=>set.parent?.key.startsWith(SHOWN_ROWS)&&set.parent.key.includes('.')).map(set=>set.key));
 for(let size=-1;size!==lookupSets.size;){
  size=lookupSets.size;
  for(const set of code.recordSets)if(set.parent&&lookupSets.has(set.parent.key))lookupSets.add(set.key);
 }
 /** This Id was asked for with the rows on screen and came back without a record. */
 const coveredMissing=(object:string,id:string):boolean=>{
  let covered=false;
  for(const set of code.recordSets){
   if(set.object!==object)continue;
   const held=sets.get(set.key);
   if(held?.rows.some(row=>row.Id===id))return false;
   if(set.parent?.key.startsWith(SHOWN_ROWS)&&set.parent.field==='Id'&&held?.complete&&shownCoverage.get(set.key)?.has(id))covered=true;
  }
  return covered;
 };
 /** `lookups`: also the records those rows point at (CartLine.Product), read when rows change, never with a tap. */
 const shownNow=(lookups=true)=>Object.fromEntries(shownObjects.filter(object=>lookups||!object.includes('.'))
  .map(object=>[object,(host.shownRows?.(object)??[]).slice(0,500)]));
 let shownReload:ReturnType<typeof setTimeout>|undefined;
 /** Server totals for display formulas over rows not held: key -> value. */
 const aggregates=new Map<string,unknown>();
 const asked=new Map<string,{kind:string;object:string;field:string;criteria:Criteria}>();
 let askTimer:ReturnType<typeof setTimeout>|undefined;
 const serverAggregate=(kind:string,object:string,field:string,criteria:Criteria):unknown=>{
  touch(object);
  const key=JSON.stringify([kind,object,field,criteria]);
  if(aggregates.has(key)){
   const held=aggregates.get(key);
   // A total that could not be read shows as an error (FORMULAERROR), never as 0.
   if(held instanceof TotalFailed)throw Error(held.message);
   return held;
  }
  if(!asked.has(key)){
   asked.set(key,{kind,object,field,criteria});
   askTimer??=setTimeout(()=>{askTimer=undefined;void askAggregates();},5);
  }
  // Still loading: the formula shows blank and redraws when the total arrives,
  // instead of doing arithmetic on an empty value ("Formula result must be finite").
     return notHeld('Total for '+object+' is loading',object,criteria);
 };
 /** Empty answer: a count or sum of no rows is 0 (as in Excel); other totals stay blank. */
 const emptyTotal=(kind:string)=>/^(?:COUNT|SUM)/i.test(kind)?0:'';
 /** The server's answer for one total: its value, 0/blank for none, or a failure. */
 const totalValue=(kind:string,object:string,value:unknown)=>{
  if(value&&typeof value==='object'&&!Array.isArray(value)&&typeof (value as {error?:unknown}).error==='string')
   return new TotalFailed(kind+' over '+object+' could not be read: '+(value as {error:string}).error);
  return value===undefined||value===null||value===''?emptyTotal(kind):value;
 };
 /** Failed totals are asked again after a while (the server may be back). */
 // One retry timer at a time: each failed batch used to start another one (audit F21).
 let retryTimer:ReturnType<typeof setTimeout>|undefined;
 const retryFailed=()=>{if(retryTimer)return;retryTimer=setTimeout(()=>{
  retryTimer=undefined;
  let any=false;
  for(const [key,value] of [...aggregates])if(value instanceof TotalFailed){aggregates.delete(key);any=true;}
  if(any)changed();
 },15_000);};
 /** A /sets request on its way: totals wait for it (the held rows may answer them, and
  * totals asked before it left went WITH it). */
 let setsLoading:Promise<unknown>|null=null;
 /** The full read of the held rows under way, and the one asked for meanwhile. */
 let fullRead:{session:string;done:Promise<void>}|null=null,nextRead:{session:string;done:Promise<void>}|null=null;
 const askAggregates=async()=>{
  if(setsLoading){await setsLoading.catch(()=>undefined);if(askTimer)return;}
  // One request for the whole batch: the server turns it into a few statements.
  const items=[...asked.entries()].slice(0,500);
  if(!items.length)return;
  try{
   const answer=await post<{values?:unknown[]}>('/page-code/aggregates',{...host.build,
    request:requestFor({},''),items:items.map(([,item])=>item)});
   items.forEach(([key,item],index)=>{
    // No answer (e.g. a blank criterion such as no customer picked yet): same as no rows.
    aggregates.set(key,totalValue(item.kind,item.object,answer.values?.[index]));
    asked.delete(key);
   });
  }catch(error){
   const reason=error instanceof Error?error.message:'no answer';
   items.forEach(([key,item])=>{aggregates.set(key,new TotalFailed(item.kind+' over '+item.object+' could not be read: '+reason));asked.delete(key);});
   console.warn('[PageCode] totals:',reason);
  }
  if([...aggregates.values()].some(value=>value instanceof TotalFailed))retryFailed();
  changed(items.map(([,item])=>item.object));
  if(asked.size)void askAggregates();
 };
 /** Read the totals already shown again, keeping the old values on screen until the new
  * ones arrive (a customer display: the Till changes the rows, not this page). */
 let refreshingTotals=false;
 /** Asked again while a read was running (a second save landed meanwhile): read once more after it. */
 let totalsAgain:Set<string>|'all'|null=null;
 const refreshTotals=async(objects?:ReadonlySet<string>):Promise<void>=>{
  if(!aggregates.size)return;
  if(refreshingTotals){
   totalsAgain=!objects||totalsAgain==='all'?'all':new Set([...(totalsAgain??[]),...objects]);
   return;
  }
  // Only the totals over these Objects (a live change), else all of them.
  // All of them (in batches of 500), not just the first 100.
  const keys=[...aggregates.keys()].filter(key=>!objects||objects.has(String(JSON.parse(key)[1]).toLowerCase()));
  if(!keys.length)return;
  refreshingTotals=true;
  try{
   const items=keys.map(key=>{const [kind,object,field,criteria]=JSON.parse(key) as [string,string,string,Criteria];return {kind,object,field,criteria};});
   const answer:{values:unknown[]}={values:[]};
   for(let start=0;start<items.length;start+=500){
    const part=await post<{values?:unknown[]}>('/page-code/aggregates',{...host.build,request:requestFor({},''),items:items.slice(start,start+500)});
    answer.values.push(...(part.values??[]));
   }
   const moved=new Set<string>();
   keys.forEach((key,index)=>{
    const value=totalValue(items[index].kind,items[index].object,answer.values?.[index]);
    if(aggregates.has(key)&&JSON.stringify(aggregates.get(key))!==JSON.stringify(value)){aggregates.set(key,value);moved.add(items[index].object);}
   });
   if(moved.size)changed(moved);
  }catch(error){
   // The totals on screen may now be out of date: shown as errors until a read works again.
   const reason=error instanceof Error?error.message:'no answer';
   for(const key of keys)aggregates.set(key,new TotalFailed('Total could not be refreshed: '+reason));
   changed();retryFailed();
  }
  finally{
   refreshingTotals=false;
   const again=totalsAgain;totalsAgain=null;
   if(again)void refreshTotals(again==='all'?undefined:again);
  }
 };
 /** A save of these Objects: their server totals are read again. */
 /** A save of these Objects: their totals are read again, and the old values stay on screen
  * until the new ones arrive (they used to go blank after every save). */
 const forgetAggregates=(objects:Iterable<string>)=>{
  const names=new Set([...objects].map(name=>name.toLowerCase()));
  if(!names.size||![...aggregates.keys()].some(key=>names.has(String(JSON.parse(key)[1]).toLowerCase())))return;
  void refreshTotals(names);
 };

 /** One `$` for display formulas and taps. `overlay`: simulated writes of a tap. */
 class Scope{
  readonly overlay=new Map<string,Map<string,Row|null>>();
  readonly changes:RecordChange[]=[];
  readonly effects:Effect[]=[];
  readonly stateChanges:Record<string,unknown>=Object.create(null);
  private created=0;
  /** An empty answer was assumed that only the server can confirm: the tap is always sent. */
  unsure=false;
  constructor(readonly mode:'display'|'tap',private readonly ev:Row={},readonly row:Row={},private readonly batch=''){}
  get sessionId(){return host.sessionId();}
  now(){return new Date();}
  timeZone(){return businessTimeZone();}
  state(name:string){
   if(Object.prototype.hasOwnProperty.call(this.stateChanges,name))return this.stateChanges[name]??'';
   const value=host.state()[name];
   return value===undefined||value===null?'':value;
  }
  session(path:string){
   if(path==='cartId'){const id=this.state('activeCartId');return typeof id==='string'?id:'';}
   return sessionValue(path,host.state());
  }
  /** @ThisTenant.Company.*: a refreshed page opens before the settings arrive. Its Page Load (or an
   * early tap) then runs on the server, which has them, instead of failing as an unknown value. */
  tenant(name:string){
   if(this.mode==='tap'&&!companySettingsKnown())return stillArriving('Company settings are loading');
   return tenantValue(name);
  }
  permission(name:string){return permissionValue(name);}
  /** @ThisPage.Till.*: known once this device's Till has loaded; the server decides on save. */
  till(field:string){
   const known=deviceTillState().status;
   if(known==='set'||known==='unset'||known==='error')return deviceTillValue(field);
   return stillArriving('This device\'s Till is loading');
  }
  /** Hand-written SQL runs on the server only: the tap waits for the server's answer. */
  sql():never{return notHeld('SQL runs on the server');}
  get tenantId():string{return String(sessionValue('tenant.id',host.state())??'');}
  /** @ThisPage.Device.Ip / Agent are seen by the server: blank in the prediction. */
  // MirrorKey too: a customer display's totals (SUMIFS over the till's rows) read it here.
  device(field:string){return field==='Key'?tillDeviceKey():field==='MirrorKey'?mirrorDeviceKey():'';}
  component(id:string,property:string){
   if(!host.readComponent)throw Error('Select a component and property on this page');
   return host.readComponent(id,property);
  }
  componentState(name:string,field:string){
   // A value this action just set (`@ThisPage.CashBox.Value = …`) reads back at once.
   const set=this.stateChanges[COMPONENT_VALUES] as Record<string,unknown>|undefined;
   if(set&&Object.prototype.hasOwnProperty.call(set,name)&&(field==='Value'||field==='Text'))return set[name]??'';
   return readComponentState(host.state().collectionSelections,name,field as never);
  }
  /** @ThisPage.Button1.Disabled / Caption / Visible: set by this action, else what the page shows now. */
  property(name:string,property:string){
   const prop=uiProperty(property);
   if(!prop)throw Error('Unknown component property '+property);
   const mine=this.stateChanges[COMPONENT_PROPERTIES] as Record<string,{set?:Record<string,unknown>}>|undefined;
   const own=mine?.[name.toLowerCase()]?.set;
   if(own&&Object.prototype.hasOwnProperty.call(own,prop))return readComponentProperty({[COMPONENT_PROPERTIES]:mine},name,prop);
   return readComponentProperty(host.state(),name,prop);
  }
  /** `@ThisPage.Button2.Caption = …`: the page shows it at once (no server call for screen-only actions). */
  setProperty(name:string,property:string,value:unknown){
   if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name))throw Error('Invalid component name');
   const prop=uiProperty(property);
   if(!prop)throw Error('Unknown component property '+property);
   const next=withComponentProperties({[COMPONENT_PROPERTIES]:this.stateChanges[COMPONENT_PROPERTIES]},name,'set',
    {[prop]:uiPropertyValue(prop,value)});
   this.stateChanges[COMPONENT_PROPERTIES]=next[COMPONENT_PROPERTIES];
  }
  /** @ThisPage.Cart1.CartTotal: the component's own property, else the value its action saved. */
  pageValue(name:string,key:string){
   if(host.readComponent){
    try{return host.readComponent(name,key);}
    catch(error){if(!/^Unknown component property/.test(error instanceof Error?error.message:''))throw error;}
   }
   return this.state(key);
  }
  event(name:string){
   if(name==='record')return this.ev.record??{};
   const value=this.ev[name];
   return value===undefined||value===null?'':value;
  }
  f(row:unknown,field:string,object?:string){
   // Display: a field this user may not read shows •••• (actions are checked on the server).
   if(this.mode==='display'&&fieldHidden(object,field))throw new HiddenValue(field);
   const value=fieldValue(row as Row,field);
   return value===undefined||value===null?'':value;
  }
  /** Related value the page read for this row (@Product.ImageUrl on a cart line). */
  m(row:unknown,path:string){
   if(this.mode==='display'&&relatedHidden(path))throw new HiddenValue(path);
   const found=this.related(row,path);
   if(found!==''||!/^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(path))return found;
   // @Cart.Total on a component with no rows of its own, in a screen opened for a record
   // (SCREEN(payment, popup, sc.Id)): that record's field, from the rows the screen holds.
   // The popup's record comes in its page state (recordId), a page's own record from the host.
   const id=host.recordId?.()||String(this.state('recordId')||'');
   if(!id)return found;
   const [object,field]=path.split('.');
   try{
    const record=this.current(object,id,true);
    const value=record?.[field];
    return value===undefined||value===null?'':value;
   }catch{
    // Just opened: the page under this popup holds the record (the total to pay said £0.00 at first).
    return this.mode==='display'?sets.recordElsewhere(object,id,field)?.[field]??found:found;
   }
  }
  private related(row:unknown,path:string){
   const values=(row as {__mentionValues?:Record<string,unknown>}|null)?.__mentionValues;
   if(!values||typeof values!=='object')return '';
   const exact='@'+path;
   if(Object.prototype.hasOwnProperty.call(values,exact)){
    const value=values[exact];
    return value===undefined||value===null?'':value;
   }
   // Page scripts are cached per saved page revision. Older scripts emitted
   // `Product.ImageUrl`; current metadata hydration stores the same validated
   // lookup as `CartLine.Product.ImageUrl`. Match that legacy suffix only when
   // it identifies one hydrated path on this row.
   const suffix='.'+path;
   const matches=Object.keys(values).filter(key=>key.endsWith(suffix));
   const value=matches.length===1?values[matches[0]]:undefined;
   return value===undefined||value===null?'':value;
  }
  connected(name:unknown){return isConnected(identity()?.connections as never,name);}
  verifyPin():never{return notHeld('VERIFYPIN is checked on the server');}
  pinStatus():never{return notHeld('PINSTATUS is asked of the server');}
  /** Rows of `object` matching `criteria`, from a held set that has ALL of them. */
  rows(object:string,where:unknown):Row[]{
   touch(object);
   const criteria=toPairs(where);
   // By Id: one row, exact if this page holds it anywhere.
   const byId=criteria.find(([field])=>field==='Id');
   if(byId){
    // The page read the record this row points at and there is none (or none this user may see).
    if(coveredMissing(object,String(byId[1]??''))&&!this.overlay.get(object)?.has(String(byId[1])))return [];
    const row=this.current(object,String(byId[1]??''),true);
    return row?this.matching(object,[row],criteria):[];
   }
   if(this.noneCanMatch(object,criteria))return [];
   for(const set of code.recordSets){
    if(set.object!==object)continue;
    const held=sets.get(set.key);
    if(!held?.complete)continue;
    const needs=toPairs(set.criteria(this));
    if(!needs.every(([field,value])=>criteria.some(([f,v])=>f===field&&same(v,value))))continue;
    if(set.parent?.key.startsWith(SHOWN_ROWS)){
     // Held for the rows the page showed when loaded: another row (new category) is read again.
     const wanted=criteria.find(([field])=>field===set.parent!.field);
     if(!wanted||!shownCoverage.get(set.key)?.has(String(wanted[1]??''))){api.shownChanged();continue;}
    }else if(set.parent){
     const parentIds=new Set(this.rows(byKey.get(set.parent.key)!.object,toPairs(byKey.get(set.parent.key)!.criteria(this)))
      .map(row=>String(row.Id??'')));
     const wanted=criteria.find(([field])=>field===set.parent!.field);
     if(!wanted||!parentIds.has(String(wanted[1]??'')))continue;
    }
    const local=this.overlay.get(object);
    const merged=new Map<string,Row>();
    for(const row of held.rows)merged.set(String(row.Id),row);
    for(const [id,row] of local??[]){if(row)merged.set(id,row);else merged.delete(id);}
    return this.matching(object,[...merged.values()],criteria)
     .sort((a,b)=>String(a.CreatedAt??'').localeCompare(String(b.CreatedAt??'')));
   }
   const read=this.mode==='tap'?ahead?.rows(object,criteria):undefined;
   if(read){
    const merged=new Map(read.map(row=>[String(row.Id),row]));
    for(const [id,row] of this.overlay.get(object)??[]){if(row)merged.set(id,row);else merged.delete(id);}
    return this.matching(object,[...merged.values()],criteria);
   }
   return notHeld('Rows of '+object+' are not on this page',object,criteria);
  }
  /**
   * Rows of a parent that cannot exist: "none" (no open cart yet) is no record's Id, and a blank one
   * has no rows on a page that holds the children of its own parents only. Such a lookup used to
   * send the first item and every Pay to the server before anything moved on screen.
   */
  private noneCanMatch(object:string,criteria:Criteria):boolean{
   return criteria.some(([field,value])=>{
    const held=code.recordSets.filter(set=>set.object===object&&set.parent?.field===field&&field!=='Id');
    if(!held.length)return false;
    const id=String(value??'');
    if(id)return !hasExcelWildcardCriteria(id)&&!isRecordId(id)&&!isOptimisticId(id);
    // Blank: a saved row may still have lost its parent, so the server is asked all the same.
    if(this.mode!=='tap'||!held.some(set=>{const parent=byKey.get(set.parent!.key);
     return parent&&parent.object!==object&&sets.get(set.key)?.complete&&sets.get(parent.key)?.complete;}))return false;
    this.unsure=true;
    return true;
   });
  }
  /** Rows meeting `criteria`. One across a lookup (Product.AgeRestricted) is read from the record
   * the row points at, when this page holds it; else the server answers. */
  private matching(object:string,rows:Row[],criteria:Criteria):Row[]{
   const own=criteria.filter(([field])=>!field.includes('.')),across=criteria.filter(([field])=>field.includes('.'));
   const found=rows.filter(row=>rowMatches(row,own));
   if(!across.length)return found;
   try{return found.filter(row=>rowMatches({...row,...Object.fromEntries(across.map(([field])=>[field,this.across(object,row,field)]))},across));}
   catch(error){
    // The other rows point at records too: all of them are read in one go.
    if(error instanceof NotHeld&&this.mode==='tap'){
     const lookups=across.map(([field])=>field.split('.')).filter(([lookup,,...more])=>!more.length&&host.lookupTarget?.(object,lookup)===error.object);
     if(lookups.length===1)error.via=[object,lookups[0][0]];
     error.ids=[...new Set(lookups.flatMap(([lookup])=>found.map(row=>savedId(String(row[lookup]??'')))))].filter(isRecordId);
    }
    throw error;
   }
  }
  /** One value across a lookup of a held row. */
  private across(object:string,row:Row,path:string):unknown{
   const known=fieldValue(row,path);
   if(known!==undefined)return known;
   const [lookup,field,...more]=path.split('.');
   const id=savedId(String(row[lookup]??''));
   if(!id)return '';
   if(!more.length){
    for(const rowsOf of this.overlay.values()){const mine=rowsOf.get(id);if(mine&&Object.prototype.hasOwnProperty.call(mine,field))return mine[field];}
    for(const set of code.recordSets){
     const record=sets.get(set.key)?.rows.find(item=>item.Id===id);
     // A field without a value is not in the row; one the page's code never names is not sent at all.
     if(record){touch(set.object);return record[field]??'';}
    }
   }
   // The record it points at: read ahead (readAhead.ts), or named so that it will be next time.
   const target=more.length?undefined:host.lookupTarget?.(object,lookup);
   if(target&&isRecordId(id)){
    const read=this.mode==='tap'?sets.recordElsewhere(target,id,field)??ahead?.row(target,id):undefined;
    if(read){touch(target);return read[field]??'';}
    return notHeld(object+'.'+path+' is not on this page',target,[['Id',id]]);
   }
   return notHeld(object+'.'+path+' is not on this page',object,[[path,'']]);
  }
  /** COUNTIFS / SUMIFS / … as the page code writes them: $.count(Object, where), $.sum(Object, field, where). */
  count(object:string,where:unknown){return this.agg('COUNTIFS',object,'',where);}
  sum(object:string,field:string,where:unknown){return this.agg('SUMIFS',object,field,where);}
  average(object:string,field:string,where:unknown){return this.agg('AVERAGEIFS',object,field,where);}
  min(object:string,field:string,where:unknown){return this.agg('MINIFS',object,field,where);}
  max(object:string,field:string,where:unknown){return this.agg('MAXIFS',object,field,where);}
  agg(kind:string,object:string,field:string,where:unknown){
   const criteria=toPairs(where);
   try{return aggregateRows(kind,this.rows(object,criteria),field);}
   catch(error){
    // Display: totals over rows this page does not hold come from the server (one
    // batched request, same code and permissions); blank until they arrive.
    if(this.mode!=='display'||!(error instanceof NotHeld))throw error;
    return serverAggregate(kind,object,field,criteria);
   }
  }
  async getRecord(object:string,where:unknown){
   const criteria=toPairs(where);
   // GETRECORD(Customer, Id, x) with x blank, a word or the empty Id: no such record, here as on the server.
   if(criteria.length===1&&criteria[0][0]==='Id'&&!isRecordId(String(criteria[0][1]??''))){touch(object);return {};}
   return this.rows(object,where)[0]??{};
  }
  async list(object:string,where:unknown){return this.rows(object,where);}
  private write(object:string,id:string,row:Row|null){
   let map=this.overlay.get(object);
   if(!map){map=new Map();this.overlay.set(object,map);}
   map.set(id,row);
  }
  private current(object:string,provisional:string,lookup=false):Row|null{
   touch(object);
   const id=savedId(provisional);
   const local=this.overlay.get(object)?.get(id);
   if(local===null){if(lookup)return null;notHeld('Deleted');}
   if(local)return local;
   for(const set of code.recordSets)if(set.object===object){
    const row=sets.get(set.key)?.rows.find(item=>item.Id===id);
    if(row)return row;
   }
   const read=this.mode==='tap'?ahead?.row(object,id):undefined;
   if(read)return read;
   return notHeld('Row '+id+' of '+object+' is not on this page',object,isRecordId(id)?[['Id',id]]:undefined);
  }
  async create(object:string,given:unknown){
   const pairs=toPairs(given);
   if(this.mode!=='tap')throw Error('Formulas cannot save records');
   const id=optimisticIdPrefix(this.batch)+String(++this.created).padStart(4,'0');
   const row:Row={Id:id,CreatedAt:new Date().toISOString(),...Object.fromEntries(pairs.map(([key,value])=>[key,mapValue(value)]))};
   this.write(object,id,row);
   this.changes.push({objectApiName:object,operation:'create',record:row});
   return row;
  }
  async update(object:string,id:unknown,given:unknown){
   const pairs=toPairs(given);
   if(this.mode!=='tap')throw Error('Formulas cannot save records');
   const key=savedId(String(id));
   const row={...this.current(object,key)!,...Object.fromEntries(pairs.map(([name,value])=>[name,mapValue(value)]))};
   this.write(object,key,row);
   this.changes.push({objectApiName:object,operation:'update',record:row});
   return row;
  }
  /** Loop saves whose result is not used: here the same as create/update (the server
   * saves them together). */
  async createLater(object:string,given:unknown){await this.create(object,given);}
  async updateLater(object:string,id:unknown,given:unknown){await this.update(object,id,given);}
  /** A batched FOREACH (set-based loop): the same saves the server makes, over the loop's rows. */
  async createFrom(object:string,rows:readonly Row[],given:unknown){
   const fields=toPairs<(row:Row)=>unknown>(given);
   if(this.mode!=='tap')throw Error('Formulas cannot save records');
   for(const row of rows)await this.create(object,await rowPairs(fields,row));
  }
  async updateWhere(object:string,rows:readonly Row[],given:unknown){
   const fields=toPairs<(row:Row)=>unknown>(given);
   if(this.mode!=='tap')throw Error('Formulas cannot save records');
   for(const row of rows)await this.update(object,row.Id,await rowPairs(fields,row));
  }
  async removeWhere(object:string,rows:readonly Row[]){
   if(this.mode!=='tap')throw Error('Formulas cannot save records');
   for(const row of rows)await this.remove(object,row.Id);
  }
  async remove(object:string,id:unknown){
   if(this.mode!=='tap')throw Error('Formulas cannot save records');
   const key=savedId(String(id));
   this.current(object,key);
   this.write(object,key,null);
   this.changes.push({objectApiName:object,operation:'delete',record:{Id:key}});
  }
  setState(name:string,value:unknown){this.stateChanges[name]=value;}
  /** `@ThisPage.CashBox.Value = …`: the component shows and holds the new value. */
  setValue(name:string,value:unknown){
   const set={...(this.stateChanges[COMPONENT_VALUES] as Record<string,unknown>|undefined)};
   set[name]=value===undefined?'':value;
   this.stateChanges[COMPONENT_VALUES]=set;
  }
  async ui(name:string,...args:unknown[]){this.effects.push({name,args});}
  async service(name:string):Promise<never>{return notHeld(name+' runs on the server');}
 }

 /** The records a set got last: the newest two, and the two added last (an older sale paid now). */
 const lastOf=(key:string):string[]=>{
  const rows=sets.get(key)?.rows??[];
  const newest=[...rows].sort((a,b)=>String(b.CreatedAt??'').localeCompare(String(a.CreatedAt??''))).slice(0,2);
  return [...new Set([...newest,...rows.slice(-2)].map(row=>savedId(String(row.Id))))].filter(id=>isRecordId(id)&&!isOptimisticId(id));
 };
 if(host.readRows)ahead=createReadAhead({name:host.page??'',read:host.readRows,
  busy:()=>waitingTaps.length>0||Boolean(setsLoading),
  saving:()=>waitingTaps.length>0,
  setOf:id=>{
   const found=code.recordSets.filter(set=>lastOf(set.key).includes(id));
   return found.sort((a,b)=>sets.get(a.key)!.rows.length-sets.get(b.key)!.rows.length)[0]?.key;
  },
  recordsOf:key=>lastOf(key),
  pointedAt:(object,lookup)=>[...new Set(code.recordSets.filter(set=>set.object===object)
   .flatMap(set=>(sets.get(set.key)?.rows??[]).map(row=>savedId(String(row[lookup]??'')))))].filter(isRecordId),
  async attempt(key){
   const action=code.actions[key];
   if(!action)return null;
   try{await action.run(new Scope('tap',{record:{},recordId:''},{},'ffffffff'));}
   catch(error){
    if(error instanceof NotHeld&&!(error instanceof StillArriving)&&error.object&&Array.isArray(error.criteria))
     return {object:error.object,criteria:error.criteria as Criteria,ids:error.ids,via:error.via};
   }
   return null;
  }});
 const display=new Scope('display');
 openSets.add(sets);
 sets.borrow(set=>toPairs(set.criteria(display)),object=>host.fieldsOf?.(object));
 const formulaCache=new Map<string,(row:Row,rows?:readonly Row[])=>unknown>();
 /** A component's formulas, worked out once: the page file never changes while the page is open. */
 const formulaKeys=new Map<string,string[]>();
 for(const key of Object.keys(code.formulas)){
  const id=key.slice(0,key.indexOf(':'));
  const known=formulaKeys.get(id);
  if(known)known.push(key);else formulaKeys.set(id,[key]);
 }
 const formulasOf=new Map<string,Map<string,(row:Row)=>unknown>>(),propertiesOf=new Map<string,Map<string,(row:Row)=>unknown>>();
 /** Held rows after a tap's simulated writes. */
 const applyOverlay=(scope:Scope,overlay:Scope['overlay']=scope.overlay,seq=Infinity)=>{
  for(const set of code.recordSets){
   const local=overlay.get(set.object);
   const held=sets.get(set.key);
   // A set a later tap's answer already brought has this tap's save in it.
   if(!local||!held||seq<(answeredSeq.get(set.key)??0))continue;
   const criteria=toPairs(set.criteria(scope));
   const rows=new Map(held.rows.map(row=>[String(row.Id),row]));
   for(const [id,row] of local){
    if(row&&rowMatches(row,criteria))rows.set(id,row);
    else rows.delete(id);
   }
   sets.set(set.key,{...held,rows:[...rows.values()]});
  }
 };
 /** A waiting tap's predicted rows with the saved Ids of rows saved since it was predicted. */
 const savedOverlay=(scope:Scope):Scope['overlay']=>new Map([...scope.overlay].map(([object,rows])=>[object,
  new Map([...rows].map(([id,row])=>[savedId(id),row&&Object.fromEntries(Object.entries(row).map(([key,value])=>[key,mapValue(value)]))]))]));
 /** Put the predictions of taps still waiting (after `seq`) back on top of the held rows. */
 const reapplyWaiting=(seq:number)=>{
  for(const item of waitingTaps)if(item.seq>seq&&item.scope)applyOverlay(item.scope,savedOverlay(item.scope),item.seq);
 };
 /** This tap's new rows, saved: provisional Id -> saved Id (per Object, in the order made). */
 const noteSavedIds=(predicted:readonly RecordChange[],saved:readonly RecordChange[])=>{
  const creates=(list:readonly RecordChange[],object:string)=>list.filter(change=>change.objectApiName===object&&change.operation==='create')
   .map(change=>String(change.record.Id));
  for(const object of new Set(predicted.map(change=>change.objectApiName))){
   const mine=creates(predicted,object),real=creates(saved,object);
   if(mine.length!==real.length)continue;
   mine.forEach((id,index)=>rememberSavedId(id,real[index]));
  }
 };
 const post=<T>(path:string,body:unknown)=>host.request<T>(host.endpoint+path,{method:'POST',body:JSON.stringify(body)});
 // The device key goes with every request: the server maps it to this device's Till.
 const usesDevice=Object.values(code.sources).some(source=>/@ThisPage\.(?:Till|Device)\./i.test(String(source)))
  ||Object.values(code.actions).some(action=>readsValue(action.run,'till|device'));
 const usesTill=usesDevice&&(Object.values(code.sources).some(source=>/@ThisPage\.(?:Till\.|Device\.MirrorKey)/i.test(String(source)))
  ||Object.values(code.actions).some(action=>readsValue(action.run,'till')));
 if(usesTill){
  subscribeDeviceTill(changed);
  void loadDeviceTill(host.request);
 }
 const requestFor=(ev:Row,rowObject:string,shown:Record<string,string[]>=shownNow(false))=>({sessionId:host.sessionId(),state:host.state(),rowObject,
  ...(shownObjects.length?{shown}:{}),
  ...(usesDevice?{deviceKey:tillDeviceKey(),...(openerMirrorKey()?{mirrorKey:openerMirrorKey()}:{})}:{}),
  event:{recordId:ev.recordId,value:ev.value,index:ev.index,label:ev.label},
  timeZone:businessTimeZone()});

 let tapGate:Promise<void>=Promise.resolve();
 /** Reads of the held sets, in the order they were sent, and the newest read (or tap) that brought each set. */
 let setReads=0;
 const readSeqOf=new Map<string,number>();
 /** The read of a few Objects under way (readObjects), and what is asked for after it. */
 let partRead:Promise<void>|null=null,partNext:Promise<void>|null=null;
 const partNames=new Set<string>();
 /** The page has opened: its sets were read once. */
 let setsRead=false;
 const api={
  code,
  /** The page reads @ThisPage.Till: this device must be set up as a Till. */
  usesTill,
  /** The page needs THIS device's Till (@ThisPage.Till.*), not only the Till it mirrors (a customer display). */
  asksTill:Object.values(code.sources).some(source=>/@ThisPage\.Till\./i.test(String(source)))
   ||Object.values(code.actions).some(action=>readsValue(action.run,'till')),
  /** Lookups the held rows could not answer (shown by the till speed test). */
  /** Lookups the held rows could not answer: {componentName,event,reason,object,criteria}. */
  misses:[] as Array<{componentName:string;event:string;reason:string;object?:string;criteria?:unknown}>,
  subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};},
  version:()=>version,
  /** This component's own version: changes only when something it reads changed. */
  // Both counts only grow, so their sum changes whenever either does (negative: never equal to version).
  versionFor:(componentId:string)=>{
   // No formula of its own (a frame, a plain button): rows that change are nothing to it.
   if(!reads.has(componentId)&&formulaKeys.get(componentId)?.length)return version;
   checked(componentId);
   return -(1+everything+(componentChanges.get(componentId)??0));
  },
  /** A compiled display formula for this component property, or null. */
  formula(key:string):((row:Row,rows?:readonly Row[])=>unknown)|null{
   const run=code.formulas[key];
   if(!run)return null;
   let bound=formulaCache.get(key);
   // `rows`: a list's own rows, for a formula that sums them (SUM(@CartLine.Price)).
   if(!bound){bound=(row:Row,rows?:readonly Row[])=>run(row??{},display,rows);formulaCache.set(key,bound);}
   return bound;
  },
  /** A formula text that is not in the page file (given at run time): converted by the same
   * converter and run with this page's `$` (totals over rows not held come from the server). */
  compile(text:unknown,rowObject='',componentId=''):((row:Row)=>unknown)|null{
   if(!looksLikeFormula(text))return null;
   const run=formulaFunction(text,rowObject);
   const bound=(row:Row,rows?:readonly Row[])=>run(row??{},display,rows);
   return componentId?tracked(componentId,bound):bound;
  },
  /** A parsed formula part (a value inside a COLLECTION data source), same converter. */
  compileNode(node:Expression,rowObject='',componentId=''):(row:Row)=>unknown{
   const run=nodeFunction(node,rowObject);
   const bound=(row:Row)=>run(row??{},display);
   return componentId?tracked(componentId,bound):bound;
  },
  /** Component property -> formula function, keyed by the formula text (what the component holds). */
  formulasFor(componentId:string):Map<string,(row:Row)=>unknown>{
   let map=formulasOf.get(componentId);
   if(map)return map;
   map=new Map<string,(row:Row)=>unknown>();
   for(const key of formulaKeys.get(componentId)??[]){
    const run=tracked(componentId,this.formula(key)!);
    map.set(code.sources[key],run);
    const shape=formulaShape(code.sources[key]);
    if(shape)map.set('shape:'+shape,run);
   }
   formulasOf.set(componentId,map);
   return map;
  },
  /** Component property -> formula function (to match the text after page state was filled in). */
  formulasByProperty(componentId:string):Map<string,(row:Row)=>unknown>{
   let map=propertiesOf.get(componentId);
   if(map)return map;
   map=new Map<string,(row:Row)=>unknown>();
   for(const key of formulaKeys.get(componentId)??[])
    map.set(key.slice(componentId.length+1),tracked(componentId,this.formula(key)!));
   propertiesOf.set(componentId,map);
   return map;
  },
  /** Rows of a list that an open screen of this session already holds in full (else null). */
  heldRows:(object:string,pairs:Criteria,uses:(field:string)=>boolean)=>sets.heldRows(object,pairs,uses),
  /** What this page's lists show, for a popup over it. */
  listRows(listed:(object:string)=>readonly Row[]){sets.listed=listed;},
  /** Time went on: what these components say of it (a clock, NOW()) is drawn again. */
  tick(componentIds:readonly string[]){
   version++;
   for(const id of componentIds)componentChanges.set(id,(componentChanges.get(id)??0)+1);
   listeners.forEach(listener=>listener());
  },
  /** The page is closed. */
  stop(){ahead?.stop();openSets.delete(sets);},
  hasAction:(key:string)=>Object.prototype.hasOwnProperty.call(code.actions,key),
  /** Load every record set for the current state (one request). */
  loadSets(rowObject='',options?:{shownOnly?:boolean;shown?:Record<string,string[]>}):Promise<void>{
   if(!code.recordSets.length)return Promise.resolve();
   if(options?.shownOnly)return readSets(rowObject,options);
   // A page opening asks several times (its start action sets values, the till becomes known, ...):
   // one read at a time, and everything asked meanwhile is ONE more read, made after it so it has
   // what was saved or set in between. A new page session does not wait for the old one's rows.
   const session=host.sessionId();
   // Asked for again later (the connection was away, something was saved): what was read ahead is as old.
   if(setsRead)forgetAhead();else ahead?.look(0);
   if(fullRead?.session===session){
    if(nextRead?.session===session)return nextRead.done;
    const queued={session,done:fullRead.done.catch(()=>undefined).then(()=>{
     if(nextRead===queued)nextRead=null;
     return api.loadSets(rowObject);
    })};
    nextRead=queued;
    return queued.done;
   }
   const read={session,done:readSets(rowObject)};
   fullRead=read;
   const over=()=>{if(fullRead===read)fullRead=null;if(!nextRead)setsRead=true;};
   read.done.then(over,over);
   return read.done;
  },
  /** Objects whose shown rows the held sets follow (the page reloads them when those rows change). */
  shownObjects,
  /** The shown rows changed (another category, a search): read their held rows again, once. */
  shownChanged(){
   if(!shownObjects.length||shownReload)return;
   shownReload=setTimeout(()=>{
    shownReload=undefined;
    const now=shownNow();
    // Only the sets of rows that are new on screen: a cart line added does not read the grid's products again.
    const shown:Record<string,string[]>={};
    for(const set of code.recordSets){
     const parent=set.parent?.key;
     if(!parent?.startsWith(SHOWN_ROWS))continue;
     const rows=parent.slice(SHOWN_ROWS.length),ids=now[rows]??[],had=shownCoverage.get(set.key);
     if(!had||!ids.every(id=>had.has(id)))shown[rows]=ids;
    }
    if(Object.keys(shown).length)void api.loadSets('',{shownOnly:true,shown}).catch(reportedAs('Record sets did not load'));
   },120);
  },
  setsFor:(key:string)=>sets.get(key),
  /** Re-read the server totals on screen without blanking them (live customer display). */
  refreshTotals:()=>refreshTotals(),
  /** Someone saved records of these Objects (a live change): re-read the totals and
   * record sets over them, keeping what is on screen until the new values arrive. */
  async liveChanged(objects:readonly string[],withoutRows:readonly string[]=objects){
   const names=new Set(objects.map(name=>name.toLowerCase()));
   // The others came with their rows (applyLiveRows).
   if(withoutRows.length)forgetAhead(withoutRows);
   // Held rows were patched from the change itself (applyLiveRows); only changes that
   // came without rows (bulk saves) read the held sets again.
   const reread=new Set(withoutRows.map(name=>name.toLowerCase()));
   await Promise.all([
    refreshTotals(names),
    code.recordSets.some(set=>reread.has(String(set.object).toLowerCase()))?readObjects(withoutRows):Promise.resolve()
   ]);
  },
  /** Saved rows pushed live: update the held rows in place (totals over them redraw at once). */
  /** This screen was opened for a row that has its saved Id now: the rows it holds say so too,
   * until its own read brings them (a total over them never goes through 0). */
  rowSavedAs(from:string,to:string){
   const own=(row:Row)=>Object.values(row).includes(from)?Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value===from?to:value])):row;
   for(const [key,held] of [...sets])if(held.rows.some(row=>own(row)!==row))sets.set(key,{...held,rows:held.rows.map(own)});
   forgetAhead();changed();
  },
  applyLiveRows(object:string,rows:ReadonlyArray<Row>,gone:readonly string[]=[]){
   const name=object.toLowerCase();
   savedAhead(object,[...rows.map(row=>[String(row.Id??''),row] as const),...gone.map(id=>[id,null] as const)]);
   const removed=new Set(gone);
   let any=false;
   const scope=new Scope('display');
   for(const set of code.recordSets){
    if(String(set.object).toLowerCase()!==name)continue;
    const held=sets.get(set.key);
    if(!held)continue;
    let criteria:Criteria;
    try{criteria=toPairs(set.criteria(scope));}catch(error){reportPageError('Record set criteria failed: '+set.key,error);continue;}
    const parentIds=set.parent?.key.startsWith(SHOWN_ROWS)?shownCoverage.get(set.key)
     :set.parent?new Set((sets.get(set.parent.key)?.rows??[]).map(row=>String(row.Id??''))):null;
    const belongs=(row:Row)=>rowMatches(row,criteria)&&(!set.parent||Boolean(parentIds?.has(String(row[set.parent.field]??''))));
    const byId=new Map(held.rows.map(row=>[String(row.Id??''),row]));
    for(const id of removed)if(byId.delete(id))any=true;
    for(const row of rows){
     const id=String(row.Id??'');
     if(belongs(row)){byId.set(id,{...byId.get(id),...row});any=true;}
     else if(byId.delete(id))any=true;
    }
    sets.set(set.key,{...held,rows:[...byId.values()]});
   }
   if(any)changed([object]);
  },
  /** The page reads @ThisPage.Device.MirrorKey: it shows another screen's sale. */
  readsMirror:Object.values(code.sources).some(source=>/@ThisPage\.Device\.MirrorKey/i.test(String(source))),
  /**
   * Run an action. `show` receives the predicted (then the saved) record changes
   * and state; `effects` runs the UI steps after the save. Throws on failure
   * after undoing the predicted change.
   */
  async run(key:string,ev:Row,rowObject:string,io:TapIo):Promise<void>{
   const action=code.actions[key];
   if(!action)throw Error('Unknown page action '+key);
   // Offline permission: asked before the first step, so nothing is half done.
   assertOnlineFor([...action.reads,...action.writes,...action.fields??[]]);
   // Taps run in order: each starts once the previous tap's change is on screen
   // (never after its save), so 1-2-3-3 typed fast reads 123 and gives 1233.
   let release!:()=>void;
   const previous=tapGate;
   const mine=new Promise<void>(resolve=>{release=resolve;});
   tapGate=previous.then(()=>mine);
   await previous;
   try{
    return await runTap(action,key,ev,rowObject,io,release);
   }finally{release();ahead?.look();}
  },
 };
 /** Read the sets over these Objects only (saved by a popup, a Flow, another screen). One read at
  * a time: what is asked meanwhile is one more read after it. */
 function readObjects(objects:readonly string[]):Promise<void>{
  // A full read is under way: one more after it has everything.
  if(fullRead?.session===host.sessionId())return api.loadSets();
  forgetAhead(objects);
  objects.forEach(object=>partNames.add(object));
  if(partNext)return partNext;
  const run=()=>{
   partNext=null;
   const names=[...partNames];partNames.clear();
   const reading=readSets('',{objects:names});
   const over=()=>{if(partRead===reading)partRead=null;};
   partRead=reading;
   reading.then(over,over);
   return reading;
  };
  if(!partRead)return run();
  return partNext=partRead.catch(()=>undefined).then(run);
 }
 /** Read the held rows (one request) and draw them when they changed. */
 async function readSets(rowObject:string,options?:{shownOnly?:boolean;shown?:Record<string,string[]>;objects?:readonly string[]}):Promise<void>{
  const readSeq=++setReads;
  const localKey=host.local?.key()??null;
  // Page open: the held rows from last time show at once (taps and totals work at once too).
  if(localKey&&!sets.size)void host.local!.read<{sets:Record<string,{rows:Row[];complete:boolean}>;coverage:Record<string,string[]>}>(localKey)
   .then(saved=>{
    if(!saved||sets.size)return;
    for(const [key,value] of Object.entries(saved.sets??{}))if(byKey.has(key))sets.set(key,value);
    for(const [key,ids] of Object.entries(saved.coverage??{}))shownCoverage.set(key,new Set(ids));
    changed();
   }).catch(()=>undefined);
  const request=requestFor({},rowObject,options?.shown??shownNow());
  // Page open in one request: the totals asked so far go with the record sets.
  const bundled=[...asked.entries()].slice(0,500);
  for(const [key] of bundled)asked.delete(key);
  const sending=post<{ok:boolean;sets:ServerResult['sets'];values?:unknown[]}>('/page-code/sets',{...host.build,request,
   ...(options?.shownOnly?{shownOnly:true}:{}),...(options?.objects?{objects:options.objects}:{}),...(bundled.length?{aggregates:bundled.map(([,item])=>item)}:{})});
  setsLoading=sending;
  let answer:{ok:boolean;sets:ServerResult['sets'];values?:unknown[]};
  try{answer=await sending;}
  catch(error){for(const [key,item] of bundled)asked.set(key,item);throw error;}
  finally{if(setsLoading===sending)setsLoading=null;}
  bundled.forEach(([key,item],index)=>aggregates.set(key,totalValue(item.kind,item.object,answer.values?.[index])));
  if(bundled.length)changed(bundled.map(([,item])=>item.object));
  // The page moved to another session (a new sale) meanwhile: its own read brings its rows.
  if(!options?.shownOnly&&host.sessionId()!==request.sessionId)return;
  // An older read answered after a newer one: its rows are not newer than what is held.
  for(const key of Object.keys(answer.sets??{}))if((readSeqOf.get(key)??0)>readSeq)delete answer.sets[key];else readSeqOf.set(key,readSeq);
  // The rows this screen already shows (shared by the screen that opened it, or kept from
  // last time) and the server's are the same: nothing to redraw.
  const same=Object.entries(answer.sets??{}).every(([key,value])=>{
   const held=sets.get(key);
   return Boolean(held)&&held!.complete===value?.complete&&JSON.stringify(held!.rows)===JSON.stringify(value?.rows);
  });
  for(const [key,value] of Object.entries(answer.sets??{})){
   sets.set(key,value);
   const parent=byKey.get(key)?.parent?.key;
   if(parent?.startsWith(SHOWN_ROWS))shownCoverage.set(key,new Set(request.shown?.[parent.slice(SHOWN_ROWS.length)]??[]));
  }
  if(!Object.keys(answer.sets??{}).length)changed();
  else if(!same)changed(Object.keys(answer.sets??{}).map(key=>byKey.get(key)?.object??'').filter(Boolean));
  if(localKey)host.local!.write(localKey,{sets:Object.fromEntries(sets),
   coverage:Object.fromEntries([...shownCoverage].map(([key,ids])=>[key,[...ids]]))});
 }
 /** Which tap set each value last: an answer that comes late leaves those alone. */
 const late=createLateState();
 async function runTap(action:PageCode['actions'][string],key:string,ev:Row,rowObject:string,io:TapIo,release:()=>void):Promise<void>{
  {
   const batch=((++batches)%0x10000000).toString(16).padStart(8,'0');
   const record=(ev.record&&typeof ev.record==='object'?ev.record:ev) as Row;
   const event={...ev,record,recordId:ev.recordId??record.Id};
   let tap=new Scope('tap',event,record,batch);
   const timing=startTap(host.page??'',key),order=late.begin();
   let predicted=false;
   const before=new Map(sets),savedBefore=savedTaps;
   // Nothing in it for the server to save or read (IF(company setting, SCREEN(a), SCREEN(b))): it runs here only.
   const hereOnly=!action.server&&!action.data&&!action.reads.length;
   for(let waited=false;;waited=true){
    try{
     await action.run(tap);
     predicted=true;
    }catch(error){
     if(!(error instanceof NotHeld))throw error;
     if(hereOnly&&!waited&&error instanceof StillArriving){
      await Promise.all([host.company?.(),usesTill?loadDeviceTill(host.request):undefined]);
      tap=new Scope('tap',event,record,batch);
      continue;
     }
     if(!(error instanceof StillArriving))ahead?.missed(key,Boolean(record.Id)||Boolean(event.recordId));
     note(key,error.object?'unheld:'+error.object:'unheld',error.object||undefined,error.criteria);
    }
    break;
   }
   // Screen-only action (SCREEN, LOCKSCREEN): nothing to save. One that reads rows
   // this screen does not hold (COUNTIFS on another Object, say) runs on the server instead.
   // A saving action whose prediction ran in full and saved nothing (its IF took a branch with
   // no save) is screen-only for this tap too: it switches at once instead of waiting for the server.
   const nothingSaved=Boolean(action.data)&&predicted&&!tap.unsure&&!tap.changes.length;
   // An action that writes a value the server keeps (a hidden field, PAGEVALUE) is always
   // sent: the change still shows at once, and the server's copy is never behind the screen's.
   if(!action.server&&(!action.data||nothingSaved)&&(predicted||!action.reads.length)){
    if(!predicted)throw Error('This action needs the server');
    late.shown(order,tap.stateChanges);
    io.show({changes:[],state:{...tap.stateChanges}});
    timing.shown(true);
    release();
    await io.effects(tap.effects);
    return;
   }
   // A popup (SCREEN) the prediction opens is opened at once, not after the save;
   // other UI steps (PRINT, ...) still wait for the saved rows.
   // Not a popup for a row this tap creates: its Id is only provisional until the save,
   // so that popup opens after the save, with the saved Id (else it shows an empty record).
   // A tap that ends by closing its popup (Clear sale) closes it at once too; the save goes on behind.
   const closes=predicted&&!tap.unsure&&closesAtOnce(tap.effects);
   const early=!predicted?[]:closes?closeFirst(untilClosed(tap.effects)):earlyScreens(tap.effects,tap.changes);
   // The prediction goes with the save: the server shows it at once on this login's other
   // screens (a customer display), then replaces it with the saved rows.
   noteOwnBatch(batch);
   const seq=++tapSeq;
   waitingTaps.push({seq,scope:predicted?tap:null});
   const answered=()=>{const index=waitingTaps.findIndex(item=>item.seq===seq);if(index>=0)waitingTaps.splice(index,1);};
   // Later than every read sent so far, earlier than the next one.
   const sentAfter=setReads+0.5;
   // Without the live stream this page only learns of other screens' saves from its own answers.
   const all=host.live&&!host.live()?{allSets:true}:{};
   const saving=post<ServerResult>('/page-code/execute',{...host.build,key,...all,request:requestFor(event,rowObject),
    live:predicted&&tap.changes.length?{batch,changes:tap.changes}:{batch}});
   let saved:()=>void=()=>undefined;
   if(early.length){
    const behind=new Promise<void>(resolve=>{saved=resolve;});
    savesBehind.add(behind);void behind.then(()=>savesBehind.delete(behind));
   }
   let drawPrediction=()=>{};
   if(predicted){
    late.shown(order,tap.stateChanges);
    // Only what reads the rows this tap changes draws again (a tap used to redraw the whole page).
    applyOverlay(tap);
    for(const [object,rows] of tap.overlay)savedAhead(object,rows);
    drawPrediction=()=>{
     drawPrediction=()=>{};
     if(tap.overlay.size)changed(tap.overlay.keys());
     io.show({changes:tap.changes,state:{...tap.stateChanges},optimistic:batch});
    };
    // The popup first, the page under it right after: the popup is what the tap asked for.
    // A popup that closes goes first too, then the page under it is drawn.
    if(closes||early.length&&early.every(effect=>effect.args.some(arg=>String(arg).trim().toLowerCase()==='popup'))){
     void io.effects(early).catch(reportedAs('Popup did not open'));
     afterDrawing(()=>drawPrediction());
    }else{
     drawPrediction();
     if(early.length)void io.effects(early).catch(reportedAs('Screen did not open'));
    }
    timing.shown(true);
   }
   release();
   let result:ServerResult;
   try{
    result=await saving;
    // Device steps: run each in the browser when asked, then send the action again
    // with the answers. Nothing is saved until the whole action can run.
    const device:Record<string,unknown>={};
    for(let round=0;result.needs&&round<5;round++){
     if(!io.device)throw Error(result.needs.name+' is not available here');
     device[result.needs.key]=await io.device(result.needs);
     result=await post<ServerResult>('/page-code/execute',{...host.build,key,...all,request:{...requestFor(event,rowObject),device},live:{batch}});
    }
    if(result.needs)throw Error('Too many device steps in one action');
   }
   catch(error){result={ok:false,error:error instanceof Error?error.message:'The save failed',changes:[],state:{},effects:[],sets:{}};}
   drawPrediction();
   answered();
   saved();
   if(!result.ok){
    // Undo the screen change: the held rows and lists go back to what SQL has
    // (taps made after this one keep their predictions until their own answers).
    if(predicted){
     sets.clear();for(const [k,v] of before)sets.set(k,v);reapplyWaiting(seq);forgetAhead();changed();
     // `before` is from when this tap was made: what other taps saved since is read again.
     if(savedTaps!==savedBefore)void api.loadSets().catch(reportedAs('Record sets did not load'));
    }
    io.show({changes:[],state:{},failed:true,replaces:predicted?batch:undefined});
    // Its popup is closed already: what went wrong is said over the page.
    if(closes)await io.effects([{name:'INFO',args:[result.error||'The save failed; nothing was saved','','','OK']}]).catch(()=>undefined);
    else if(early.length)await io.effects([{name:'CLOSESCREEN',args:[]}]).catch(()=>undefined);
    throw Error(result.error||'The save failed; nothing was saved');
   }
   // The server took the other branch (it read what this page does not hold): close what the
   // prediction opened and record why, then let the server's own steps run below.
   // Only a POPUP the prediction opened is closed (CLOSESCREEN closes the top popup): a layer
   // or page switch is never undone with it, which would close the wrong screen.
   if(predicted&&early.length){
    const dropped=early.filter(effect=>!result.effects.some(item=>sameEffect(item,nowSaved(effect))));
    if(dropped.length){
     note(key,'server-differs');
     const popups=dropped.filter(effect=>effect.args.some(arg=>String(arg).trim().toLowerCase()==='popup'));
     if(popups.length)await io.effects(popups.map(()=>({name:'CLOSESCREEN',args:[]}))).catch(()=>undefined);
    }
   }
   savedTaps++;
   if(predicted)noteSavedIds(tap.changes,result.changes);
   // An older answer arriving after a newer one never replaces the newer saved rows.
   const redraw=new Set(result.changes.map(change=>change.objectApiName));
   for(const [object,rows] of tap.overlay)savedAhead(object,rows);
   for(const change of result.changes)savedAhead(change.objectApiName,[[String(change.record.Id??''),change.operation==='delete'?null:change.record]]);
   for(const [setKey,value] of Object.entries(result.sets))if(seq>(answeredSeq.get(setKey)??0)){
    answeredSeq.set(setKey,seq);
    readSeqOf.set(setKey,Math.max(sentAfter,readSeqOf.get(setKey)??0));
    const held=sets.get(setKey),object=byKey.get(setKey)?.object;
    if(object&&!(held&&held.complete===value.complete&&JSON.stringify(held.rows)===JSON.stringify(value.rows)))redraw.add(object);
    sets.set(setKey,value);
   }
   reapplyWaiting(seq);
   // The prediction changed rows the server did not (it took another branch): what the page holds
   // of them is a guess nobody saved, so those sets are read again.
   const guessed=predicted?[...tap.overlay.keys()].filter(object=>code.recordSets.some(set=>set.object===object
    &&sets.has(set.key)&&!lookupSets.has(set.key)&&!(set.key in result.sets))):[];
   if(guessed.length)void readObjects(guessed).catch(reportedAs('Record sets did not load'));
   // Records the shown rows point at are not in the answer: the saved rows go into them here.
   for(const change of result.changes)if(lookupObjects.has(change.objectApiName))
    api.applyLiveRows(change.objectApiName,change.operation==='delete'?[]:[change.record],change.operation==='delete'?[String(change.record.Id??'')]:[]);
   forgetAggregates(result.changes.map(change=>change.objectApiName));
   for(const object of predicted?tap.overlay.keys():[])redraw.add(object);
   if(redraw.size)changed(redraw);
   io.show({changes:result.changes,state:late.answered(order,result.state,predicted?tap.stateChanges:undefined),replaces:predicted?batch:undefined});
   timing.shown(false);timing.saved();
   // Skip the popups already opened from the prediction (same screen, same arguments).
   const opened=[...early];
   await io.effects(result.effects.filter(effect=>{
    const index=opened.findIndex(item=>sameEffect(nowSaved(item),effect));
    if(index<0)return true;
    opened.splice(index,1);return false;
   }));
  }
 };
 /** Once what was just asked for is on screen (at once where nothing is drawn: tests). */
const afterDrawing=(run:()=>void)=>{
  if(typeof requestAnimationFrame!=='function'){run();return;}
  let over=false;
  const once=()=>{if(!over){over=true;run();}};
  requestAnimationFrame(()=>setTimeout(once,0));
  setTimeout(once,400); // a window nobody sees draws no frames
 };
 /** One missed lookup: which component and event, and the first read the held rows could not
 * answer (unheld:<Object>, server-differs, ...). Kept for window.__unePageCode.misses. */
function note(key:string,reason:string,object?:string,criteria?:unknown){
 const at=key.lastIndexOf(':');
 api.misses.push({componentName:at>0?key.slice(0,at):key,event:at>0?key.slice(at+1):'',reason,
  ...(object?{object}:{}),...(criteria===undefined?{}:{criteria})});
 if(api.misses.length>20)api.misses.shift();
}
// Debug handle for the speed test script (window.__unePageCode).
 try{(globalThis as Record<string,unknown>).__unePageCode=api;}catch{/* frozen global */}
 return api;
}
export type PageCodeRuntime=ReturnType<typeof createPageCodeRuntime>;
/** A step made before its row was saved, as the server names that row. */
const nowSaved=(effect:Effect):Effect=>({...effect,args:effect.args.map(arg=>typeof arg==='string'?savedIdOf(arg):arg)});
/** The same screen step from the prediction and from the server (2 and "2" are the same). */
export function sameEffect(a:Effect,b:Effect):boolean{
 if(a.name!==b.name||a.args.length!==b.args.length)return false;
 return a.args.every((arg,index)=>String(arg??'').trim().toLowerCase()===String(b.args[index]??'').trim().toLowerCase());
}
/** The steps up to the one that closes this popup. What comes after it (PRINT, a message) waits for the save. */
const untilClosed=(effects:readonly Effect[]):Effect[]=>effects.slice(0,effects.findIndex(closesPopup)+1);
/** Turning a tab of another page (a customer display) is a trip to the server: the popup closes before it. */
export const closeFirst=(effects:readonly Effect[]):Effect[]=>{
 const display=(effect:Effect)=>effect.name==='SCREEN'&&Boolean(effect.args[3])&&String(effect.args[1]??'').trim().toLowerCase()!=='current';
 return effects.every(effect=>display(effect)||closesPopup(effect))
  ?[...effects.filter(closesPopup),...effects.filter(effect=>!closesPopup(effect))]:[...effects];
};
const closesPopup=(effect:Effect):boolean=>effect.name==='CLOSESCREEN'&&String(effect.args[0]??'').trim().toLowerCase()!=='second';
/** Steps that close this popup, with nothing before it but turning a tab; after it only what waits for the save anyway. */
export function closesAtOnce(effects:readonly Effect[]):boolean{
 return effects.filter(closesPopup).length===1
  &&untilClosed(effects).every(effect=>effect.name==='CLOSESCREEN'||effect.name==='SCREEN'
   &&!effect.args.some(arg=>/^(?:popup|fullscreen|forced|second)$/i.test(String(arg).trim())))
  &&effects.slice(untilClosed(effects).length).every(effect=>effect.name==='CLOSESCREEN'||effect.name==='PRINT'||effect.name==='INFO'
   ||effect.name==='SCREEN'&&!effect.args.some(arg=>/^(?:popup|fullscreen|forced|second)$/i.test(String(arg).trim())));
}
/** Popups a prediction may open at once: SCREEN steps that name no row this tap creates. */
export function earlyScreens(effects:readonly Effect[],changes:readonly RecordChange[]):Effect[]{
 const made=changes.filter(change=>change.operation==='create').map(change=>String(change.record.Id??'')).filter(Boolean);
 return effects.filter(effect=>effect.name==='SCREEN'&&!made.some(id=>JSON.stringify(effect.args).includes(id)));
}

