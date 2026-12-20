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
import {parseServerActionRequest,runServerAction}
 from '../src/page-compiler/standalone/serverActionRuntime.js';
import {restorePageCodeVersion} from '../src/page-compiler/source/editedPageCode.js';
import {serverModuleJs} from '../src/page-compiler/standalone/serverActions.js';
import {checkScriptCode,runSandboxedAction,sandboxStats}
 from '../src/system-support/script-sandbox.js';
import {checkServerPageFiles} from '../src/page-compiler/source/serverPageCodeFromFiles.js';
import {saveEditedPageCode} from '../src/page-compiler/source/editedPageCode.js';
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

/** A page's own code: its actions file, and the logic module where it still has one. */
const pageCodeOf=(files:ReadonlyArray<{path:string;content:string}>):string=>
 files.filter(file=>/^pages\/shop\/(page\.logic|useShopActions)\.ts$/.test(file.path))
  .map(file=>file.content).join('\n');

const fileOf=(files:ReadonlyArray<{path:string;content:string}>,path:string):string=>{
 // data.ts is the data/ folder now: its files, read as one.
 if(path==='data.ts'){
  const data=files.filter(item=>item.path.startsWith('data/'));
  assert.ok(data.length,'the app has data/');
  return data.map(item=>item.content).join('\n');
 }
 const file=files.find(item=>item.path===path);
 assert.ok(file,'the app has '+path);
 return file.content;
};

