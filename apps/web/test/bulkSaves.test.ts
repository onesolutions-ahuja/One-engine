import test from 'node:test';
import assert from 'node:assert/strict';
import {compileActionFormula} from '../../server/src/page-compiler/code/generateCode';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';

const code=(formula:string)=>JSON.stringify(compileActionFormula(formula,'Cart'));

test('FOREACH saves whose result is not used are queued for one bulk save',()=>{
 // A body of saves only is now set-based: one statement per step, never one save per row.
 const loop=code('=ACTIONS(FOREACH(CartLine, "CartId", @ThisRecord.Id, AS(line), UPDATERECORD(CartLine, line.Id, "Qty", 0)))');
 assert.match(loop,/\$\.updateWhere\(/);
 assert.doesNotMatch(loop,/\$\.update\(/);
 const created=code('=ACTIONS(FOREACH(CartLine, "CartId", @ThisRecord.Id, AS(line), CREATERECORD(SaleLine, "Name", line.Name)))');
 assert.match(created,/\$\.createFrom\(/);
 assert.doesNotMatch(created,/createLater/);
 // A body that also reads keeps the loop, and its saves are still queued for one bulk save.
 const queued=code('=ACTIONS(FOREACH(CartLine, "CartId", @ThisRecord.Id, AS(line), ACTIONS(GETRECORD(Product, Id, line.Product, AS(p)), UPDATERECORD(CartLine, line.Id, "Qty", p.Stock))))');
 assert.match(queued,/\$\.updateLater\(/);
 assert.doesNotMatch(queued,/\$\.updateWhere\(/);
});

test('a save whose result is not used is queued everywhere; one whose result is used saves at once',()=>{
 // Not used: queued and saved together (one read-back per Object), before anything reads again.
 const single=code('=ACTIONS(CREATERECORD(SaleLine, "Name", "Tea"))');
 assert.match(single,/\$\.createLater\(/);
 const usedOutside=code('=ACTIONS(CREATERECORD(SaleLine, "Name", "Tea", AS(made)), UPDATERECORD(SaleLine, made.Id, "Name", "Tea 2"))');
 assert.match(usedOutside,/\$\.create\(/);
 assert.match(usedOutside,/\$\.updateLater\(/);
 const used=code('=ACTIONS(FOREACH(CartLine, "CartId", @ThisRecord.Id, AS(line), CREATERECORD(SaleLine, "Name", line.Name, AS(made))))');
 assert.match(used,/\$\.create\(/);
 assert.doesNotMatch(used,/createLater/);
});

test('queued loop saves are saved before anything reads records, in order, then the action ends saved',async()=>{
 const {executePageCodeAction}=await import('../../server/src/system-support/page-code-runtime.ts');
 const calls:string[]=[];
 const ids=['3c18f66b-4386-4446-9cdc-1d9619e903d2','4c18f66b-4386-4446-9cdc-1d9619e903d2'];
 const records={
  async list(_t:string,_u:string,object:string,_limit:number,_offset:number,options:{filters?:Array<{field:string;value:unknown}>}){
   calls.push('list '+object+' '+JSON.stringify(options.filters??[]));
   const idFilter=options.filters?.find(filter=>filter.field==='Id');
   if(idFilter)return {records:(idFilter.value as string[]).map(Id=>({Id,Name:'saved'})),total:2};
   return {records:ids.map(Id=>({Id,Name:'line'})),total:2};
  },
  async get(){calls.push('get');return {};},
  async create(){calls.push('create');return ids[0];},
  async update(_t:string,_u:string,object:string,id:string){calls.push('update '+object+' '+id);},
  async remove(){calls.push('remove');},
  async updateMany(_t:string,_u:string,object:string,items:Array<{id:string}>){
   calls.push('updateMany '+object+' '+items.map(item=>item.id).join(','));
  },
 };
 const db={transaction:async(run:()=>Promise<unknown>)=>run()};
 const compiled=compileActionFormula('=ACTIONS(FOREACH(CartLine, "Status", "Open", AS(line), UPDATERECORD(CartLine, line.Id, "Qty", 0)), GETRECORD(Cart, "Status", "Open", AS(cart)))','');
 const run=new Function('F','O','return '+compiled.js)(F,O) as (scope:unknown)=>Promise<void>;
 const result=await executePageCodeAction({db,records} as never,{tenant_id:'t',user_id:'u'} as never,
  {actions:{go:{run}},recordSets:[]} as never,'go',
  {event:{},rowObject:'',state:{},timeZone:'UTC'} as never,compiled.js);
 assert.equal(result.ok,true,result.error);
 const many=calls.findIndex(call=>call.startsWith('updateMany'));
 const read=calls.findIndex(call=>call.startsWith('list Cart '));
 assert.ok(many>=0,'one bulk save: '+calls.join(' | '));
 assert.equal(calls.filter(call=>call.startsWith('update ')).length,0,'no single saves');
 assert.ok(many<read,'saved before the next read: '+calls.join(' | '));
 assert.deepEqual(result.changes.map(change=>change.record.Id),ids,'every saved row is reported, in order');
});

test('"count, then get" with the same filters is one read (IF(COUNTIFS(...)=0, ...) then GETRECORD)',async()=>{
 const {executePageCodeAction}=await import('../../server/src/system-support/page-code-runtime.ts');
 const calls:string[]=[];
 const cart={Id:'5c18f66b-4386-4446-9cdc-1d9619e903d2',Status:'Open',Name:'Cart 1'};
 const records={
  async list(_t:string,_u:string,object:string){calls.push('list '+object);return {records:[cart],total:1};},
  async get(){calls.push('get');return cart;},
  async create(){calls.push('create');return cart.Id;},
  async update(){calls.push('update');},
  async remove(){calls.push('remove');},
 };
 const db={transaction:async(run:()=>Promise<unknown>)=>run()};
 const compiled=compileActionFormula('=ACTIONS(IF(COUNTIFS(Cart, "Status", "Open")=0, CREATERECORD(Cart, "Status", "Open"), ""), GETRECORD(Cart, "Status", "Open", AS(c)), UPDATERECORD(Cart, c.Id, "Name", "Seen"))','');
 const run=new Function('F','O','return '+compiled.js)(F,O) as (scope:unknown)=>Promise<void>;
 const result=await executePageCodeAction({db,records} as never,{tenant_id:'t',user_id:'u'} as never,
  {actions:{go:{run}},recordSets:[]} as never,'go',{event:{},rowObject:'',state:{},timeZone:'UTC'} as never,compiled.js);
 assert.equal(result.ok,true,result.error);
 // (The list after the update is the save's own read-back.)
 assert.deepEqual(calls.slice(0,calls.indexOf('update')),['list Cart'],'one read for the count and the row: '+calls.join(', '));
});
