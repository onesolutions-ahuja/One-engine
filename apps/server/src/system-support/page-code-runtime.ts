import {permissionCheck} from '../system-files/rbac-engine.js';
/**
 * Server side of the page code: runs a page's generated action function on SQL
 * in ONE transaction, and loads the page's record sets.
 *
 * The function comes from the server's own build of the saved page (never
 * from the browser). Every read and write goes through the Record Engine, so
 * tenant isolation, object/field permissions, sharing, validation and triggers
 * apply exactly as for any other save. If any step fails, nothing is saved.
 */
import {auditContext} from './audit-context.js';
import {mayUseTill} from './till-login-service.js';
import type {GuestAccessService} from './guest-access-service.js';
import {SHOWN_ROWS,compileActionNode,isShownLookup,parseFormula} from '../page-compiler/code/generateCode.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RecordEngine} from '../system-files/record-engine.js';
import {recordWriteListeners} from './record-write-listeners.js';
import type {RecordFilter} from '../object-engine/QueryBuilder.js';
import {hasExcelWildcardCriteria} from '../expression-engine/FormulaWildcard.js';
import {aggregateRows,fieldValue,rowMatches,toPairs} from '../page-compiler/code/formulaLibrary.js';
import {readComponentState} from '../expression-engine/FormulaComponentState.js';
import {COMPONENT_VALUES} from '../expression-engine/PageReferences.js';
import {COMPONENT_PROPERTIES,readComponentProperty,uiProperty,uiPropertyValue,withComponentProperties} from '../expression-engine/FormulaComponentState.js';
import {isConnected,type ConnectionSnapshot} from '../expression-engine/FormulaConnections.js';
import type {ServerPageCode} from '../page-compiler/code/serverPageCode.js';
import {trustedFormulaSession,type TrustedFormulaSession} from './formula-data-action-runtime.js';
import {permissionNames} from './tenant-formula-values.js';
import {loadConnectionSnapshot} from './tenant-connections.js';
import {withRecordReadScope} from './record-read-scope.js';
import {dependentObjects,objectLinks,touchedObjects,type ObjectLinks} from './touched-objects.js';
import {setupObject} from './setup-records.js';
import {legacyExpression} from './legacy-isolate.js';
import {randomUUID} from 'node:crypto';
import {canHold,heldName,heldWrites,loadHeldValues,saveHeldValues,type HeldValues} from './page-session-values.js';
import {ScheduledActionService} from './scheduled-action-service.js';
import {sendActionCommunication,type CommunicationChannel} from './action-formula-communication-service.js';
import {FlowRecordQuery} from '../system-files/flow-record-query.js';
import {parseRecordCursor} from '../system-files/record-query.js';
import {runActionCallout} from './action-formula-callout-service.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {NamedCredentialService} from './named-credential-service.js';

type Actor={tenant_id:string;user_id:string};
type Row=Record<string,unknown>;
type Records=Pick<RecordEngine,'list'|'get'|'create'|'update'|'remove'>&Partial<Pick<RecordEngine,'createMany'|'updateMany'|'removeMany'|'primeAccess'>>;
type Sql=Pick<SqlPersistence,'transaction'|'query'>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** Largest record set (or FOREACH) the page code reads in one go. */
export const RECORD_SET_LIMIT=500;

export type PageCodeRequest={
 sessionId:string;state:Record<string,unknown>;
 event:{recordId?:string;value?:unknown;index?:unknown;label?:unknown};
 /** Object of the clicked row (the component's Object). */
 rowObject:string;
 timeZone?:string;
 /** Answers of device steps (LOCATION, CREATEPDF) the browser ran when asked. */
 device?:Record<string,unknown>;
 /** This device's key (made on the device; the server maps it to a Till). */
 deviceKey?:string;
 /** A customer display opened from a till: the key of the till it shows. */
 mirrorKey?:string;
 /** Ids of the rows the page shows, per Object (record sets held for shown rows). */
 shown?:Record<string,string[]>;
 /** Seen by the server itself, never sent by the browser: for audit. */
 deviceIp?:string;deviceAgent?:string;
 /** Seen by the server: this site's address (GUESTLINK links). */
 serverOrigin?:string;
};
/** The action needs a device step from the browser; nothing was saved. */
export class DeviceStepNeeded extends Error{
 readonly passThrough=true;
 constructor(readonly step:{name:string;args:unknown[];key:string}){super(step.name+' needs the device');}
}
export const deviceStepKey=(name:string,args:readonly unknown[])=>name+':'+JSON.stringify(args);
/**
 * A step that must not run inside the action's transaction: a connector CALLOUT (external
 * HTTP) or a REPEAT pause. The transaction is rolled back (nothing saved, the page lock is
 * let go), the step runs OUTSIDE it, then the action runs again from the start with that
 * answer: prepare -> call -> commit, as a person writes it. No DB connection or page lock
 * is held while a connector answers or REPEAT waits.
 */
export class OutsideStepNeeded extends Error{
 /** IFERROR never hides it (the action pauses, it did not fail). */
 readonly passThrough=true;
 constructor(readonly key:string,readonly run:()=>Promise<unknown>){super(key.split('#')[0]+' runs outside the save');}
}
/** Answers of outside steps for one tap, kept across the runs of that tap. */
type OutsideAnswers={answers:Map<string,unknown>;slept:number};
/** Most outside steps in one tap (callouts plus REPEAT pauses). */
const MAX_OUTSIDE_STEPS=250;
/** Device till lookups (loadTill), kept 10 s, per record engine. */
type TillLookups=Map<string,{at:number;value:Promise<{till:Row|null;mirror:string}>}>;
const tillLookupsBy=new WeakMap<object,TillLookups>();
const allTillLookups=new Set<TillLookups>();
/** Named Devices changed (any save: Setup, a page, a till set-up): every device looks its till up again. */
export function forgetTillLookups(tenantId?:string){
 for(const lookups of allTillLookups)
  for(const key of [...lookups.keys()])if(!tenantId||key.startsWith(tenantId+'|'))lookups.delete(key);
}
recordWriteListeners.add((tenantId,objectApi)=>{if(objectApi==='NamedDevice')forgetTillLookups(tenantId);});
/** Page formula total -> the database total. */
const AGGREGATE_KIND:Record<string,'COUNT'|'SUM'|'AVG'|'MIN'|'MAX'>={COUNTIFS:'COUNT',SUMIFS:'SUM',AVERAGEIFS:'AVG',MINIFS:'MIN',MAXIFS:'MAX'};
export type RecordChange={objectApiName:string;operation:'create'|'update'|'delete';record:Row};
export type PageCodeResult={
 ok:boolean;error?:string;
 /** A device step to run in the browser, then send the action again with its answer. */
 needs?:{name:string;args:unknown[];key:string};
 /** Every record the action created, updated or deleted, as saved. */
 changes:RecordChange[];
 /** Page state the action set . */
 state:Record<string,unknown>;
 /** UI steps for the browser, in order (SCREEN, PRINT, LOCKSCREEN, PAIRDISPLAY, ...). */
 effects:Array<{name:string;args:unknown[]}>;
 /** Fresh rows of every record set that reads a written Object. */
 sets:Record<string,{rows:Row[];complete:boolean}>;
};

/** Record API criteria: blank matches blank, wildcards match like Excel, others equal. */
export function criteriaFilters(criteria:ReadonlyArray<readonly [string,unknown]>):RecordFilter[]{
 return criteria.map(([field,value])=>{
  if(value===''||value===null||value===undefined)return {field,operator:'isBlank',value:''};
  if(!['string','number','boolean'].includes(typeof value))throw Error('Criteria for '+field+' must be a single value');
  if(hasExcelWildcardCriteria(value))return {field,operator:'matches',value:String(value)};
  return {field,operator:'eq',value:String(value)};
 });
}
/** Held component properties ({button1:{set:{Disabled:true},auto:{…}}}): names and scalar values only. */
const componentPropertiesState=(value:unknown):Record<string,unknown>=>{
 const out:Record<string,unknown>=Object.create(null);
 if(!value||typeof value!=='object'||Array.isArray(value))return out;
 for(const [name,entry] of Object.entries(value).slice(0,200)){
  if(!/^[a-z][a-z0-9_]{0,79}$/.test(name)||!entry||typeof entry!=='object')continue;
  const clean:Record<string,Record<string,unknown>>={};
  for(const part of ['set','auto'] as const){
   const values=(entry as Record<string,unknown>)[part];
   if(!values||typeof values!=='object')continue;
   clean[part]={};
   for(const prop of ['Caption','Disabled','Visible']){
    const item=(values as Record<string,unknown>)[prop];
    if(item===null||['string','number','boolean'].includes(typeof item))clean[part][prop]=item;
   }
  }
  out[name]=clean;
 }
 return out;
};
const scalarState=(state:unknown):Record<string,unknown>=>{
 const out:Record<string,unknown>=Object.create(null);
 if(!state||typeof state!=='object'||Array.isArray(state))return out;
 for(const [name,value] of Object.entries(state).slice(0,80)){
  if(!key.test(name))continue;
  if(value===null||['string','number','boolean'].includes(typeof value))out[name]=value;
  else if(name==='collectionSelections'&&value&&typeof value==='object')out[name]=value;
  else if(name===COMPONENT_PROPERTIES)out[name]=componentPropertiesState(value);
 }
 return out;
};

