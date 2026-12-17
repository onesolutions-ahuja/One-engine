import test from 'node:test';
import assert from 'node:assert/strict';
import {parseScreenAction} from '../../server/src/expression-engine/ActionFormulas.ts';
import {multiPageTabId,multiPageName} from '../src/core/pages/TemplatePageRuntime/pageComponentLayout.ts';
import {tabNumber,addressShowsPage} from '../src/core/pages/PageRuntime/multiPageScreens.ts';
import {moveMultiPageTab,nextTabId,selectedMultiPage,stampAllTabIds} from '../src/core/builders/PageBuilder/multiPageBuilder.ts';
import {actionArgumentSuggestions} from '../src/core/builders/PageBuilder/actionArgumentSuggestions.ts';
import {screenTargetsOf} from '../src/core/builders/PageBuilder/screenTargets.ts';


const mp={id:'mp',type:'Custom:smart_multipage',label:'Pages',visible:true,properties:{navigatorName:'ReportsPages'}};
const tab=(id:string,label:string,pageIndex?:number)=>({id,type:'Custom:smart_container',label,visible:true,
 properties:{layoutParentId:'mp',...(pageIndex===undefined?{}:{pageIndex})}});

test('SCREEN(page, MultiPage, tab id) in any order after the page',()=>{
 assert.deepEqual(parseScreenAction('SCREEN(reports, ReportsPages, 1)'),
  {page:'reports',mode:'current',record:undefined,multiPage:'ReportsPages',tab:1,modeGiven:false});
 const opened=parseScreenAction('SCREEN(reports, current, ReportsPages, 2)');
 assert.equal(opened.multiPage,'ReportsPages');assert.equal(opened.tab,2);assert.equal(opened.modeGiven,true);
 const timed=parseScreenAction('SCREEN(display, Steps, 3, 5)');
 assert.equal(timed.tab,3);assert.equal(timed.seconds,5);
 const popup=parseScreenAction('SCREEN(pay, popup, @ThisPage.Cart.recordId)');
 assert.equal(popup.mode,'popup');assert.equal('multiPage' in popup,false);
 // Old layer numbers are gone: a bare number needs a MultiPage name before it.
 assert.throws(()=>parseScreenAction('SCREEN(reports, 2)'),/MultiPage name before the tab/);
});

test('tab ids stay with their tabs when moved, renamed or a tab is deleted',()=>{
 const tabs=[tab('a','Inventory'),tab('b','Sales')];
 assert.equal(multiPageTabId(tabs[1],tabs),1);
 assert.equal(multiPageName(mp as never),'ReportsPages');
 const moved=moveMultiPageTab([mp,...tabs] as never,'b',-1);
 const after=moved.filter(item=>item.id!=='mp');
 assert.deepEqual(after.map(item=>[item.id,item.properties.pageIndex]),[['b',1],['a',0]]);
 // Delete Inventory (id 0): Sales keeps id 1, the next new tab is 2.
 const kept=stampAllTabIds([mp,...tabs] as never).filter(item=>item.id!=='a');
 assert.equal(multiPageTabId(kept.find(item=>item.id==='b')!,kept.filter(item=>item.id!=='mp')),1);
 assert.equal(nextTabId(kept,'mp'),2);
 assert.equal(nextTabId([{...mp,properties:{...mp.properties,multiPageNextTab:7}},...tabs] as never,'mp'),7);
});

test('formula suggestions: MultiPages after SCREEN(page, and tab ids after the MultiPage',()=>{
 const targets=screenTargetsOf([mp,tab('a','Inventory',0),tab('b','Sales',4)] as never);
 assert.deepEqual(targets,[{name:'ReportsPages',tabs:[{id:0,label:'Inventory'},{id:4,label:'Sales'}]}]);
 const look=(page:string)=>page==='reports'?targets:undefined;
 const second=actionArgumentSuggestions('=SCREEN(reports, ',[],[],[],[],[],look);
 assert.ok(second?.choices.some(item=>item.apiName==='ReportsPages'));
 assert.ok(second?.choices.some(item=>item.apiName==='popup'));
 const third=actionArgumentSuggestions('=SCREEN(reports, ReportsPages, ',[],[],[],[],[],look);
 assert.deepEqual(third?.choices.map(item=>item.apiName),['0','4']);
});

test('MultiPage bar follows the selected MultiPage or what is inside it',()=>{
 const inner={id:'btn',type:'Custom:smart_button',label:'Go',visible:true,properties:{layoutParentId:'a'}};
 const all=[mp,tab('a','Inventory'),inner] as never[];
 assert.equal(selectedMultiPage(all,'btn')?.id,'mp');
 assert.equal(selectedMultiPage(all,'mp')?.id,'mp');
 assert.equal(selectedMultiPage(all,'nothing'),undefined);
});

test('tab numbers and page addresses',()=>{
 assert.equal(tabNumber('3'),3);assert.equal(tabNumber(-1),null);assert.equal(tabNumber('x'),null);
 assert.equal(addressShowsPage('reports','/une/apps/A/pages/Reports'),true);
 assert.equal(addressShowsPage('reports','/une/apps/A/pages/other'),false);
 // Canonical address: the page is in ?page=, the tab in ?tab=.
 assert.equal(addressShowsPage('reports','/quidtill?page=Reports&tab=Pages:2'),true);
 assert.equal(addressShowsPage('reports','/quidtill?page=other&tab=Pages:2'),false);
 assert.equal(addressShowsPage('reports','/quidtill?tab=Pages:2'),false);
});

