/**
 * Ready at start: every page and popup is built once, out of sight, and the one that was built is the
 * one that opens; nobody gets a page another person worked on; an answer on its way is never lost;
 * App Studio's sign-in time locks the till.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAhead,nowNamed,openKept,popupName,popupsIn,type KeptPage} from '../src/core/pages/PageRuntime/readyScreens';
import {createTabGate} from '../src/core/pages/PageRuntime/keptTabs';
import {handOver} from '../src/core/pages/PageCompiler/pageStartAction';
import {connectPageLive} from '../src/core/pages/PageCompiler/pageLiveWiring';
import {onSavedId,rememberSavedId,savedIdOf,withSavedIds} from '../src/core/pages/PageRuntime/optimisticIds';
import {standsStill} from '../src/core/pages/PageRuntime/keptTabs';

const none:readonly KeptPage<string>[]=[];
test('who works here is told after the lock page opened: the same page stays; after a sign-in it does not',()=>{
 const start=openKept(none,'home','/','u|');
 const told=openKept(nowNamed(start,'u|','u|ann',false),'home','/','u|ann');
 assert.deepEqual(told.map(item=>[item.id,item.who,item.builtAs]),[[start[0].id,'u|ann','u|']]);
 assert.equal(nowNamed(told,'u|','u|ann',false)[0],told[0],'once');
 // Signed out, or Bob: never Ann's page.
 for(const who of ['u|','u|bob'])assert.equal(openKept(nowNamed(told,'u|',who,true),'home','/',who).some(item=>item===told[0]),false);
 // A PIN typed here, or another user: an untouched page.
 assert.equal(nowNamed(start,'u|','u|ann',true),start);
 assert.equal(nowNamed(start,'u|','v|ann',false),start);
});
test('the page built ahead is the one that opens; the next person gets an untouched one',()=>{
 let pages=buildAhead(none,'till','/till','ann');
 pages=buildAhead(pages,'stock','/stock','ann');
 assert.equal(buildAhead(pages,'till','/till','ann'),pages,'built once');
 const ready=pages.find(item=>item.name==='till')!.id;
 pages=openKept(pages,'till','/till','ann');
 assert.deepEqual(pages.map(item=>[item.id,item.name,item.opened]),[[ready,'till',true],[2,'stock',false]]);
 assert.equal(openKept(pages,'till','/till','ann'),pages,'back to it: the same page, nothing drawn');
 // At the lock an untouched copy is built; Bob gets that one, never Ann's.
 pages=buildAhead(pages,'till','/till','ann');
 const bob=openKept(pages,'till','/till','bob');
 assert.deepEqual(bob.filter(item=>item.name==='till').map(item=>[item.id,item.who]),[[3,'bob']]);
 // Ann comes back instead: her own page, as she left it.
 assert.equal(openKept(pages,'till','/till','ann').find(item=>item.opened)!.id,ready);
 // Nothing built yet: a new one.
 assert.equal(openKept(none,'till','/till','ann')[0].opened,true);
});

test('the popups a page opens are found with the tab each opens on',()=>{
 const text=JSON.stringify({code:'If x Then\n SCREEN(pay_popup, popup, kCartId, PayPages, 2)\nEnd If\nSCREEN(confirm,popup)\nSCREEN(pay_popup, popup, @recordId, PayPages, 2)',
  formula:'SCREEN(options, popup, Pages, 0)',other:'SCREEN("Add an item first") SCREEN(settings, current) SCREEN(login, Pages, 1)'});
 assert.deepEqual(popupsIn(text),[{page:'pay_popup',tab:'PayPages:2'},{page:'confirm'},{page:'options',tab:'Pages:0'}]);
 assert.equal(popupName({page:'Pay',tab:'P:2'}),popupName({page:'pay',tab:'p:2'}));
});

test('what is built out of sight knows it from its first draw, and hears of its opening',()=>{
 const gate=createTabGate(null,true);let opened=0;
 assert.equal(gate.paused,true);
 gate.subscribe(()=>{if(!gate.paused)opened++;});
 gate.hide(true);assert.equal(opened,0);
 gate.hide(false);assert.equal(opened,1);
});

test('any Smart component can be kept ready, except one that uses a camera, plays or pairs',()=>{
 for(const type of ['smart_label','smart_spacemap','smart_report_builder','smart_made_tomorrow'])assert.equal(standsStill('Custom:'+type),true,type);
 for(const type of ['Custom:smart_scanner','Custom:smart_video','Custom:smart_paired_screens','Custom:their_own','Dashboard'])assert.equal(standsStill(type),false,type);
});

test('the page is made anew while its Page Load is answered: the answer reaches the page on screen',()=>{
 const page=(session:string)=>{
  const got:string[]=[];
  const note=(name:string)=>()=>{got.push(name);return [];};
  return {got,sessionId:()=>session,giveValue:note('value'),setProperties:note('visible'),broadcastState:note('told'),
   store:{select:note('state')},data:{stateChanged:note('lists'),saved:note('saved')}};
 };
 const old=page('s'),now=page('s'),other=page('t');
 handOver(old,now);
 old.setProperties();old.giveValue();old.store.select();old.data.stateChanged();
 assert.deepEqual(old.got,[]);assert.deepEqual(now.got,['visible','value','state','lists']);
 const stays=page('s');handOver(stays,other);stays.setProperties();
 assert.deepEqual(stays.got,['visible'],'another sale: nothing goes over');
});

test('a page out of sight draws the changes of others once, as it opens',async()=>{
 let hear:(event:never)=>void=()=>{};
 const read:string[]=[];
 const gate=createTabGate(null,true);
 const stop=connectPageLive({apiName:'p',pageSessionKey:'k',dataSources:[],
  data:{live:async(change:{object:string})=>{read.push(change.object);},reload:async()=>{},cold:()=>false} as never,code:null} as never,
  (listener=>{hear=listener as never;return ()=>{};}) as never,1,undefined,gate);
 const change=(object:string)=>hear({kind:'change',change:{object,ids:['1'],count:1,operation:'update'}} as never);
 change('Cart');change('Cart');change('Product');
 await new Promise(resolve=>setTimeout(resolve,15));
 assert.deepEqual(read,[]);
 gate.hide(false);
 await new Promise(resolve=>setTimeout(resolve,15));
 assert.deepEqual(read.sort(),['Cart','Product']);
 stop();
});

test('App Studio: untouched for its sign-in time the till locks once, never during a payment',async()=>{
 const store=()=>({getItem:()=>null,setItem:()=>{},removeItem:()=>{},key:()=>null,length:0});
 const g=globalThis as unknown as {window?:unknown;document?:unknown};
 const before=[g.window,g.document];
 g.document={documentElement:{dataset:{goApp:'quidtill'}},visibilityState:'visible',querySelector:()=>null};
 g.window={location:{pathname:'/quidtill_go/',origin:'http://t',search:''},history:{pushState(){},replaceState(){}},open(){},
  addEventListener(){},localStorage:store(),sessionStorage:store(),setTimeout,clearTimeout};
 try{
  const {lockDue}=await import('../go-ui/appLock');
  const lock={afterMs:300_000,touched:0,done:false};
  assert.equal(lockDue(lock,299_000,false),false);
  assert.equal(lockDue(lock,301_000,true),false,'a card machine is being waited for');
  assert.equal(lockDue(lock,302_000,false),true);
  assert.equal(lockDue(lock,900_000,false),false,'locked already');
  lock.touched=900_000;lock.done=false;
  assert.equal(lockDue(lock,1_100_000,false),false);assert.equal(lockDue(lock,1_200_000,false),true);
  assert.equal(lockDue({afterMs:0,touched:0,done:false},9e12,false),false,'Never');
 }finally{[g.window,g.document]=before;}
});

test('Pay tapped before the sale was saved goes on with the saved number, in every screen',()=>{
 const from='ffffffff-ffff-4fff-8fff-000000010001',to='a76a0d38-77b7-4ec7-9a4d-9abc7a228a17',heard:string[]=[];
 const stop=onSavedId((a,b)=>heard.push(a+'>'+b));
 assert.equal(withSavedIds('{"recordId":"'+from+'"}'),'{"recordId":"'+from+'"}','not known yet: as it is');
 rememberSavedId(from,to);rememberSavedId(to,from);
 assert.deepEqual(heard,[from+'>'+to]);assert.equal(savedIdOf(from),to);assert.equal(savedIdOf(to),to);
 assert.equal(withSavedIds('{"recordId":"'+from+'","n":1}'),'{"recordId":"'+to+'","n":1}');
 stop();
});

test('a customer screen told twice in a row asks again: the sale and its tab come one after the other',async()=>{
 const {startMirrorLiveRefresh}=await import('../src/core/pages/PageCompiler/mirrorLiveRefresh');
 let asked=0,tell:(kind:'screen'|'resync')=>void=()=>{},answer:()=>void=()=>{};
 const stop=startMirrorLiveRefresh([],false,{paired:true,isLive:()=>true,reload:async()=>{},
  followSale:()=>{asked++;return new Promise<void>(done=>{answer=done;});},subscribeLive:listener=>{tell=listener;return ()=>{};}},
  {setInterval:()=>0,clearInterval:()=>{},visible:()=>true,listen:()=>()=>{}});
 tell('screen');tell('screen');tell('screen');
 assert.equal(asked,1);
 answer();await new Promise(done=>setTimeout(done,5));
 assert.equal(asked,2,'once more, for all it was told meanwhile');
 answer();await new Promise(done=>setTimeout(done,5));
 assert.equal(asked,2);
 stop();
});
