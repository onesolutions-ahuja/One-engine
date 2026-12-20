import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {serverPageCode} from '../src/page-compiler/code/serverPageCode.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {executePageCodeAction,parsePageCodeRequest} from '../src/system-support/page-code-runtime.js';
import {legacyExpression,legacyHost,loadIsolatedModule,runLegacyAction,runLegacyValue}
 from '../src/system-support/legacy-isolate.js';

type Row=Record<string,unknown>;

/**
 * The escape, as tenant code would write it: a function found through the prototype chain, then
 * that Function called to reach the server's `process`.
 */
const escape=`var k = 'con' + 'structor';
var reachable = [$.f, $.event, $.state, $.session, $.getRecord, $.list, $.create, F.LEFT];
for (var at = 0; at < reachable.length; at += 1) {
 if (typeof reachable[at] !== 'function') continue;
 var held = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(reachable[at]), k);
 if (held && held.value) return held.value('return typeof process === "object" ? process : "none")();
}`;

/** The `$` a page action of the till gets: only what the code reads. */
function scope(calls:string[],rows:Row[]){
 return {
  calls,rows,
  setValue:(name:string,value:unknown)=>calls.push('set '+name+'='+String(value)),
  setState:(name:string,value:unknown)=>calls.push('state '+name+'='+String(value)),
  session:(path:string)=>path==='tenant.id'?'t-1':'',
  state:(name:string)=>name==='open'?'yes':'',
  event:(name:string)=>name==='recordId'?'33333333-3333-4333-8333-333333333333':'',
  tenantId:'t-1',userId:'u-1',sessionId:'s-1',
  row:{Id:'11111111-1111-4111-8111-111111111111',Name:'Cola'},
  f:(row:Row,field:string)=>(row?.[field]===undefined?'':row[field]),
  m:()=>'',permission:()=>false,tenant:()=>'',till:()=>'',device:()=>'',timeZone:()=>'UTC',
  now:()=>new Date('2026-11-15T21:07:30Z'),
  carried:()=>({}),connected:()=>false,
  getRecord:async(object:string)=>{
   calls.push('get '+object);
   return {Id:'22222222-2222-4222-8222-222222222222',Name:'Cola',Price:1.5};
  },
  list:async(object:string)=>{
   calls.push('list '+object);
   return rows;
  },
  create:async(object:string,values:Row)=>{
   calls.push('create '+object+' '+JSON.stringify(values));
   return {Id:'44444444-4444-4444-8444-444444444444'};
  },
  update:async(object:string,id:unknown,values:Row)=>{
   calls.push('update '+object+' '+String(id)+' '+JSON.stringify(values));
   return {Id:String(id),...values};
  },
  remove:async(object:string,id:unknown)=>calls.push('remove '+object+' '+String(id)),
  // The loop/queued saves the converter emits when a save's result is not used.
  updateLater:async(object:string,id:unknown,values:Row)=>{
   calls.push('update '+object+' '+String(id)+' '+JSON.stringify(values));
  },
  createLater:async(object:string,values:Row)=>{
   calls.push('create '+object+' '+JSON.stringify(values));
  },
  applyRows:async(payload:unknown)=>{
   const item=payload as {object:string;kind:string;rows:Array<{id:string;values:Row}>};
   for(const row of item.rows)calls.push((item.kind==='create'?'create ':'update ')+item.object
    +' '+row.id+' '+JSON.stringify(row.values));
  },
  ui:async(...args:unknown[])=>calls.push('ui '+args.join(',')),
 };
}

/** Every path tenant code takes, each with its own `$`. */
const paths:{name:string;run:(host:ReturnType<typeof legacyHost>)=>Promise<unknown>}[]=[
 {name:'page code (a page of the Page Builder)',run:host=>runLegacyAction({
  entry:'(async function ($) {'+escape+'})',host,filename:'page code'})},
 {name:'a record set of a page',run:async host=>runLegacyValue({
  entry:'(function ($) {'+escape+'})',host,filename:'page code'})},
 {name:'the steps after a WAIT',run:host=>runLegacyAction({
  entry:'(async ($) => {'+escape+'})',host,filename:'scheduled page action'})},
 {name:'a page published as code files',run:async host=>{
  const module=await loadIsolatedModule('exports.actions = {pay: {click: {run: async ($) => {'
   +escape+'}}}};');
  const held=(module.actions.pay as Record<string,{run:(scope:unknown)=>Promise<unknown>}>).click;
  return held.run({});
 }},
];

