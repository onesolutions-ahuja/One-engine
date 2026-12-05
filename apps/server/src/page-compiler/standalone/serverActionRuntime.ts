/**
 * The server side of a page's data actions: the page.server.js of a tenant's newest standalone
 * build, run inside ONE transaction with the user's own record rights.
 *
 * The code comes from the build the server made (never from the browser). It is plain
 * TypeScript with no imports, checked before it runs and loaded in its own node:vm context
 * (see script-sandbox.ts), where only `db` (the record API, scoped to this transaction) and
 * `input` (the page's values, the record, the tap, the session, the device) are given to it.
 * Any failure rolls everything back.
 *
 * Steps that need the person or the device (a question, a position) come back as `needs`: the
 * transaction is rolled back, the browser answers, and the same action runs again from the start
 * with that answer. Nothing is ever done twice.
 */
import type {SqlPersistence} from '../../system-files/sql-persistence.js';
import type {RecordEngine} from '../../system-files/record-engine.js';
import type {RbacEngine} from '../../system-files/rbac-engine.js';
import {permissionCheck} from '../../system-files/rbac-engine.js';
import type {RecordFilter} from '../../object-engine/QueryBuilder.js';
import {RECORD_SET_LIMIT,criteriaFilters,deviceKeyPattern,findDeviceTill} from '../../system-support/page-code-runtime.js';
import {withRecordReadScope} from '../../system-support/record-read-scope.js';
import {trustedFormulaSession} from '../../system-support/formula-data-action-runtime.js';
import {loadConnectionSnapshot} from '../../system-support/tenant-connections.js';
import {toPairs} from '../code/formulaLibrary.js';
import {compileSandboxModule,runSandboxModule,sandboxDeadline,SANDBOX_TIMEOUT_MS,
 type SandboxDeadline,type SandboxedModule} from '../../system-support/script-sandbox.js';

type Actor={tenant_id:string;user_id:string};
type Row=Record<string,unknown>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** A criterion field: one level of lookup is allowed (Product.Category), as in lists. */
const criteriaField=/^[A-Za-z][A-Za-z0-9_]{0,79}(?:\.[A-Za-z][A-Za-z0-9_]{0,79})?$/;
const pagePattern=/^[A-Za-z0-9_.-]{1,120}$/;
const actionPattern=/^[A-Za-z0-9_.-]{1,160}$/;
const clientPattern=/^[A-Za-z0-9-]{8,64}$/;

export type ServerActionChange={objectApiName:string;operation:'create'|'update'|'delete';record:Row};
/** One step the browser applies, in order: {go}, {print}, {set}, {dialog}, {lockscreen}. */
export type ServerActionEffect=Record<string,unknown>;
export type ServerActionAnswer={ok:boolean;error?:string;
 /** A step only the browser can answer: nothing was saved, the action runs again with it. */
 needs?:{kind:string;message?:string};
 effects:ServerActionEffect[];changes:ServerActionChange[]};

export type ServerActionRequest={page:string;action:string;
 /** This window's id: its own live change is not read back. */
 clientId?:string;
 /** This tap's id (made once per tap): the same id again gets the same answer, run once. */
 requestId?:string;
 input:{values:Record<string,unknown>;recordId:string;rowObject:string;
  event:{value?:unknown;index?:unknown;label?:unknown};sessionId:string;deviceKey?:string;
  answers:Record<string,boolean>;device:Record<string,unknown>}};

export type ServerActionDeps={
 db:Pick<SqlPersistence,'transaction'|'query'>;
 records:RecordEngine;
 rbac?:Pick<RbacEngine,'allowedMany'>;
};

const scalar=(value:unknown):boolean=>value===null||['string','number','boolean'].includes(typeof value);

