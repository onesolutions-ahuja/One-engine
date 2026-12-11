/**
 * The server side of a page's data actions: the page.server.js of a tenant's newest standalone
 * build, run inside ONE transaction with the user's own record rights.
 *
 * The code comes from the build the server made (never from the browser). It is plain
 * TypeScript with no imports; it is checked before it runs, then loaded in its own V8 ISOLATE
 * (see script-sandbox.ts), where `db` (the record API, scoped to this transaction) and `input`
 * (the page's values, the record, the tap, the session, the device) are built IN THERE from
 * JSON text: no host object ever enters the isolate. Any failure rolls everything back.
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
import {serverSteps} from './serverSteps.js';
import {randomUUID} from 'node:crypto';
// The same services the page-code runtime uses: a message and a Flow run AFTER the commit, a PDF
// and a guest link run INSIDE the action (their result is used by the formula), and a callout runs
// outside it (system-support/page-code-runtime.ts:636-654, 893-903).
import {sendActionCommunication} from '../../system-support/action-formula-communication-service.js';
import {runActionCallout} from '../../system-support/action-formula-callout-service.js';
import {FlowRecordQuery} from '../../system-files/flow-record-query.js';
import type {GuestAccessService} from '../../system-support/guest-access-service.js';
import type {NamedCredentialService} from '../../system-support/named-credential-service.js';
import {runSandboxedAction,sandboxDeadline,withSandboxSlot,SANDBOX_TIMEOUT_MS,
 type SandboxDeadline} from '../../system-support/script-sandbox.js';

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
 /** This site's address, seen by the server: a guest link is made for it. */
 origin?:string;
 /** This tap's id (made once per tap): the same id again gets the same answer, run once. */
 requestId?:string;
 input:{values:Record<string,unknown>;recordId:string;rowObject:string;
  event:{value?:unknown;index?:unknown;label?:unknown};sessionId:string;deviceKey?:string;
  answers:Record<string,boolean>;device:Record<string,unknown>}};

export type ServerActionDeps={
 db:Pick<SqlPersistence,'transaction'|'query'>;
 records:RecordEngine;
 rbac?:Pick<RbacEngine,'allowedMany'>;
 /** The same services page-code-runtime uses (893-903): messages and Flows after the commit, a
  * PDF and a guest link inside the action (their result is used). */
 namedCredentials?:NamedCredentialService;
 guests?:Pick<GuestAccessService,'link'>;
 flows?:{execute(tenantId:string,apiName:string,userId:string,inputs:unknown):Promise<unknown>};
 pdf?:(actor:{tenant_id:string;user_id:string},template:unknown,recordId:unknown)=>Promise<unknown>;
};

const scalar=(value:unknown):boolean=>value===null||['string','number','boolean'].includes(typeof value);

