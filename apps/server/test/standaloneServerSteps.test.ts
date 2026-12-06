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
 * writes TillPinService makes (the failure counter, the security event). Every statement is kept,
 * so the test can prove the step ran in the action's own transaction.
 */
function fakeStepDb(hash:string){
 const sql:string[]=[];
 return {
  sql,
  query:async(text:string,params:readonly unknown[]=[]):Promise<{rows:unknown[]}>=>{
   sql.push(text);
   if(/SELECT id FROM md_users WHERE tenant_id=\$1 AND id=\$2 AND enabled=true/.test(text)){
    const [tenant,id]=[String(params[0]),String(params[1])];
    const member=tenant===TENANT&&[ME,COLLEAGUE].includes(id);
    return {rows:member?[{id}]:[]};
   }
   return {rows:[]};
  },
  transaction:async <T,>(run:(client:{query:(text:string,params?:readonly unknown[])=>
   Promise<{rows:unknown[]}>})=>Promise<T>):Promise<T>=>{
   const client={query:async(text:string):Promise<{rows:unknown[]}>=>{
    sql.push(text);
    if(/SELECT till_pin_hash/.test(text))
     return {rows:[{till_pin_hash:hash,till_pin_failures:0,till_pin_locked_until:null}]};
    return {rows:[]};
   }};
   return run(client);
  },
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
 assert.ok(stepDb.sql.some(sql=>/UPDATE md_users SET till_pin_failures/.test(sql)));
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
 // A callout and a message run AFTER the save; a sign-in and a device are the device's own work.
 assert.equal(browserOnlyStep('=ACTIONS(CALLOUT("QR.CreateOrder", "Amount", 5))'),'CALLOUT');
 assert.equal(browserOnlyStep('=ACTIONS(EMAIL(cred, "to@shop", "Subject", "Body"))'),'EMAIL');
 assert.equal(browserOnlyStep('=ACTIONS(SIGNIN(@ThisPage.Email.Value, @ThisPage.Pin.Value))'),'SIGNIN');
 assert.equal(browserOnlyStep('=ACTIONS(DEVICE("Cash Drawer", "Open"))'),'DEVICE');
 assert.equal(browserOnlyStep('=ACTIONS(IF(VERIFYPIN(@ThisPage.Pin.Value), SCREEN(cart)))'),'');
 // Each of them has its reason, and no reason is left for a step that is not one of them.
 for(const step of browserSteps())assert.ok(BROWSER_STEP_REASONS[step],step+' has a reason');
 for(const step of Object.keys(BROWSER_STEP_REASONS))assert.ok(browserSteps().includes(step),step+' is a browser step');
 // Such an action has no page.server.ts action: the page keeps it, after its saves.
 const app=appOf('=ACTIONS(CALLOUT("QR.CreateOrder", "Amount", 5), '
  +'UPDATERECORD(Cart, @event.recordId, Status, "Paid"))');
 assert.equal(app.files.some(file=>file.path==='pages/shop/page.server.ts'),false);
 const logic=fileOf(app.files,'pages/shop/page.logic.ts');
 assert.match(logic,/callout\(/);
 assert.doesNotMatch(logic,/runAction\(/);
});