/** The body of POST /api/apps/:appId/actions, checked: names, page values, the tap, the answers. */
export function parseServerActionRequest(body:unknown):ServerActionRequest{
 const raw=(body&&typeof body==='object'&&!Array.isArray(body)?body:{}) as Record<string,unknown>;
 if(typeof raw.page!=='string'||!pagePattern.test(raw.page))throw Error('Invalid page');
 if(typeof raw.action!=='string'||!actionPattern.test(raw.action))throw Error('Invalid action');
 const given=(raw.input&&typeof raw.input==='object'&&!Array.isArray(raw.input)?raw.input:{}) as Record<string,unknown>;
 const values:Record<string,unknown>=Object.create(null);
 if(given.values&&typeof given.values==='object'&&!Array.isArray(given.values))
  for(const [name,value] of Object.entries(given.values as Record<string,unknown>).slice(0,500))
   if(key.test(name)&&scalar(value))values[name]=value;
 const event=(given.event&&typeof given.event==='object'&&!Array.isArray(given.event)?given.event:{}) as Record<string,unknown>;
 const answers:Record<string,boolean>=Object.create(null);
 if(given.answers&&typeof given.answers==='object'&&!Array.isArray(given.answers))
  for(const [name,value] of Object.entries(given.answers as Record<string,unknown>))
   if(name==='confirm'&&typeof value==='boolean')answers[name]=value;
 const device:Record<string,unknown>=Object.create(null);
 const position=(given.device as {LOCATION?:unknown}|undefined)?.LOCATION as
  {latitude?:unknown;longitude?:unknown}|undefined;
 if(position&&typeof position==='object'&&Number.isFinite(Number(position.latitude))
  &&Number.isFinite(Number(position.longitude)))
  device.LOCATION={latitude:Number(position.latitude),longitude:Number(position.longitude)};
 return {page:raw.page,action:raw.action,
  ...(typeof raw.clientId==='string'&&clientPattern.test(raw.clientId)?{clientId:raw.clientId}:{}),
  ...(typeof raw.requestId==='string'&&clientPattern.test(raw.requestId)
   ?{requestId:raw.requestId}:{}),
  input:{values,
   recordId:typeof given.recordId==='string'&&uuid.test(given.recordId)?given.recordId:'',
   rowObject:typeof given.rowObject==='string'&&key.test(given.rowObject)?given.rowObject:'',
   event:{...(scalar(event.value)&&event.value!==null?{value:event.value}:{}),
    ...(typeof event.index==='number'&&Number.isFinite(event.index)?{index:event.index}:{}),
    ...(typeof event.label==='string'?{label:event.label.slice(0,200)}:{})},
   sessionId:typeof given.sessionId==='string'&&given.sessionId.length<=80?given.sessionId:'',
   ...(typeof given.deviceKey==='string'&&deviceKeyPattern.test(given.deviceKey)?{deviceKey:given.deviceKey}:{}),
   answers,device}};
}

type PageActions=Record<string,(db:unknown,input:unknown)=>Promise<{effects?:unknown}>>;
type PageModule={actions:PageActions;module:SandboxedModule};
type Compiled=ReturnType<typeof compileSandboxModule>;
/** One page's module per build: checked and compiled once, loaded in a fresh sandbox per tap. */
const compiled=new Map<string,Map<string,Compiled>>();
const MAX_BUILDS=50;

/** The page's code for one build: checked (no process, no require, no Function, …), compiled once. */
function pageScript(build:string,page:string,text:string):Compiled{
 let pages=compiled.get(build);
 if(!pages){
  pages=new Map();
  compiled.set(build,pages);
  if(compiled.size>MAX_BUILDS)compiled.delete(compiled.keys().next().value!);
 }
 const hit=pages.get(page);
 if(hit)return hit;
 const script=compileSandboxModule(text,'page.server.js');
 pages.set(page,script);
 return script;
}

const actionsOf=(exports:Record<string,unknown>):PageActions=>
 exports.actions&&typeof exports.actions==='object'?exports.actions as PageActions:{};

/** Load one page's actions in a sandbox of their own (the same code a tap runs). */
export function serverActionsOf(build:string,page:string,text:string):PageModule{
 const module=runSandboxModule(pageScript(build,page,text));
 return {actions:actionsOf(module.exports),module};
}