for(const path of paths)
 test('the escape reaches nothing from '+path.name,async()=>{
  const calls:string[]=[];
  let answer:unknown;
  let failed='';
  try{answer=await path.run(legacyHost(scope(calls,[])));}
  catch(error){failed=error instanceof Error?error.message:String(error);}
  // Nothing of the server came back: not `process`, not a host object.
  assert.notEqual(answer,'object',String(answer));
  assert.equal(typeof (answer as {versions?:unknown}|null)?.versions,'undefined');
  // The code either ran inside the isolate and found nothing, or never ran at all.
  assert.ok(failed.length>0||answer==='none',failed+' / '+String(answer));
  if(failed)assert.equal(/cannot run on the server/.test(failed),false,
   'the isolate itself must fail the escape, not only the check: '+failed);
 });

test('the check refuses the same code before it is ever loaded (the first wall)',async()=>{
 const page='var k = "con" + "structor"; Object.getPrototypeOf($.f)[k].call($, "return process")();';
 await assert.rejects(()=>loadIsolatedModule('exports.actions = {a: {b: {run: async ($) => {'
  +page+'}}}};'),/cannot run on the server/);
 assert.throws(()=>legacyExpression('async ($) => {'+page+'}'),/cannot run on the server/);
});

/** A converted page: one button whose action is the formula. */
function tillPage(formula:string){
 return {apiName:'till',layoutVariant:'Desktop',components:[{id:'pay',type:'Custom:smart_button',
  visible:true,properties:{navigatorName:'Pay',actionFlows:{click:{actionType:'Formula',formula}}}}]};
}
const serverCode=(formula:string)=>{
 const code=buildPageCode(compilePage(tillPage(formula) as never,[],{strictLegacy:true}));
 assert.deepEqual(code.issues,[],JSON.stringify(code.issues));
 return serverPageCode(code);
};

test('a page of the Page Builder runs its action in the isolate, with the same steps',async()=>{
 const server=serverCode('=ACTIONS(UPDATERECORD(CartLine, @event.recordId, Quantity, 2), '
  +'UPDATERECORD(Cart, @event.recordId, Total, 3))');
 const calls:string[]=[];
 await server.actions['pay:click'].run(scope(calls,[]));
 assert.deepEqual(calls,['update CartLine 33333333-3333-4333-8333-333333333333 {"Quantity":2}',
  'update Cart 33333333-3333-4333-8333-333333333333 {"Total":3}']);
});

/** The tables the SmartTill page reads and writes, as plain rows. */
function tables():Record<string,Row[]>{
 return {Cart:[{Id:'22222222-2222-4222-8222-222222222222',SessionKey:'s-1',Status:'Open',Total:1.5}],
  CartLine:[{Id:'33333333-3333-4333-8333-333333333333',Cart:'22222222-2222-4222-8222-222222222222',
   Product:'11111111-1111-4111-8111-111111111111',Quantity:1,LineTotal:1.5}],
  Bill:[]};
}
function records(store:Record<string,Row[]>){
 let next=0;
 const match=(row:Row,filters:Array<{field:string;operator:string;value:unknown}>)=>filters.every(filter=>
  filter.operator==='in'?(filter.value as string[]).includes(String(row[filter.field]))
   :String(row[filter.field]??'')===String(filter.value));
 return {
  async list(_t:string,_u:string,object:string,limit:number,_skip:number,options:{filters?:never[]}={}){
   const rows=(store[object]??[]).filter(row=>match(row,options.filters??[]));
   return {records:rows.slice(0,limit),total:rows.length};
  },
  async get(_t:string,_u:string,object:string,id:string){
   const found=(store[object]??[]).find(row=>row.Id===id);
   if(!found)throw Error('Record not found');
   return {...found};
  },
  async create(_t:string,_u:string,object:string,values:Row){
   const id='55555555-5555-4555-8555-'+String(++next).padStart(12,'0');
   (store[object]??=[]).push({Id:id,...values});
   return id;
  },
  async update(_t:string,_u:string,object:string,id:string,values:Row){
   Object.assign((store[object]??[]).find(row=>row.Id===id)!,values);
  },
  async remove(_t:string,_u:string,object:string,id:string){
   store[object]=(store[object]??[]).filter(row=>row.Id!==id);
  },
 };
}

