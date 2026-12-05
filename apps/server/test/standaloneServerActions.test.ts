/**
 * A data action of a converted app runs on the SERVER, once:
 *
 *  - the browser makes exactly ONE request for it (no request per read, no write queue),
 *  - the server runs the whole action (read + write + loop) inside ONE transaction,
 *  - a failure in the middle rolls back everything the action had saved.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import type {RecordEngine} from '../src/system-files/record-engine.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';
import {parseServerActionRequest,runServerAction,serverActionsOf}
 from '../src/page-compiler/standalone/serverActionRuntime.js';
import {serverModuleJs} from '../src/page-compiler/standalone/serverActions.js';
import {checkScriptCode,sandboxedFunction} from '../src/system-support/script-sandbox.js';
import {FORMULA_DICTIONARY} from '../src/page-compiler/code/formulaDictionary.js';
import {compileActionFormula} from '../src/page-compiler/code/generateCode.js';
import {compileActionFormula as compilePlainActionFormula}
 from '../src/page-compiler/standalone/plainFormulas.js';

type Row=Record<string,unknown>;
const CART=randomUUID();
const LINE1=randomUUID();

/** Read + write + loop + a screen: one action, whatever it touches. */
const pay='=ACTIONS(GETRECORD(Cart, Status, "Open", AS(c)), '+
 'FOREACH(CartLine, Cart, c.Id, AS(line), CREATERECORD(InvoiceLine, Item, line.Id, Qty, line.Quantity)), '+
 'UPDATERECORD(Cart, c.Id, Status, "Paid"), SCREEN(smart_till_confirm))';
/** The same, failing after its first save: the create must not survive. */
const failing='=ACTIONS(CREATERECORD(InvoiceLine, Item, "x", Qty, 1), '+
 'UPDATERECORD(Cart, "not-an-id", Status, "Paid"))';

const objects=[{apiName:'Cart',fields:[{apiName:'Status',dataType:'picklist'}]},
 {apiName:'CartLine',fields:[{apiName:'Cart',dataType:'reference'},{apiName:'Quantity',dataType:'number'}]},
 {apiName:'InvoiceLine',fields:[{apiName:'Item',dataType:'reference'},{apiName:'Qty',dataType:'number'}]}];

function appOf(formula:string){
 const button={id:'b1',type:'smart_button',properties:{navigatorName:'payButton',objectApiName:'Cart',
  actionFlows:{click:{formula}}}};
 return generateStandaloneApp({appApi:'shop',title:'Shop',objects,
  pages:[{apiName:'shop',variant:'Desktop',
   page:{components:[button as never],canvasWidth:1200,canvasHeight:800},pageCode:{actions:[],
    recordSets:[],formulas:[]} as never}]});
}

const fileOf=(files:ReadonlyArray<{path:string;content:string}>,path:string):string=>{
 const file=files.find(item=>item.path===path);
 assert.ok(file,'the app has '+path);
 return file.content;
};

