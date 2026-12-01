import test from 'node:test';
import assert from 'node:assert/strict';
import {placeScreenArgs,screenArgs,screenCallAt,screenTree} from '../src/core/builders/PageBuilder/screenPickerTree.ts';
import {screenTargetsOf} from '../src/core/builders/PageBuilder/screenTargets.ts';

const box=(id:string,type:string,parent:string|null,props:Record<string,unknown>={})=>
 ({id,type,label:id,visible:true,properties:{...(parent?{layoutParentId:parent}:{}),...props}});
const page=[
 box('billing','Custom:smart_multipage',null,{navigatorName:'BillingPages'}),
 box('Till','Custom:smart_container','billing',{pageIndex:0}),
 box('Kitchen','Custom:smart_container','billing',{pageIndex:10}),
 box('wrap','Container','Kitchen'),
 box('kmp','Custom:smart_multipage','wrap',{navigatorName:'Kitchen_mp'}),
 box('Orders','Custom:smart_container','kmp',{pageIndex:1}),
 box('Ready','Custom:smart_container','kmp',{pageIndex:2}),
] as never[];

test('picker tree: Kitchen_mp shows under tab 10 of BillingPages',()=>{
 const targets=screenTargetsOf(page);
 assert.deepEqual(targets.find(item=>item.name==='Kitchen_mp')?.parent,{name:'BillingPages',tab:10});
 const tree=screenTree(targets);
 assert.deepEqual(tree.map(item=>item.name),['BillingPages']);
 const kitchen=tree[0].tabs.find(tab=>tab.id===10)!;
 assert.deepEqual(kitchen.inside.map(item=>[item.name,item.tabs.map(tab=>tab.id)]),[['Kitchen_mp',[1,2]]]);
});

test('picker writes ids, with the mode only when chosen',()=>{
 assert.equal(screenArgs('smart_till_billing_mp','','Kitchen_mp',2),'smart_till_billing_mp, Kitchen_mp, 2');
 assert.equal(screenArgs('pay','popup'),'pay, popup');
 assert.equal(screenArgs('pay','current','Steps',0),'pay, current, Steps, 0');
});

test('picked arguments go inside the SCREEN( at the caret, else a new SCREEN()',()=>{
 const text='=ACTIONS(SCREEN(old, popup), PRINT(r))';
 const caret=text.indexOf('old')+1;
 assert.deepEqual(screenCallAt(text,caret),{start:16,end:26,closed:true});
 assert.equal(placeScreenArgs(text,caret,'till, Kitchen_mp, 2').text,'=ACTIONS(SCREEN(till, Kitchen_mp, 2), PRINT(r))');
 // Not closed yet: the ")" is added.
 assert.equal(placeScreenArgs('=ACTIONS(SCREEN(',16,'till').text,'=ACTIONS(SCREEN(till)');
 // Outside any SCREEN: a new one at the caret; an empty box gets "=".
 assert.equal(placeScreenArgs('',0,'till').text,'=SCREEN(till)');
 assert.equal(placeScreenArgs('=ACTIONS()',9,'till').text,'=ACTIONS(SCREEN(till))');
 // A quoted ")" does not end the call.
 assert.equal(screenCallAt('=SCREEN(a, ")")',9)?.end,14);
});

test('picker groups pages by app: this app first, others and "No app" after',async()=>{
 const {screenPickerGroups}=await import('../src/core/builders/PageBuilder/screenPickerTree.ts');
 const pages=[{apiName:'till'},{apiName:'pay_popup'},{apiName:'kitchen_screen'},{apiName:'loose'}];
 const apps={current:'POS',apps:[{apiName:'POS',label:'Till'},{apiName:'KDS',label:'Kitchen'}],
  pageApps:new Map([['till',['POS']],['pay_popup',['POS','KDS']],['kitchen_screen',['KDS']]])};
 const groups=screenPickerGroups(pages,apps);
 assert.deepEqual(groups.current?.pages.map(p=>p.apiName),['till','pay_popup']);
 assert.deepEqual(groups.others.map(g=>[g.label,g.pages.map(p=>p.apiName)]),
  [['Kitchen',['pay_popup','kitchen_screen']],['No app',['loose']]]);
 // No app info: one flat group, as before.
 assert.equal(screenPickerGroups(pages).current?.pages.length,4);
});