/** Run one action of one page's data actions: ONE transaction, all of it or none. */
export async function runServerAction(deps:ServerActionDeps,actor:Actor,build:string,
 modules:Readonly<Record<string,string>>,request:ServerActionRequest):Promise<ServerActionAnswer>{
 const text=modules[request.page];
 if(typeof text!=='string'||!text.trim())
  return {ok:false,error:'This page has no server actions',effects:[],changes:[]};
 let page:PageModule;
 try{page=serverActionsOf(build,request.page,text);}
 catch(error){
  return {ok:false,error:'This build cannot run: '+(error instanceof Error?error.message:'invalid code'),
   effects:[],changes:[]};
 }
 const action=page.actions[request.action];
 if(typeof action!=='function')
  return {ok:false,error:'This action is not a server action',effects:[],changes:[]};
 // The same tap sent twice (a double tap, a retried request): its own answer, nothing runs twice.
 const started=await startActionRequest(deps,actor.tenant_id,request);
 if(started.state==='done')return started.answer;
 if(started.state==='busy')
  return {ok:false,error:'That action is already running; nothing was done twice',effects:[],
   changes:[]};
 const permissions=[...new Set([...String(action).matchAll(/permissions\.includes\(\s*["']([^"']{1,80})["']\s*\)/g)]
  .map(match=>match[1]!))].slice(0,50);
 const changes:ServerActionChange[]=[];
 // The whole action has a time limit: a step that reads or writes records checks it, so a loop
 // stops instead of holding the transaction open.
 const deadline=sandboxDeadline();
 let answer:ServerActionAnswer;
 try{
  const effects=(await deps.db.transaction(()=>withRecordReadScope(async()=>{
   // This window's own save: its live event can be told apart (the page does not read it back).
   if(request.clientId)
    await deps.db.query('SELECT set_config($1,$2,true)',['une.client_id',request.clientId]);
   const input=await actionInput(deps,actor,request,permissions);
   // The action's code runs in the sandbox (only db and input there), and the call itself is
   // timed: a loop inside it stops instead of freezing the server.
   const ran=await (page.module.call(action,
    [serverDb(deps.records,actor,changes,deadline),input],SANDBOX_TIMEOUT_MS) as
    Promise<{effects?:unknown}>);
   deadline.check();
   return cleanEffects(ran?.effects);
  }))) as ServerActionEffect[];
  answer={ok:true,effects,changes};
 }catch(error){
  // The transaction rolled back: nothing was saved, so nothing is reported as changed.
  const needs=(error as {needs?:unknown}).needs;
  if(needs&&typeof needs==='object'){
   const step=needs as {kind?:unknown;message?:unknown};
   answer={ok:false,needs:{kind:String(step.kind??'').slice(0,40),
    message:typeof step.message==='string'?step.message.slice(0,500):''},effects:[],changes:[]};
  }else{
   answer={ok:false,error:error instanceof Error?error.message:'The action failed; nothing was saved',
    effects:[],changes:[]};
  }
 }
 await rememberActionRequest(deps,actor.tenant_id,request,answer);
 return answer;
}

/** How long a tap's id is kept: a repeat after this is a new tap. */
const REQUEST_TTL="interval '10 minutes'";

type Started={state:'run'}|{state:'done';answer:ServerActionAnswer}|{state:'busy'};

/**
 * Claim a tap's request id before running it. The row is written outside the action's
 * transaction, so another window's copy of the same tap sees it and waits for the answer
 * instead of saving twice. A row whose answer never came is treated as free after 10 minutes.
 */
async function startActionRequest(deps:ServerActionDeps,tenantId:string,
 request:ServerActionRequest):Promise<Started>{
 if(!request.requestId)return {state:'run'};
 try{
  const found=await deps.db.query<{answer:ServerActionAnswer|null}>(
   'SELECT answer FROM md_action_request WHERE tenant_id=$1 AND request_id=$2',
   [tenantId,request.requestId]);
  const kept=found.rows[0];
  if(kept){
   if(kept.answer)return {state:'done',answer:kept.answer};
   // Another copy of this tap is running: its answer is this tap's answer too.
   for(let wait=0;wait<40;wait++){
    await new Promise(resolve=>setTimeout(resolve,250));
    const again=await deps.db.query<{answer:ServerActionAnswer|null}>(
     'SELECT answer FROM md_action_request WHERE tenant_id=$1 AND request_id=$2',
     [tenantId,request.requestId]);
    const answer=again.rows[0]?.answer;
    if(answer)return {state:'done',answer};
   }
   return {state:'busy'};
  }
  const claimed=await deps.db.query<{request_id:string}>(
   'INSERT INTO md_action_request(tenant_id,request_id,page,action) VALUES($1,$2,$3,$4) '
   +'ON CONFLICT (tenant_id,request_id) DO NOTHING RETURNING request_id',
   [tenantId,request.requestId,request.page,request.action]);
  if(!claimed.rows.length)return {state:'busy'};
  await deps.db.query('DELETE FROM md_action_request WHERE tenant_id=$1 AND started_at < now() - '
   +REQUEST_TTL,[tenantId]);
  return {state:'run'};
 }catch(error){
  // A deployment without the guard's table still runs its actions (it only loses the guard).
  console.error('action request id not kept: '+(error instanceof Error?error.message:String(error)));
  return {state:'run'};
 }
}