test('a data action is ONE browser call, and the browser keeps no write queue for it',()=>{
 const app=appOf(pay);
 const logic=fileOf(app.files,'pages/shop/page.logic.ts');
 // Exactly one place where the action is run: runAction (one fetch, then its effects).
 assert.equal((logic.match(/runAction\(/g)??[]).length,1);
 assert.match(logic,/return runAction\(ctx, "shop", "payButton\.click", "Cart", go\);/);
 // The step-by-step browser path is not used for it: no queued writes, no read calls.
 assert.doesNotMatch(logic,/queueCreate\(/);
 assert.doesNotMatch(logic,/queueUpdate\(/);
 assert.doesNotMatch(logic,/actionWrites\(/);
 assert.doesNotMatch(logic,/await getRecord\(/);
 // The page's rows are ONE request on open, and the totals ride in that same request.
 assert.match(logic,/await loadRows\(wanted, totals\)/);
 assert.match(logic,/onScroll/);
});

test('the page has a server module with one action: plain TypeScript, no imports',()=>{
 const app=appOf(pay);
 const server=fileOf(app.files,'pages/shop/page.server.ts');
 assert.equal((server.match(/async \(db: ServerDb/g)??[]).length,1);
 assert.match(server,/"payButton\.click": async \(db: ServerDb, input: ServerActionInput\)/);
 // No import, no Une package, no `$` runtime: only db and input are given to it.
 assert.doesNotMatch(server,/^\s*import /m);
 assert.doesNotMatch(server,/\bwindow\./);
 assert.doesNotMatch(server,/@une\//);
 // The records it touches are read by the server, never loaded with the page.
 const logic=fileOf(app.files,'pages/shop/page.logic.ts');
 assert.doesNotMatch(logic,/loadedObjects: ReadSource\[\] = \[\{"object":"InvoiceLine"/);
});

test('the server runs read + loop + writes in one go, and answers its effects in order',async()=>{
 const app=appOf(pay);
 const page=serverActionsOf('build-test','shop',
  await serverModuleJs(fileOf(app.files,'pages/shop/page.server.ts')));
 const calls:string[]=[];
 const db={
  get:async()=>{calls.push('get');return {Id:CART,Status:'Open'};},
  list:async()=>{calls.push('list');return [{Id:LINE1,Quantity:2},{Id:randomUUID(),Quantity:3}];},
  create:async(_object:string,values:Row)=>{calls.push('create:'+String(values.Qty));return {Id:randomUUID(),...values};},
  update:async(_object:string,id:unknown,values:Row)=>{calls.push('update');return {Id:id,...values};},
  remove:async()=>{calls.push('remove');},
  count:async()=>0,sum:async()=>0,average:async()=>0,min:async()=>0,max:async()=>0,
  updateWhere:async()=>0,removeWhere:async()=>0,
 };
 // It runs in the sandbox: the call is made there, with only db and input.
 const answer=await page.module.call<{effects:unknown[]}>(page.actions['payButton.click']!,
  [db,{values:{}}]);
 assert.deepEqual(calls,['get','list','create:2','create:3','update']);
 // The steps come from the sandbox's own realm: as JSON they are the same steps.
 assert.deepEqual(JSON.parse(JSON.stringify(answer.effects)),[{go:'/pages/smart_till_confirm'}]);
});

test('server-run code cannot reach the server: process, constructor, this, an endless loop',async()=>{
 // Each of these is refused BEFORE it runs, with the reason.
 for(const code of ['const p = process.env.DB_PASSWORD;',
  'const p = globalThis.process.env.DB_PASSWORD;',
  'const p = require("node:fs");',
  'const f = Function("return process")();',
  'const p = (function(){}).constructor("return process")();',
  'const p = x["constructor"];',
  'const k = "con" + "structor"; const p = x[k];',
  'const p = Object.getPrototypeOf(x).constructor;',
  'const p = this.constructor;'])
  assert.throws(()=>checkScriptCode(code),/cannot run on the server/,code);
 // A module that reaches for process is refused when it is loaded, not run.
 assert.throws(()=>checkScriptCode('exports.actions = {tap: async () => { return process.env.SECRET; }};'),
  /cannot run on the server/);
 // An endless loop stops at the time limit instead of freezing the server.
 const loop=sandboxedFunction('async () => { while (true) {} }',{},'loop test',100);
 assert.throws(()=>loop(),/timed out/i);
 // The code the converter writes still passes the check (it is plain, checked names only).
 const app=appOf(pay);
 const js=await serverModuleJs(fileOf(app.files,'pages/shop/page.server.ts'));
 assert.doesNotThrow(()=>checkScriptCode(js,'converted code'));
});

/** md_action_request, in memory: one row per tap id, with the answer that tap got. */
function fakeRequestStore(){
 const rows=new Map<string,{answer:unknown}>();
 return {query:async(sql:string,params:readonly unknown[]=[])=>{
  if(/^SELECT answer FROM md_action_request/.test(sql)){
   const row=rows.get(String(params[1]));
   return {rows:row?[{answer:row.answer}]:[] as Array<{answer:unknown}>};
  }
  if(/^INSERT INTO md_action_request/.test(sql)){
   const id=String(params[1]);
   if(rows.has(id))return {rows:[]};
   rows.set(id,{answer:null});
   return {rows:[{request_id:id}]};
  }
  if(/^UPDATE md_action_request/.test(sql)){
   rows.set(String(params[1]),{answer:JSON.parse(String(params[2]))});
   return {rows:[]};
  }
  if(/^DELETE FROM md_action_request/.test(sql)){
   if(params.length===2)rows.delete(String(params[1]));
   return {rows:[]};
  }
  if(/set_config/.test(sql))return {rows:[]};
  throw Error('unexpected SQL in this test: '+sql);
 }};
}

test('CASHMOVE is gone: saving one says what to use instead',async()=>{
 // It was a ledger insert hidden in the engine; an app writes that row with CREATERECORD.
 assert.equal(FORMULA_DICTIONARY.CASHMOVE,undefined);
 // The formula compiler (page save / publish) refuses it with the reason, in both halves of
 // the converter: the page code and the standalone app.
 for(const compile of [
  ()=>compileActionFormula('=CASHMOVE("IN", 5, "Float", @recordId)','CashLedger'),
  ()=>compilePlainActionFormula('=CASHMOVE("IN", 5, "Float", @recordId)','CashLedger')])
  assert.throws(compile,/CASHMOVE was removed: use CREATERECORD/);
 // A page that still uses it is reported, not silently converted.
 const app=appOf('=CASHMOVE("IN", 5, "Float", @recordId)');
 assert.match(app.issues.join('\n'),/CASHMOVE was removed: use CREATERECORD/);
});

test('a double tap runs once: the same tap id gets the same answer',async()=>{
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}],
  CartLine:[{Id:LINE1,Cart:CART,Quantity:2}],InvoiceLine:[]};
 const records=fakeRecords(store);
 const ids=fakeRequestStore();
 let began=0;
 const deps={records:records as unknown as RecordEngine,db:{async transaction<T>(run:()=>Promise<T>){
  began++;return run();},query:ids.query} as never};
 const actor={tenant_id:'tenant',user_id:'user'};
 const modules={'shop':await serverModuleJs(fileOf(appOf(pay).files,'pages/shop/page.server.ts'))};
 const tap=parseServerActionRequest({page:'shop',action:'payButton.click',requestId:'tap-12345678',
  input:{values:{},recordId:CART,rowObject:'Cart'}});
 assert.equal(tap.requestId,'tap-12345678');
 const first=await runServerAction(deps,actor,'shop:tap',modules,tap);
 assert.equal(first.ok,true,first.error);
 // The tap is sent a second time (a double tap, a retry): same answer, nothing ran again.
 const second=await runServerAction(deps,actor,'shop:tap',modules,tap);
 assert.deepEqual(second,first);
 assert.equal(began,1);
 assert.equal(store.InvoiceLine.length,1);
});

/** An in-memory record engine: the same calls the runtime makes, with no database. */
function fakeRecords(store:Record<string,Row[]>){
 const matches=(row:Row,filters:Array<{field:string;operator:string;value:unknown}>)=>filters.every(filter=>{
  const given=row[filter.field];
  if(filter.operator==='in')return (filter.value as unknown[]).map(String).includes(String(given));
  if(filter.operator==='isBlank'){
   return given===null||given===undefined||given==='';
  }
  return String(given)===String(filter.value);
 });
 const engine={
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
  filters:matches,
 };
 return engine;
}

test('the whole action is ONE transaction: a failure rolls back every write',async()=>{
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}],
  CartLine:[{Id:LINE1,Cart:CART,Quantity:2}],InvoiceLine:[]};
 const records=fakeRecords(store);
 const snapshots:string[]=[];
 const db={
  // A transaction that keeps a snapshot and puts it back when the action throws.
  async transaction<T>(run:()=>Promise<T>):Promise<T>{
   snapshots.push('begin');
   const before=JSON.stringify(store);
   try{return await run();}
   catch(error){for(const name of Object.keys(store))delete store[name];
    Object.assign(store,JSON.parse(before) as Record<string,Row[]>);throw error;}
  },
  async query(){throw Error('no database in this test');},
 };
 const deps={db:db as never,records:records as unknown as RecordEngine};
 const actor={tenant_id:'tenant',user_id:'user'};
 // It saves its line, then fails on an Id that is not one: nothing may survive.
 const failingApp=appOf(failing);
 const modules={'shop':await serverModuleJs(fileOf(failingApp.files,'pages/shop/page.server.ts'))};
 const request=parseServerActionRequest({page:'shop',action:'payButton.click',input:{values:{}}});
 const answer=await runServerAction(deps,actor,'shop:1',modules,request);
 assert.equal(answer.ok,false);
 assert.deepEqual(answer.changes,[]);
 assert.ok(answer.error);
 assert.deepEqual(store.InvoiceLine,[]);
 assert.equal(snapshots.length,1);
});

test('a saved action reports every change, so the page updates its rows without a reload',async()=>{
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}],
  CartLine:[{Id:LINE1,Cart:CART,Quantity:2}],InvoiceLine:[]};
 const records=fakeRecords(store);
 const db={
  async transaction<T>(run:()=>Promise<T>):Promise<T>{return run();},
  async query(){throw Error('no database in this test');},
 };
 const app=appOf(pay);
 const modules={'shop':await serverModuleJs(fileOf(app.files,'pages/shop/page.server.ts'))};
 const answer=await runServerAction({db:db as never,records:records as unknown as RecordEngine},
  {tenant_id:'tenant',user_id:'user'},'shop:2',modules,
  parseServerActionRequest({page:'shop',action:'payButton.click',
   input:{values:{},recordId:CART,rowObject:'Cart'}}));
 assert.equal(answer.ok,true,answer.error);
 assert.deepEqual(answer.effects,[{go:'/pages/smart_till_confirm'}]);
 // The line the cart holds and the saved cart are reported, in the order they were saved.
 assert.deepEqual(answer.changes.map(change=>change.objectApiName+':'+change.operation),
  ['InvoiceLine:create','Cart:update']);
 assert.equal(store.InvoiceLine.length,1);
 assert.equal(store.InvoiceLine[0]!.Item,LINE1);
 assert.equal(store.Cart[0]!.Status,'Paid');
});

test('an action step only the person or the device can answer comes back as needs',()=>{
 const app=appOf('=ACTIONS(CONFIRMSCREEN("Delete this line?", CREATERECORD(InvoiceLine, Item, "x")), '+
  'UPDATERECORD(Cart, @event.recordId, Status, "Paid"))');
 const server=fileOf(app.files,'pages/shop/page.server.ts');
 // The question is asked, and the action runs again with the answer: nothing is saved before it.
 assert.match(server,/await ask\('confirm', text\(/);
 const request=parseServerActionRequest({page:'shop',action:'payButton.click',input:{values:{}}});
 assert.deepEqual(Object.keys(request.input.answers),[]);
});
