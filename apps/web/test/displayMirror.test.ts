import test from 'node:test';
import assert from 'node:assert/strict';
import {findMirrorKey} from '../../server/src/system-support/page-code-runtime.ts';
import {parsePageReference} from '../../server/src/expression-engine/PageReferences.ts';

const actor={tenant_id:'t',user_id:'u'};
const till='till-device-key-000000000001',display='display-device-key-0000000001';
const records=(rows:Array<Record<string,unknown>>)=>({
 list:async(_t:string,_u:string,object:string,_l:number,_off:number,options:{filters:Array<{field:string;value:string}>})=>
  ({records:object!=='NamedDevice'?[]:rows.filter(row=>options.filters.every(f=>f.field==='Active'||row[f.field]===f.value))}),
 get:async()=>({})}) as never;

test('a customer display mirrors the Till (POS Terminal) it is chosen for; any other screen mirrors itself',async()=>{
 const tills=[{Id:'1',DeviceType:'POS Terminal',DeviceId:till,CustomerDisplayKey:display,Active:true},
  // A display registered as a Named Device is not a Till, even if it names a display key.
  {Id:'2',DeviceType:'Customer Display',DeviceId:display,CustomerDisplayKey:'other-display-key-0000001',Active:true}];
 assert.equal(await findMirrorKey(records(tills),actor,display),till);
 assert.equal(await findMirrorKey(records(tills),actor,till),till);
 assert.equal(await findMirrorKey(records([]),actor,display),display,'not chosen yet: its own key (second monitor)');
 // One active Till: an unlinked display follows it with no setup.
 assert.equal(await findMirrorKey(records(tills),actor,'other-display-key-0000001'),till);
 // Two Tills: an unlinked screen cannot guess, it shows its own key.
 const two=[...tills,{Id:'3',DeviceType:'POS Terminal',DeviceId:'till-device-key-000000000002',Active:true}];
 assert.equal(await findMirrorKey(records(two),actor,'other-display-key-0000001'),'other-display-key-0000001');
 assert.equal(await findMirrorKey(records(tills),actor,'bad key'),'');
});

test('@ThisPage.Device.MirrorKey is a page value',()=>{
 assert.deepEqual(parsePageReference('@ThisPage.Device.MirrorKey'),{kind:'device',field:'MirrorKey'});
});

test('a customer display cart is not narrowed to the display page\'s own (empty) session cart',async()=>{
 const {recordScope}=await import('../../server/src/page-compiler/compilePage.ts');
 const display='AND(@CartLine.DeviceKey = @ThisPage.Device.MirrorKey, @CartLine.Status = "Open")';
 assert.deepEqual(recordScope('Custom:smart_cart',{},[null,display]),{kind:'mirror'},'display: the till\'s sale, not its own');
 assert.deepEqual(recordScope('Custom:smart_cart',{},[[{field:'DeviceKey',value:'@ThisPage.Device.MirrorKey'}],'']),{kind:'mirror'});
 assert.deepEqual(recordScope('Custom:smart_cart',{},[null,'@CartLine.Status = "Open"']),{kind:'auto'},'till: its own session cart');
 assert.deepEqual(recordScope('smart_cart',{}),{kind:'auto'});
 assert.deepEqual(recordScope('Custom:smart_cart',{autoRecordScope:true},[null,display]),{kind:'auto'},'explicit setting wins');
 assert.deepEqual(recordScope('Custom:smart_cart',{autoRecordScope:false}),{kind:'none'});
});