/** Keep the answer for the tap's id. A step that asks the person is not kept: it runs again. */
async function rememberActionRequest(deps:ServerActionDeps,tenantId:string,
 request:ServerActionRequest,answer:ServerActionAnswer):Promise<void>{
 if(!request.requestId)return;
 try{
  if(answer.needs||!answer.ok){
   // Nothing was saved (the action rolled back): the same tap may try again at once.
   await deps.db.query('DELETE FROM md_action_request WHERE tenant_id=$1 AND request_id=$2',
    [tenantId,request.requestId]);
   return;
  }
  await deps.db.query('UPDATE md_action_request SET answer=$3::jsonb '
   +'WHERE tenant_id=$1 AND request_id=$2',
   [tenantId,request.requestId,JSON.stringify(answer)]);
 }catch(error){
  console.error('action answer not kept: '+(error instanceof Error?error.message:String(error)));
 }
}

/** What the action is given: page values, the tapped row (read again), the user, the till. */
async function actionInput(deps:ServerActionDeps,actor:Actor,request:ServerActionRequest,
 permissions:readonly string[]):Promise<Record<string,unknown>>{
 const input:Record<string,unknown>={
  values:request.input.values,recordId:request.input.recordId,rowObject:request.input.rowObject,
  event:request.input.event,sessionId:request.input.sessionId,deviceKey:request.input.deviceKey??'',
  answers:request.input.answers,device:request.input.device,
 };
 const [identity,connections,allowed]=await Promise.all([
  trustedFormulaSession(deps.db as never,actor).catch(()=>null),
  loadConnectionSnapshot(deps.db as never,actor.tenant_id).catch(()=>null),
  deps.rbac&&permissions.length
   ?deps.rbac.allowedMany(actor.tenant_id,actor.user_id,permissions.map(permissionCheck)).catch(()=>[])
   :Promise.resolve([] as boolean[]),
 ]);
 if(identity){
  input.user=identity.user;
  input.company=identity.tenant.company;
  input.tenantId=actor.tenant_id;
 }
 input.permissions=permissions.filter((_,at)=>allowed[at]===true);
 input.connections=connections??{};
 // The tapped row is read again with the user's rights: nothing about it comes from the browser.
 if(request.input.recordId&&request.input.rowObject){
  try{input.row=await deps.records.get(actor.tenant_id,actor.user_id,request.input.rowObject,request.input.recordId);}
  catch{input.row={};}
 }
 if(request.input.deviceKey){
  input.till=await findDeviceTill(deps.records,actor,request.input.deviceKey).catch(()=>null)??{};
 }
 return input;
}

/** Only the steps the browser knows: in order, a name and plain values. */
function cleanEffects(value:unknown):ServerActionEffect[]{
 if(!Array.isArray(value))return [];
 const out:ServerActionEffect[]=[];
 for(const item of value.slice(0,50)){
  if(!item||typeof item!=='object'||Array.isArray(item))continue;
  const effect=item as Record<string,unknown>;
  if(typeof effect.go==='string'&&effect.go.length<=500)out.push({go:effect.go});
  else if(effect.go===-1)out.push({go:-1});
  else if(effect.print&&typeof effect.print==='object'){
   const print=effect.print as {template?:unknown;value?:unknown};
   const printed=JSON.stringify(print.value??null);
   out.push({print:{template:String(print.template??'').slice(0,120),
    value:printed.length<=16000?print.value??null:null}});
  }else if(effect.set&&typeof effect.set==='object'){
   const set=effect.set as {component?:unknown;property?:unknown;value?:unknown};
   if(typeof set.component!=='string'||!key.test(set.component))continue;
   if(typeof set.property!=='string'||!key.test(set.property))continue;
   out.push({set:{component:set.component,property:set.property,
    value:scalar(set.value)?set.value:String(set.value??'')}});
  }else if(effect.dialog&&typeof effect.dialog==='object'){
   const dialog=effect.dialog as {kind?:unknown;message?:unknown};
   out.push({dialog:{kind:dialog.kind==='info'?'info':'info',
    message:String(dialog.message??'').slice(0,2000)}});
  }else if(effect.lockscreen===true)out.push({lockscreen:true});
 }
 return out;
}

