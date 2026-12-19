import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {serverPageCode} from '../src/page-compiler/code/serverPageCode.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {markServerActions,pageValueRules} from '../src/page-compiler/code/pageValueRules.js';
import {executePageCodeAction,parsePageCodeRequest} from '../src/system-support/page-code-runtime.js';
import {withAuditContext} from '../src/system-support/audit-context.js';

type Row=Record<string,unknown>;
const TENANT='11111111-1111-4111-8111-111111111111';
const FAMILY='22222222-2222-4222-8222-222222222222';
const MANAGER='33333333-3333-4333-8333-333333333333';

/** A till page: a hidden MgrApproved field, a Pay button that needs it, a PIN button that sets it
 * with PAGEVALUE (as the Manager PIN popup does), and a search box a person types into. */
function page(){
 const button=(id:string,formula:string)=>({id,type:'Custom:smart_button',visible:true,
  properties:{navigatorName:id,actionFlows:{click:{actionType:'Formula',formula}}}});
 return {apiName:'till',layoutVariant:'Desktop',components:[
  {id:'MgrApproved',type:'Custom:smart_text',visible:false,properties:{libraryComponentId:'smart_text',navigatorName:'MgrApproved'}},
  {id:'Search',type:'Custom:smart_text',visible:true,properties:{libraryComponentId:'smart_text',navigatorName:'Search'}},
  button('Pay','=IF(ISBLANK(@ThisPage.MgrApproved.Value), INFOSCREEN("Manager PIN needed"), '
   +'ACTIONS(CREATERECORD(Bill, Name, @ThisPage.Search.Value), @ThisPage.MgrApproved.Value = ""))'),
  button('Pin','=PAGEVALUE(till, MgrApproved, Value, "'+MANAGER+'")'),
  button('Clear','=@ThisPage.Search.Value = ""'),
 ]};
}
function build(){
 const raw=page();
 const code=buildPageCode(compilePage(raw as never,[],{strictLegacy:true}));
 assert.deepEqual(code.issues,[],JSON.stringify(code.issues));
 const rules=pageValueRules(raw as never,code);
 markServerActions(code,rules);
 return {code,rules,server:serverPageCode(code,rules)};
}

/** md_page_session_values in memory, and the other queries answered blank. */
function database(){
 const kept=new Map<string,Record<string,unknown>>();
 return {kept,transaction:async<T>(run:()=>Promise<T>)=>run(),
  query:async(sql:string,args:unknown[]=[])=>{
   if(/^SELECT page_values FROM md_page_session_values/.test(sql.trim())){
    const [tenant,family,name,scopes]=args as [string,string,string,string[]];
    return {rows:scopes.map(scope=>kept.get([tenant,family,name,scope].join('|'))).filter(Boolean).map(values=>({page_values:values}))};
   }
   if(/^INSERT INTO md_page_session_values/.test(sql.trim())){
    const [tenant,family,name,scope,values]=args as string[];
    const id=[tenant,family,name,scope].join('|');
    kept.set(id,{...kept.get(id),...JSON.parse(values!)});
   }
   return {rows:[]};
  }};
}
function records(store:Record<string,Row[]>){
 return {
  async list(){return {records:[],total:0};},
  async get(){throw Error('Record not found');},
  async create(_t:string,_u:string,object:string,values:Row){(store[object]??=[]).push(values);return '44444444-4444-4444-8444-444444444444';},
  async update(){},async remove(){},
 };
}
const tap=(db:ReturnType<typeof database>,store:Record<string,Row[]>,server:ReturnType<typeof build>['server'],key:string,state:Row)=>
 withAuditContext({sessionFamily:FAMILY},()=>executePageCodeAction({db,records:records(store)} as never,
  {tenant_id:TENANT,user_id:TENANT},server,key,parsePageCodeRequest({sessionId:'sale-1',state}),''));

test('a hidden field page code writes is the server\'s; one a person types into stays the device\'s',()=>{
 const {rules,code}=build();
 assert.deepEqual(rules.owned,['mgrapproved']);
 assert.ok(rules.typed.includes('search'));
 assert.ok(!rules.typed.includes('mgrapproved'));
 const marked=Object.fromEntries(code.actions.map(action=>[action.key,Boolean(action.server)]));
 assert.equal(marked['Pay:click'],true,'writes MgrApproved');
 assert.equal(marked['Pin:click'],true,'PAGEVALUE');
 assert.equal(marked['Clear:click'],false,'only clears a box a person types into');
});

test('MgrApproved put in by devtools does not skip the manager PIN',async()=>{
 const {server}=build();
 const db=database(),store:Record<string,Row[]>={};
 const faked={collectionSelections:{MgrApproved:{Value:'anything'},Search:{Value:'Cola'}}};
 const result=await tap(db,store,server,'Pay:click',faked);
 assert.equal(result.ok,true,result.error);
 assert.equal(store.Bill,undefined,'nothing is saved without a real approval');
 assert.deepEqual(result.effects.map(effect=>effect.name),['INFO']);
});

test('the PIN popup\'s approval is kept by the server and used once',async()=>{
 const {server}=build();
 const db=database(),store:Record<string,Row[]>={};
 assert.equal((await tap(db,store,server,'Pin:click',{})).ok,true);
 // The device sends a blank MgrApproved: the server reads its own copy.
 const typed={collectionSelections:{MgrApproved:{Value:''},Search:{Value:'Cola'}}};
 const paid=await tap(db,store,server,'Pay:click',typed);
 assert.equal(paid.ok,true,paid.error);
 assert.deepEqual(store.Bill,[{Name:'Cola'}],'the typed search box still comes from the device');
 // Pay cleared it: the same approval cannot be used again, whatever the device sends.
 const again=await tap(db,store,server,'Pay:click',{collectionSelections:{MgrApproved:{Value:MANAGER}}});
 assert.equal(again.ok,true,again.error);
 assert.equal(store.Bill!.length,1);
});

test('without a sign-in (no session family) the device\'s values are used, as before',async()=>{
 const {server}=build();
 const store:Record<string,Row[]>={};
 const result=await executePageCodeAction({db:database(),records:records(store)} as never,
  {tenant_id:TENANT,user_id:TENANT},server,'Pay:click',
  parsePageCodeRequest({sessionId:'sale-1',state:{collectionSelections:{MgrApproved:{Value:MANAGER},Search:{Value:'Tea'}}}}),'');
 assert.equal(result.ok,true,result.error);
 assert.deepEqual(store.Bill,[{Name:'Tea'}]);
});

test('QuidTill: the Manager PIN approval field is owned by the server',()=>{
 const objects=JSON.parse(readFileSync(new URL('./fixtures/apps/smarttill-real.json',import.meta.url),'utf8')).objects;
 const raw={apiName:'smart_till_billing_mp',layoutVariant:'Desktop',components:[
  {id:'MgrApproved',type:'Custom:smart_text',visible:false,properties:{libraryComponentId:'smart_text',navigatorName:'MgrApproved'}},
  {id:'Refund',type:'Custom:smart_button',visible:true,properties:{navigatorName:'Refund',actionFlows:{click:{actionType:'Formula',
   formula:'=IF(OR(@ThisTenant.Permission.Till.Refund, NOT(ISBLANK(@ThisPage.MgrApproved.Value))), @ThisPage.MgrApproved.Value = "", SCREEN(manager_pin, popup))'}}}}]};
 const code=buildPageCode(compilePage(raw as never,objects,{strictLegacy:true}));
 const rules=pageValueRules(raw as never,code);
 assert.deepEqual(rules.owned,['mgrapproved']);
});
