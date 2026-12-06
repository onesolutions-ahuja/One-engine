/**
 * The steps a converted page action runs on the SERVER, in its own transaction:
 *
 *  - VERIFYPIN is ONE server call of the action (serverSteps.ts: db.verifyPin), not a second
 *    request from the browser (data.ts verifyPin),
 *  - it runs inside the action's one transaction, through the service the endpoint uses
 *    (TillPinService),
 *  - the page's own values reach the action ("Pin.Value"), so a PIN typed on the page is checked,
 *  - a wrong PIN stops the action: nothing is saved,
 *  - a user the page names is checked to be a member of the action's own tenant,
 *  - every step that stays in the browser has its reason (serverSteps.ts BROWSER_STEP_REASONS):
 *    CALLOUT/EMAIL/WHATSAPP/SMS run after the save, SIGNIN makes the device's session, DEVICE
 *    writes the till's USB/Serial printer, and the rest is the device or a service the action's
 *    record API does not have.
 */
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,scrypt as scryptCallback} from 'node:crypto';
import {promisify} from 'node:util';
import test from 'node:test';
import type {RecordEngine} from '../src/system-files/record-engine.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';
import {parseServerActionRequest,runServerAction}
 from '../src/page-compiler/standalone/serverActionRuntime.js';
import {browserOnlyStep,browserSteps,serverModuleJs}
 from '../src/page-compiler/standalone/serverActions.js';
import {BROWSER_STEP_REASONS,serverSteps}
 from '../src/page-compiler/standalone/serverSteps.js';
import {runSandboxedAction} from '../src/system-support/script-sandbox.js';

type Row=Record<string,unknown>;
const scrypt=promisify(scryptCallback);
const CART=randomUUID();
const ME=randomUUID();
const COLLEAGUE=randomUUID();
const STRANGER=randomUUID();
const TENANT='tenant-a';

const objects=[{apiName:'Cart',fields:[{apiName:'Status',dataType:'picklist'}]}];

/** A page with one button whose action is the formula the test is proving. */
function appOf(formula:string){
 const button={id:'b1',type:'smart_button',properties:{navigatorName:'payButton',objectApiName:'Cart',
  actionFlows:{click:{formula}}}};
 return generateStandaloneApp({appApi:'shop',title:'Shop',objects,
  pages:[{apiName:'shop',variant:'Desktop',
   page:{components:[button as never],canvasWidth:1200,canvasHeight:800},pageCode:{actions:[],
    recordSets:[],formulas:[]} as never}]});
}

/** The PIN typed on a page, the PIN that page's action does not accept, and their hash. */
async function pinHash(){
 const salt=randomBytes(16).toString('hex');
 const digest=await scrypt('1234',salt,64) as Buffer;
 return 'scrypt:'+salt+':'+digest.toString('hex');
}

const fileOf=(files:ReadonlyArray<{path:string;content:string}>,path:string):string=>{
 const file=files.find(item=>item.path===path);
 assert.ok(file,'the app has '+path);
 return file.content;
};

/**
 * The database a server step asks: md_users (who is in this tenant, and their till PIN) and the
 * writes TillPinService makes (the failure counter, the security event).
 *
 * Two connections, as in production: `transaction` is the action's own (the test rolls its
 * records back), `transactionIsolated` is the one the PIN failures are written on — it COMMITS
 * by itself and is never rolled back with the action.
 */