export class ServerScope{
 /** Same read between two writes of that Object = one SQL read (SUMIFS asked 3 times costs 1). */
 private readonly reads=new Map<string,Promise<unknown>>();
 private cached<T>(object:string,key:string,read:()=>Promise<T>):Promise<T>{
  const id=object+'\u0000'+key;
  const hit=this.reads.get(id) as Promise<T>|undefined;
  if(hit)return hit;
  const promise=read();
  promise.catch(()=>{if(this.reads.get(id)===promise)this.reads.delete(id);});
  this.reads.set(id,promise);
  return promise;
 }
 /** Any write may change other Objects too (roll-ups, Flows, triggers): every read is read again. */
 private forget(object:string){
  this.reads.clear();
  if(/^NamedDevice$/i.test(object))forgetTillLookups(this.actor.tenant_id);
 }
 readonly changes:RecordChange[]=[];
 readonly effects:Array<{name:string;args:unknown[]}>=[];
 readonly stateChanges:Record<string,unknown>=Object.create(null);
 readonly written=new Set<string>();
 /** Hand-written SQL ran ($.sql): it may have changed any record. */
 ranSql=false;
 row:Row={};
 private eventRecord:Row={};
 constructor(private readonly records:Records,private readonly actor:Actor,readonly request:PageCodeRequest,
  private readonly identity:TrustedFormulaSession|null,private readonly connections:ConnectionSnapshot|null,
  private readonly verify:((pin:unknown,userId?:unknown)=>Promise<boolean>)|null,
  private readonly services:{db?:SqlPersistence;rbac?:RbacEngine;namedCredentials?:NamedCredentialService;
   guests?:Pick<GuestAccessService,'link'>;pdf?:(template:unknown,recordId:unknown)=>Promise<unknown>;
   pinStatus?:(actor:Actor,person:unknown,what?:unknown)=>Promise<string|number|boolean>;
   changePin?:(actor:Actor,old:unknown,pin:unknown,what?:unknown)=>Promise<string|number>}={}){}
 /** AS(x) results an earlier part of the action made (the steps after a WAIT start with them). */
 carriedValues:Record<string,unknown>={};
 /** Values the server keeps for this page (page-session-values.ts): read instead of the device's. */
 held:{values:HeldValues;typed:ReadonlySet<string>;owned:ReadonlySet<string>}|null=null;
 carried(){return {...this.carriedValues};}
 /** Callout answers and REPEAT waits of this tap (shared by its runs). */
 outside:OutsideAnswers={answers:new Map(),slept:0};
 /** Outside steps reached in this run, in order (the n-th CALLOUT/pause has the same key each run). */
 private outsideSeen=0;
 /** The signed-in company, for hand-written SQL ($.sql): `WHERE tenant_id = $1` with $.tenantId. */
 get tenantId():string{return this.actor.tenant_id;}
 get userId():string{return this.actor.user_id;}
 /**
  * Plain SQL in a page's code (written by the people who run the server), inside this
  * action's ONE transaction: `await $.sql('SELECT … WHERE tenant_id = $1', [$.tenantId])`.
  * Rows come back as objects. Queued record saves are written first, so the SQL sees them.
  * It is plain SQL: it does not check the user's record access and does not announce live
  * changes (use the record API for those).
  */
 async sql(text:unknown,params:unknown=[]):Promise<Row[]>{
  if(typeof text!=='string'||!text.trim())throw Error('$.sql needs the SQL text');
  if(!Array.isArray(params))throw Error('$.sql parameters must be a list');
  const db=this.services.db;
  if(!db)throw Error('$.sql is not available here');
  await this.flush();
  this.ranSql=true;
  for(const object of [...this.reads.keys()].map(id=>id.split('\u0000')[0]))this.forget(object);
  const result=await db.query(text,params);
  return result.rows as Row[];
 }
 /** Messages are sent after the transaction commits (never for a rolled-back save). */
 readonly messages:Array<{channel:CommunicationChannel;credential:string;values:unknown[]}>=[];
 get sessionId(){return this.request.sessionId;}
 /** The clicked row is re-read from SQL: prices and ids never come from the browser. */
 async loadEventRecord(){
  const id=this.request.event.recordId;
  if(typeof id==='string'&&uuid.test(id)&&key.test(this.request.rowObject)){
   // A grouped list (ticket board grouped by Order) sends the group's Id, a record of
   // another Object: then there is no clicked row, and @event.recordId is still that Id.
   let row:Row;
   try{row=await this.records.get(this.actor.tenant_id,this.actor.user_id,this.request.rowObject,id) as Row;}
   catch(error){if(error instanceof Error&&error.message==='Record not found')return;throw error;}
   this.row=row;this.eventRecord=row;
   // GETRECORD(X, Id, @recordId) in the action is this same row: no second read.
   this.reads.set(this.request.rowObject+'\u0000id:'+id,Promise.resolve(row));
  }
 }
 /** @Row.Lookup.Field values of the tapped row, by permission-checked reads (one per hop). */
 async loadRowMentions(paths:readonly string[],db:Pick<Sql,'query'>){
  const row=this.row as Row|null|undefined;
  if(!paths.length||!row||typeof row!=='object')return;
  const values:Record<string,unknown>={...((row as {__mentionValues?:Record<string,unknown>}).__mentionValues??{})};
  const target=new Map<string,string>();
  const related=async(object:string,field:string)=>{
   const id=object+'.'+field;
   if(!target.has(id)){
    const found=await db.query<{related_object:string|null}>(`SELECT related_object FROM md_field_definitions
     WHERE tenant_id=$1 AND object_api=$2 AND api_name=$3 AND deleted_at IS NULL`,[this.actor.tenant_id,object,field]);
    target.set(id,found.rows[0]?.related_object??'');
   }
   return target.get(id)!;
  };
  for(const path of paths){
   const parts=path.split('.');
   if(parts[0]!==this.request.rowObject||parts.length<3||parts.some(part=>!key.test(part)))continue;
   let object=parts[0]!,current:Row|undefined=row;
   for(const hop of parts.slice(1,-1)){
    const id:unknown=current?.[hop];
    const next:string=await related(object,hop);
    if(!next||typeof id!=='string'||!uuid.test(id)){current=undefined;break;}
    current=await this.cached<Row>(next,'id:'+id,async():Promise<Row>=>{
     try{return await this.records.get(this.actor.tenant_id,this.actor.user_id,next,id) as Row;}
     catch(error){if(error instanceof Error&&/not found/i.test(error.message))return {} as Row;throw error;}
    });
    object=next;
   }
   values['@'+path]=current?fieldValue(current,parts.at(-1)!)??'':'';
  }
  this.row={...row,__mentionValues:values} as Row;
  if(this.eventRecord===row)this.eventRecord=this.row as Row;
 }
 now(){return new Date();}
 timeZone(){return this.request.timeZone||this.identity?.user.timeZone||'UTC';}
 state(name:string){
  if(Object.prototype.hasOwnProperty.call(this.stateChanges,name))return this.stateChanges[name]??'';
  // A page state key a server action set: the server's copy, never the device's.
  const kept=this.held?.values.get(heldName.state(name));
  if(kept)return kept.v===null||kept.v===undefined?'':kept.v;
  const value=this.request.state[name];
  return value===undefined||value===null?'':value;
 }
 session(path:string){
  const user=this.identity?.user,tenant=this.identity?.tenant;
  const map:Record<string,unknown>={'user.id':user?.id,'user.name':user?.name,'user.email':user?.email,
   'user.timeZone':user?.timeZone,'user.locale':user?.locale,'user.currencyIsoCode':user?.currencyIsoCode,
   'user.managerId':user?.managerId,'user.managerName':user?.managerName,
   'user.staffId':user?.staffId,'user.staffName':user?.staffName,
   'tenant.id':tenant?.id,'tenant.name':tenant?.name,'tenant.logo':tenant?.logo};
  if(path==='cartId'){const id=this.state('activeCartId');return typeof id==='string'&&uuid.test(id)?id:'';}
  // @ThisTenant.User.RefundLimit: the user's own value from SQL (a limit the server enforces).
  if(path.startsWith('user.field.'))return namedValue(user?.fields,path.slice(11),'User');
  if(!Object.prototype.hasOwnProperty.call(map,path))throw Error('Unsupported tenant value: '+path);
  return map[path]??'';
 }
 /** @ThisTenant.Company.<Field>: any Company Settings value (blank when not set). */
 tenant(name:string){return namedValue(this.identity?.tenant.company,name,'Company');}
 /** @ThisTenant.Permission.<Name>: read once before the action runs (RBAC CustomPermission:<Name>). */
 permission(name:string){return this.permissions.get(name.toLowerCase())===true;}
 permissions=new Map<string,boolean>();
 private tillRow:Row|null=null;
 /** Read once before the code runs (page values are plain, synchronous reads). */
 async loadTill(){
  await this.flush();
  // This device's till and mirror key: 3 reads, once per 10 s per device and user (they were
  // read again on every tap, list read and total). A save of a Named Device forgets them.
  const id=this.actor.tenant_id+'|'+this.actor.user_id+'|'+String(this.request.deviceKey)+'|'+this.request.mirrorKey+'|'+(auditContext()?.sessionFamily??'');
  // Kept per record engine (each server has one; a test's own fake store has its own).
  let tillLookups=tillLookupsBy.get(this.records);
  if(!tillLookups){tillLookups=new Map();tillLookupsBy.set(this.records,tillLookups);allTillLookups.add(tillLookups);}
  const held=tillLookups.get(id);
  if(held&&Date.now()-held.at<10_000){({till:this.tillRow,mirror:this.mirrorKey}=await held.value);return;}
  const value=(async()=>({till:await findDeviceTill(this.records,this.actor,this.request.deviceKey),
   // A display opened from a till says which till it follows; otherwise look it up.
   mirror:this.request.mirrorKey||await findMirrorKey(this.records,this.actor,this.request.deviceKey)}))();
  tillLookups.set(id,{at:Date.now(),value});
  value.catch(()=>tillLookups!.delete(id));
  if(tillLookups.size>2000)tillLookups.delete(tillLookups.keys().next().value!);
  ({till:this.tillRow,mirror:this.mirrorKey}=await value);
 }
 private mirrorKey='';
 /** @ThisPage.Till.*: the active POS Terminal whose DeviceId is this device's key ('' when not set up). */
 till(field:string){
  const value=this.tillRow?.[field];
  return value===undefined||value===null?'':value;
 }
 device(field:string){
  const value=field==='Key'?this.request.deviceKey:field==='MirrorKey'?this.mirrorKey||this.request.deviceKey:field==='Ip'?this.request.deviceIp:field==='Agent'?this.request.deviceAgent:undefined;
  return value??'';
 }
 component(){throw Error('A component\'s live value is only available in the browser');}
 /** @ThisPage.PayButton.CartTotal on the server: the value that action saved. */
 pageValue(_name:string,key:string){return this.state(key);}
 componentState(name:string,field:string){
  const set=this.stateChanges[COMPONENT_VALUES] as Record<string,unknown>|undefined;
  if(set&&Object.prototype.hasOwnProperty.call(set,name)&&(field==='Value'||field==='Text'))return set[name]??'';
  // A value page code writes (not one a person types): the server's copy, blank until code wrote it.
  if(this.held&&(field==='Value'||field==='Text')&&!this.held.typed.has(name.toLowerCase())){
   const kept=this.held.values.get(heldName.value(name));
   if(kept)return kept.v===null||kept.v===undefined?'':kept.v as string|number|boolean;
   if(this.held.owned.has(name.toLowerCase()))return '';
  }
  return readComponentState(this.request.state.collectionSelections,name,field as never);
 }
 /** @ThisPage.Button1.Disabled / Caption / Visible: a value this action set, else what the page holds. */
 property(name:string,property:string){
  const prop=uiProperty(property);
  if(!prop)throw Error('Unknown component property '+property);
  const mine=this.stateChanges[COMPONENT_PROPERTIES];
  const held=withComponentProperties({[COMPONENT_PROPERTIES]:this.request.state[COMPONENT_PROPERTIES]},name,'set',{});
  const own=(mine as Record<string,{set?:Record<string,unknown>}>|undefined)?.[name.toLowerCase()]?.set;
  if(own&&Object.prototype.hasOwnProperty.call(own,prop))return readComponentProperty({[COMPONENT_PROPERTIES]:mine},name,prop);
  return readComponentProperty(held,name,prop);
 }
 /** `@ThisPage.Button2.Caption = …`: sent back to the page, which shows it on that component. */
 setProperty(name:string,property:string,value:unknown){
  if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name))throw Error('Invalid component name');
  const prop=uiProperty(property);
  if(!prop)throw Error('Unknown component property '+property);
  const next=withComponentProperties({[COMPONENT_PROPERTIES]:this.stateChanges[COMPONENT_PROPERTIES]},name,'set',
   {[prop]:uiPropertyValue(prop,value)});
  this.stateChanges[COMPONENT_PROPERTIES]=next[COMPONENT_PROPERTIES];
 }
 /** `@ThisPage.CashBox.Value = …`: sent back to the page, which shows it in that component. */
 setValue(name:string,value:unknown){
  if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name))throw Error('Invalid component name');
  if(value!==null&&value!==undefined&&!['string','number','boolean'].includes(typeof value))
   throw Error('A component value must be text, a number or TRUE/FALSE');
  const set={...(this.stateChanges[COMPONENT_VALUES] as Record<string,unknown>|undefined)};
  set[name]=value??'';
  this.stateChanges[COMPONENT_VALUES]=set;
 }
 event(name:string){
  if(name==='record')return this.eventRecord;
  const value=(this.request.event as Record<string,unknown>)[name];
  return value===undefined||value===null?'':value;
 }
 f(row:unknown,field:string){
  const value=fieldValue(row as Row,field);
  return value===undefined||value===null?'':value;
 }
 /** Related values are read by the page for display; actions use GETRECORD for them. */
 m(row:unknown,path:string){
  const values=(row as {__mentionValues?:Record<string,unknown>}|null)?.__mentionValues;
  const value=values&&typeof values==='object'?values['@'+path]:undefined;
  return value===undefined||value===null?'':value;
 }
 connected(name:unknown){return isConnected(this.connections,name);}
 async verifyPin(first:unknown,second?:unknown){
  if(!this.verify)throw Error('VERIFYPIN is unavailable');
  return second===undefined?this.verify(first):this.verify(second,first);
 }
 async pinStatus(person:unknown,what?:unknown){
  if(!this.services.pinStatus)throw Error('PINSTATUS is unavailable');
  return this.services.pinStatus(this.actor,person,what);
 }
 async changePin(old:unknown,pin:unknown,what?:unknown){
  if(!this.services.changePin)throw Error('CHANGEPIN is unavailable');
  return this.services.changePin(this.actor,old,pin,what);
 }
 private async rows(object:string,criteria:ReadonlyArray<readonly [string,unknown]>,max:number):Promise<{rows:Row[];complete:boolean}>{
  const filters=criteriaFilters(criteria);
  return this.cached(object,'rows:'+max+':'+JSON.stringify(filters),async()=>{
  const rows:Row[]=[];
  let cursor:unknown;
  for(;;){
   const page=await this.records.list(this.actor.tenant_id,this.actor.user_id,object,100,0,
    {filters,...(cursor?{cursor:parseRecordCursor(String(cursor)) as never}:{})}) as {records:Row[];total:number;nextCursor?:unknown};
   rows.push(...page.records);
   if(rows.length>=max)return {rows:rows.slice(0,max),complete:page.total<=max};
   if(page.records.length<100||!page.nextCursor||rows.length>=page.total)return {rows,complete:true};
   cursor=page.nextCursor;
  }
  });
 }
 async getRecord(object:string,where:unknown){
  const criteria=toPairs(where);
  await this.flush();
  // GETRECORD(Object, Id, x): one row by Id.
  if(criteria.length===1&&criteria[0][0]==='Id'){
   const id=criteria[0][1];
   if(typeof id!=='string'||!uuid.test(id))return {};
   return this.cached(object,'id:'+id,async()=>{
    try{return await this.records.get(this.actor.tenant_id,this.actor.user_id,object,id) as Row;}
    catch(error){if(error instanceof Error&&/not found/i.test(error.message))return {};throw error;}
   });
  }
  const filters=criteriaFilters(criteria);
  return this.cached(object,'first:'+JSON.stringify(filters),async()=>{
   const page=await this.records.list(this.actor.tenant_id,this.actor.user_id,object,1,0,{filters}) as {records:Row[]};
   return page.records[0]??{};
  });
 }
 async list(object:string,where:unknown){
  const criteria=toPairs(where);
  await this.flush();
  const result=await this.rows(object,criteria,RECORD_SET_LIMIT);
  if(!result.complete)throw Error('FOREACH matches more than '+RECORD_SET_LIMIT+' records; narrow the criteria');
  return result.rows;
 }
 /** COUNTIFS / SUMIFS / … as the page code writes them: $.count(Object, where), $.sum(Object, field, where). */
 count(object:string,where:unknown){return this.agg('COUNTIFS',object,'',where);}
 sum(object:string,field:string,where:unknown){return this.agg('SUMIFS',object,field,where);}
 average(object:string,field:string,where:unknown){return this.agg('AVERAGEIFS',object,field,where);}
 min(object:string,field:string,where:unknown){return this.agg('MINIFS',object,field,where);}
 max(object:string,field:string,where:unknown){return this.agg('MAXIFS',object,field,where);}
 async agg(kind:string,object:string,field:string,where:unknown){
  const criteria=toPairs(where);
  await this.flush();
  const filters=criteriaFilters(criteria);
  // COUNTIFS in an action: one statement gives the count AND the first row, so the usual
  // IF(COUNTIFS(Cart, ...)=0, CREATERECORD(...)) then GETRECORD(Cart, same filters) is one read.
  if(kind==='COUNTIFS'){
   return this.cached(object,'count:'+JSON.stringify(filters),async()=>{
    const page=await this.records.list(this.actor.tenant_id,this.actor.user_id,object,1,0,{filters}) as {total:number;records:Row[]};
    this.reads.set(object+'\u0000first:'+JSON.stringify(filters),Promise.resolve(page.records[0]??{}));
    return page.total;
   });
  }
  // One SQL statement in the database (same rows and record access as the list): no rows
  // loaded, no row cap, exact maths, dates stay dates, an unreadable field is an error.
  if(typeof (this.records as {aggregate?:unknown}).aggregate==='function'){
   const total=AGGREGATE_KIND[kind];
   if(!total)throw Error('Unknown total '+kind);
   return this.cached(object,'agg:'+kind+':'+field+':'+JSON.stringify(filters),async()=>{
    const result=await (this.records as unknown as {aggregate(t:string,u:string,o:string,options:unknown):Promise<{values:unknown[]}>})
     .aggregate(this.actor.tenant_id,this.actor.user_id,object,{filters,aggregates:[total==='COUNT'?{kind:total}:{kind:total,field}]});
    return result.values[0];
   });
  }
  // (Test doubles without a database.)
  const result=await this.rows(object,criteria,5000);
  if(!result.complete)throw Error(kind+' matches more than 5000 records; narrow the criteria');
  return aggregateRows(kind,result.rows.filter(row=>rowMatches(row,criteria)),field);
 }
 private values(pairs:Array<[string,unknown]>):Row{
  const values:Row=Object.create(null);
  for(const [field,value] of pairs){
   if(!key.test(field))throw Error('Invalid field '+field);
   values[field]=value;
  }
  return {...values};
 }
 private async saved(object:string,id:string,operation:'create'|'update'):Promise<Row>{
  let row:Row={Id:id};
  try{row=await this.records.get(this.actor.tenant_id,this.actor.user_id,object,id) as Row;}
  catch{/* write-only users keep the Id */}
  this.changes.push({objectApiName:object,operation,record:row});
  this.written.add(object);
  this.forget(object);
  return row;
 }
 /** Loop saves queued by generated code (FOREACH saves whose result is not used). They are
  * saved together, in order, before anything else reads or writes records, runs a service,
  * or the action ends: later steps always see them. */
 private pending:Array<{kind:'create'|'update';object:string;id?:string;values:Row}>=[];
 async createLater(object:string,given:unknown){
  const pairs=toPairs(given);
  const values=this.values(pairs);
  this.forget(object);
  this.pending.push({kind:'create',object,values});
 }
  async updateLater(object:string,id:unknown,given:unknown){
  const pairs=toPairs(given);
  if(typeof id!=='string'||!uuid.test(id))throw Error('UPDATERECORD needs a record Id');
  const values=this.values(pairs);
  this.forget(object);
  this.pending.push({kind:'update',object,id,values});
 }
 /**
  * FOREACH(Object) whose body only saves: the loop's rows are read ONCE ($.list, same access
  * check) and each step saves all of them with the bulk path flush() uses: one statement per
  * step, whatever the number of rows.
  */
 async createFrom(object:string,rows:readonly Row[],given:unknown){
  const fields=toPairs<(row:Row)=>unknown>(given);
  if(!Array.isArray(rows)||!rows.length)return;
  await this.flush();
  this.forget(object);
  for(const row of rows)this.pending.push({kind:'create',object,values:await this.rowValues(fields,row)});
  await this.flush();
 }
 /**
  * A loop's saves with the values already worked out per row. The page code runs in a V8
  * isolate (legacy-isolate.ts) and its field values may be functions of the row; those are
  * worked out in there, so what arrives here is plain data — saved like any loop save: in
  * order, before anything else reads or writes, one bulk statement per Object.
  */
 async applyRows(payload:unknown){
  const item=(payload&&typeof payload==='object'?payload:{}) as {object?:unknown;kind?:unknown;rows?:unknown};
  const object=typeof item.object==='string'?item.object:'';
  if(!key.test(object))throw Error('Invalid Object for a loop save');
  if(!Array.isArray(item.rows)||!item.rows.length)return;
  const kind=item.kind==='create'?'create':'update';
  await this.flush();
  this.forget(object);
  for(const raw of item.rows.slice(0,RECORD_SET_LIMIT)){
   const row=(raw&&typeof raw==='object'?raw:{}) as {id?:unknown;values?:unknown};
   const values=this.values(toPairs(row.values));
   if(kind==='update'){
    const id=String(row.id??'');
    if(!uuid.test(id))throw Error('UPDATERECORD needs a record Id');
    this.pending.push({kind,object,id,values});
   }else this.pending.push({kind,object,values});
  }
  await this.flush();
 }
 /** FOREACH(Object) UPDATERECORD(item.Id, …): one bulk update of the loop's rows. */
 async updateWhere(object:string,rows:readonly Row[],given:unknown){
  const fields=toPairs<(row:Row)=>unknown>(given);
  if(!Array.isArray(rows)||!rows.length)return;
  await this.flush();
  this.forget(object);
  for(const row of rows){
   const id=String(row.Id??'');
   if(!uuid.test(id))throw Error('UPDATERECORD needs a record Id');
   this.pending.push({kind:'update',object,id,values:await this.rowValues(fields,row)});
  }
  await this.flush();
 }
 /** FOREACH(Object) DELETERECORD(item.Id): the record engine's own remove, once per row. */
 async removeWhere(object:string,rows:readonly Row[]){
  if(!Array.isArray(rows))return;
  await this.flush();
  const ids=rows.map(row=>String(row.Id??''));
  if(ids.some(id=>!uuid.test(id)))throw Error('DELETERECORD needs a record Id');
  if(!ids.length)return;
  // FOREACH(..., DELETERECORD): one delete for all the rows (the record engine falls back to
  // one by one only when other records or Flows depend on them).
  this.forget(object);
  if(this.records.removeMany)await this.records.removeMany(this.actor.tenant_id,this.actor.user_id,object,ids);
  else for(const id of new Set(ids))await this.records.remove(this.actor.tenant_id,this.actor.user_id,object,id);
  for(const id of new Set(ids))this.changes.push({objectApiName:object,operation:'delete',record:{Id:id}});
  this.written.add(object);
  this.forget(object);
 }
 /** Field values worked out for one row of a set-based loop (field names checked). */
 private async rowValues(fields:Array<[string,(row:Row)=>unknown]>,row:Row):Promise<Row>{
  const values:Row=Object.create(null);
  for(const [field,make] of fields){
   if(!key.test(field))throw Error('Invalid field '+field);
   values[field]=await make(row);
  }
  return {...values};
 }
 /** Save the queued loop saves: each run of the same save on one Object is one bulk save. */
 async flush(){
  while(this.pending.length){
   const first=this.pending[0];
   let count=1;
   while(count<this.pending.length&&this.pending[count].kind===first.kind&&this.pending[count].object===first.object)count++;
   const run=this.pending.splice(0,count);
   const {tenant_id:tenant,user_id:user}=this.actor;
   let ids:string[];
   if(first.kind==='create'){
    if(this.records.createMany)ids=await this.records.createMany(tenant,user,first.object,run.map(item=>item.values));
    else{
     ids=[];
     for(const item of run)ids.push(String(await this.records.create(tenant,user,first.object,item.values)));
    }
   }else{
    const items=run.map(item=>({id:item.id!,values:item.values}));
    if(this.records.updateMany)await this.records.updateMany(tenant,user,first.object,items);
    else for(const item of items)await this.records.update(tenant,user,first.object,item.id,item.values);
    ids=items.map(item=>item.id);
   }
   await this.savedMany(first.object,ids.map(String),first.kind);
  }
 }
 /** The saved rows for the page, read together (100 per read). */
 private async savedMany(object:string,ids:string[],operation:'create'|'update'){
  const rows=new Map<string,Row>();
  try{
   for(let at=0;at<ids.length;at+=100){
    const page=await this.records.list(this.actor.tenant_id,this.actor.user_id,object,100,0,
     {filters:[{field:'Id',operator:'in',value:ids.slice(at,at+100)}]}) as {records:Row[]};
    for(const row of page.records)rows.set(String(row.Id).toLowerCase(),row);
   }
  }catch{rows.clear();}
  for(const id of ids){
   const row=rows.get(id.toLowerCase());
   if(row)this.changes.push({objectApiName:object,operation,record:row});
   else await this.saved(object,id,operation);
  }
  this.written.add(object);
  this.forget(object);
 }
 async create(object:string,given:unknown){
  const pairs=toPairs(given);
  await this.flush();
  this.forget(object);
  const id=await this.records.create(this.actor.tenant_id,this.actor.user_id,object,this.values(pairs)) as unknown as string;
  return this.saved(object,String(id),'create');
 }
 async update(object:string,id:unknown,given:unknown){
  const pairs=toPairs(given);
  await this.flush();
  if(typeof id!=='string'||!uuid.test(id))throw Error('UPDATERECORD needs a record Id');
  this.forget(object);
  await this.records.update(this.actor.tenant_id,this.actor.user_id,object,id,this.values(pairs));
  return this.saved(object,id,'update');
 }
 async remove(object:string,id:unknown){
  await this.flush();
  if(typeof id!=='string'||!uuid.test(id))throw Error('DELETERECORD needs a record Id');
  this.forget(object);
  await this.records.remove(this.actor.tenant_id,this.actor.user_id,object,id);
  this.changes.push({objectApiName:object,operation:'delete',record:{Id:id}});
  this.written.add(object);
  this.forget(object);
 }
 /** A new pass of the action (legacy-isolate.ts runs it again from the top): the page values,
  * properties and state it set in the last pass are put back to how they were when it started,
  * then this pass sets them again, in order. */
 pageSnapshot(){return JSON.stringify(this.stateChanges);}
 restorePage(saved:unknown){
  for(const name of Object.keys(this.stateChanges))delete this.stateChanges[name];
  Object.assign(this.stateChanges,JSON.parse(String(saved)));
 }
 setState(name:string,value:unknown){
  if(!key.test(name))throw Error('Invalid Page State key');
  this.stateChanges[name]=value;
 }
 async ui(name:string,...args:unknown[]){await this.flush();this.effects.push({name,args});}
 async service(name:string,args:unknown[]=[],variables?:Record<string,unknown>){
  await this.flush();
  if(name==='WAIT'){
   // WAIT(minutes, seconds): the steps after it (page code formula, made by the converter) are
   // saved as a scheduled job in this same transaction and run later on the server.
   const [minutes,seconds,later]=args;
   const total=Number(minutes)*60+Number(seconds);
   if(!Number.isInteger(Number(minutes))||!Number.isInteger(Number(seconds))||Number(minutes)<0||Number(seconds)<0
    ||Number(seconds)>=60||total<1||total>31536000)throw Error('WAIT needs whole minutes and seconds (0-59), at least 1 second');
   if(typeof later!=='string'||!later)return {};
   if(!this.services.db)throw Error('WAIT is unavailable');
   await new ScheduledActionService(this.services.db).scheduleCode(this.actor.tenant_id,this.actor.user_id,{
    formula:later,seconds:total,variables:{...(variables??{})},sessionId:this.request.sessionId,
    scope:{rowObject:this.request.rowObject,recordId:this.request.event.recordId??'',
     timeZone:this.timeZone(),state:this.request.state}});
   return {};
  }
  if(name==='EMAIL'||name==='WHATSAPP'||name==='SMS'){
   const [credential,...values]=args;
   if(typeof credential!=='string'||!credential)throw Error(name+' needs a Named Credential');
   this.messages.push({channel:name,credential,values:values.map(value=>value===null||value===undefined?'':String(value))});
   return {queued:true};
  }
  if(name==='GUESTLINK'){
   // GUESTLINK(App, RecordId): a new QR link for that record (the old one stops).
   const {guests}=this.services;
   if(!guests)throw Error('GUESTLINK is unavailable');
   const [app,recordId]=args;
   const made=await guests.link(this.actor,{appId:app,recordId,origin:this.request.serverOrigin});
   return {Url:made.url,Path:made.path,Id:made.id};
  }
  if(name==='CALLOUT'){
   const {db,rbac,namedCredentials}=this.services;
   if(!db||!rbac||!namedCredentials)throw Error('CALLOUT is unavailable');
   const [operation,values]=args;
   const step='CALLOUT#'+(this.outsideSeen++)+':'+JSON.stringify(args);
   if(this.outside.answers.has(step))return this.outside.answers.get(step);
   // Missing connector, Named Credential or default device: fails there, before any wait.
   throw new OutsideStepNeeded(step,()=>runActionCallout({db,rbac,query:new FlowRecordQuery(db,rbac),
    callout:(tenantId,userId,config,variables,calloutKey)=>namedCredentials.callout(tenantId,userId,config,variables,calloutKey)},
   this.actor.tenant_id,this.actor.user_id,operation,values,randomUUID()));
  }
  if(name==='SLEEP'){
   // REPEAT pauses: at most 55 seconds of waiting in one action (under the web timeout);
   // then REPEAT stops and the formula sees the last reply (e.g. Result "Pending").
   // The wait happens outside the transaction: no DB connection and no page lock is held.
   const seconds=Math.max(0,Math.min(30,Number(args[0])||0));
   const step='SLEEP#'+(this.outsideSeen++);
   if(this.outside.answers.has(step))return this.outside.answers.get(step);
   if(this.outside.slept+seconds>55)return {timeUp:true};
   const outside=this.outside;
   throw new OutsideStepNeeded(step,async()=>{
    await new Promise(resolve=>setTimeout(resolve,seconds*1000));
    outside.slept+=seconds;
    return {timeUp:false};
   });
  }
  if(name==='CREATEPDF'&&this.services.pdf){
   // After a WAIT (no device): the server draws the PDF from the Print Template.
   const [template,recordId]=args;
   return this.services.pdf(template,recordId);
  }
  if(name==='LOCATION'||name==='CREATEPDF'){
   const key=deviceStepKey(name,args);
   const answers=this.request.device;
   if(answers&&Object.prototype.hasOwnProperty.call(answers,key))return answers[key];
   throw new DeviceStepNeeded({name,args,key});
  }
  throw Error(name+' runs in the action engine');
 }
 /** Rows of one record set (with its parent set's ids for child sets). */
 async loadSet(object:string,criteria:Array<[string,unknown]>,parent?:{field:string;ids:string[]}){
  if(parent){
   if(!parent.ids.length)return {rows:[],complete:true};
   const ids=parent.ids.filter(id=>uuid.test(id)).slice(0,SHOWN_LIMIT);
   // 100 parent Ids per read, read together (a grid of products and their option groups).
   const chunks:string[][]=[];for(let at=0;at<ids.length;at+=100)chunks.push(ids.slice(at,at+100));
   const pages=await Promise.all(chunks.map(chunk=>this.records.list(this.actor.tenant_id,this.actor.user_id,object,RECORD_SET_LIMIT,0,
    {filters:[...criteriaFilters(criteria),{field:parent.field,operator:'in',value:chunk}]}) as Promise<{records:Row[];total:number}>));
   return {rows:pages.flatMap(page=>page.records),complete:pages.every(page=>page.total<=page.records.length)};
  }
  return this.rows(object,criteria,RECORD_SET_LIMIT);
 }
}