test('a customer display re-reads the Till\'s sale on its own, fresh, while visible',async()=>{
 const {startMirrorLiveRefresh,mirrorSources}=await import('../src/core/pages/PageCompiler/mirrorLiveRefresh.ts');
 const source=(id:string,filterFormula:string)=>({id,objectApiName:id.split('#')[0],components:[],scope:{kind:'none'},
  complete:false,filters:null,filterLogic:'AND',filterFormula,stateInputs:[]}) as never;
 const lines=source('CartLine#a','AND(@CartLine.DeviceKey = @ThisPage.Device.MirrorKey, @CartLine.Status = "Open")');
 const products=source('Product#b','@Product.Active = TRUE');
 assert.deepEqual(mirrorSources([lines,products]).map(s=>(s as {id:string}).id),['CartLine#a']);
 let tick:()=>void=()=>{};let visible=true;let cleared=false;let deviceListener:(()=>void)|undefined;
 const clock={setInterval:(run:()=>void)=>{tick=run;return 1;},clearInterval:()=>{cleared=true;},
  visible:()=>visible,listen:()=>()=>undefined};
 const calls:string[]=[];
 const stop=startMirrorLiveRefresh([lines,products],true,{
  reload:async(id,fresh)=>{calls.push('reload '+id+(fresh?' fresh':''));},
  loadSets:async()=>{calls.push('sets');},
  refreshTotals:async()=>{calls.push('totals');},
  subscribeDevice:listener=>{deviceListener=listener;return ()=>{deviceListener=undefined;};}},clock);
 tick();await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(calls.sort(),['reload CartLine#a fresh','sets','totals'],'only the mirrored rows, read fresh');
 calls.length=0;visible=false;tick();await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(calls,[],'a hidden display does not poll');
 visible=true;deviceListener?.();await new Promise(r=>setTimeout(r,0));
 assert.ok(calls.includes('reload CartLine#a fresh'),'reads at once when it learns which Till it follows');
 stop();assert.ok(cleared);assert.equal(deviceListener,undefined);
 // A page that mirrors nothing starts no timer.
 let started=false;
 startMirrorLiveRefresh([products],false,{reload:async()=>{}},{...clock,setInterval:()=>{started=true;return 1;}});
 assert.equal(started,false);
});

test('PAIRDISPLAY(Page) is a button action: it opens the pairing box and saves nothing',async()=>{
 const {compileActionFormula}=await import('../../server/src/page-compiler/code/generateCode.ts');
 const {isActionPlan}=await import('../../server/src/expression-engine/ActionFormulas.ts');
 const {ACTION_FORMULA_FUNCTIONS}=await import('../../server/src/expression-engine/FormulaActions.ts');
 assert.ok(ACTION_FORMULA_FUNCTIONS.has('PAIRDISPLAY'));
 assert.ok(isActionPlan('=PAIRDISPLAY(smart_till_customer_display)'));
 const code=compileActionFormula('=PAIRDISPLAY(smart_till_customer_display)','Cart').js;
 assert.match(code,/\$\.ui\("PAIRDISPLAY", "smart_till_customer_display"\)/);
 assert.doesNotMatch(code,/\$\.(?:create|update|remove)\(/);
 assert.throws(()=>compileActionFormula('=PAIRDISPLAY()','Cart'),/argument|page/i,'the page the screen shows is required');
});

test('each display window is its own screen; the till\'s pages never take the paired till; a restart reconnects',async()=>{
 const local=new Map<string,string>(),session=new Map<string,string>();
 const store=(m:Map<string,string>)=>({getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);}});
 (globalThis as {window?:unknown}).window={localStorage:store(local),sessionStorage:store(session),location:{pathname:'/display',search:''}};
 const screen=await import('../src/core/authentication/PairedScreen/pairedScreen.ts');
 const {openerMirrorKey}=await import('../src/core/authentication/TillDevice/deviceTill.ts');
 const loc=(globalThis as {window:{location:{pathname:string;search:string}}}).window.location;
 // Window A: its own screen id, never the browser's device key.
 const a=screen.screenWindowId();
 assert.match(a,/^scr_[0-9a-f]{48}$/);assert.equal(screen.screenWindowId(),a,'stable for the window');
 const path=screen.rememberScreen({access_token:'t',appId:'SMARTTILL',pageApiName:'smart_till_customer_display',
  deviceName:'Till 1',mirrorKey:'till-device-key-000000000001',key:'k'.repeat(43)});
 // Canonical address, page carried as ?page= so a refresh stays on the display page.
 assert.equal(path,'/quidtill?page=smart_till_customer_display');
 loc.pathname='/quidtill';loc.search='?page=smart_till_customer_display';
 assert.equal(screen.onPairedScreenPage(),true);
 assert.equal(screen.onPairedScreenPage(path),true);
 // A path stored before the rename still matches the canonical address, and the
 // till's own page (no ?page=, or another page) is not the paired screen page.
 assert.equal(screen.sameAppPagePath('/une/apps/SMARTTILL/pages/smart_till_customer_display',path),true);
 assert.equal(screen.onPairedScreenPage('/quidtill'),false);
 assert.equal(screen.onPairedScreenPage('/quidtill?page=smart_till_billing'),false);
 assert.equal(openerMirrorKey(),'till-device-key-000000000001','the screen follows its till');
 // Window B in the SAME browser (its own sessionStorage): a different, new screen.
 session.clear();
 loc.pathname='/une/apps/SMARTTILL/pages/smart_till_billing';loc.search='';
 assert.equal(openerMirrorKey(),'','the till page in this browser does not take the paired till');
 assert.equal(screen.onPairedScreenPage(loc.pathname),false);
 screen.startNewScreen();
 assert.notEqual(screen.screenWindowId(),a,'/display?new: another screen in the same browser');
 // Restart of a dedicated display: no sessionStorage; it adopts the last paired screen, same id.
 session.clear();
 screen.adoptSavedScreen();
 assert.equal(screen.screenWindowId(),a);assert.equal(screen.savedScreenKey(),'k'.repeat(43));
 loc.pathname='/quidtill';loc.search='?page=smart_till_customer_display';
 assert.equal(openerMirrorKey(),'till-device-key-000000000001');
 assert.equal(screen.onPairedScreenPage(),true,'refresh at the canonical address stays the display page');
 assert.throws(()=>screen.rememberScreen({access_token:'a',appId:'X',pageApiName:'bad page',deviceName:'',mirrorKey:''}),/page/);
 screen.forgetScreen();
 assert.equal(screen.onPairedScreenPage(path),false);assert.equal(screen.savedScreenKey(),'');
 delete (globalThis as {window?:unknown}).window;
});