test('a SmartTill page still saves the same rows, in one transaction, through the isolate',async()=>{
 // Add one of the tapped product to the open cart: a new line and the cart total, as before.
 const store=tables();
 let transactions=0;
 const db={transaction:async<T>(run:()=>Promise<T>)=>{transactions+=1;return run();},
  query:async()=>({rows:[]})};
 const server=serverCode('=ACTIONS(CREATERECORD(CartLine, Cart, @event.recordId, '
  +'Product, "11111111-1111-4111-8111-111111111111", Quantity, 1, LineTotal, 1.5), '
  +'UPDATERECORD(Cart, @event.recordId, Total, 3))');
 const request=parsePageCodeRequest({sessionId:'s-1',state:{},rowObject:'Cart',
  event:{recordId:'22222222-2222-4222-8222-222222222222'}});
 const result=await executePageCodeAction({db,records:records(store)} as never,
  {tenant_id:'t-1',user_id:'u-1'},server,'pay:click',request,'');
 assert.equal(result.ok,true,result.error);
 assert.equal(transactions,1,'one tap, one transaction');
 assert.equal(store.CartLine.length,2);
 assert.equal(store.CartLine[1]!.Cart,'22222222-2222-4222-8222-222222222222');
 assert.equal(store.CartLine[1]!.Product,'11111111-1111-4111-8111-111111111111');
 assert.equal(store.CartLine[1]!.Quantity,1);
 assert.equal(store.Cart[0]!.Total,3);
});

test('a field the action clears after a save is read as it was on every pass (the replay matches)',async()=>{
 const server=serverCode('=ACTIONS(CREATERECORD(Cash, Amount, VALUE(@ThisPage.Float.Value)), '
  +'@ThisPage.Float.Value = "", INFOSCREEN("Saved"))');
 const calls:string[]=[];
 const values:Record<string,unknown>=Object.create(null);
 const page=scope(calls,[]) as Record<string,unknown>;
 const held={Float:'50'} as Record<string,unknown>;
 Object.assign(page,{
  componentState:(name:string)=>Object.prototype.hasOwnProperty.call(values,name)?values[name]:held[name]??'',
  m:(name:string)=>Object.prototype.hasOwnProperty.call(values,name)?values[name]:held[name]??'',
  setValue:(name:string,value:unknown)=>{values[name]=value;},
  pageSnapshot:()=>JSON.stringify(values),
  restorePage:(saved:unknown)=>{for(const k of Object.keys(values))delete values[k];Object.assign(values,JSON.parse(String(saved)));},
 });
 await server.actions['pay:click'].run(page);
 assert.ok(calls.some(call=>call.startsWith('create Cash')&&call.includes('"Amount":50')),calls.join('\n'));
 assert.equal(values.Float,'');
});

test('RANDBETWEEN works in the isolate and a replayed pass gets the same PIN',async()=>{
 const server=serverCode('=ACTIONS(CREATERECORD(GiftCard, Pin, RANDBETWEEN(1000, 9999)), '
  +'CREATERECORD(CartLine, Quantity, 1))');
 const calls:string[]=[];
 await server.actions['pay:click'].run(scope(calls,[]));
 const pin=calls.find(call=>call.startsWith('create GiftCard'));
 assert.ok(pin,calls.join('\n'));
 const value=Number(/"Pin":(\d+)/.exec(pin!)?.[1]);
 assert.ok(value>=1000&&value<=9999,pin);
 assert.equal(calls.filter(call=>call.startsWith('create GiftCard')).length,1);
});
