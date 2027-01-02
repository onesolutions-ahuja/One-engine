import assert from 'node:assert/strict';
import test from 'node:test';
import {createDrawnAnswers} from '../src/core/pages/PageCompiler/drawnAnswers.ts';
import {createReadAhead} from '../src/core/pages/PageCompiler/readAhead.ts';
import {closeFirst,closesAtOnce} from '../src/core/pages/PageCompiler/pageCodeRuntime.ts';

test('a component is drawn again only when one of its formulas answers something else',()=>{
 let total=5;
 const run=()=>total,answers=createDrawnAnswers();
 answers.note(run,run,{},undefined,run());
 assert.equal(answers.same(),true);
 total=6;
 assert.equal(answers.same(),false);
});

test('a popup closes with the tap only when closing is all that is left to do',()=>{
 const close={name:'CLOSESCREEN',args:[]};
 assert.equal(closesAtOnce([{name:'SCREEN',args:['display','Pages','0']},close]),true);
 // The receipt is printed after the save; the popup need not wait for it.
 assert.equal(closesAtOnce([close,{name:'PRINT',args:['receipt']}]),true);
 assert.equal(closesAtOnce([{name:'PRINT',args:['gift card']},close]),false);
 assert.equal(closesAtOnce([close,{name:'SIGNIN',args:['u','1']}]),false);
 assert.equal(closesAtOnce([close,{name:'SCREEN',args:['pay','popup']}]),false);
 assert.equal(closesAtOnce([close,close]),false);
 assert.equal(closesAtOnce([]),false);
});

test('a full basket is read in one trip, and all lines of a sale instead of one by one',async()=>{
 const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',reads:unknown[]=[];
 const basket=createReadAhead({name:'b1',busy:()=>false,
  read:async(object,criteria)=>{reads.push([object,criteria]);return object==='Product'?[{Id:A,kitchen:true}]:[{Id:'l1',Name:'Cola'},{Id:'l2',Name:'Wine'}];},
  attempt:async()=>!basket.rows('Product',[['Id',A]])?{object:'Product',criteria:[['Id',A]],ids:[A,B]}
   :basket.rows('InvoiceLine',[['Invoice',A],['Name','Cola']])?null:{object:'InvoiceLine',criteria:[['Invoice',A],['Name','Cola']]}});
 basket.missed('pay:click',false);
 await wait(400);
 assert.deepEqual(reads,[['Product',[['Id',[A,B]]]],['InvoiceLine',[['Invoice',A]]]]);
 assert.equal(basket.row('Product',A)?.kitchen,true);
 // Not found is an answer too; another sale's lines are not.
 assert.deepEqual(basket.rows('Product',[['Id',B]]),[]);
 assert.equal(basket.rows('InvoiceLine',[['Invoice',A],['Name','Wine']])?.length,2);
 assert.equal(basket.rows('InvoiceLine',[['Invoice',B],['Name','Cola']]),undefined);
 basket.stop();
});

test('the lines whose product is a kitchen item: the lines of the sale are read, the tap picks',async()=>{
 const A='11111111-1111-4111-8111-111111111111',reads:unknown[]=[];
 const of=(criteria:[string,unknown][])=>{
  const ahead=createReadAhead({name:'k1',busy:()=>false,read:async(object,asked)=>{reads.push([object,asked]);return [{Id:'l1'}];},
   attempt:async()=>ahead.rows('CartLine',criteria)?null:{object:'CartLine',criteria}});
  return ahead;
 };
 const pay=of([['Cart',A],['Status','Open'],['Product.Kitchen',true]]);
 pay.missed('pay:complete',false);
 await wait(400);
 assert.deepEqual(reads,[['CartLine',[['Cart',A]]]]);
 pay.stop();
 // Nothing names a record: that would be half the shop.
 reads.length=0;
 const all=of([['Status','Open'],['Product.Kitchen',true]]);
 all.missed('pay:complete',false);
 await wait(400);
 assert.deepEqual(reads,[]);
 all.stop();
});