test('deleting a tab keeps the ids of the tabs left',async()=>{
 const {keepTabIds}=await import('../src/core/builders/PageBuilder/multiPageBuilder.ts');
 const before=[mp,tab('a','Inventory'),tab('b','Sales'),tab('c','Stock')] as never[];
 const after=keepTabIds(before,before.filter((item:{id:string})=>item.id!=='a'));
 assert.deepEqual(after.filter((item:{id:string})=>item.id!=='mp').map((item:{properties:{pageIndex:number}})=>item.properties.pageIndex),[1,2]);
});

test('two tabs never keep the same id: the later one gets a new id',async()=>{
 const {fixDuplicateTabIds}=await import('../src/core/builders/PageBuilder/multiPageBuilder.ts');
 const {duplicateMultiPageTabId}=await import('../../server/src/system-support/multipage-tab-ids.ts');
 const host={...mp,properties:{...mp.properties,multiPageNextTab:9}};
 const list=[host,tab('a','Till',0),tab('b','Cash Count',7),tab('c','Settings',8),tab('d','Reports',7)];
 assert.match(String(duplicateMultiPageTabId(list)),/"Cash Count" and "Reports" .* both have id 7/);
 const fixed=fixDuplicateTabIds(list);
 assert.deepEqual(fixed.renumbered,[{multiPage:'ReportsPages',tab:'Reports',from:7,to:9}]);
 const ids=Object.fromEntries(fixed.components.map(item=>[item.id,item.properties.pageIndex]));
 assert.deepEqual([ids.a,ids.b,ids.c,ids.d],[0,7,8,9]);
 assert.equal(fixed.components[0].properties.multiPageNextTab,10);
 assert.equal(duplicateMultiPageTabId(fixed.components),null);
 // No clash: same list back, nothing renumbered.
 assert.equal(fixDuplicateTabIds(fixed.components).components,fixed.components);
});

test('SCREEN(page, Kitchen_mp, 2) also opens the BillingPages tab that holds Kitchen_mp',async()=>{
 const {withParentTabs}=await import('../src/core/pages/PageRuntime/multiPageParents.ts');
 const box=(id:string,type:string,parent:string|null,props:Record<string,unknown>={})=>
  ({id,type,label:id,visible:true,properties:{...(parent?{layoutParentId:parent}:{}),...props}});
 const page=[
  box('billing','Custom:smart_multipage',null,{navigatorName:'BillingPages'}),
  box('till','Custom:smart_container','billing',{pageIndex:0}),
  box('kitchen','Custom:smart_container','billing',{pageIndex:10}),
  box('kmp','Custom:smart_multipage','kitchen',{navigatorName:'Kitchen_mp'}),
  box('orders','Custom:smart_container','kmp',{pageIndex:1}),
  box('ready','Custom:smart_container','kmp',{pageIndex:2}),
 ] as never[];
 assert.deepEqual(withParentTabs(page,{kitchen_mp:{tab:2,n:5}}),
  {kitchen_mp:{tab:2,n:5},billingpages:{tab:10,n:5}});
 // A newer SCREEN for BillingPages itself wins over the older nested one.
 assert.deepEqual(withParentTabs(page,{kitchen_mp:{tab:2,n:5},billingpages:{tab:0,n:6}}).billingpages,{tab:0,n:6});
 // A top-level MultiPage: nothing added, same object back.
 const top={billingpages:{tab:0,n:1}};
 assert.equal(withParentTabs(page,top),top);
});

test('two SCREENs before the page opens: both tabs are remembered',async()=>{
 const store=new Map<string,string>();
 (globalThis as {window?:unknown}).window={sessionStorage:{getItem:(k:string)=>store.get(k)??null,
  setItem:(k:string,v:string)=>void store.set(k,v),removeItem:(k:string)=>void store.delete(k)},location:{pathname:'/x',search:''}};
 const {rememberRequestedTab,requestedTabs}=await import('../src/core/pages/PageRuntime/multiPageScreens.ts');
 rememberRequestedTab('Till','BillingPages',10);
 rememberRequestedTab('Till','Kitchen_mp',2);
 const tabs=requestedTabs('till');
 assert.equal(tabs.billingpages.tab,10);assert.equal(tabs.kitchen_mp.tab,2);
 // A second window at /quidtill?page=till&tab=… opens on that tab; another
 // page's window does not take the tab.
 (globalThis as {window:{location:{pathname:string;search:string}}}).window.location=
  {pathname:'/quidtill',search:'?page=till&tab=BillingPages:10'};
 assert.equal(requestedTabs('till').billingpages.tab,10);
 assert.deepEqual(requestedTabs('kds'),{});
 delete (globalThis as {window?:unknown}).window;
});

test('SCREEN( shows no page list (the tree picker chooses the page); PRINT( still lists print templates',()=>{
 const pages=[{apiName:'till',label:'Till',pageType:'App Page',status:'Active'},
  {apiName:'receipt',label:'Receipt',pageType:'Print Template',status:'Active'}];
 assert.equal(actionArgumentSuggestions('=SCREEN(',[],[],pages),null);
 assert.equal(actionArgumentSuggestions('=SCREEN(ti',[],[],pages),null);
 assert.deepEqual(actionArgumentSuggestions('=PRINT(',[],[],pages)?.choices.map(item=>item.apiName),['receipt']);
});

test('SCREEN(page, forced, MultiPage, n): a popup with no close, on that tab; popup alone stays as it was',()=>{
 const forced=parseScreenAction('SCREEN(popup_tall, forced, cashcount, 2)') as {mode:string;multiPage?:string;tab?:number};
 assert.equal(forced.mode,'forced');
 assert.equal(forced.multiPage,'cashcount');
 assert.equal(forced.tab,2);
 assert.equal((parseScreenAction('SCREEN(popup_tall, popup, cashcount, 2)') as {mode:string}).mode,'popup');
});