function fakeStepDb(hash:string){
 const state={failures:0,lockedUntil:0};
 const sql:string[]=[];
 const isolated:string[]=[];
 const client=(seen:string[])=>({query:async(text:string,params:readonly unknown[]=[]):
  Promise<{rows:unknown[]}>=>{
  seen.push(text);
  if(/SELECT id FROM md_users WHERE tenant_id=\$1 AND id=\$2 AND enabled=true/.test(text)){
   const [tenant,id]=[String(params[0]),String(params[1])];
   const member=tenant===TENANT&&[ME,COLLEAGUE].includes(id);
   return {rows:member?[{id}]:[]};
  }
  if(/SELECT till_pin_hash/.test(text))
   return {rows:[{till_pin_hash:hash,till_pin_failures:state.failures,
    till_pin_locked_until:state.lockedUntil>Date.now()?new Date(state.lockedUntil):null}]};
  if(/UPDATE md_users SET till_pin_failures=\$3/.test(text)){
   const failed=Number(params[2]);
   state.failures=Number.isFinite(failed)?failed:0;
   state.lockedUntil=state.failures>=5?Date.now()+15*60*1000:0;
   return {rows:[]};
  }
  return {rows:[]};
 }});
 return {
  state,sql,isolated,
  query:client(sql).query,
  transaction:async <T,>(run:(c:{query:(text:string,params?:readonly unknown[])=>
   Promise<{rows:unknown[]}>})=>Promise<T>):Promise<T>=>await run(client(sql)),
  // Its own connection: what it writes is committed, whatever the action then does.
  transactionIsolated:async <T,>(run:(c:{query:(text:string,params?:readonly unknown[])=>
   Promise<{rows:unknown[]}>})=>Promise<T>):Promise<T>=>await run(client(isolated)),
 };
}

/** An in-memory record engine, with the persistence the action already runs with. */
function fakeEngine(store:Record<string,Row[]>,db:unknown){
 const engine={
  db,
  async list(_t:string,_u:string,object:string,limit:number){
   return {records:(store[object]??[]).slice(0,limit),total:(store[object]??[]).length};
  },
  async get(_t:string,_u:string,object:string,id:string){
   const found=(store[object]??[]).find(row=>row.Id===id);
   if(!found)throw Error('Record not found');
   return found;
  },
  async create(_t:string,_u:string,object:string,values:Row){
   const id=randomUUID();
   (store[object]??(store[object]=[])).push({Id:id,...values});
   return id;
  },
  async update(_t:string,_u:string,object:string,id:string,values:Row){
   const found=(store[object]??[]).find(row=>row.Id===id);
   if(!found)throw Error('Record not found');
   Object.assign(found,values);
  },
  async remove(_t:string,_u:string,object:string,id:string){
   store[object]=(store[object]??[]).filter(row=>row.Id!==id);
  },
  async aggregate(){return {values:[0]};},
 };
 return engine as unknown as RecordEngine;
}