test('the next sale: all that was needed before is read at once, for the new sale, while the page still opens',async()=>{
 const kept=new Map<string,string>(),had=(globalThis as {window?:unknown}).window;
 (globalThis as {window?:unknown}).window={localStorage:{getItem:(key:string)=>kept.get(key)??null,setItem:(key:string,value:string)=>{kept.set(key,value);}}};
 try{
  const one='11111111-1111-4111-8111-111111111111',two='22222222-2222-4222-8222-222222222222',product='33333333-3333-4333-8333-333333333333';
  const sale=(cart:string,opening:boolean)=>{
   const reads:string[]=[];
   const steps=[{object:'Table',criteria:[['Cart',cart]] as [string,unknown][]},{object:'Line',criteria:[['Parent',cart],['Name','Cola']] as [string,unknown][]},
    {object:'Product',criteria:[['Id',product]] as [string,unknown][],ids:[product,one],via:['CartLine','Product'] as const},{object:'Product',criteria:[['Id',two]] as [string,unknown][]}];
   const ahead=createReadAhead({name:'next',busy:()=>opening,saving:()=>false,
    setOf:id=>id===cart?'open':undefined,recordsOf:set=>set==='open'?[cart]:[],pointedAt:()=>[product],
    read:async(object,criteria)=>{reads.push(object+JSON.stringify(criteria));return [];},
    attempt:async()=>steps.find(step=>!ahead.rows(step.object,step.criteria))??null});
   return {ahead,reads};
  };
  const first=sale(one,false);
  first.ahead.missed('pay:click',false);
  await wait(400);first.ahead.stop();
  assert.equal(first.reads.length,4);
  const second=sale(two,true);
  second.ahead.look(0);
  await wait(50);second.ahead.stop();
  // Not the single product of the sale before; the same Objects, for this sale.
  assert.deepEqual(second.reads,['Table'+JSON.stringify([['Cart',two]]),'Line'+JSON.stringify([['Parent',two]]),'Product'+JSON.stringify([['Id',[product]]])]);
 }finally{(globalThis as {window?:unknown}).window=had;}
});

test('a saved record forgets only the reads it may belong to, also those on their way',async()=>{
 const cart='11111111-1111-4111-8111-111111111111',last='22222222-2222-4222-8222-222222222222',line='44444444-4444-4444-8444-444444444444';
 let release=()=>{};const steps:Array<[string,unknown]>=[['Parent',last],['Parent',cart]];
 const ahead=createReadAhead({name:'s1',busy:()=>false,read:async(_object,criteria)=>{if(criteria[0][1]===cart)await new Promise<void>(done=>{release=done;});return criteria[0][1]===last?[{Id:line,Parent:last}]:[];},
  attempt:async()=>{const step=steps.find(one=>!ahead.rows('Cart',[one]));return step?{object:'Cart',criteria:[step]}:null;}});
 ahead.missed('pay:click',false);await wait(300);
 assert.ok(ahead.rows('Cart',[['Parent',last]]));
 // A record of another sale: nothing to do with it.
 ahead.saved('Cart',[[cart,{Id:cart,Parent:'33333333-3333-4333-8333-333333333333',Total:3}]]);
 assert.ok(ahead.rows('Cart',[['Parent',last]]));
 // One that belongs to the read still on its way: what it brings is not kept.
 ahead.saved('Cart',[['55555555-5555-4555-8555-555555555555',{Parent:cart}]]);
 release();await wait(20);
 assert.equal(ahead.rows('Cart',[['Parent',cart]]),undefined);
 // A line added to the open sale: its parent was not written.
 ahead.saved('Cart',[['66666666-6666-4666-8666-666666666666',{Total:1}]]);
 assert.ok(ahead.rows('Cart',[['Parent',last]]));
 // A record it holds is changed: forgotten.
 ahead.saved('Cart',[[line,{Total:1}]]);
 assert.equal(ahead.rows('Cart',[['Parent',last]]),undefined);
 ahead.stop();release();
});

