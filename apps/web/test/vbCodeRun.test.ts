import test from 'node:test';
import assert from 'node:assert/strict';
import {vbCodeToFormula} from '../../server/src/expression-engine/VbCode';
import {buildPageCode} from '../../server/src/page-compiler/code/pageCode';
import {serverPageCode} from '../../server/src/page-compiler/code/serverPageCode';
import {executePageCodeAction} from '../../server/src/system-support/page-code-runtime';
import {compileActionPlan} from '../../server/src/expression-engine/ActionFormulas';

const page=(formula:string)=>buildPageCode({apiName:'pay',components:[{id:'btn',objectApiName:'Cart',formulas:[],
 actions:[{event:'click',kind:'Formula',formula}]}]} as never);

test('variables and Do loops run: the server saves what the code worked out',async()=>{
 const cart:Record<string,unknown>={Id:'11111111-1111-4111-8111-111111111111',Total:0};
 const lines=[{Id:'l1',CartId:'11111111-1111-4111-8111-111111111111',Qty:2},{Id:'l2',CartId:'11111111-1111-4111-8111-111111111111',Qty:5}];
 const records={async get(){return {...cart};},async list(){return {records:lines.map(line=>({...line})),total:lines.length};},
  async update(_t:string,_u:string,_o:string,_id:string,values:Record<string,unknown>){Object.assign(cart,values);},
  async create(){return 'x';},async remove(){}};
 const db={transaction:async<T>(run:()=>Promise<T>)=>run(),query:async()=>({rows:[]})};
 const run=async(code:string)=>{
  const {formula,issues}=vbCodeToFormula(code);
  assert.deepEqual(issues,[]);
  assert.doesNotThrow(()=>compileActionPlan(formula));
  const built=page('='+formula);
  assert.deepEqual(built.issues,[]);
  const result=await executePageCodeAction({db,records} as never,{tenant_id:'t',user_id:'u'},serverPageCode(built),'btn:click',
   {sessionId:'s',state:{},rowObject:'Cart',event:{}},'');
  assert.equal(result.ok,true,result.error);
 };
 await run('Dim total = 0\nFor Each line In CartLine, CartId, "c1"\n  total = total + line.Qty\nNext\nUPDATERECORD(Cart, "11111111-1111-4111-8111-111111111111", Total, total)');
 assert.equal(cart.Total,7);
 await run('Dim n = 0\nDo While n < 3\n  n = n + 1\nLoop\nUPDATERECORD(Cart, "11111111-1111-4111-8111-111111111111", Total, n)');
 assert.equal(cart.Total,3);
});