test('VERIFYPIN is ONE server call of the action, not a browser step',()=>{
 const app=appOf('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), '
  +'UPDATERECORD(Cart, @event.recordId, Status, "Paid")))');
 const server=fileOf(app.files,'pages/shop/page.server.ts');
 assert.match(server,/await db\.verifyPin\(/);
 assert.match(server,/"payButton\.click": async \(db: ServerDb, input: ServerActionInput\)/);
 // The PIN is a page value: the action reads it back as the page keeps it.
 assert.match(server,/value\(ctx\.page, "Pin\.Value"\)/);
 assert.match(server,/name\.split\('_DOT_'\)\.join\('\.'\)/);
 const logic=fileOf(app.files,'pages/shop/page.logic.ts');
 // ONE request for the tap: runAction, and no read or write of its own.
 assert.equal((logic.match(/runAction\(/g)??[]).length,1);
 assert.doesNotMatch(logic,/verifyPin\(/);
 assert.doesNotMatch(logic,/queueUpdate\(/);
 // The page's values travel with the dot written as _DOT_ (the request takes plain names).
 assert.match(fileOf(app.files,'data.ts'),/_DOT_/);
});

test('the step runs on the SERVER: the sandbox asks the host, inside the action',async()=>{
 const app=appOf('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), '
  +'UPDATERECORD(Cart, @event.recordId, Status, "Paid")))');
 const code=await serverModuleJs(fileOf(app.files,'pages/shop/page.server.ts'));
 const calls:string[]=[];
 const api:Record<string,()=>unknown>={
  verifyPin:()=>{calls.push('verifyPin');return true;},
  update:()=>{calls.push('update');return {Id:CART,Status:'Paid'};},
  get:()=>({}),list:()=>[],count:()=>0,sum:()=>0,average:()=>0,min:()=>0,max:()=>0,
  create:()=>({}),remove:()=>({}),updateWhere:()=>0,removeWhere:()=>0,
 };
 const ran=await runSandboxedAction({code,action:'payButton.click',
  input:{values:{'Pin_DOT_Value':'1234'},recordId:CART,rowObject:'Cart'},
  call:async(method,args)=>await api[method]!(...args)});
 // The PIN is checked on the server first, then the save in the same run: one request, in order.
 assert.deepEqual(calls,['verifyPin','update']);
 assert.deepEqual(ran.effects,[]);
});

test('a wrong PIN saves NOTHING: the action commits with no change',async()=>{
 const hash=await pinHash();
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}]};
 const stepDb=fakeStepDb(hash);
 const records=fakeEngine(store,stepDb);
 let transactions=0;
 const db={
  async transaction<T>(run:()=>Promise<T>):Promise<T>{
   transactions+=1;
   const before=JSON.stringify(store);
   try{return await run();}
   catch(error){
    for(const name of Object.keys(store))delete store[name];
    Object.assign(store,JSON.parse(before) as Record<string,Row[]>);
    throw error;
   }
  },
  async query(){return {rows:[]};},
 };
 const modules={'shop':await serverModuleJs(fileOf(
  appOf('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), '
   +'UPDATERECORD(Cart, @event.recordId, Status, "Paid")))').files,
  'pages/shop/page.server.ts'))};
 // What the browser sends for the page's "Pin.Value" (appFiles.ts serverValues).
 const tap=(pin:string)=>parseServerActionRequest({page:'shop',action:'payButton.click',
  input:{values:{Pin_DOT_Value:pin},recordId:CART,rowObject:'Cart'}});
 const actor={tenant_id:TENANT,user_id:ME};
 const deps={db:db as never,records};
 // 9999 is not that person's PIN (1234 is): the update never runs, and nothing is reported.
 const wrong=await runServerAction(deps,actor,'shop:wrong',modules,tap('9999'));
 assert.equal(wrong.ok,true,wrong.error);
 assert.deepEqual(wrong.changes,[]);
 assert.equal(store.Cart[0]!.Status,'Open');
 // The PIN was asked of the database the ACTION runs in: one transaction, one save.
 assert.equal(transactions,1);
 // The failure count is written on the PIN's OWN connection (it is not the action's save).
 assert.ok(stepDb.isolated.some(sql=>/UPDATE md_users SET till_pin_failures/.test(sql)));
 assert.equal(stepDb.state.failures,1);
 // The right PIN saves: the same action, the same one transaction.
 const right=await runServerAction(deps,actor,'shop:right',modules,tap('1234'));
 assert.equal(right.ok,true,right.error);
 assert.deepEqual(right.changes.map(change=>change.objectApiName+':'+change.operation),['Cart:update']);
 assert.equal(store.Cart[0]!.Status,'Paid');
});

test('the actor tenant is the only tenant a step may ask about',async()=>{
 const stepDb=fakeStepDb(await pinHash());
 const steps=serverSteps(fakeEngine({},stepDb),{tenant_id:TENANT,user_id:ME});
 // The actor's own PIN, and a colleague's in the same tenant: checked by TillPinService.
 assert.equal(await steps.verifyPin('1234'),true);
 assert.equal(await steps.verifyPin('9999'),false);
 assert.equal(await steps.verifyPin('1234',COLLEAGUE),true);
 // A user of ANOTHER tenant is refused before any PIN is compared.
 await assert.rejects(async()=>await steps.verifyPin('1234',STRANGER),/not part of this company/);
 // A PIN is never read back, and a person who is not a member is never checked at all.
 assert.doesNotMatch(stepDb.sql.join('\n'),/SELECT pin/i);
});

test('every step that stays in the browser says why',()=>{
 // Only the device's own work, the device's sign-in and a WAIT stay in the browser now.
 assert.equal(browserOnlyStep('=ACTIONS(SIGNIN(@ThisPage.Email.Value, @ThisPage.Pin.Value))'),'SIGNIN');
 assert.equal(browserOnlyStep('=ACTIONS(DEVICE("Cash Drawer", "Open"))'),'DEVICE');
 assert.equal(browserOnlyStep('=ACTIONS(PAIRDISPLAY("front"))'),'PAIRDISPLAY');
 assert.equal(browserOnlyStep('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), SCREEN(cart)))'),'');
 // A callout and a message are the SERVER's work after the commit now: not browser steps.
 assert.equal(browserOnlyStep('=ACTIONS(CALLOUT("QR.CreateOrder", "Amount", 5))'),'');
 assert.equal(browserOnlyStep('=ACTIONS(EMAIL(cred, "to@shop", "Subject", "Body"))'),'');
 assert.equal(browserOnlyStep('=ACTIONS(FLOW("postSale"))'),'');
 assert.equal(browserOnlyStep('=ACTIONS(CREATEPDF("receipt", @event.recordId))'),'');
 assert.equal(browserOnlyStep('=ACTIONS(GUESTLINK("shop", @event.recordId, AS(g)))'),'');
 // Each of them has its reason, and no reason is left for a step that is not one of them.
 for(const step of browserSteps())assert.ok(BROWSER_STEP_REASONS[step],step+' has a reason');
 for(const step of Object.keys(BROWSER_STEP_REASONS))assert.ok(browserSteps().includes(step),step+' is a browser step');
 // Such an action HAS a page.server.ts action, and the browser makes no second request for it.
 const app=appOf('=ACTIONS(CALLOUT("Demo.Create", "Amount", 5), '
  +'UPDATERECORD(Cart, @event.recordId, Status, "Paid"))');
 const server=fileOf(app.files,'pages/shop/page.server.ts');
 assert.match(server,/await db\.callout\(/);
 const logic=fileOf(app.files,'pages/shop/page.logic.ts');
 assert.doesNotMatch(logic,/callout\(/);
 assert.match(logic,/runAction\(/);
});

/** The action's own transaction: records roll back, and the order of what happened is kept. */
function actionDb(queryDelays:(text:string,params:readonly unknown[])=>{rows:unknown[]}|null,
 order:string[]){
 let inside=false;
 return {
  get inside(){return inside;},
  async transaction<T>(run:()=>Promise<T>):Promise<T>{
   order.push('begin');
   inside=true;
   try{const value=await run();order.push('commit');return value;}
   catch(error){order.push('rollback');throw error;}
   finally{inside=false;}
  },
  async query(text:string,params:readonly unknown[]=[]):Promise<{rows:unknown[]}>{
   return queryDelays(text,params)??{rows:[]};
  },
 };
}

/** The page.server.js module of the formula, as the server build makes it. */
async function moduleOf(formula:string,page='shop'):Promise<string>{
 return await serverModuleJs(fileOf(appOf(formula).files,'pages/'+page+'/page.server.ts'));
}

const tapOn=(page:string,values:Record<string,unknown>={},recordId=CART)=>
 parseServerActionRequest({page,action:'payButton.click',
  input:{values,recordId,rowObject:'Cart'}});

test('5 wrong PINs in actions that then throw still lock the user',async()=>{
 const hash=await pinHash();
 const stepDb=fakeStepDb(hash);
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}]};
 const records=fakeEngine(store,stepDb);
 const order:string[]=[];
 const db=actionDb(()=>null,order);
 // The PIN is checked FIRST, then a write that cannot work: the action throws after the check.
 const throwing=await moduleOf('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), INFOSCREEN("hi")), '
  +'UPDATERECORD(Cart, "", Status, "Paid"))');
 const actor={tenant_id:TENANT,user_id:ME};
 const deps={db:db as never,records};
 for(let attempt=1;attempt<=5;attempt++){
  const answer=await runServerAction(deps,actor,'shop:wrong'+attempt,{'shop':throwing},
   tapOn('shop',{Pin_DOT_Value:'9999'}));
  // The action failed and NOTHING was saved...
  assert.equal(answer.ok,false,'attempt '+attempt);
  assert.deepEqual(answer.changes,[]);
  assert.equal(store.Cart[0]!.Status,'Open');
  // ...but the wrong try was counted anyway: it is written on its own connection.
  assert.equal(stepDb.state.failures,attempt,'failure '+attempt+' survived the rollback');
 }
 assert.ok(order.includes('rollback'),'every action rolled back');
 // Locked for 15 minutes: the RIGHT PIN is refused too, and the save does not happen.
 const gated=await moduleOf('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), '
  +'UPDATERECORD(Cart, @event.recordId, Status, "Paid")))');
 const locked=await runServerAction(deps,actor,'shop:locked',{'shop':gated},
  tapOn('shop',{Pin_DOT_Value:'1234'}));
 assert.equal(locked.ok,true,locked.error);
 assert.deepEqual(locked.changes,[]);
 assert.equal(store.Cart[0]!.Status,'Open');
 assert.equal(stepDb.state.failures,5);
 assert.ok(stepDb.state.lockedUntil>Date.now());
});

test('EMAIL is sent AFTER the commit, and a rolled back action sends nothing',async()=>{
 const stepDb=fakeStepDb(await pinHash());
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}]};
 const records=fakeEngine(store,stepDb);
 const order:string[]=[];
 const db=actionDb(()=>null,order);
 const sent:{to:string;outside:boolean}[]=[];
 const namedCredentials={
  async list(){return [{enabled:true,name:'Mail',configuration:{public_emailPath:'/send',
   public_emailBody:'{"to":"{!to}","subject":"{!subject}","body":"{!body}"}'}}];},
  async callout(_t:string,_u:string,_c:unknown,variables:Record<string,unknown>){
   sent.push({to:String(variables.to),outside:!db.inside});
   return {status:200,body:''};
  },
 };
 const rbac={async require(){},async allowedMany(){return [];}};
 const deps={db:db as never,records,rbac:rbac as never,namedCredentials:namedCredentials as never};
 const actor={tenant_id:TENANT,user_id:ME};
 const app=appOf('=ACTIONS(UPDATERECORD(Cart, @event.recordId, Status, "Paid"), '
  +'EMAIL("Mail", "to@shop.test", "Subject", "Body"))');
 const server=fileOf(app.files,'pages/shop/page.server.ts');
 // The message is a call of the ACTION (collected), not a request of the browser.
 assert.match(server,/await db\.sendEmail\(/);
 assert.doesNotMatch(fileOf(app.files,'pages/shop/page.logic.ts'),/sendEmail\(/);
 const modules={'shop':await serverModuleJs(server)};
 const answer=await runServerAction(deps,actor,'shop:mail',modules,tapOn('shop'));
 assert.equal(answer.ok,true,answer.error);
 assert.equal(store.Cart[0]!.Status,'Paid');
 assert.equal(sent.length,1);
 assert.equal(sent[0]!.to,'to@shop.test');
 assert.equal(sent[0]!.outside,true,'the message is sent with no transaction open');
 assert.deepEqual(order,['begin','commit']);
 // A message after a write that fails is never sent: the action rolled back.
 const failing=await moduleOf('=ACTIONS(EMAIL("Mail", "to@shop.test", "Subject", "Body"), '
  +'UPDATERECORD(Cart, "", Status, "Paid"))');
 const failed=await runServerAction(deps,actor,'shop:fail',{'shop':failing},tapOn('shop'));
 assert.equal(failed.ok,false);
 assert.equal(sent.length,1,'nothing was sent');
});