/** `{Field: value}` -> checked field/value pairs (a lookup path is a field too, as in lists). */
function pairsOf(where:unknown):Array<[string,unknown]>{
 const pairs=toPairs(where as Record<string,unknown>);
 if(pairs.length>20)throw Error('Too many criteria');
 for(const [field] of pairs)if(typeof field!=='string'||!criteriaField.test(field))
  throw Error('Invalid criteria field '+String(field));
 return pairs;
}

const valuesOf=(values:unknown):Row=>{
 const out:Row=Object.create(null);
 for(const [field,value] of Object.entries((values??{}) as Record<string,unknown>)){
  if(!key.test(field))throw Error('Invalid field '+field);
  out[field]=value;
 }
 return out;
};

const objectOf=(object:unknown):string=>{
 if(typeof object!=='string'||!key.test(object))throw Error('Invalid Object '+String(object));
 return object;
};

/** The record API a server action is given: every call is one of the user's own record calls. */
function serverDb(records:RecordEngine,actor:Actor,changes:ServerActionChange[],
 deadline?:SandboxDeadline){
 const filtersOf=(where:unknown):RecordFilter[]=>criteriaFilters(pairsOf(where));
 const read=async(object:string,where:unknown,limit:number):Promise<Row[]>=>{
  deadline?.check();
  const page=(await records.list(actor.tenant_id,actor.user_id,object,limit,0,
   {filters:filtersOf(where)})) as {records:Row[]};
  return page.records;
 };
 const list=(object:unknown,where:unknown={})=>read(objectOf(object),where,RECORD_SET_LIMIT);
 const get=async(object:unknown,where:unknown={}):Promise<Row>=>{
  deadline?.check();
  const name=objectOf(object);
  const pairs=pairsOf(where);
  if(pairs.length===1&&pairs[0]![0]==='Id'){
   const id=pairs[0]![1];
   if(typeof id!=='string'||!uuid.test(id))return {};
   try{return await records.get(actor.tenant_id,actor.user_id,name,id) as Row;}
   catch{return {};}
  }
  return (await read(name,where,1))[0]??{};
 };
 const total=async(kind:'COUNT'|'SUM'|'AVG'|'MIN'|'MAX',object:string,field:string,where:unknown)=>{
  deadline?.check();
  const filters=filtersOf(where);
  const engine=records as unknown as {aggregate?:(t:string,u:string,o:string,options:unknown)=>
   Promise<{values:unknown[]}>};
  if(typeof engine.aggregate==='function'){
   const answer=await engine.aggregate(actor.tenant_id,actor.user_id,object,
    {filters,aggregates:[kind==='COUNT'?{kind}:{kind,field}]});
   const value=Number(answer.values[0]);
   return Number.isFinite(value)?value:0;
  }
  // A record engine without database totals (a test double): the rows are added up here.
  const rows=await read(object,where,RECORD_SET_LIMIT);
  if(kind==='COUNT')return rows.length;
  const numbers=rows.map(row=>Number(row[field]??0)).filter(value=>Number.isFinite(value));
  if(kind==='SUM')return numbers.reduce((sum,value)=>sum+value,0);
  if(!numbers.length)return 0;
  if(kind==='AVG')return numbers.reduce((sum,value)=>sum+value,0)/numbers.length;
  if(kind==='MIN')return Math.min(...numbers);
  return Math.max(...numbers);
 };
 const saved=async(object:string,id:string,operation:'create'|'update'):Promise<Row>=>{
  let row:Row={Id:id};
  try{row=await records.get(actor.tenant_id,actor.user_id,object,id) as Row;}
  catch{/* a write-only user keeps the Id */}
  changes.push({objectApiName:object,operation,record:row});
  return row;
 };
 return {
  get,
  list,
  count:(object:unknown,where:unknown={})=>total('COUNT',objectOf(object),'',where),
  sum:(object:unknown,field:unknown,where:unknown={})=>total('SUM',objectOf(object),fieldOf(field),where),
  average:(object:unknown,field:unknown,where:unknown={})=>total('AVG',objectOf(object),fieldOf(field),where),
  min:(object:unknown,field:unknown,where:unknown={})=>total('MIN',objectOf(object),fieldOf(field),where),
  max:(object:unknown,field:unknown,where:unknown={})=>total('MAX',objectOf(object),fieldOf(field),where),
  async create(object:unknown,values:unknown):Promise<Row>{
   deadline?.check();
   const name=objectOf(object);
   const id=String(await records.create(actor.tenant_id,actor.user_id,name,valuesOf(values)));
   return saved(name,id,'create');
  },
  async update(object:unknown,id:unknown,values:unknown):Promise<Row>{
   deadline?.check();
   const name=objectOf(object);
   if(typeof id!=='string'||!uuid.test(id))throw Error('UPDATERECORD needs a record Id');
   await records.update(actor.tenant_id,actor.user_id,name,id,valuesOf(values));
   return saved(name,id,'update');
  },
  async remove(object:unknown,id:unknown):Promise<void>{
   deadline?.check();
   const name=objectOf(object);
   if(typeof id!=='string'||!uuid.test(id))throw Error('DELETERECORD needs a record Id');
   await records.remove(actor.tenant_id,actor.user_id,name,id);
   changes.push({objectApiName:name,operation:'delete',record:{Id:id}});
  },
  async updateWhere(object:unknown,where:unknown,values:unknown):Promise<number>{
   const name=objectOf(object);
   const rows=await read(name,where,RECORD_SET_LIMIT);
   const values2=valuesOf(values);
   for(const row of rows){
    const id=String(row.Id??'');
    if(!uuid.test(id))throw Error('UPDATERECORD needs a record Id');
    await records.update(actor.tenant_id,actor.user_id,name,id,values2);
    await saved(name,id,'update');
   }
   return rows.length;
  },
  async removeWhere(object:unknown,where:unknown):Promise<number>{
   const name=objectOf(object);
   const rows=await read(name,where,RECORD_SET_LIMIT);
   for(const row of rows){
    const id=String(row.Id??'');
    if(!uuid.test(id))throw Error('DELETERECORD needs a record Id');
    await records.remove(actor.tenant_id,actor.user_id,name,id);
    changes.push({objectApiName:name,operation:'delete',record:{Id:id}});
   }
   return rows.length;
  },
 };
}