test('a display on the SAME computer as its till follows the till\'s sale too',async()=>{
 const {followMirroredSale,followsMirroredSale,setFollowingSale}=await import('../src/core/pages/PageCompiler/mirrorLiveRefresh.ts');
 let session='opened-session-0000-0000-000000000000',asked='';
 const deps=(sale:string,openedWithSession:boolean)=>({mirrorKey:'till-device-key-000000000001',openedWithSession,
  request:(async(_p:string,init?:RequestInit)=>{asked=String(init?.body);return {sessionId:sale};}) as never,
  sessionId:()=>session,resetSession:(next?:string)=>{session=next??'';}});
 await followMirroredSale(deps('8a7b6c5d-1111-4222-8333-944455556666',true));
 assert.match(asked,/till-device-key-000000000001/,'asks even though the till is this device');
 assert.equal(session,'8a7b6c5d-1111-4222-8333-944455556666');assert.equal(followsMirroredSale(),true);
 // Till not reported yet, but the window was opened by the till (?screenSession=): it shares its sale.
 setFollowingSale(false);
 await followMirroredSale(deps('',true));
 assert.equal(followsMirroredSale(),true);
 await followMirroredSale(deps('',false));
 assert.equal(followsMirroredSale(),false,'otherwise: the till\'s open rows, as before');
});

