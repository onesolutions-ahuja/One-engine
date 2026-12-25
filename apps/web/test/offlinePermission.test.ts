import test from 'node:test';
import assert from 'node:assert/strict';
import {compileActionFormula} from '../../server/src/page-compiler/code/generateCode';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';
import {displayRules,grantRules,type Rule} from '../../server/src/system-support/rbac-contract';
import {createPageCodeRuntime,type PageCode} from '../src/core/pages/PageCompiler/pageCodeRuntime';
import {assertRecordSaveAllowed,isOfflineRefusal,offlineBlockedLabel} from '../src/core/security/offlineAccess';
import {setAuthenticatedFormulaBindingContext} from '../src/core/components/RegisteredComponent/fieldExpressionRuntime';

const flag=globalThis as {__uneOffline?:boolean};
const signIn=(offlineBlocked:Record<string,string>)=>setAuthenticatedFormulaBindingContext({id:'u1',displayName:'Ann',email:'a@x.co',
 timeZone:'Europe/London',locale:'en-GB',tenantId:'t1',tenantName:'Shop',offlineBlocked});
const grants=(patch:Record<string,unknown>)=>({systemPermissions:[],objectPermissions:{},fieldPermissions:{},recordTypePermissions:{},
 appPermissions:{},tabPermissions:{},deniedPermissions:[],advancedRules:[],...patch}) as Parameters<typeof grantRules>[0];
const show=(rules:Rule[])=>displayRules(rules,['GiftCard','Cart'],['GiftCard.Balance','Cart.Name'],[],[]);

test('Offline is on for everything until it is switched off, and only the "no" is stored',()=>{
 const none=show([]);
 assert.equal(none.objectPermissions.GiftCard.offline,true);
 assert.equal(none.fieldPermissions['GiftCard.Balance'].offline,true);
 assert.deepEqual(grantRules(grants({objectPermissions:{GiftCard:{read:true,offline:true}}})),[{resource:'GiftCard',action:'read',effect:'allow'}]);
 const rules=grantRules(grants({objectPermissions:{GiftCard:{read:true,offline:false}},fieldPermissions:{'Cart.Name':{offline:false}}}));
 // Never a rule on the Object itself: that would change what a staff set gives.
 assert.deepEqual(rules.filter(rule=>rule.effect==='deny').map(rule=>rule.resource),['Offline:GiftCard','Offline:Cart.Name']);
});

test('switching it off and on again round trips, also for a full administrator set',()=>{
 for(const systemPermissions of [[],['*:*']]){
  const shown=show(grantRules(grants({systemPermissions,objectPermissions:{GiftCard:{read:true,offline:false}}})));
  assert.equal(shown.objectPermissions.GiftCard.offline,false);
  assert.equal(shown.objectPermissions.GiftCard.read,true);
  assert.equal(shown.objectPermissions.Cart.offline,true);
  assert.equal(shown.deniedPermissions.some(token=>token.includes('Offline')),false);
  shown.objectPermissions.GiftCard.offline=true;
  assert.equal(show(grantRules(grants(shown))).objectPermissions.GiftCard.offline,true);
 }
});

test('an action lists the fields it reads and writes',()=>{
 const code=compileActionFormula('=ACTIONS(GETRECORD(GiftCard, Code, "x", AS(g)), UPDATERECORD(GiftCard, g.Id, Balance, g.Balance - @Customer.CreditLimit), FOREACH(CartLine, Cart, "c", AS(l), UPDATERECORD(CartLine, l.Id, Status, "Paid")), CREATERECORD(Invoice, Total, SUMIFS(Payment, Amount, Method, "Cash")))','Customer');
 assert.deepEqual(code.fields,['CartLine.Cart','CartLine.Id','CartLine.Status','Customer.CreditLimit','GiftCard.Balance','GiftCard.Code','GiftCard.Id',
  'Invoice.Total','Payment.Amount','Payment.Method'].filter(name=>code.fields.includes(name)));
 for(const name of ['GiftCard.Balance','GiftCard.Code','Customer.CreditLimit','CartLine.Status','Invoice.Total','Payment.Amount','Payment.Method'])
  assert.ok(code.fields.includes(name),name);
});

const page=(formula:string)=>{
 const code=compileActionFormula(formula);
 // eslint-disable-next-line @typescript-eslint/no-implied-eval
 const run=new Function('F','O','return '+code.js)(F,O);
 const sent:string[]=[];
 const runtime=createPageCodeRuntime({formulas:{},sources:{},recordSets:[],actions:{pay:{data:code.data,reads:code.reads,writes:code.writes,
  fields:code.fields,ui:code.ui,run}}} as PageCode,{endpoint:'/apps/a',build:{},sessionId:()=>'s',state:()=>({}),
  request:(async(path:string)=>{sent.push(path);return {ok:true,changes:[],state:{},effects:[],sets:{}};}) as never});
 return {sent,tap:()=>runtime.run('pay',{},'',{show:()=>undefined,effects:async()=>undefined})};
};

test('offline, a button that uses something not allowed stops before anything is sent',async t=>{
 t.after(()=>{delete flag.__uneOffline;setAuthenticatedFormulaBindingContext(null);});
 signIn({GiftCard:'Gift Card','Customer.CreditLimit':'Credit limit'});
 const gift=page('=CREATERECORD(GiftCard, Code, "x")'),cash=page('=CREATERECORD(Cart, Name, "x")'),
  credit=page('=CREATERECORD(Customer, CreditLimit, 5)'),name=page('=CREATERECORD(Customer, Name, "x")');
 flag.__uneOffline=true;
 await assert.rejects(gift.tap(),error=>isOfflineRefusal(error)&&/^No internet\n\nGift Card can't be used offline/.test((error as Error).message));
 await assert.rejects(credit.tap(),/Credit limit can't be used offline/);
 assert.deepEqual([gift.sent,credit.sent],[[],[]]);
 // Allowed ones run as before, and after a refusal the next tap still works.
 await cash.tap();await name.tap();
 assert.equal(cash.sent.length+name.sent.length,2);
 flag.__uneOffline=false;
 await gift.tap();
 assert.equal(gift.sent.length,1);
});

test('a record saved directly is checked by Object and by the fields in it',t=>{
 t.after(()=>{delete flag.__uneOffline;setAuthenticatedFormulaBindingContext(null);});
 signIn({'Customer.CreditLimit':'Credit limit'});
 flag.__uneOffline=true;
 const save=(path:string,method:string,body?:unknown)=>()=>assertRecordSaveAllowed(path,{method,body:JSON.stringify(body)});
 assert.doesNotThrow(save('/records/Customer/1','PATCH',{Name:'a'}));
 assert.doesNotThrow(save('/records/Customer','GET',{CreditLimit:1}));
 assert.doesNotThrow(save('/auth/login','POST',{CreditLimit:1}));
 assert.throws(save('/records/Customer/1','PATCH',{CreditLimit:1}),isOfflineRefusal);
 assert.equal(offlineBlockedLabel(['Cart']),'');
 flag.__uneOffline=false;
 assert.doesNotThrow(save('/records/Customer/1','PATCH',{CreditLimit:1}));
});