const fieldOf=(field:unknown):string=>{
 if(typeof field!=='string'||!criteriaField.test(field))throw Error('Invalid field '+String(field));
 return field;
};

/** The page formula total -> the database total. */
const TOTAL_KINDS:Readonly<Record<string,'COUNT'|'SUM'|'AVG'|'MIN'|'MAX'>>={COUNTIFS:'COUNT',
 SUMIFS:'SUM',AVERAGEIFS:'AVG',MINIFS:'MIN',MAXIFS:'MAX'};

/**
 * The totals a page shows (SUMIFS/COUNTIFS in its display formulas), answered in the page-open
 * batch: the database adds them up, so no whole table is read only to add it up. Each total's
 * failure is reported for that total alone (shown as an error, never as 0).
 */
export async function pageTotals(records:RecordEngine,actor:Actor,items:unknown):Promise<unknown[]>{
 const list=Array.isArray(items)?items.slice(0,25):[];
 return Promise.all(list.map(async item=>{
  try{
   const total=(item&&typeof item==='object'?item:{}) as {kind?:unknown;object?:unknown;
    field?:unknown;criteria?:unknown};
   const kind=typeof total.kind==='string'?TOTAL_KINDS[total.kind]:undefined;
   if(!kind)throw Error('Invalid total');
   const object=objectOf(total.object);
   const field=kind==='COUNT'?'':fieldOf(total.field);
   const criteria=Array.isArray(total.criteria)?total.criteria:[];
   if(criteria.length>20)throw Error('Invalid total');
   const filters:RecordFilter[]=[];
   for(const pair of criteria){
    if(!Array.isArray(pair)||pair.length!==2)throw Error('Invalid total');
    const [name,value]=pair as [unknown,unknown];
    if(typeof name!=='string'||!criteriaField.test(name))throw Error('Invalid total');
    filters.push(...criteriaFilters([[name,value]]));
   }
   const answer=await (records as unknown as {aggregate(t:string,u:string,o:string,options:unknown):
    Promise<{values:unknown[]}>}).aggregate(actor.tenant_id,actor.user_id,object,
    {filters,aggregates:[kind==='COUNT'?{kind}:{kind,field}]});
   const value=Number(answer.values[0]);
   return Number.isFinite(value)?value:0;
  }catch(error){return {error:error instanceof Error?error.message:'Total unavailable'};}
 }));
}