test('"Customer display on second screen" is per device, Off by default, and opens only when On',async()=>{
 const local=new Map<string,string>();
 const opened:string[]=[];
 const fakeWindow={location:{href:'about:blank'},closed:false,focus:()=>undefined,close:()=>{fakeWindow.closed=true;}};
 (globalThis as {window?:unknown}).window={localStorage:{getItem:(k:string)=>local.get(k)??null,setItem:(k:string,v:string)=>{local.set(k,v);},removeItem:(k:string)=>{local.delete(k);}},
  // The till itself is at the canonical address now.
  location:{pathname:'/quidtill',origin:'https://x.test',search:''},
  open:(url:string,name:string)=>{opened.push(name+' '+url);return fakeWindow;},addEventListener:()=>undefined};
 (globalThis as {document?:unknown}).document={getElementById:()=>null};
 const m=await import('../src/core/pages/PageRuntime/displayPairingScreen.ts');
 assert.equal(m.autoOpenPage('quidtill'),'','Off by default');
 m.autoOpenCustomerDisplay('5f0c9a7e-1d2b-4c3d-9e8f-123456789abc');
 await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(opened,[],'Off: no window, no load');
 // Saved before the rename under SMARTTILL: still read for quidtill at /quidtill.
 local.set('md.screen.autoOpen',JSON.stringify({SMARTTILL:'smart_till_customer_display'}));
 assert.equal(m.autoOpenPage('quidtill'),'smart_till_customer_display');
 assert.equal(m.autoOpenPage('SMARTTILL'),'smart_till_customer_display');
 assert.equal(m.autoOpenPage('KIOSK'),'','per app');
 m.autoOpenCustomerDisplay('5f0c9a7e-1d2b-4c3d-9e8f-123456789abc');
 await new Promise(r=>setTimeout(r,0));await new Promise(r=>setTimeout(r,0));
 assert.equal(opened[0],'une-second-screen ','looks for the open display first, without reloading it');
 assert.match(fakeWindow.location.href,/\/quidtill\?page=smart_till_customer_display&screenSession=5f0c9a7e/);
 m.setAutoOpen('SMARTTILL','');assert.equal(m.autoOpenPage('quidtill'),'');
 delete (globalThis as {window?:unknown}).window;delete (globalThis as {document?:unknown}).document;
});

test('the display link keeps the till it follows when the app tidies its address',async()=>{
 const {keepScreenParams}=await import('../src/core/workspace/Navigation/appRouting.ts');
 const session='5f0c9a7e-1d2b-4c3d-9e8f-123456789abc';
 assert.equal(keepScreenParams('/une/apps/SMARTTILL/pages/smart_till_customer_display',
  '?mirror=till-device-key-000000000001&screenSession='+session+'&junk=1'),
  '/une/apps/SMARTTILL/pages/smart_till_customer_display?mirror=till-device-key-000000000001&screenSession='+session);
 assert.equal(keepScreenParams('/une/apps/X/home',''),'/une/apps/X/home');
 assert.equal(keepScreenParams('/une/apps/X/home','?mirror=<script>'),'/une/apps/X/home','bad values are dropped');
 // At /quidtill the page itself must survive tidying, with the mirror/session.
 assert.equal(keepScreenParams('/quidtill','?page=smart_till_customer_display&mirror=till-device-key-000000000001&screenSession='+session),
  '/quidtill?page=smart_till_customer_display&mirror=till-device-key-000000000001&screenSession='+session);
});

test('a guest tablet opens its page at /quidtill?page=… and a refresh stays the guest page',async()=>{
 const local=new Map<string,string>();
 const loc={pathname:'/guest/x',search:''};
 (globalThis as {window?:unknown}).window={localStorage:{getItem:(k:string)=>local.get(k)??null,
  setItem:(k:string,v:string)=>{local.set(k,v);},removeItem:(k:string)=>{local.delete(k);}},location:loc};
 const guest=await import('../src/core/authentication/GuestAccess/guestAccess.ts');
 const token='a'.repeat(32)+'.'+'b'.repeat(43);
 const path=guest.rememberGuest(token,{access_token:'t',appId:'SMARTTILL',
  pageApiName:'smart_till_guest_order',recordId:'r1',objectApiName:'Table'});
 assert.equal(path,'/quidtill?page=smart_till_guest_order');
 loc.pathname='/quidtill';loc.search='?page=smart_till_guest_order';
 assert.equal(guest.onGuestPage(),true);
 assert.deepEqual(guest.guestSessionHeaders(),{'X-Une-Guest':'1'});
 // The till start page and another page are not the guest page, even with the
 // link stored on this browser; a pre-rename stored path still matches.
 assert.equal(guest.onGuestPage('/quidtill'),false);
 assert.equal(guest.onGuestPage('/quidtill?page=smart_till_billing'),false);
 local.set('md.guest.path','/une/apps/SMARTTILL/pages/smart_till_guest_order');
 assert.equal(guest.onGuestPage(),true);
 guest.forgetGuest();
 assert.equal(guest.onGuestPage(),false);
 delete (globalThis as {window?:unknown}).window;
});