/** These sets and every set held for their rows (their children go with them). */
function withChildSets(code:ServerPageCode,first:(set:ServerPageCode['recordSets'][number])=>boolean):Set<string>{
 const keys=new Set(code.recordSets.filter(first).map(set=>set.key));
 for(let size=-1;size!==keys.size;){
  size=keys.size;
  for(const set of code.recordSets)if(set.parent&&keys.has(set.parent.key))keys.add(set.key);
 }
 return keys;
}
type RecordSet=ServerPageCode['recordSets'][number];
/** A set's own text and its parents': what its rows depend on besides the records themselves. */
function setText(code:ServerPageCode,set:RecordSet):string{
 const byKey=new Map(code.recordSets.map(item=>[item.key,item]));
 const texts:string[]=[];
 for(let at:RecordSet|undefined=set,hops=0;at&&hops<10;at=at.parent?byKey.get(at.parent.key):undefined,hops++)
  texts.push(at.key,at.text??'');
 return texts.join(' ');
}
// Packed or hand-edited code may name `$` anything: the method names are what is looked for.
/** Follows the tapped row or what a person typed or picked: may differ at every tap. */
const FOLLOWS_PAGE=/[\w$]\.(?:componentState|pageValue|component|property|event|f|m|carried)\(|[\w$]\.row\b/;
/** Today's rows: another day at the next tap. */
const FOLLOWS_CLOCK=/\.(?:TODAY|NOW|now)\(/;
const FOLLOWS_STATE=/[\w$]\.state\(/;
const FOLLOWS_DEVICE=/[\w$]\.(?:till|device)\(/;
const FOLLOWS_PERSON=/[\w$]\.(?:session|tenant|permission)\(/;
/**
 * The held sets a tap's answer carries: those over an Object the action changed (whoever changed
 * it: the action, a roll-up, a Flow), those whose criteria this tap may have moved, and the sets
 * held for their rows. The others are what the page already has: another till's save reaches it
 * through the live stream, as before. `undefined`: every set (what changed cannot be told).
 */
async function setsToRead(deps:Deps,actor:Actor,scope:ServerScope,code:ServerPageCode):Promise<Set<string>|undefined>{
 // A callout or a pause ran outside this transaction, plain SQL ran inside it: both may have
 // changed any record without this action seeing it.
 if(!hasDatabase(deps.records)||scope.ranSql||scope.outside.answers.size)return undefined;
 const touched=touchedObjects(await objectLinks(deps.db,actor.tenant_id),scope.written);
 if(!touched)return undefined;
 const moved=Object.keys(scope.stateChanges).length>0;
 const device=touched.has('NamedDevice'),person=['User','StaffMember','Company'].some(name=>touched.has(name));
 return withChildSets(code,set=>{
  if(touched.has(set.object))return true;
  const text=setText(code,set);
  return FOLLOWS_PAGE.test(text)||FOLLOWS_CLOCK.test(text)||moved&&FOLLOWS_STATE.test(text)||device&&FOLLOWS_DEVICE.test(text)||person&&FOLLOWS_PERSON.test(text);
 });
}
/** The record engine on a database (a test double has no totals). */
const hasDatabase=(records:Records)=>typeof (records as {aggregate?:unknown}).aggregate==='function';
/**
 * Record Ids the criteria ask for (`Customer.Id = the record this screen was opened for`) and
 * the Object each one is a record of. One popup page serves twenty boxes and holds a set per
 * Object it might be opened for: all but one cannot match, and are not read at all.
 */
async function askedRecords(db:Sql,tenantId:string,links:ObjectLinks,criteria:ReadonlyArray<{object:string;criteria:Array<[string,unknown]>}>){
 const ids=new Set<string>();
 let asking=0;
 for(const item of criteria){
  const own=item.criteria.filter(([field,value])=>typeof value==='string'&&uuid.test(value)
   &&(field==='Id'||links.lookups.get(item.object)?.has(field)));
  if(own.length)asking++;
  for(const [,value] of own)ids.add(String(value).toLowerCase());
 }
 // One set asking is read as before: knowing the Object first would only add a query.
 if(asking<2)return null;
 const {rows}=await db.query<{id:string;object_api:string}>(
  'SELECT id::text AS id,object_api FROM md_records WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND is_deleted=false',[tenantId,[...ids]]);
 return new Map(rows.map(row=>[row.id.toLowerCase(),row.object_api]));
}
/** No record can match: an Id that is no record (of this Object), a lookup to a record of another Object. */
function cannotMatch(object:string,criteria:ReadonlyArray<readonly [string,unknown]>,links:ObjectLinks|null,
 records:ReadonlyMap<string,string>|null):boolean{
 const own=object.toLowerCase();
 return criteria.some(([field,value])=>{
  if(field==='Id'){
   // As the database list decides it (QueryBuilder.ts): blank or not an Id is no record.
   if(value===''||value===null||value===undefined)return true;
   const id=String(value).toLowerCase();
   if(typeof value!=='string'||hasExcelWildcardCriteria(id))return false;
   if(!uuid.test(id))return true;
   return records!==null&&!setupObject(object)&&(records.get(id)??'').toLowerCase()!==own;
  }
  const target=links?.lookups.get(object)?.get(field);
  if(!target||typeof value!=='string'||!uuid.test(value))return false;
  const found=records?.get(value.toLowerCase());
  return found!==undefined&&found.toLowerCase()!==target.toLowerCase();
 });
}
async function loadSets(scope:ServerScope,code:ServerPageCode,deps:Deps,actor:Actor,onlyKeys?:ReadonlySet<string>){
 const out:PageCodeResult['sets']={};
 const byKey=new Map(code.recordSets.map(set=>[set.key,set]));
 const wanted=code.recordSets.filter(set=>!onlyKeys||onlyKeys.has(set.key));
 // A set held for another set's rows needs those rows too, wanted themselves or not.
 const needed=new Set<RecordSet>();
 for(const set of wanted)for(let at:RecordSet|undefined=set;at&&!needed.has(at);at=at.parent?byKey.get(at.parent.key):undefined)needed.add(at);
 // Every criteria is worked out first, together (one sandbox, not one per set).
 const list=[...needed];
 const answers=code.criteriaOf?await code.criteriaOf(scope,list.map(set=>code.recordSets.indexOf(set))):null;
 const criteriaBy=new Map<string,Array<[string,unknown]>|Error>();
 list.forEach((set,index)=>{
  const answer=answers?.[index];
  if(answer&&!answer.ok){criteriaBy.set(set.key,Error(answer.error));return;}
  try{criteriaBy.set(set.key,toPairs(answer?answer.value:set.criteria(scope)));}
  catch(error){criteriaBy.set(set.key,error instanceof Error?error:Error(String(error)));}
 });
 const links=hasDatabase(deps.records)&&list.length>1?await objectLinks(deps.db,actor.tenant_id):null;
 const records=links?await askedRecords(deps.db,actor.tenant_id,links,list.flatMap(set=>{
  const criteria=criteriaBy.get(set.key);
  return Array.isArray(criteria)?[{object:set.object,criteria}]:[];
 })):null;
 const empty=(set:RecordSet)=>{
  const criteria=criteriaBy.get(set.key);
  return Array.isArray(criteria)&&cannotMatch(set.object,criteria,links,records);
 };
 // Read rights on every Object about to be listed: one query (each list still checks its own).
 const listed=new Set(list.filter(set=>!empty(set)).map(set=>set.object));
 if(listed.size>1)await deps.records.primeAccess?.(actor.tenant_id,actor.user_id,[...listed]);
 const load=async(setKey:string):Promise<{rows:Row[];complete:boolean}>=>{
  if(out[setKey])return out[setKey];
  const set=byKey.get(setKey)!;
  const criteria=criteriaBy.get(setKey)!;
  if(criteria instanceof Error)throw criteria;
  let parentIds:string[]|undefined;
  if(set.parent?.key.startsWith(SHOWN_ROWS)){
   // Held for the rows the page shows (the browser sends their Ids).
   parentIds=scope.request.shown?.[set.parent.key.slice(SHOWN_ROWS.length)]??[];
  }else if(set.parent){
   const parent=await load(set.parent.key);
   parentIds=parent.rows.map(row=>String(row.Id??''));
  }
  out[setKey]=cannotMatch(set.object,criteria,links,records)?{rows:[],complete:true}
   :await scope.loadSet(set.object,criteria,set.parent&&parentIds?{field:set.parent.field,ids:parentIds}:undefined);
  return out[setKey];
 };
 // Only the fields the page code reads are sent (an older build without the list: all).
 const used=(set:RecordSet,rows:Row[])=>{
  if(!set.fields)return rows;
  const keep=new Set(set.fields.map(name=>name.toLowerCase()));
  return rows.map(row=>Object.fromEntries(Object.entries(row).filter(([name])=>keep.has(name.toLowerCase().split(/[^a-z0-9_]/)[0]))));
 };
 // Parents first; independent sets in parallel.
 await Promise.all(wanted.filter(set=>!set.parent).map(set=>load(set.key)));
 for(const set of wanted.filter(set=>set.parent))await load(set.key);
 return Object.fromEntries(Object.entries(out).map(([setKey,value])=>[setKey,{...value,rows:used(byKey.get(setKey)!,value.rows)}]));
}

type Deps={db:Sql;records:Records;verifyPin?:(actor:Actor,pin:unknown,userId?:unknown)=>Promise<boolean>;
 pinStatus?:(actor:Actor,person:unknown,what?:unknown)=>Promise<string|number|boolean>;
 changePin?:(actor:Actor,old:unknown,pin:unknown,what?:unknown)=>Promise<string|number>;
 rbac?:RbacEngine;namedCredentials?:NamedCredentialService;guests?:Pick<GuestAccessService,'link'>;
 /** Background runs (the steps after a WAIT): CREATEPDF is drawn on the server. */
 pdf?:(actor:Actor,template:unknown,recordId:unknown)=>Promise<unknown>};
/** A value by name, ignoring case ('' when absent). */
function namedValue(values:Record<string,unknown>|undefined,name:string,group:string):unknown{
 if(!values)throw Error('Unknown tenant value @ThisTenant.'+group+'.'+name);
 const key=Object.keys(values).find(item=>item.toLowerCase()===name.toLowerCase());
 if(key===undefined)throw Error('Unknown tenant value @ThisTenant.'+group+'.'+name);
 const value=values[key];
 return value===undefined||value===null?'':value;
}
async function scopeFor(deps:Deps,actor:Actor,request:PageCodeRequest,needs:{identity:boolean;connections:boolean;permissions?:string[]}){
 const [identity,connections]=await Promise.all([
  needs.identity?trustedFormulaSession(deps.db,actor):Promise.resolve(null),
  needs.connections?loadConnectionSnapshot(deps.db,actor.tenant_id):Promise.resolve(null)]);
 const scope=new ServerScope(deps.records,actor,request,identity,connections as ConnectionSnapshot|null,
  deps.verifyPin?(pin,userId)=>deps.verifyPin!(actor,pin,userId):null,
  {db:deps.db as SqlPersistence,rbac:deps.rbac,namedCredentials:deps.namedCredentials,guests:deps.guests,pinStatus:deps.pinStatus,changePin:deps.changePin,
   ...(deps.pdf?{pdf:(template:unknown,recordId:unknown)=>deps.pdf!(actor,template,recordId)}:{})});
 if(needs.permissions?.length){
  if(!deps.rbac)throw Error('Permissions are unavailable for this action');
  const allowed=await deps.rbac.allowedMany(actor.tenant_id,actor.user_id,
   needs.permissions.map(name=>permissionCheck(name)));
  needs.permissions.forEach((name,i)=>scope.permissions.set(name.toLowerCase(),allowed[i]===true));
 }
 // Only a request from a page that reads @ThisPage.Till/Device carries a device key.
 if(request.deviceKey)await scope.loadTill();
 return scope;
}
/** At most 10 small answers (a position, a file id): data only, used like any user input. */
function deviceAnswers(value:unknown):Record<string,unknown>|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
 const out:Record<string,unknown>=Object.create(null);
 for(const [k,v] of Object.entries(value).slice(0,10)){
  if(!/^(LOCATION|CREATEPDF):/.test(k)||k.length>500)continue;
  if(JSON.stringify(v??null).length>2000)continue;
  out[k]=v;
 }
 return out;
}
/** Device keys are made on the device: a random UUID (browser) or the OS vendor id (app). */
export const deviceKeyPattern=/^[A-Za-z0-9_-]{16,128}$/;
/** A Till is a Named Device of type POS Terminal: one shared device object for tills,
 * kiosks, customer displays, printers and card readers. Its DeviceId is the device key. */
export const TILL_DEVICE_OBJECT='NamedDevice';
export const TILL_DEVICE_TYPE='POS Terminal';
export const tillFilters=(...more:RecordFilter[]):RecordFilter[]=>[
 {field:'DeviceType',operator:'eq',value:TILL_DEVICE_TYPE},{field:'Active',operator:'eq',value:'true'},...more];
/** @ThisPage.Device.MirrorKey: the device whose sale this screen shows. A Till shows its own;
 * a customer display shows the Till whose CustomerDisplayKey is this device's key; with only one
 * active Till, an unlinked display follows that Till; any other device shows its own key. */
export async function findMirrorKey(records:Pick<Records,'list'|'get'>,actor:Actor,deviceKey:unknown):Promise<string>{
 if(typeof deviceKey!=='string'||!deviceKeyPattern.test(deviceKey))return '';
 try{
  const page=await records.list(actor.tenant_id,actor.user_id,TILL_DEVICE_OBJECT,2,0,{filters:tillFilters(
   {field:'CustomerDisplayKey',operator:'eq',value:deviceKey})}) as {records:Row[]};
  const till=page.records[0];
  if(till&&typeof till.DeviceId==='string'&&deviceKeyPattern.test(till.DeviceId))return till.DeviceId;
  // Not linked to a Till: a shop with ONE active Till needs no setup, the display follows it.
  const tills=await records.list(actor.tenant_id,actor.user_id,TILL_DEVICE_OBJECT,2,0,{filters:tillFilters()}) as {records:Row[]};
  const only=tills.records.length===1?tills.records[0]:null;
  if(only&&typeof only.DeviceId==='string'&&deviceKeyPattern.test(only.DeviceId))return only.DeviceId;
 }catch{/* no Named Device access: the screen shows its own device */}
 return deviceKey;
}
/** The active Till (POS Terminal) set up for this device, with its Location's Code (the number prefix). */
export async function findDeviceTill(records:Pick<Records,'list'|'get'>,actor:Actor,deviceKey:unknown):Promise<Row|null>{
 if(typeof deviceKey!=='string'||!deviceKeyPattern.test(deviceKey))return null;
 const page=await records.list(actor.tenant_id,actor.user_id,TILL_DEVICE_OBJECT,2,0,{filters:tillFilters(
  {field:'DeviceId',operator:'eq',value:deviceKey})}) as {records:Row[]};
 const till=page.records[0];
 // The key can be copied: the login that holds the till is what counts (till-login-service.ts).
 if(!till||!await mayUseTill(actor.tenant_id,String(till.Id)))return null;
 let locationCode='';
 if(typeof till.Location==='string'&&uuid.test(till.Location)){
  try{locationCode=String((await records.get(actor.tenant_id,actor.user_id,'Location',till.Location) as Row).Code??'');}
  catch{/* no read access to Location: the code stays blank */}
 }
 return {Id:till.Id,Name:till.Name??'',Code:till.Code??'',Location:till.Location??'',LocationCode:locationCode};
}

export function parsePageCodeRequest(body:unknown,seen:{ip?:unknown;agent?:unknown;origin?:unknown}={}):PageCodeRequest{
 const raw=(body&&typeof body==='object'&&!Array.isArray(body)?body:{}) as Record<string,unknown>;
 const event=(raw.event&&typeof raw.event==='object'&&!Array.isArray(raw.event)?raw.event:{}) as Record<string,unknown>;
 const sessionId=typeof raw.sessionId==='string'&&raw.sessionId.length<=80?raw.sessionId:'';
 const pick=(value:unknown)=>value===null||['string','number','boolean'].includes(typeof value)?value:undefined;
 return {sessionId,state:scalarState(raw.state),
  event:{recordId:typeof event.recordId==='string'?event.recordId:undefined,value:pick(event.value),
   index:pick(event.index),label:pick(event.label)},
  rowObject:typeof raw.rowObject==='string'&&key.test(raw.rowObject)?raw.rowObject:'',
  timeZone:typeof raw.timeZone==='string'&&/^[A-Za-z0-9_+\-/]{1,64}$/.test(raw.timeZone)?raw.timeZone:undefined,
  device:deviceAnswers(raw.device),
  ...(typeof raw.deviceKey==='string'&&deviceKeyPattern.test(raw.deviceKey)?{deviceKey:raw.deviceKey}:{}),
  ...(typeof raw.mirrorKey==='string'&&deviceKeyPattern.test(raw.mirrorKey)?{mirrorKey:raw.mirrorKey}:{}),
  ...(shownRows(raw.shown)?{shown:shownRows(raw.shown)!}:{}),
  ...(typeof seen.ip==='string'&&seen.ip?{deviceIp:seen.ip.slice(0,64)}:{}),
  ...(typeof seen.agent==='string'&&seen.agent?{deviceAgent:seen.agent.slice(0,255)}:{}),
  ...(typeof seen.origin==='string'&&/^https?:\/\/[A-Za-z0-9.:-]{1,200}$/.test(seen.origin)?{serverOrigin:seen.origin}:{})};
}

/** Shown row Ids per Object: at most 5 Objects and 500 Ids each, Ids only. */
const SHOWN_LIMIT=500;
function shownRows(value:unknown):Record<string,string[]>|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
 const out:Record<string,string[]>=Object.create(null);
 for(const [object,ids] of Object.entries(value).slice(0,20)){
  // An Object (its rows' Ids) or Object.Lookup (the Ids its rows point at).
  if(!criteriaField.test(object)||!Array.isArray(ids))continue;
  out[object]=[...new Set(ids.filter((id):id is string=>typeof id==='string'&&uuid.test(id)))].slice(0,SHOWN_LIMIT);
 }
 return Object.keys(out).length?out:undefined;
}

/** True when an action reads the signed-in user or the company (formula text or generated code). */
export const needsIdentity=(source:string)=>/@ThisTenant\.(?:User|Company)\.|\$\.session\(\s*["'](?:user|tenant)\.|\$\.tenant\(/i.test(source);
/** Held record sets whose criteria read the signed-in user or company (a guest's table:
 * ServicePoint Id = @ThisTenant.User.GuestOf) are reloaded after every save: they need it too. */
const setsNeedIdentity=(code:Pick<ServerPageCode,'recordSets'>)=>code.recordSets.some(set=>needsIdentity(set.key));

/** Run one page action: ONE transaction; all steps or none. */
/** Taps of one page session (one sale on one screen) take turns; without a session, those of
 * one device; without either, nothing is waited for. */
export function actionTurnKey(actor:Actor,request:Pick<PageCodeRequest,'sessionId'|'deviceKey'>):string{
 const own=request.sessionId?'session:'+request.sessionId:request.deviceKey?'device:'+request.deviceKey:'';
 return own?'page-action:'+actor.tenant_id+':'+own:'';
}
/** Lookup paths of the tapped row the action reads: $.m($.row, "CartLine.Product.Name"). */
export function rowMentionPaths(source:string):string[]{
 return [...new Set([...source.matchAll(/\$\.m\(\$\.row, "([A-Za-z][A-Za-z0-9_.]{0,400})"\)/g)].map(match=>match[1]!))].slice(0,50);
}
export async function executePageCodeAction(deps:Deps,actor:Actor,code:ServerPageCode,actionKey:string,
 request:PageCodeRequest,source:string,options:{carried?:Record<string,unknown>;allSets?:boolean}={}):Promise<PageCodeResult>{
 const action=code.actions[actionKey];
 if(!action)return {ok:false,error:'This action is not part of the published page',changes:[],state:{},effects:[],sets:{}};
 const outside:OutsideAnswers={answers:new Map(),slept:0};
 const carried=options.carried??{};
 for(let steps=0;;steps++){
  // The source is the generated action code: user/company values appear as $.session("user.…"),
  // $.session("tenant.id") or $.tenant(…), not as @ThisTenant mentions.
  const scope=await scopeFor(deps,actor,request,{identity:needsIdentity(source)||setsNeedIdentity(code),
   connections:/\bCONNECTED\s*\(/i.test(source),permissions:permissionNames(source)});
  scope.outside=outside;
  scope.carriedValues=carried;
  let result:PageCodeResult;
  try{
   result=await deps.db.transaction(()=>withRecordReadScope(async()=>{
    // One page's taps save one at a time, in the order they arrive: a tap reads what the tap
    // before it saved (fast taps on +1 never lose one). Other pages and devices run alongside.
    const turn=actionTurnKey(actor,request);
    if(turn)await deps.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[turn]);
    // This sign-in's kept page values: read once, inside the turn lock (the tap before saved its own).
    const family=auditContext()?.sessionFamily;
    if(code.values&&canHold(actor.tenant_id,family,code.values.page))
     scope.held={values:await loadHeldValues(deps.db,actor.tenant_id,family,code.values.page,request.sessionId),
      typed:new Set(code.values.typed),owned:new Set(code.values.owned)};
    await scope.loadEventRecord();
    // Related values of the tapped row (@CartLine.Product.Name) are read here, with the
    // user's access: they used to be blank on the server (saved blank) while the screen showed them.
    await scope.loadRowMentions(rowMentionPaths(source),deps.db);
    // Rights on every Object the action names, asked in one query before its steps ask them one by one.
    if(new Set([...action.reads??[],...action.writes??[]]).size>1)
     await deps.records.primeAccess?.(actor.tenant_id,actor.user_id,action.reads??[],action.writes??[]);
    await action.run(scope);
    await scope.flush();
    // What it wrote is kept, in this same transaction (a failed action keeps nothing).
    if(scope.held&&code.values)await saveHeldValues(deps.db,actor.tenant_id,family!,
     heldWrites(code.values.page,request.sessionId,scope.stateChanges,scope.effects,COMPONENT_VALUES,COMPONENT_PROPERTIES));
    // The sets over what this tap changed, roll-ups and Flows included (setsToRead).
    // Not the records the shown rows point at (products of the grid): a tap would read hundreds
    // of them again; the page keeps them current from the saved rows and live changes.
    const lookups=withChildSets(code,set=>isShownLookup(set.parent?.key));
    // `allSets`: this page has no live stream, so its own answers are how it learns of other screens' saves.
    const readAgain=scope.written.size&&code.recordSets.length&&!options.allSets?await setsToRead(deps,actor,scope,code):undefined;
    const sets=scope.written.size&&code.recordSets.length?await loadSets(scope,code,deps,actor,
     new Set(code.recordSets.map(set=>set.key).filter(key=>!lookups.has(key)&&(!readAgain||readAgain.has(key))))):{};
    return {ok:true,changes:scope.changes,state:{...scope.stateChanges},effects:scope.effects,sets};
   })) as PageCodeResult;
  }catch(error){
   if(error instanceof DeviceStepNeeded)return {ok:false,needs:error.step,changes:[],state:{},effects:[],sets:{}};
   if(error instanceof OutsideStepNeeded){
    // Rolled back, lock released: run the callout / pause now, then the action again with its answer.
    if(steps>=MAX_OUTSIDE_STEPS)return {ok:false,error:'This action calls out or waits too many times; nothing was saved',
     changes:[],state:{},effects:[],sets:{}};
    try{outside.answers.set(error.key,await error.run());}
    catch(failed){return {ok:false,error:failed instanceof Error?failed.message:'The callout failed; nothing was saved',
     changes:[],state:{},effects:[],sets:{}};}
    continue;
   }
   // lock_timeout (sql-persistence.ts): the tap before this one is still saving; nothing was saved.
   if((error as {code?:unknown})?.code==='55P03')
    return {ok:false,error:'The till is still saving the previous tap; nothing was saved, please try again',
     changes:[],state:{},effects:[],sets:{}};
   return {ok:false,error:error instanceof Error?error.message:'The action failed; nothing was saved',
    changes:[],state:{},effects:[],sets:{}};
  }
  // EMAIL/SMS/WHATSAPP after the save committed, in order (same delivery service as before).
  // A failed message does not undo the committed save; it is reported with the result.
  const failed:string[]=[];
  for(const message of scope.messages){
   try{
    if(!deps.namedCredentials||!deps.rbac)throw Error('delivery service unavailable');
    await sendActionCommunication(deps.db as SqlPersistence,deps.rbac,deps.namedCredentials,actor.tenant_id,actor.user_id,
     message.channel,message.credential,message.values,randomUUID());
   }catch(error){failed.push(message.channel+': '+(error instanceof Error?error.message:'not sent'));}
  }
  return failed.length?{...result,error:'Saved, but not sent - '+failed.join('; ')}:result;
 }
}
const AGGREGATE_KINDS=new Set(['SUMIFS','COUNTIFS','AVERAGEIFS','MAXIFS','MINIFS']);
/** Totals for display formulas over rows the page does not hold: same `$.agg` as actions
 * (Record API, permissions), one read-only transaction for the whole batch. */
export async function pageCodeAggregates(deps:Deps,actor:Actor,request:PageCodeRequest,items:unknown):Promise<unknown[]>{
 if(!Array.isArray(items)||items.length>500)throw Error('Invalid aggregate request');
 const scope=await scopeFor(deps,actor,request,{identity:false,connections:false});
 return deps.db.transaction(()=>withRecordReadScope(async()=>{
  const values:unknown[]=new Array(items.length).fill(undefined);
  const parsed:Array<TotalItem|null>=items.map(raw=>{
   const item=(raw&&typeof raw==='object'?raw:{}) as {kind?:unknown;object?:unknown;field?:unknown;criteria?:unknown};
   if(typeof item.kind!=='string'||!AGGREGATE_KINDS.has(item.kind)||typeof item.object!=='string'||!key.test(item.object)
    ||typeof item.field!=='string'||(item.field!==''&&!key.test(item.field))||!Array.isArray(item.criteria)||item.criteria.length>20)
    return null;
   const criteria:Array<[string,unknown]>=[];
   for(const pair of item.criteria){
    // A criterion may be a one-level lookup path (Product.Category), as in lists.
    if(!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||!criteriaField.test(pair[0]))return null;
    criteria.push([pair[0],pair[1]]);
   }
   return {kind:item.kind,object:item.object,field:item.field,criteria};
  });
  parsed.forEach((item,index)=>{if(!item)values[index]={error:'Invalid aggregate'};});
  const aggregate=(deps.records as {aggregate?:unknown}).aggregate;
  if(typeof aggregate==='function'){
   // 1000 totals must not be 1000 statements: per-row totals become one GROUP BY each,
   // totals with the same filters share one statement.
   for(const plan of planTotals(parsed)){
    try{
     const result=await (deps.records as unknown as {aggregate(t:string,u:string,o:string,options:unknown):Promise<{values:unknown[];groups?:Array<{key:string;values:unknown[]}>}>})
      .aggregate(actor.tenant_id,actor.user_id,plan.object,{filters:plan.filters,aggregates:plan.aggregates,
       ...(plan.groupBy?{aggregateGroupBy:plan.groupBy}:{})});
     const groups=new Map((result.groups??[]).map(group=>[group.key.toLowerCase(),group.values]));
     for(const member of plan.members)
      values[member.index]=(plan.groupBy?groups.get(member.groupValue!.toLowerCase())??result.values:result.values)[member.column];
    }catch(error){
     // Said for each of its totals (shown as an error on the page, never as 0).
     for(const member of plan.members)values[member.index]={error:error instanceof Error?error.message:'Total unavailable'};
    }
   }
  }
  // Without a database engine (test doubles): one at a time, as the page code does.
  for(let index=0;index<parsed.length;index++){
   const item=parsed[index];
   if(!item||values[index]!==undefined)continue;
   try{values[index]=await scope.agg(item.kind,item.object,item.field,item.criteria);}
   catch(error){values[index]={error:error instanceof Error?error.message:'Total unavailable'};}
  }
  return values;
 }));
}
const criteriaField=/^[A-Za-z][A-Za-z0-9_]{0,79}(?:\.[A-Za-z][A-Za-z0-9_]{0,79})?$/;
type TotalItem={kind:string;object:string;field:string;criteria:Array<[string,unknown]>};
type TotalPlan={object:string;filters:RecordFilter[];groupBy?:string;
 aggregates:Array<{kind:'COUNT'|'SUM'|'AVG'|'MIN'|'MAX';field?:string}>;
 members:Array<{index:number;column:number;groupValue?:string}>};
/**
 * The statements for a batch of totals.
 * - Totals that differ only in one criterion whose values are record Ids (a total per shown
 *   row, e.g. SUMIFS(InvoiceLine, Quantity, Product, @Product.Id) on 60 cards) are ONE
 *   GROUP BY over those Ids (100 per statement).
 * - Totals with the same Object and filters share one statement (one column each).
 */
export function planTotals(items:ReadonlyArray<TotalItem|null>):TotalPlan[]{
 const plans:TotalPlan[]=[];
 const done=new Set<number>();
 const column=(plan:TotalPlan,item:TotalItem)=>{
  const kind=AGGREGATE_KIND[item.kind]!;
  let at=plan.aggregates.findIndex(entry=>entry.kind===kind&&(kind==='COUNT'||entry.field===item.field));
  if(at<0){plan.aggregates.push(kind==='COUNT'?{kind}:{kind,field:item.field});at=plan.aggregates.length-1;}
  return at;
 };
 // Per-row families.
 const families=new Map<string,number[]>();
 items.forEach((item,index)=>{
  if(!item)return;
  item.criteria.forEach(([field,value],position)=>{
   if(field.includes('.')||typeof value!=='string'||!uuid.test(value))return;
   const masked=item.criteria.map((pair,at)=>at===position?[pair[0],'*']:pair);
   const family=JSON.stringify([item.object,position,masked]);
   families.set(family,[...(families.get(family)??[]),index]);
  });
 });
 for(const [family,indexes] of [...families].sort((a,b)=>b[1].length-a[1].length)){
  const members=indexes.filter(index=>!done.has(index));
  if(members.length<3)continue;
  const position=JSON.parse(family)[1] as number;
  for(let start=0;start<members.length;start+=100){
   const chunk=members.slice(start,start+100);
   const first=items[chunk[0]!]!;
   const groupBy=first.criteria[position]![0];
   const ids=[...new Set(chunk.map(index=>String(items[index]!.criteria[position]![1])))];
   const others=first.criteria.filter((_,at)=>at!==position);
   const plan:TotalPlan={object:first.object,groupBy,aggregates:[],members:[],
    filters:[...criteriaFilters(others),{field:groupBy,operator:'in',value:ids}]};
   for(const index of chunk){
    const item=items[index]!;
    plan.members.push({index,column:column(plan,item),groupValue:String(item.criteria[position]![1])});
    done.add(index);
   }
   plans.push(plan);
  }
 }
 // Same Object and filters: one statement.
 const shared=new Map<string,TotalPlan>();
 items.forEach((item,index)=>{
  if(!item||done.has(index))return;
  let filters:RecordFilter[];
  try{filters=criteriaFilters(item.criteria);}catch{return;}
  const id=JSON.stringify([item.object,filters]);
  let plan=shared.get(id);
  if(!plan||plan.aggregates.length>=50){plan={object:item.object,filters,aggregates:[],members:[]};shared.set(id,plan);plans.push(plan);}
  plan.members.push({index,column:column(plan,item)});
  done.add(index);
 });
 return plans;
}
/** All record sets of a page, for page open (with the page's first state). */
/** `shownOnly`: just the sets held for the rows on screen (another category, a search):
 * the other sets did not change and are not read again. */
/** `objects`: just the sets over these Objects, and the sets held for their rows (another part of
 * the page, a popup, saved them). */
export async function loadPageRecordSets(deps:Deps,actor:Actor,code:ServerPageCode,request:PageCodeRequest,
 options:{shownOnly?:boolean;objects?:readonly string[]}={}){
 if(!code.recordSets.length)return {};
 const scope=await scopeFor(deps,actor,request,{identity:setsNeedIdentity(code),connections:false});
 // The page names the shown rows that changed: only their sets are read (the others keep their rows).
 const names=options.objects?new Set([...dependentObjects(await objectLinks(deps.db,actor.tenant_id),options.objects)]
  .map(name=>name.toLowerCase())):null;
 const onlyKeys=options.shownOnly?withChildSets(code,set=>Boolean(set.parent?.key.startsWith(SHOWN_ROWS)
  &&request.shown&&set.parent.key.slice(SHOWN_ROWS.length) in request.shown))
  :names?withChildSets(code,set=>names.has(set.object.toLowerCase())):undefined;
 if(onlyKeys&&!onlyKeys.size)return {};
 return deps.db.transaction(()=>withRecordReadScope(()=>loadSets(scope,code,deps,actor,onlyKeys)));
}

/**
 * The steps after a WAIT, when the scheduled job runs: the saved continuation formula is
 * converted by the same page converter into one action function and run like a tap (one
 * transaction, callouts outside it, messages after commit). No other formula engine.
 */
export async function runPageCodeContinuation(deps:Deps&{flow?:(actor:Actor,name:string)=>Promise<void>},actor:Actor,job:{
 formula:string;variables:Record<string,unknown>;sessionId:string;
 scope:{rowObject?:unknown;recordId?:unknown;timeZone?:unknown;state?:unknown}}):Promise<PageCodeResult>{
 const rowObject=typeof job.scope.rowObject==='string'&&key.test(job.scope.rowObject)?job.scope.rowObject:'';
 const code=compileActionNode(parseFormula(job.formula),rowObject,'',null,{carried:Object.keys(job.variables)});
 // Built here from the saved formula by the converter, checked and run in its own V8 isolate:
 // the formula library and `$` are made in there, the call has a time limit, and the steps it
 // takes run here, in this action's transaction.
 const run=legacyExpression(code.js,'scheduled page action') as
  (scope:unknown)=>Promise<void>;
 const server:ServerPageCode={actions:{resume:{data:true,reads:code.reads,writes:code.writes,ui:code.ui,run}},recordSets:[]};
 const request=parsePageCodeRequest({sessionId:job.sessionId,state:job.scope.state,
  event:{recordId:job.scope.recordId},rowObject,timeZone:job.scope.timeZone});
 const result=await executePageCodeAction(deps,actor,server,'resume',request,code.js,{carried:job.variables});
 if(!result.ok)return result;
 // FLOW after a WAIT: an Autolaunched Flow, run after the save (as the button would).
 for(const effect of result.effects){
  if(effect.name==='FLOW'&&deps.flow)await deps.flow(actor,String(effect.args[0]??''));
  else if(effect.name!=='FLOW')throw Error(effect.name+' cannot run after WAIT');
 }
 return result;
}