test('a read for this till itself is remembered once it was needed twice; a single product never is',async()=>{
 const kept=new Map<string,string>(),had=(globalThis as {window?:unknown}).window;
 (globalThis as {window?:unknown}).window={localStorage:{getItem:(key:string)=>kept.get(key)??null,setItem:(key:string,value:string)=>{kept.set(key,value);}}};
 try{
  const till='11111111-1111-4111-8111-111111111111',product='33333333-3333-4333-8333-333333333333';
  const visit=async()=>{
   const reads:string[]=[],steps:Array<[string,Array<[string,unknown]>]>=[['Count',[['till',till]]],['Product',[['Id',product]]]];
   const ahead=createReadAhead({name:'till',busy:()=>false,read:async object=>{reads.push(object);return [];},
    attempt:async()=>{const step=steps.find(one=>!ahead.rows(one[0],one[1]));return step?{object:step[0],criteria:step[1]}:null;}});
   ahead.missed('pay:click',false);await wait(300);ahead.stop();
   return JSON.parse(kept.get('une.readAhead.till.needs')??'[]') as Array<{object:string;once?:boolean}>;
  };
  assert.deepEqual((await visit()).map(need=>[need.object,need.once]),[['Count',true]]);
  assert.deepEqual((await visit()).map(need=>[need.object,need.once]),[['Count',undefined]]);
  assert.deepEqual((await visit()).map(need=>[need.object,need.once]),[['Count',undefined]]);
 }finally{(globalThis as {window?:unknown}).window=had;}
});

test('the popup closes before the customer display is told, never before this window turns a page',()=>{
 const close={name:'CLOSESCREEN',args:[]},display={name:'SCREEN',args:['display','','','Pages','0']};
 assert.deepEqual(closeFirst([display,close]),[close,display]);
 const here={name:'SCREEN',args:['till','current','','Pages','0']},open={name:'SCREEN',args:['till','','']};
 assert.deepEqual(closeFirst([here,close]),[here,close]);
 assert.deepEqual(closeFirst([open,close]),[open,close]);
});

const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
test('what a tap missed is read in a quiet moment, and again after a change of that Object',async()=>{
 const reads:string[]=[];
 const ahead=createReadAhead({name:'test',busy:()=>false,
  read:async object=>{reads.push(object);return [{Id:'t1'}];},
  attempt:async()=>ahead.rows('Table',[['Cart','c1']])?null:{object:'Table',criteria:[['Cart','c1']]}});
 ahead.missed('pay:click',false);
 await wait(750);
 assert.deepEqual(reads,['Table']);
 assert.deepEqual(ahead.rows('Table',[['Cart','c1']]),[{Id:'t1'}]);
 ahead.forget(new Set(['other']));
 assert.ok(ahead.rows('Table',[['Cart','c1']]));
 ahead.forget(new Set(['table']));
 assert.equal(ahead.rows('Table',[['Cart','c1']]),undefined);
 await wait(750);
 assert.deepEqual(reads,['Table','Table']);
 ahead.stop();
});

test('a tap on one row, a wildcard, and rows read while they changed are left to the server',async()=>{
 let reads=0;
 const row=createReadAhead({name:'t2',busy:()=>false,read:async()=>{reads++;return [];},attempt:async()=>({object:'A',criteria:[['Name','*x']]})});
 row.missed('a:click',true);await wait(700);
 row.missed('a:click',false);await wait(700);
 assert.equal(reads,0);row.stop();
 const late=createReadAhead({name:'t3',busy:()=>false,read:async()=>{if(!reads++)late.forget(new Set(['a']));return [{Id:String(reads)}];},attempt:async()=>late.rows('A',[['X','1']])?null:{object:'A',criteria:[['X','1']]}});
 late.missed('a:click',false);await wait(1500);
 assert.deepEqual(late.rows('A',[['X','1']]),[{Id:'2'}]);late.stop();
});