test('SCREEN(page, second/new) at /quidtill encodes the page (and tab) in the window address',async()=>{
 const opened:string[]=[];
 const local=new Map<string,string>(),session=new Map<string,string>();
 const store=(m:Map<string,string>)=>({getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);}});
 (globalThis as {window?:unknown}).window={localStorage:store(local),sessionStorage:store(session),
  location:{pathname:'/quidtill',search:'',origin:'https://x.test'},
  open:(url:string)=>{opened.push(url);return {closed:false,focus:()=>undefined,close:()=>undefined,location:{href:url}};}};
 const {openScreen,closeSecondScreen}=await import('../src/core/pages/PageRuntime/screenFormula.ts');
 closeSecondScreen(); // the auto-open test's display window is still the second screen
 const context={objects:[],apps:[{apiName:'quidtill',navigationPageApiNames:['kds']}],
  pages:[{apiName:'kds',pageType:'App Page',status:'Active'}],
  currentAppId:'quidtill',defaultObjectApiName:'Product'};
 const sessionId='5f0c9a7e-1d2b-4c3d-9e8f-123456789abc';
 openScreen({page:'kds',mode:'new'},context,()=>undefined,'parent',sessionId,'');
 assert.equal(opened[0],'/quidtill?page=kds','new window lands on kds, not the start page');
 openScreen({page:'kds',mode:'second',multiPage:'Pages',tab:2},context,()=>undefined,'parent',sessionId,'');
 await new Promise(r=>setTimeout(r,0));await new Promise(r=>setTimeout(r,0));
 assert.match(opened[1],/^https:\/\/x\.test\/quidtill\?page=kds&tab=Pages%3A2&screenSession=/);
 delete (globalThis as {window?:unknown}).window;
});

test('a till cart filtered by its OWN device key keeps its session cart',async()=>{
 const {recordScope}=await import('../../server/src/page-compiler/compilePage.ts');
 assert.deepEqual(recordScope('Custom:smart_cart',{},[null,'@CartLine.DeviceKey = @ThisPage.Device.Key']),{kind:'auto'});
});

test('a customer display\'s totals count the till\'s rows (MirrorKey in SUMIFS), not zero',async()=>{
 const {buildPageCode,pageCodeModule}=await import('../../server/src/page-compiler/code/pageCode.ts');
 const {F,O}=await import('../../server/src/page-compiler/code/formulaLibrary.ts');
 const {createPageCodeRuntime}=await import('../src/core/pages/PageCompiler/pageCodeRuntime.ts');
 const {resetDeviceTillForTests}=await import('../src/core/authentication/TillDevice/deviceTill.ts');
 const till='till-device-key-000000000001';
 const formula='=SUMIFS(Cart, Total, DeviceKey, @ThisPage.Device.MirrorKey, Status, "Open")';
 const page={apiName:'display',components:[{id:'total',objectApiName:'Cart',formulas:[{property:'textSource',source:formula}],actions:[]}]};
 const module=pageCodeModule(buildPageCode(page as never));
 const code=new Function('F','O',module.replace(/export /g,'')+'\nreturn createCode(F, O);')(F,O);
 const sets:Record<string,{rows:unknown[];complete:boolean}>={};
 for(const set of code.recordSets)sets[set.key]={rows:[{Id:'1',DeviceKey:till,Status:'Open',Total:9.74},
  {Id:'2',DeviceKey:'another-till-key-00000001',Status:'Open',Total:5}],complete:true};
 resetDeviceTillForTests({status:'unset',till:null,tills:[],mirrorKey:till});
 const rt=createPageCodeRuntime(code,{endpoint:'/apps/X',build:{buildId:'b'},sessionId:()=>'s',state:()=>({}),
  request:(async(path:string)=>path.endsWith('/sets')?{ok:true,sets}:{ok:true,values:[]}) as never});
 await rt.loadSets();
 assert.equal(rt.formulasFor('total').get(formula)!({}),9.74);
 resetDeviceTillForTests();
});