test('CALLOUT runs OUTSIDE the transaction, and the action runs again with its answer',async()=>{
 const Credential=randomUUID();
 const stepDb=fakeStepDb(await pinHash());
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}]};
 const records=fakeEngine(store,stepDb);
 const order:string[]=[];
 const db=actionDb(text=>{
  if(/md_system_definitions/.test(text))
   return {rows:[{api_name:'DemoConnector',properties:{credentialName:'DemoCred',operations:{
    Create:{method:'POST',path:'/orders',outputs:{OrderId:'id'}}}}}]};
  if(/md_named_credentials/.test(text))return {rows:[{id:Credential}]};
  return null;
 },order);
 const calls:{outside:boolean;variables:Record<string,unknown>}[]=[];
 const namedCredentials={
  async list(){return [];},
  async callout(_t:string,_u:string,_c:unknown,variables:Record<string,unknown>){
   calls.push({outside:!db.inside,variables});
   return {status:200,body:'{"id":"order-42"}'};
  },
 };
 const rbac={async require(){},async allowedMany(){return [];},async allowed(){return true;}};
 const deps={db:db as never,records,rbac:rbac as never,namedCredentials:namedCredentials as never};
 const actor={tenant_id:TENANT,user_id:ME};
 const modules={'shop':await moduleOf('=ACTIONS(CALLOUT("DemoConnector.Create", "Amount", 5, '
  +'AS(result)), UPDATERECORD(Cart, @event.recordId, Status, "Paid"))')};
 const answer=await runServerAction(deps,actor,'shop:callout',modules,tapOn('shop'));
 assert.equal(answer.ok,true,answer.error);
 // One callout answer, one save, saved once (the action ran twice: rolled back, then committed).
 assert.equal(calls.length,1,'the connector was asked once');
 assert.equal(calls[0]!.outside,true,'the connector answered with no transaction open');
 assert.equal(calls[0]!.variables.Amount,5);
 assert.deepEqual(order,['begin','rollback','begin','commit']);
 assert.deepEqual(answer.changes.map(change=>change.operation),['update']);
 assert.equal(store.Cart[0]!.Status,'Paid');
});