test('a data action is ONE browser call, and the browser keeps no write queue for it',()=>{
 const app=appOf(pay);
 const code=pageCodeOf(app.files);
 // Exactly one place where the action is run: runAction (one fetch, then its effects).
 assert.equal((code.match(/runAction\(/g)??[]).length,1);
 assert.match(code,/actionInput\(state\.page, ['"]shop['"], event\)/);
 assert.match(code,/['"]shop['"],\s+['"]payButton\.click['"],\s+['"]Cart['"],/);
 // The step-by-step browser path is not used for it: no queued writes, no read calls.
 assert.doesNotMatch(code,/queueCreate\(/);
 assert.doesNotMatch(code,/queueUpdate\(/);
 assert.doesNotMatch(code,/actionWrites\(/);
 assert.doesNotMatch(code,/await getRecord\(/);
 // The page's rows are ONE request on open, and the totals ride in that same request.
 assert.match(fileOf(app.files,'data.ts'),/readSources\(/);
 // A double tap of the SAME row is dropped, and a tap on ANOTHER product never is: the tap the
 // browser ignores is keyed by the page, the action, the row's Id AND the item's index.
 assert.match(fileOf(app.files,'data.ts').replace(/\s+/g,' '),
  /const key = pageApi \+ '\.' \+ action \+ '\|' \+ \(ctx\.event\?\.recordId \?\? ''\) \+ '\|' \+ \(ctx\.event\?\.index \?\? ''\);/);
});

test('the page has a server module with one action: plain TypeScript, no imports',()=>{
 const app=appOf(pay);
 const server=fileOf(app.files,'pages/shop/shop.server.ts');
 assert.equal((server.match(/async \(db: ServerDb/g)??[]).length,1);
 assert.match(server,/['"]payButton\.click['"]: async \(db: ServerDb, input: ServerActionInput\)/);
 // One type-only import of the server types, no Une package, no `$` runtime:
 // only db and input are given to it.
 assert.deepEqual([...server.matchAll(/^\s*import [\s\S]*?;$/gm)].map(match=>match[0].replace(/\s+/g,' ').replace(/,? \}/,' }').replace(/\{ /,'{ ').replace(/'/g,'"').trim()),
  ['import type { Effect, Row, ServerAction, ServerActionInput, ServerDb } from "'+'../..'+'/server/runtime";']);
 assert.doesNotMatch(server,/\bwindow\./);
 assert.doesNotMatch(server,/@une\//);
 // The records it touches are read by the server, never loaded with the page.
 assert.doesNotMatch(pageCodeOf(app.files),
  /loadedObjects: ReadSource\[\] = \[\{\s*"?object"?:\s*['"]InvoiceLine['"]/);
});

test('the server runs read + loop + writes in one go, and answers its effects in order',async()=>{
 const app=appOf(pay);
 const code=await serverModuleJs(fileOf(app.files,'pages/shop/shop.server.ts'));
 const calls:string[]=[];
 // The record API lives on the HOST only: the isolate calls it by name, with JSON.
 const api:Record<string,(...args:unknown[])=>Promise<unknown>>={
  get:async()=>{calls.push('get');return {Id:CART,Status:'Open'};},
  list:async()=>{calls.push('list');return [{Id:LINE1,Quantity:2},{Id:randomUUID(),Quantity:3}];},
  create:async(_object:unknown,values:unknown)=>{calls.push('create:'+String((values as Row).Qty));
   return {Id:randomUUID(),...(values as Row)};},
  update:async(_object:unknown,id:unknown,values:unknown)=>{calls.push('update');
   return {Id:id,...(values as Row)};},
  remove:async()=>{calls.push('remove');},
  count:async()=>0,sum:async()=>0,average:async()=>0,min:async()=>0,max:async()=>0,
  updateWhere:async()=>0,removeWhere:async()=>0,
  // A loop of creates is ONE batch call: each row's values, in order.
  createMany:async(_object:unknown,list:unknown)=>(list as Row[]).map(values=>{
   calls.push('create:'+String(values.Qty));return {Id:randomUUID(),...values};}),
  updateMany:async(_object:unknown,items:unknown)=>{for(const _item of items as unknown[])calls.push('update');
   return (items as unknown[]).length;},
 };
 const ran=await runSandboxedAction({code,action:'payButton.click',input:{values:{}},
  call:async(method,args)=>await api[method]!(...args)});
 assert.deepEqual(calls,['get','list','create:2','create:3','update']);
 // The steps crossed out of the isolate as JSON: the same steps, in the same order.
 assert.deepEqual(ran.effects,[{go:'/pages/smart_till_confirm'}]);
});

/** One module, one action named "x.tap", whose body is whatever the test is proving. */
const moduleWith=(body:string)=>'__une_exports = (function () {\n'
 +' const actions = {"x.tap": async (db, input) => { '+body+' }};\n'
 +' return {actions: actions, pageApi: "x"};\n})();\n';

/** Run one of those bodies with the check OFF: the isolate on its own has to hold. */
const runBare=(body:string,call?:Parameters<typeof runSandboxedAction>[0]['call'],timeoutMs=5000)=>{
 const answer:unknown={value:undefined};
 return runSandboxedAction({code:moduleWith(body),action:'x.tap',input:{},check:false,timeoutMs,
  call:call??(async()=>({Id:randomUUID(),Status:'Open'}))}).then(
  result=>({...answer,effects:result.effects}),
  (error:unknown)=>{throw error;});
};
/** The message the attack got: the answer's first dialog, or the error it threw. */
const messageOf=async(body:string,call?:Parameters<typeof runSandboxedAction>[0]['call']) => {
 try{
  const ran=await runBare(body,call);
  const first=(ran.effects[0] as {dialog?:{message?:unknown}}|undefined)?.dialog?.message;
  return String(first??'');
 }catch(error){return 'threw: '+(error instanceof Error?error.message:String(error));}
};

test('the attack on the sandbox: the host is not reachable, not even with the check off',async()=>{
 // The reported escape, exactly: a key built out of pieces, the descriptor of a prototype, a
 // Function made from it, and `process` asked for. `db` is made INSIDE the isolate now, so
 // there is no host function to take apart.
 assert.match(await messageOf('var k="con"+"structor";'
  +'var d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(db.find),k);'
  +'var p=d.value("return process")();'
  +'return {effects:[{dialog:{message:String(typeof p)}}]};'),/threw: |undefined/);
 // A Function made inside the isolate is the ISOLATE's Function: no process in there.
 assert.equal(await messageOf('var F=Object.getPrototypeOf(db.get).constructor.constructor;'
  +'return {effects:[{dialog:{message:F("return typeof process")()}}]};'),'undefined');
 // Through input (the values a page sent): a plain copy, its constructor is the isolate's.
 assert.equal(await messageOf('var F=input.constructor.constructor;'
  +'return {effects:[{dialog:{message:F("return typeof process")()}}]};'),'undefined');
 // Through a returned row.
 assert.equal(await messageOf('var row=await db.get("Cart",{});'
  +'var F=row.Id.constructor.constructor;'
  +'return {effects:[{dialog:{message:F("return typeof process")()}}]};'),'undefined');
 // Through a caught error: the host's error crosses as a message, and the Error the code catches
 // is the ISOLATE's own Error (its constructor is the isolate's Function).
 assert.equal(await messageOf('try { await db.get("Cart",{}); } catch (e) {'
  +'var F=e.constructor.constructor;'
  +'return {effects:[{dialog:{message:String(e.message)+" | "+F("return typeof process")()}}]};}',
  async()=>{throw new Error('the host refused the read');}),
  'the host refused the read | undefined');
 // Through the names of what it was given: the record calls, and NOTHING inherited.
 const names=await messageOf('var names=Object.getOwnPropertyNames(db).join(",");'
  +'var F=db.get.constructor.constructor;'
  +'return {effects:[{dialog:{message:names+" | "+F("return typeof process")()}}]};');
 assert.match(names,/^get,list,count,sum,average,min,max,create,update,remove,updateWhere,removeWhere/);
 assert.match(names,/\| undefined$/);
 assert.doesNotMatch(names,/toString|constructor|hasOwnProperty|__proto__/);
 // The effects come back as JSON: a value that is not JSON cannot leave.
 const ran=await runBare('var row=await db.get("Cart",{}); return {effects:[{dialog:{message:row.Status}}]};');
 assert.deepEqual(ran.effects,[{dialog:{message:'Open'}}]);
});

test('the check still refuses the words that reach the server, before any isolate is made',async()=>{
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
 // A key built out of pieces, and a computed read with it, are refused where they start.
 await assert.rejects(runSandboxedAction({code:moduleWith('var k="con"+"structor";'
  +'var p=x[k]; return {effects:[]};'),action:'x.tap',input:{},call:async()=>null}),
  /cannot run on the server/);
 // `Object.getOwnPropertyDescriptor(x, builtKey)` is NOT something the check refuses: the code
 // the converter writes needs that exact call on a row (to read a field without
 // `hasOwnProperty`). It is harmless because no host object is inside the isolate: with the
 // check ON, the reported attack just fails (`db` has no `find`), it never reaches `process`.
 await assert.rejects(runSandboxedAction({code:moduleWith('var k="con"+"structor";'
  +'var d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(db.find),k);'
  +'var p=d.value("return process")(); return {effects:[{dialog:{message:String(typeof p)}}]};'),
  action:'x.tap',input:{},call:async()=>null}),/Cannot convert undefined or null to object/);
 // The code the converter writes still passes the check (it is plain, checked names only).
 const app=appOf(pay);
 const js=await serverModuleJs(fileOf(app.files,'pages/shop/shop.server.ts'));
 assert.doesNotThrow(()=>checkScriptCode(js,'converted code'));
});

test('an endless loop AFTER an await is stopped, and the server keeps answering',async()=>{
 let ticks=0;
 const timer=setInterval(()=>{ticks+=1;},20);
 const started=Date.now();
 try{
  await assert.rejects(runSandboxedAction({code:moduleWith('await db.get("Cart",{}); while (true) {}'),
   action:'x.tap',input:{},timeoutMs:400,call:async()=>({Id:randomUUID()})}),
   /took too long and was stopped|timed out/i);
 }finally{clearInterval(timer);}
 const took=Date.now()-started;
 assert.ok(took<5000,'the loop was stopped in '+took+' ms');
 // The host was never blocked: its timers kept firing while the isolate spun.
 assert.ok(ticks>=5,'the server answered '+ticks+' times during the loop');
});

/**
 * md_action_request, in memory: one row per (tenant, user, tap id), with the answer that tap
 * got. The key is read from the SQL the runtime writes, so a key without the user shows up here.
 */
function fakeRequestStore(){
 const rows=new Map<string,{answer:unknown}>();
 /** tenant + USER + tap id: the same tap id for two people is two rows, never one. */
 const keyOf=(params:readonly unknown[])=>String(params[0])+'|'+String(params[1])+'|'+String(params[2]);
 return {query:async(sql:string,params:readonly unknown[]=[])=>{
  if(/^SELECT answer FROM md_action_request/.test(sql)){
   if(!/user_id=\$2/.test(sql))throw Error('the answer is read without the user: '+sql);
   const row=rows.get(keyOf(params));
   return {rows:row?[{answer:row.answer}]:[] as Array<{answer:unknown}>};
  }
  if(/^INSERT INTO md_action_request/.test(sql)){
   if(!/user_id/.test(sql))throw Error('the tap is claimed without the user: '+sql);
   const key=keyOf(params);
   if(rows.has(key))return {rows:[]};
   rows.set(key,{answer:null});
   return {rows:[{request_id:String(params[2])}]};
  }
  if(/^UPDATE md_action_request/.test(sql)){
   rows.set(keyOf(params),{answer:JSON.parse(String(params[3]))});
   return {rows:[]};
  }
  if(/^DELETE FROM md_action_request/.test(sql)){
   if(params.length===3)rows.delete(keyOf(params));
   return {rows:[]};
  }
  if(/set_config/.test(sql))return {rows:[]};
  throw Error('unexpected SQL in this test: '+sql);
 }};
}

/**
 * The reported privilege escalation, through the route's own code path: write page code files,
 * get the server to run them, and read its `process`. Saving now BUNDLES and CHECKS the files
 * and never runs them, and only a platform operator may save them at all.
 */
test('page code files: checked at save, never run, and only a platform operator may save them',async()=>{
 const attack=[
  'var k = "con" + "structor";',
  'var H = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(une_formula_library.F.ROUND), k).value;',
  'var pid = H("return process.pid")();',
  '(globalThis as any).__une_save_ran = pid;',
  'export const actions = { "pay.click": { data: true, reads: [], writes: [], ui: [],',
  '  run: async ($: any) => {} } };',
 ].join('\n');
 const files={'shop.actions.ts':attack,'shop.data.ts':'export const recordSets: unknown[] = [];',
  'manifest.json':'{}'};
 const before=(globalThis as Record<string,unknown>).__une_save_ran;
 // Nothing is run: the file is bundled, and the check refuses it where it starts.
 await assert.rejects(checkServerPageFiles(files,'shop'),/cannot run on the server/);
 assert.equal((globalThis as Record<string,unknown>).__une_save_ran,before,
  'the code was NOT run at save (it would have set a global)');
 // A tenant admin's save (no operator) is refused before a single row is read.
 let queried=0;
 const db={query:async()=>{queried+=1;return {rows:[]};}};
 const refused=await saveEditedPageCode(db as never,{} as never,{tenantId:'tenant',pageApi:'shop',
  variant:'Desktop',actor:'user',baseVersion:1,files});
 assert.deepEqual(refused,{ok:false,error:'Page code files are a platform operator action'});
 assert.equal(queried,0,'a non-operator\'s save touches nothing');
 // Restoring an old version is the same action, and is refused the same way.
 const restored=await restorePageCodeVersion(db as never,{} as never,{tenantId:'tenant',pageApi:'shop',
  variant:'Desktop',actor:'user',version:3});
 assert.deepEqual(restored,{ok:false,error:'Page code files are a platform operator action'});
 assert.equal(queried,0,'a non-operator\'s restore touches nothing');
});

test('100 taps at once: every one succeeds, and the isolate limit queues them',async()=>{
 const code=await serverModuleJs(fileOf(appOf(pay).files,'pages/shop/shop.server.ts'));
 const api:Record<string,(...args:unknown[])=>Promise<unknown>>={
  get:async()=>({Id:CART,Status:'Open'}),
  list:async()=>[{Id:LINE1,Quantity:2},{Id:randomUUID(),Quantity:3}],
  create:async(_object:unknown,values:unknown)=>({Id:randomUUID(),...(values as Row)}),
  update:async(_object:unknown,id:unknown,values:unknown)=>({Id:id,...(values as Row)}),
  remove:async()=>undefined,
  count:async()=>0,sum:async()=>0,average:async()=>0,min:async()=>0,max:async()=>0,
  updateWhere:async()=>0,removeWhere:async()=>0,
  createMany:async(_object:unknown,list:unknown)=>(list as Row[]).map(values=>({Id:randomUUID(),...values})),
  updateMany:async(_object:unknown,items:unknown)=>(items as unknown[]).length,
 };
 const call=async(method:string,args:unknown[])=>await api[method]!(...args);
 const rss:number[]=[];
 const timer=setInterval(()=>{rss.push(process.memoryUsage().rss);},20);
 const times:number[]=[];
 const tap=async()=>{
  const from=Date.now();
  try{return await runSandboxedAction({code,action:'payButton.click',input:{values:{}},call});}
  finally{times.push(Date.now()-from);}
 };
 let answers:Array<{effects:unknown[]}>;
 const started=Date.now();
 try{
  answers=await Promise.all(Array.from({length:100},tap));
 }finally{
  clearInterval(timer);
 }
 const took=Date.now()-started;
 assert.equal(answers.length,100,'all 100 taps answered');
 // Every tap ran to the end: the page navigates to the confirm step, as one tap does.
 assert.ok(answers.every(answer=>Array.isArray(answer.effects)
  &&(answer.effects[0] as {go?:string}).go==='/pages/smart_till_confirm'),'every tap ran');
 const stats=sandboxStats();
 assert.ok(stats.limit>=8,'the limit is at least 8: '+stats.limit);
 assert.equal(stats.running,0,'every slot was released');
 assert.equal(stats.waiting,0,'nobody is left queued');
 // Reported for the review: the peak memory while 100 taps ran, and the total time.
 const sorted=[...times].sort((one,two)=>one-two);
 console.log('100 taps in '+took+' ms; slowest tap '+sorted[99]+' ms; median '+sorted[50]
  +' ms; peak rss '+Math.round(Math.max(...rss)/1024/1024)+' MB; isolate limit '+stats.limit);
});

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
 const modules={'shop':await serverModuleJs(fileOf(appOf(pay).files,'pages/shop/shop.server.ts'))};
 const tap=parseServerActionRequest({page:'shop',action:'payButton.click',requestId:'tap-12345678',
  input:{values:{},recordId:CART,rowObject:'Cart'}});
 assert.equal(tap.requestId,'tap-12345678');
 const first=await runServerAction(deps,actor,'shop:tap',modules,tap);
 assert.equal(first.ok,true,first.error);
 // The tap is sent a second time (a double tap, a retry): same answer, nothing ran again.
 const second=await runServerAction(deps,actor,'shop:tap',modules,tap);
 assert.deepEqual(second,first);
 // The claim's transaction and the action's: the second tap opened neither.
 assert.equal(began,2);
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
 const modules={'shop':await serverModuleJs(fileOf(failingApp.files,'pages/shop/shop.server.ts'))};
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
 const modules={'shop':await serverModuleJs(fileOf(app.files,'pages/shop/shop.server.ts'))};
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
 const server=fileOf(app.files,'pages/shop/shop.server.ts');
 // The question is asked, and the action runs again with the answer: nothing is saved before it.
 assert.match(server,/await ask\(\s*['"]confirm['"],\s*text\(/);
 const request=parseServerActionRequest({page:'shop',action:'payButton.click',input:{values:{}}});
 assert.deepEqual(Object.keys(request.input.answers),[]);
});

/** Run one formula of the shop's Pay button on the server, against a fake store. */
async function runPay(formula:string,values:Row={}){
 const store:Record<string,Row[]>={Cart:[{Id:CART,Status:'Open'}],
  CartLine:[{Id:LINE1,Cart:CART,Quantity:2}],InvoiceLine:[]};
 const db={async transaction<T>(run:()=>Promise<T>):Promise<T>{return run();},
  async query(){throw Error('no database in this test');}};
 const app=appOf(formula);
 const modules={'shop':await serverModuleJs(fileOf(app.files,'pages/shop/shop.server.ts'))};
 const answer=await runServerAction({db:db as never,records:fakeRecords(store) as unknown as RecordEngine},
  {tenant_id:'tenant',user_id:'user'},'shop:3',modules,
  parseServerActionRequest({page:'shop',action:'payButton.click',input:{values,recordId:CART,rowObject:'Cart'}}));
 return {answer,store};
}

test('a server action opens its popup and closes it: SCREEN(…, popup) and CLOSESCREEN reach the browser',async()=>{
 // Pay saves the cart, then opens the payment popup: the popup step was dropped by the server,
 // so the till saved and nothing opened.
 const {answer}=await runPay('=ACTIONS(GETRECORD(Cart, Status, "Open", AS(c)), UPDATERECORD(Cart, c.Id, Status, "Paid"), '
  +'SCREEN(smart_till_customer_edit, popup, c.Id, smartmultipage1, 6))');
 assert.equal(answer.ok,true,answer.error);
 assert.deepEqual(answer.effects,[{popup:{to:'/pages/smart_till_customer_edit?tab=smartmultipage1:6&popup=1&recordId='+CART}}]);
 const closed=await runPay('=ACTIONS(GETRECORD(Cart, Status, "Open", AS(c)), UPDATERECORD(Cart, c.Id, Status, "Paid"), CLOSESCREEN())');
 assert.deepEqual(closed.answer.effects,[{close:true}]);
});

test('a SCREEN of the customer display opens that tab there, and never moves the till',async()=>{
 const {answer}=await runPay('=ACTIONS(GETRECORD(Cart, Status, "Open", AS(c)), UPDATERECORD(Cart, c.Id, Status, "Paid"), '
  +'SCREEN(smart_till_customer_display, DisplayPages, 1))');
 assert.equal(answer.ok,true,answer.error);
 assert.deepEqual(answer.effects,[{go:'/pages/smart_till_customer_display?tab=DisplayPages:1'}]);
 // The browser sends that address to the paired displays (/screens/tab), and a till with none
 // still finishes its own action.
 const data=fileOf(appOf('=SCREEN(smart_till_customer_display, DisplayPages, 1)').files,'data.ts');
 assert.match(data,/step\('\/screens\/tab'/);
 assert.match(data,/if \(display\) await showOnDisplays\(display\.page, display\.multiPage, display\.tab\);/);
 assert.doesNotMatch(data,/'\/screens\/run', \{ deviceKey: savedTill\(\), page, sub \}/);
});

test('a value the action sets is the value its later steps read (the price of THIS tap)',async()=>{
 // ProductGrid: "uP.Value = @record.Price", then the cart line saves UnitPrice = uP.Value. The
 // line used the value the browser sent: the price of the item tapped before, or blank.
 const {answer,store}=await runPay('=ACTIONS(GETRECORD(Cart, Status, "Open", AS(c)), @ThisPage.uP.Value = 7, '
  +'CREATERECORD(InvoiceLine, Item, c.Id, Qty, @ThisPage.uP.Value))',{uP_DOT_Value:1});
 assert.equal(answer.ok,true,answer.error);
 assert.equal(store.InvoiceLine[0]!.Qty,7);
 assert.deepEqual(answer.effects,[{set:{component:'uP',property:'Value',value:7}}]);
});

test('crypto.getRandomValues works in the standalone sandbox from host entropy',async()=>{
 const message=await messageOf('var b=new Uint32Array(1); crypto.getRandomValues(b);'
  +'return {effects:[{dialog:{message:String(1000+b[0]%9000)}}]};');
 const pin=Number(message);
 assert.ok(pin>=1000&&pin<=9999,message);
});