test('Smart Paired Screens draws its list in the builder and talks to Core through the bridge',async()=>{
 const React=(await import('react')).default;
 const {renderToStaticMarkup}=await import('react-dom/server');
 (globalThis as {React?:unknown}).React=React;
 const {default:SmartPairedScreens}=await import('../src/component-libraries/smart_paired_screens/SmartComponent.jsx');
 const html=renderToStaticMarkup(React.createElement(SmartPairedScreens,{builderPreview:true,label:'Customer displays'}));
 assert.match(html,/Customer displays/);assert.match(html,/\+ Add display/);assert.match(html,/Counter/);assert.match(html,/Online/);
 // Core side: the bridge answers the component's events with the API.
 const target=new EventTarget();
 (globalThis as {window?:unknown}).window=Object.assign(target,{location:{pathname:'/une/apps/KIOSK/pages/kiosk_settings',host:'x'},
  localStorage:{getItem:()=>'kiosk-device-key-0000001',setItem:()=>undefined}});
 const calls:Array<[string,Record<string,unknown>]>=[];
 const {installPairedScreensBridge,PAIRED_SCREENS_EVENT}=await import('../src/core/pages/PageRuntime/displayPairingScreen.ts');
 installPairedScreensBridge((async(path:string,init?:RequestInit)=>{calls.push([path,JSON.parse(String(init?.body))]);
  return path==='/screens/list'?{screens:[{id:'1',name:'Order board'}]}:{ok:true};}) as never);
 const ask=(detail:Record<string,unknown>)=>new Promise(resolve=>target.dispatchEvent(new CustomEvent(PAIRED_SCREENS_EVENT,{detail:{...detail,reply:resolve}})));
 assert.deepEqual(await ask({action:'list'}),{ok:true,value:[{id:'1',name:'Order board'}]});
 await ask({action:'add',code:'4827',name:'Order board',page:'kiosk_order_status'});
 assert.deepEqual(calls.at(-1),['/screens/approve',{deviceKey:'kiosk-device-key-0000001',code:'4827',name:'Order board',
  appId:'KIOSK',pageApiName:'kiosk_order_status'}],'any app: the app comes from the open page, not the till');
 assert.deepEqual(await ask({action:'nope'}),{ok:false,error:'Unknown screen action'});
 delete (globalThis as {window?:unknown}).window;
});

test('a display moves to the till\'s current sale before reading rows; only the current sale is shown',async()=>{
 const {startMirrorLiveRefresh,followsMirroredSale,setFollowingSale}=await import('../src/core/pages/PageCompiler/mirrorLiveRefresh.ts');
 const {compiledSourceLoader}=await import('../src/core/pages/PageCompiler/compiledSourceLoader.ts');
 const lines={id:'CartLine#a',objectApiName:'CartLine',components:[],scope:{kind:'mirror'},complete:false,filters:null,
  filterLogic:'AND',filterFormula:'AND(@CartLine.DeviceKey = @ThisPage.Device.MirrorKey, @CartLine.Status = "Open")',stateInputs:[]} as never;
 const order:string[]=[];let tick:()=>void=()=>{};
 startMirrorLiveRefresh([lines],false,{followSale:async()=>{order.push('follow');},reload:async()=>{order.push('reload');}},
  {setInterval:(run:()=>void)=>{tick=run;return 1;},clearInterval:()=>undefined,visible:()=>true,listen:()=>()=>undefined});
 tick();await new Promise(r=>setTimeout(r,0));await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(order,['follow','reload']);
 // Scope: not following -> unscoped (all the till's open rows); following -> that sale's cart only.
 const objects=[{apiName:'Cart',fields:[{apiName:'SessionKey',dataType:'Text(255)'}]},
  {apiName:'CartLine',fields:[{apiName:'Cart',dataType:'Lookup(Cart)',relationship:{targetObject:'Cart'}},{apiName:'DeviceKey',dataType:'Text(255)'},{apiName:'Status',dataType:'Text(40)'}]}] as never;
 const {resetDeviceTillForTests}=await import('../src/core/authentication/TillDevice/deviceTill.ts');
 resetDeviceTillForTests({status:'unset',till:null,tills:[],mirrorKey:'till-device-key-000000000001'});
 const asked:Array<Record<string,unknown>>=[];
 const loader=compiledSourceLoader(objects,()=>({sessionId:'sale-2'}),(async(object:string,options:Record<string,unknown>)=>{
  asked.push({object,...options});
  return object==='Cart'?{records:[{Id:'cart-2',SessionKey:'sale-2'}],total:1}:{records:[],total:0};}) as never);
 setFollowingSale(false);
 await loader(lines,{},{offset:0,limit:50});
 assert.equal(asked.some(a=>a.object==='Cart'),false,'not following: no sale lookup');
 assert.match(JSON.stringify(asked.find(a=>a.object==='CartLine')),/till-device-key-000000000001/,'all the till\'s open rows');
 setFollowingSale(true);assert.equal(followsMirroredSale(),true);
 asked.length=0;
 await loader(lines,{},{offset:0,limit:50});
 assert.deepEqual(asked.find(a=>a.object==='Cart')?.filter,{field:'SessionKey',value:'sale-2',related:false},'finds the cart of the till\'s sale');
 assert.match(JSON.stringify(asked.find(a=>a.object==='CartLine')),/cart-2/,'and reads only its lines');
 setFollowingSale(false);resetDeviceTillForTests();
});