test('a Flow, a PDF and a guest link run after the commit, in the order the action asked',async()=>{
 const stepDb=fakeStepDb(await pinHash());
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}]};
 const records=fakeEngine(store,stepDb);
 const order:string[]=[];
 const db=actionDb(()=>null,order);
 const done:string[]=[];
 const deps={db:db as never,records,
  flows:{async execute(tenant:string,api:string,user:string){
   done.push('flow:'+api+':'+(db.inside?'inside':'outside'));return {};}},
  pdf:async (_a:unknown,template:unknown,recordId:unknown)=>{
   done.push('pdf:'+String(template)+':'+(db.inside?'inside':'outside'));return {Url:'x'};},
  guests:{async link(_a:unknown,link:{appId:unknown;recordId:unknown}){
   done.push('guest:'+String(link.appId)+':'+(db.inside?'inside':'outside'));
   return {url:'https://x/y',path:'/y',id:'g1'};}}};
 const actor={tenant_id:TENANT,user_id:ME};
 const modules={'shop':await moduleOf('=ACTIONS(UPDATERECORD(Cart, @event.recordId, Status, "Paid"), '
  +'FLOW("postSale"), CREATEPDF("receipt", @event.recordId), GUESTLINK("shop", '
  +'@event.recordId, AS(g)))')};
 const answer=await runServerAction(deps,actor,'shop:after',modules,tapOn('shop'));
 assert.equal(answer.ok,true,answer.error);
 assert.deepEqual(done,['flow:postSale:outside','pdf:receipt:outside','guest:shop:outside']);
 assert.deepEqual(order,['begin','commit']);
 assert.equal(store.Cart[0]!.Status,'Paid');
});