/** The body of POST /api/apps/:appId/actions, checked: names, page values, the tap, the answers. */
export function parseServerActionRequest(body:unknown,seen:{origin?:unknown}={}):ServerActionRequest{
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
  ...(typeof seen.origin==='string'&&/^https?:\/\/[A-Za-z0-9.:-]{1,200}$/.test(seen.origin)
   ?{origin:seen.origin}:{}),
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

/**
 * The permissions an action names. Its own source is read INSIDE the isolate (nothing of the
 * server is there), and only these names are asked of RBAC.
 */
const permissionsOf=(source:string):string[]=>[...new Set(
 [...source.matchAll(/permissions\.includes\(\s*["']([^"']{1,80})["']\s*\)/g)].map(match=>match[1]!))]
 .slice(0,50);

/** Run one action of one page's data actions: ONE transaction, all of it or none. */
export async function runServerAction(deps:ServerActionDeps,actor:Actor,_build:string,
 modules:Readonly<Record<string,string>>,request:ServerActionRequest):Promise<ServerActionAnswer>{
 const text=modules[request.page];
 if(typeof text!=='string'||!text.trim())
  return {ok:false,error:'This page has no server actions',effects:[],changes:[]};
 if(!request.action.includes('.'))
  return {ok:false,error:'This action is not a server action',effects:[],changes:[]};
 // The same tap sent twice (a double tap, a retried request): its own answer, nothing runs twice.
 const started=await startActionRequest(deps,actor,request);
 if(started.state==='done')return started.answer;
 if(started.state==='busy')
  return {ok:false,error:'That action is already running; nothing was done twice',effects:[],
   changes:[]};
 // The whole action has a time limit: a step that reads or writes records checks it, so a loop
 // stops instead of holding the transaction open.
 const deadline=sandboxDeadline();
 let answer:ServerActionAnswer={ok:false,error:'The action did not run; nothing was saved',
  effects:[],changes:[]};
 // A callout rolls the transaction back, runs OUTSIDE it on the server, and the action starts
 // again from the start with its answer (page-code-runtime.ts:869-886): same tap, same save.
 const outside:PostCommit={queue:[],answers:new Map()};
 for(let attempt=0;;attempt++){
  // Every attempt collects its own work again: a rolled back attempt sends no message and runs
  // no Flow, no PDF and no guest link.
  const collected:PostCommitStep[]=[];
  const changes:ServerActionChange[]=[];
  // The n-th callout of THIS run: the same n on the run that answers it (page-code-runtime:639).
  const seenCallouts={n:0};
  // What the action may call: every record call it makes is one of the user's own, and it
  // throws when it is out of time.
  const api=serverDb(deps,actor,changes,deadline,collected,outside,seenCallouts,request);
  try{
   // The slot comes BEFORE the transaction: a tap waiting for its turn holds no connection, so
   // one action's PIN check can always take the second connection it needs (script-sandbox.ts).
   const effects=(await withSandboxSlot(()=>deps.db.transaction(()=>withRecordReadScope(async()=>{
    // This window's own save: its live event can be told apart (the page does not read it back).
    if(request.clientId)
     await deps.db.query('SELECT set_config($1,$2,true)',['une.client_id',request.clientId]);
    // The action runs in ITS OWN V8 isolate: no host value goes in (db and input are made in
    // there from JSON text), and a loop inside it is stopped at the time limit, after an await
    // too. Its record calls come back here, one at a time, as JSON.
    const ran=await runSandboxedAction({code:text,action:request.action,filename:'page.server.js',
     timeoutMs:SANDBOX_TIMEOUT_MS,
     // Its slot is held by withSandboxSlot, before the transaction's connection.
     slotHeld:true,
     prepare:source=>actionInput(deps,actor,request,permissionsOf(source),source),
     call:async(method,args)=>{
      // Only the record calls this API OWNS: a name it inherits (toString, constructor, …) is
      // not a call the page may make, whatever it is called with.
      const fn=Object.getOwnPropertyDescriptor(api as object,method)?.value as
       ((...params:unknown[])=>unknown)|undefined;
      if(typeof fn!=='function')throw Error('Unknown record call: '+method);
      return await fn(...args);
     }});
    deadline.check();
    return cleanEffects(ran?.effects);
   })))) as ServerActionEffect[];
   // COMMITTED. The steps the action collected run now, in the order it asked for them: no
   // message or Flow can undo (or be undone by) the save above.
   outside.queue=collected;
   const failed=await runPostCommit(deps,actor,collected);
   answer={ok:true,effects,changes};
   // A failed message does not undo the committed save; it is reported with the result
   // (the same wording page-code-runtime.ts:903 uses).
   if(failed.length)answer.error='Saved, but not sent - '+failed.join('; ');
   break;
  }catch(error){
   // The transaction rolled back: nothing was saved, so nothing is reported as changed.
   const needs=(error as {needs?:unknown}).needs;
   const callout=needs&&typeof needs==='object'
    &&(needs as {kind?:unknown}).kind==='callout'
    ?calloutOf((needs as {message?:unknown}).message):null;
   if(callout){
    // The connector answers now: no database connection and no lock is held while it does.
    if(attempt>=MAX_OUTSIDE_STEPS){
     answer={ok:false,error:'This action calls out too many times; nothing was saved',
      effects:[],changes:[]};
     break;
    }
    try{outside.answers.set(callout.key,await runOutsideCallout(deps,actor,callout.operation,
     callout.values));}
    catch(failed){
     answer={ok:false,error:failed instanceof Error?failed.message
      :'The callout failed; nothing was saved',effects:[],changes:[]};
     break;
    }
    continue;
   }
   if(needs&&typeof needs==='object'){
    const step=needs as {kind?:unknown;message?:unknown};
    answer={ok:false,needs:{kind:String(step.kind??'').slice(0,40),
     message:typeof step.message==='string'?step.message.slice(0,500):''},effects:[],changes:[]};
   }else{
    answer={ok:false,error:error instanceof Error?error.message:'The action failed; nothing was saved',
     effects:[],changes:[]};
   }
   break;
  }
 }
 await rememberActionRequest(deps,actor,request,answer);
 return answer;
}

/** A message of EMAIL / WHATSAPP / SMS, sent once the save has committed. */
type QueuedCommunication={kind:'EMAIL'|'WHATSAPP'|'SMS';credential:string;values:string[]};
/** A Flow: run once the save has committed. A PDF and a guest link are NOT here: the formula uses
 * their result (GUESTLINK's x.Url is printed as a QR code), so they run inside the action. */
type QueuedStep={kind:'FLOW';args:unknown[]};
type PostCommitStep=QueuedCommunication|QueuedStep;
/** What one action collected for after its commit, and this tap's callout answers. */
type PostCommit={queue:PostCommitStep[];answers:Map<string,unknown>};
/** Most callouts one tap may make (page-code-runtime.ts:93 uses the same limit). */
const MAX_OUTSIDE_STEPS=250;

/**
 * The work collected during the action, run AFTER its transaction committed, in its order: the
 * message goes through the Named Credential that sends it, the Flow runs as the button would.
 * Only what LEAVES the system is here: a PDF and a guest link return a value the formula uses, so
 * they run inside the action (serverDb below). A failure here is reported with the answer; it
 * never rolls the save back (page-code-runtime.ts:893-903).
 */
async function runPostCommit(deps:ServerActionDeps,actor:Actor,queue:readonly PostCommitStep[])
 :Promise<string[]>{
 const failed:string[]=[];
 for(const step of queue){
  try{
   if(step.kind==='FLOW'){
    if(!deps.flows)throw Error('Flows are unavailable');
    await deps.flows.execute(actor.tenant_id,String(step.args[0]??''),actor.user_id,{});
   }else{
    if(!deps.namedCredentials||!deps.rbac)throw Error('delivery service unavailable');
    await sendActionCommunication(deps.db as SqlPersistence,deps.rbac as unknown as RbacEngine,
     deps.namedCredentials,actor.tenant_id,actor.user_id,step.kind,step.credential,step.values,
     randomUUID());
   }
  }catch(error){
   failed.push(step.kind+': '+(error instanceof Error?error.message:'did not run'));
  }
 }
 return failed;
}

/** One callout: the connector call, and the key its answer is kept under for the next run. */
type PendingCallout={key:string;operation:unknown;values:Record<string,unknown>};
/**
 * CALLOUT('Connector.Operation', 'Field', Value, …): the connector's operation fills its blanks
 * from named fields, so the pairs become one object (action-formula-callout-service.ts:44-48).
 */
function calloutValuesOf(values:unknown[]):Record<string,unknown>{
 const only=values.length===1?values[0]:undefined;
 if(only&&typeof only==='object'&&!Array.isArray(only))return only as Record<string,unknown>;
 const pairs:Record<string,unknown>={};
 for(let at=0;at+1<values.length;at+=2)pairs[String(values[at])]=values[at+1];
 return pairs;
}
/** The callout a `needs` asks for, or null when the action asks the browser something else. */
function calloutOf(message:unknown):PendingCallout|null{
 if(typeof message!=='string'||!message.startsWith('CALLOUT#'))return null;
 const at=message.indexOf(':');
 if(at<0)return null;
 try{
  const [operation,values]=JSON.parse(message.slice(at+1)) as [unknown,unknown];
  return {key:message,operation,
   values:values&&typeof values==='object'&&!Array.isArray(values)
    ?values as Record<string,unknown>:{}};
 }catch{return null;}
}

/** The connector call itself: the same one /api/action-formulas/callout makes (server.ts:2350). */
async function runOutsideCallout(deps:ServerActionDeps,actor:Actor,operation:unknown,
 values:Record<string,unknown>):Promise<unknown>{
 if(!deps.rbac||!deps.namedCredentials)throw Error('CALLOUT is unavailable');
 return runActionCallout({db:deps.db as SqlPersistence,rbac:deps.rbac as unknown as RbacEngine,
  query:new FlowRecordQuery(deps.db as SqlPersistence,deps.rbac as unknown as RbacEngine),
  callout:(tenantId,userId,config,variables,calloutKey)=>
   deps.namedCredentials!.callout(tenantId,userId,config,variables,calloutKey)},
  actor.tenant_id,actor.user_id,operation,values,randomUUID());
}

/** How long a tap's id is kept: a repeat after this is a new tap. */
const REQUEST_TTL="interval '10 minutes'";

type Started={state:'run'}|{state:'done';answer:ServerActionAnswer}|{state:'busy'};

/**
 * Claim a tap's request id before running it. The row is written outside the action's
 * transaction, so another window's copy of the same tap sees it and waits for the answer
 * instead of saving twice. The key is tenant + USER + tap id: two people never share one
 * answer. A row whose answer never came is treated as free after 10 minutes.
 */
/** When the old tap ids of this process were last cleared (one clean-up a minute, not one a tap). */
let requestsCleanedAt=0;

async function startActionRequest(deps:ServerActionDeps,actor:Actor,
 request:ServerActionRequest):Promise<Started>{
 if(!request.requestId)return {state:'run'};
 const tenantId=actor.tenant_id,userId=actor.user_id;
 const look=async()=>deps.db.query<{answer:ServerActionAnswer|null}>(
  'SELECT answer FROM md_action_request WHERE tenant_id=$1 AND user_id=$2 AND request_id=$3',
  [tenantId,userId,request.requestId]);
 // Its answer is this tap's answer too: wait for it OUTSIDE any transaction (no connection held).
 const waitForAnswer=async():Promise<Started>=>{
  for(let wait=0;wait<40;wait++){
   await new Promise(resolve=>setTimeout(resolve,250));
   const answer=(await look()).rows[0]?.answer;
   if(answer)return {state:'done',answer};
  }
  return {state:'busy'};
 };
 try{
  // A tap usually knows its own id already: one statement, no transaction at all.
  const known=(await look()).rows[0];
  if(known?.answer)return {state:'done',answer:known.answer};
  if(known)return await waitForAnswer();
  // The claim is ONE transaction (BEGIN + SET + the statements + COMMIT), not one per statement:
  // a tap pays for its own round trips, not for the guard's bookkeeping.
  type Claim={state:'run'}|{state:'wait'}|{state:'busy'};
  const claim=await deps.db.transaction(async():Promise<Claim>=>{
   // Re-read inside the claim: two copies of the tap may have passed the read above together.
   if((await look()).rows[0])return {state:'wait'};
   const claimed=await deps.db.query<{request_id:string}>(
    'INSERT INTO md_action_request(tenant_id,user_id,request_id,page,action) '
    +'VALUES($1,$2,$3,$4,$5) '
    +'ON CONFLICT (tenant_id,user_id,request_id) DO NOTHING RETURNING request_id',
    [tenantId,userId,request.requestId,request.page,request.action]);
   if(!claimed.rows.length)return {state:'busy'};
   // Old ids are cleared once a minute for this process, never on every tap.
   const now=Date.now();
   if(now-requestsCleanedAt>60_000){
    requestsCleanedAt=now;
    await deps.db.query('DELETE FROM md_action_request WHERE tenant_id=$1 AND started_at < now() - '
     +REQUEST_TTL,[tenantId]);
   }
   return {state:'run'};
  });
  return claim.state==='wait'?await waitForAnswer():claim;
 }catch(error){
  // A deployment without the guard's table still runs its actions (it only loses the guard).
  console.error('action request id not kept: '+(error instanceof Error?error.message:String(error)));
  return {state:'run'};
 }
}

/** Keep the answer for the tap's id. A step that asks the person is not kept: it runs again. */
async function rememberActionRequest(deps:ServerActionDeps,actor:Actor,
 request:ServerActionRequest,answer:ServerActionAnswer):Promise<void>{
 if(!request.requestId)return;
 const tenantId=actor.tenant_id,userId=actor.user_id;
 try{
  if(answer.needs||!answer.ok){
   // Nothing was saved (the action rolled back): the same tap may try again at once.
   await deps.db.query('DELETE FROM md_action_request '
    +'WHERE tenant_id=$1 AND user_id=$2 AND request_id=$3',[tenantId,userId,request.requestId]);
   return;
  }
  await deps.db.query('UPDATE md_action_request SET answer=$4::jsonb '
   +'WHERE tenant_id=$1 AND user_id=$2 AND request_id=$3',
   [tenantId,userId,request.requestId,JSON.stringify(answer)]);
 }catch(error){
  console.error('action answer not kept: '+(error instanceof Error?error.message:String(error)));
 }
}

/** What the action is given: page values, the tapped row (read again), the user, the till. */
/** The signed-in identity (the user's fields and the tenant's company values) is the same for a
 *  burst of taps: it is read once and kept for a few seconds, so a tap does not pay five reads for
 *  what the page already shows. Only display values live here: every write is still checked. */
const IDENTITY_TTL_MS=5000;
type Identity=Awaited<ReturnType<typeof trustedFormulaSession>>;
const identities=new Map<string,{at:number;value:Identity}>();
function cachedIdentity(db:never,actor:Actor):Promise<Identity>{
 const key=actor.tenant_id+'|'+actor.user_id+'|'+String((actor as {staff_id?:string}).staff_id??'');
 const held=identities.get(key);
 if(held&&Date.now()-held.at<IDENTITY_TTL_MS)return Promise.resolve(held.value);
 return trustedFormulaSession(db,actor).then(value=>{
  // Never unbounded: a long-lived process keeps the last few hundred identities at most.
  if(identities.size>500)identities.clear();
  identities.set(key,{at:Date.now(),value});
  return value;
 });
}

async function actionInput(deps:ServerActionDeps,actor:Actor,request:ServerActionRequest,
 permissions:readonly string[],source:string):Promise<Record<string,unknown>>{
 const input:Record<string,unknown>={
  values:request.input.values,recordId:request.input.recordId,rowObject:request.input.rowObject,
  event:request.input.event,sessionId:request.input.sessionId,deviceKey:request.input.deviceKey??'',
  answers:request.input.answers,device:request.input.device,
 };
 // A page that never asks CONNECTED(...) has no reason to read the connections: one less read a tap.
 const wantsConnections=/CONNECTED\s*\(/.test(source);
 const [identity,connections,allowed]=await Promise.all([
  cachedIdentity(deps.db as never,actor).catch(()=>null),
  wantsConnections
   ?loadConnectionSnapshot(deps.db as never,actor.tenant_id).catch(()=>null)
   :Promise.resolve(null),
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
  // SCREEN(page, popup, …), a paired display's SCREEN and CLOSESCREEN() of a server action: the
  // page's own code asks for them (Pay opens the payment popup), so they reach the browser too.
  else if(effect.close===true)out.push({close:true});
  else if(effect.popup&&typeof effect.popup==='object'){
   const to=(effect.popup as {to?:unknown}).to;
   if(typeof to==='string'&&to.startsWith('/')&&!to.startsWith('//')&&to.length<=500)out.push({popup:{to}});
  }else if(effect.display&&typeof effect.display==='object'){
   const display=effect.display as {page?:unknown;multiPage?:unknown;tab?:unknown};
   const multiPage=typeof display.multiPage==='string'&&key.test(display.multiPage)?display.multiPage:'';
   const tab=String(display.tab??'');
   if(typeof display.page==='string'&&key.test(display.page))
    out.push({display:{page:display.page,multiPage,tab:/^\d{1,4}$/.test(tab)?tab:''}});
  }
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
function serverDb(deps:ServerActionDeps,actor:Actor,changes:ServerActionChange[],
 deadline:SandboxDeadline|undefined,collected:PostCommitStep[],outside:PostCommit,
 seenCallouts:{n:number},request:ServerActionRequest){
 const records=deps.records;
 const filtersOf=(where:unknown):RecordFilter[]=>criteriaFilters(pairsOf(where));
 // A message is collected here and sent after COMMIT: never inside the transaction.
 const queueCommunication=(kind:'EMAIL'|'WHATSAPP'|'SMS',credential:unknown,values:unknown[])=>{
  if(typeof credential!=='string'||!credential)throw Error(kind+' needs a Named Credential');
  // The server takes text: a blank part (a missing attachment) is left out, as data.ts does.
  collected.push({kind,credential,
   values:values.filter(value=>value!==undefined&&value!==null&&value!=='').map(String)});
  return {queued:true as const};
 };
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
 /** Updates in ONE batch call of the record engine (one at a time when it has no batch). */
 const updateAll=async(object:string,items:Array<{id:string;values:Record<string,unknown>}>):Promise<void>=>{
  if(typeof records.updateMany==='function'){await records.updateMany(actor.tenant_id,actor.user_id,object,items);return;}
  for(const item of items)await records.update(actor.tenant_id,actor.user_id,object,item.id,item.values);
 };
 const saved=async(object:string,id:string,operation:'create'|'update'):Promise<Row>=>{
  let row:Row={Id:id};
  try{row=await records.get(actor.tenant_id,actor.user_id,object,id) as Row;}
  catch{/* a write-only user keeps the Id */}
  changes.push({objectApiName:object,operation,record:row});
  return row;
 };
 return {
  ...serverSteps(records,actor),
  // ---- the steps the server runs: a message and a Flow after the commit, a PDF and a guest link
  // ---- inside it (their result is used) ------------------------------------------------------
  sendEmail:(credential:unknown,to:unknown,subject:unknown,body:unknown,attachment?:unknown)=>
   queueCommunication('EMAIL',credential,[to,subject,body,attachment]),
  sendWhatsApp:(credential:unknown,to:unknown,message:unknown)=>
   queueCommunication('WHATSAPP',credential,[to,message]),
  sendSms:(credential:unknown,to:unknown,message:unknown)=>
   queueCommunication('SMS',credential,[to,message]),
  async runFlow(name:unknown):Promise<{queued:true}>{
   collected.push({kind:'FLOW',args:[name]});
   return {queued:true};
  },
  /**
   * CREATEPDF(template, recordId): the print service draws the PDF NOW, inside the action, so the
   * step after it can use the file (`AS(f)` -> f.FileId). Its row is written in this transaction:
   * a rolled back action saves no file.
   */
  async createPdf(template:unknown,recordId:unknown):Promise<unknown>{
   if(!deps.pdf)throw Error('the print service is unavailable');
   return await deps.pdf(actor,template,recordId);
  },
  /**
   * GUESTLINK(App, RecordId): the record's guest link, made NOW, inside the action, because the
   * formula prints it and an action's answer cannot carry a result back to the page. The service
   * joins this transaction (SqlPersistence.transaction is a savepoint), so a rolled back action
   * leaves no link and the record's old link keeps working. The names are the ones the page's
   * GUESTLINK helper gives: x.Url, x.Path, x.Id (appFiles.ts:719-727).
   */
  async guestLink(app:unknown,recordId:unknown):Promise<{Id:string;Path:string;Url:string}>{
   if(!deps.guests)throw Error('guest access is unavailable');
   const link=await deps.guests.link(actor,{appId:app,recordId,origin:request.origin});
   return {Id:link.id,Path:link.path,Url:link.url};
  },
  /**
   * CALLOUT: the action stops here. The transaction is rolled back, the connector runs OUTSIDE
   * it, and the action runs again from the start with the answer (page-code-runtime.ts:636-642,
   * 869-886). The n-th callout of a run keeps the same key, so the answer is found again.
   */
  async callout(operation:unknown,...values:unknown[]):Promise<unknown>{
   const payload=JSON.stringify([operation,calloutValuesOf(values)]);
   const calloutKey='CALLOUT#'+(seenCallouts.n++)+':'+payload;
   if(outside.answers.has(calloutKey))return outside.answers.get(calloutKey);
   if(calloutKey.length>480)throw Error('CALLOUT arguments are too long for a server action');
   throw Object.assign(new Error('CALLOUT runs outside the save'),
    {needs:{kind:'callout',message:calloutKey}});
  },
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
   const ids=rows.map(row=>String(row.Id??''));
   if(ids.some(id=>!uuid.test(id)))throw Error('UPDATERECORD needs a record Id');
   // ONE batch for every row the criteria match.
   if(ids.length)await updateAll(name,ids.map(id=>({id,values:values2})));
   for(const id of ids)await saved(name,id,'update');
   return rows.length;
  },
  /** A batch of creates: ONE call of the record engine (set-based when the Object allows). */
  async createMany(object:unknown,list:unknown):Promise<Row[]>{
   deadline?.check();
   const name=objectOf(object);
   if(!Array.isArray(list))throw Error('CREATERECORD needs a list of values');
   if(!list.length)return [];
   const values=list.map(valuesOf);
   // A record engine with no batch (a test double): one create each, in order.
   const ids=typeof records.createMany==='function'
    ?await records.createMany(actor.tenant_id,actor.user_id,name,values)
    :await (async()=>{const made:string[]=[];for(const one of values)made.push(String(await records.create(actor.tenant_id,actor.user_id,name,one)));return made;})();
   const rows:Row[]=[];
   for(const id of ids)rows.push(await saved(name,String(id),'create'));
   return rows;
  },
  /** A batch of updates: ONE call of the record engine, in order. */
  async updateMany(object:unknown,items:unknown):Promise<number>{
   deadline?.check();
   const name=objectOf(object);
   if(!Array.isArray(items))throw Error('UPDATERECORD needs a list of records');
   const list=items.map(item=>{
    const given=(item&&typeof item==='object'?item:{}) as {id?:unknown;values?:unknown};
    if(typeof given.id!=='string'||!uuid.test(given.id))throw Error('UPDATERECORD needs a record Id');
    return {id:given.id,values:valuesOf(given.values)};
   });
   if(!list.length)return 0;
   await updateAll(name,list);
   for(const item of list)await saved(name,item.id,'update');
   return list.length;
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