test('a till page that filters its cart by @ThisPage.Session.Id counts as selling (reports its sale)',async()=>{
 const {sellsBySession}=await import('../src/core/pages/PageCompiler/mirrorLiveRefresh.ts');
 const src=(scope:string,filterFormula:string)=>({id:'x',objectApiName:'CartLine',components:[],scope:{kind:scope},complete:false,
  filters:null,filterLogic:'AND',filterFormula,stateInputs:[]}) as never;
 // Live Smart Till billing page (20 Nov): scope none, filter on the page session.
 assert.equal(sellsBySession([src('none','AND(@CartLine.session_key__c = @ThisPage.Session.Id, @CartLine.Status = "Open")')]),true);
 assert.equal(sellsBySession([src('auto','')]),true);
 assert.equal(sellsBySession([src('none','@Product.Active = TRUE'),src('mirror','@CartLine.DeviceKey = @ThisPage.Device.MirrorKey')]),false,'a display or a product list does not');
});

test('a display cart with the till\'s own filter (page session) follows the till live and never reports a sale',async()=>{
 const {startMirrorLiveRefresh,mirrorSources,sellsBySession}=await import('../src/core/pages/PageCompiler/mirrorLiveRefresh.ts');
 const src=(id:string,filterFormula:string)=>({id,objectApiName:'CartLine',components:[],scope:{kind:'none'},complete:false,
  filters:null,filterLogic:'AND',filterFormula,stateInputs:[]}) as never;
 const lines=src('CartLine#d','AND(@CartLine.session_key__c = @ThisPage.Session.Id, @CartLine.Status = "Open")');
 const products=src('Product#p','@Product.Active = TRUE');
 // Same filter as the till: on the till it sells; on a display (reads MirrorKey) it follows.
 assert.equal(sellsBySession([lines]),true,'till');
 assert.equal(sellsBySession([lines],true),false,'display: its session is the till\'s sale, not its own');
 assert.deepEqual(mirrorSources([lines,products]).map(s=>(s as {id:string}).id),[]);
 assert.deepEqual(mirrorSources([lines,products],true).map(s=>(s as {id:string}).id),['CartLine#d']);
 let tick:()=>void=()=>{};
 const clock={setInterval:(run:()=>void)=>{tick=run;return 1;},clearInterval:()=>{},visible:()=>true,listen:()=>()=>undefined};
 const calls:string[]=[];
 startMirrorLiveRefresh([lines,products],true,{reload:async(id)=>{calls.push(id);}},clock);
 tick();await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(calls,['CartLine#d'],'the display re-reads the till\'s current sale rows');
 // The till itself (reads no MirrorKey) starts no display refresh.
 let started=false;
 startMirrorLiveRefresh([lines],false,{reload:async()=>{}},{...clock,setInterval:()=>{started=true;return 1;}});
 assert.equal(started,false);
});
