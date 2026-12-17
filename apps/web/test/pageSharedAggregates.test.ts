import test from 'node:test';
import assert from 'node:assert/strict';
import {compilePage} from '../src/core/pages/PageCompiler/compilePage';
import {createCompiledDataLayer} from '../src/core/pages/PageCompiler/compiledPageStore';
import {noteSharedMutation,clearSharedAggregates} from '../src/component-libraries/shared/PageFormulaShare.js';
import type {LightningPageMetadata,ObjectMetadata} from '../src/core/metadata/Definitions/metadata';

const field=(apiName:string,dataType='Text')=>({apiName,label:apiName,dataType,required:false,unique:false});
const objects=[{apiName:'Product',label:'Product',pluralLabel:'Products',kind:'Custom Object',description:'',
 fields:[field('Name'),field('Price','Currency')]}] as unknown as ObjectMetadata[];
const total='SUMIFS(CartLine, LineTotal, session_key__c, @ThisPage.Session.Id, Status, "Open")';
const qty='SUMIFS(CartLine, Quantity, session_key__c, @ThisPage.Session.Id, Status, "Open")';
const label=(id:string,formula:string,extra:Record<string,unknown>={})=>({id,type:'Custom:smart_text',label:id,visible:true,
 properties:{textSource:formula,...extra}});
const page={apiName:'p',label:'P',targetObject:'',pageType:'App Page',layoutMode:'free-canvas',status:'Draft',devices:['Desktop'],
 components:[
  ...Array.from({length:30},(_,i)=>label('a'+i,'=ROUND('+total+' * '+(i+1)+', 2)')),
  ...Array.from({length:30},(_,i)=>label('b'+i,'=TEXT('+total+', "0.00") & " / " & '+qty+' & "'+i+'"')),
  {id:'grid',type:'Custom:smart_card_grid',label:'Grid',visible:true,properties:{objectApiName:'Product',
   actionFlows:{click:{actionType:'Formula',flowApiName:'SmartTillAddProduct',
    formula:'ACTIONS(CREATERECORD(CartLine, Quantity, 1, Cart, @ThisPage.Input.activeCartId))'}}}}
 ]} as unknown as LightningPageMetadata;

test('a stale flowApiName does not replace an authored formula click',()=>{
 const compiled=compilePage(page,objects);
 const grid=compiled.components.find(item=>item.id==='grid')!;
 assert.equal(grid.actions[0].kind,'ActionPlan');
 assert.equal(grid.actions[0].flowApiName,undefined);
 assert.equal(grid.mode,'compiled');
 assert.ok(!grid.legacyReasons.some(reason=>reason.startsWith('Flow action')));
});

test('a real Flow action (no formula type) still compiles as a Flow',()=>{
 const flowPage={...page,components:[{id:'f',type:'Custom:smart_button',label:'F',visible:true,
  properties:{objectApiName:'Product',actionFlows:{click:{actionType:'Flow',flowApiName:'X'}}}}]} as unknown as LightningPageMetadata;
 assert.equal(compilePage(flowPage,objects).components[0].actions[0].kind,'Flow');
});

test('compile reports repeated aggregates once',()=>{
 const compiled=compilePage(page,objects);
 assert.equal(compiled.stats.aggregateCalls,90);
 assert.equal(compiled.stats.distinctAggregates,2);
 assert.deepEqual(compiled.aggregates.map(item=>item.uses),[60,30]);
 assert.deepEqual(compiled.aggregates[0].objects,['CartLine']);
});

test('nothing falls back to the previous runtime, even in strict mode',()=>{
 const relatedPage={...page,components:[{id:'r',type:'Custom:smart_table',label:'R',visible:true,
  properties:{objectApiName:'Product',relatedFilterKey:'activeCartId'}}]} as unknown as LightningPageMetadata;
 const compiled=compilePage(relatedPage,objects,{strictLegacy:true});
 assert.equal(compiled.components[0].mode,'compiled');
 assert.deepEqual(compiled.diagnostics,[]);
});

test('refreshing a data source with identical rows does not redraw its readers',async()=>{
 const compiled=compilePage({...page,components:[{id:'g',type:'Custom:smart_card_grid',label:'G',visible:true,
  properties:{objectApiName:'Product'}}]} as unknown as LightningPageMetadata,objects);
 let rows=[{Id:'1',Name:'A'},{Id:'2',Name:'B'}];
 const layer=createCompiledDataLayer(compiled,async()=>({records:rows.map(row=>({...row})),total:rows.length,predictable:false,paged:true}),()=>({}));
 const id=compiled.dataSources[0].id;
 await layer.reload(id);
 let redraws=0;
 layer.subscribe(id,()=>{redraws++;});
 await layer.reload(id);
 assert.equal(redraws,0,'same rows, no redraw');
 rows=[{Id:'1',Name:'A'},{Id:'2',Name:'C'}];
 await layer.reload(id);
 assert.equal(redraws,1,'changed rows redraw exactly once');
 assert.equal(layer.get(id).records[1].Name,'C');
});

test('a cart change updates the badge dependency without reloading the product grid',async()=>{
 // The live SmartTill grid: products oldest-first, quantity badge per card
 // reading the cart lines. Every tap used to reload the whole product list
 // (HAR-proven), resetting its loaded window/scroll under fast taps.
 const badgePage={...page,components:[{id:'grid',type:'Custom:smart_card_grid',label:'Grid',visible:true,
  properties:{objectApiName:'Product',titleFieldApiName:'Name',
   badgeText:'=SUMIFS(CartLine, Quantity, Product, @Product.Id, Status, "Open")'}}]} as unknown as LightningPageMetadata;
 const compiled=compilePage(badgePage,[...objects,{apiName:'CartLine',label:'Cart Line',pluralLabel:'Cart Lines',kind:'Custom Object',description:'',fields:[field('Quantity','Number'),field('Status')]}] as unknown as ObjectMetadata[]);
 const grid=compiled.components.find(item=>item.id==='grid')!;
 assert.ok(grid.objectReads?.includes('CartLine'),'badge dependency is known: '+JSON.stringify(grid.objectReads));
 const products=Array.from({length:70},(_,i)=>({Id:'p'+i,Name:'P'+i}));
 const loads:string[]=[];
 const layer=createCompiledDataLayer(compiled,async(source,_state,window)=>{
  loads.push(source.objectApiName+':'+window.offset+'+'+window.limit);
  return {records:products.slice(window.offset,window.offset+window.limit).map(row=>({...row})),
   total:products.length,predictable:true,paged:true};
 },()=>({}));
 const id=compiled.dataSources.find(source=>source.objectApiName==='Product')!.id;
 await layer.start();
 assert.equal(layer.get(id).records.length,50);
 await layer.loadMore(id);
 assert.equal(layer.get(id).records.length,70,'scrolled window loaded');
 const before=layer.get(id);
 loads.length=0;
 // Add, increase, then clear (delete): the badge quantity path. None of
 // these may re-read the product list or disturb its rows/order/window.
 await layer.saved({objectApiNames:['Cart','CartLine'],recordChanges:[
  {objectApiName:'CartLine',operation:'create',record:{Id:'l1',Product:'p3',Quantity:1,Status:'Open'}}]});
 await layer.saved({objectApiNames:['CartLine'],recordChanges:[
  {objectApiName:'CartLine',operation:'update',record:{Id:'l1',Product:'p3',Quantity:2,Status:'Open'}}]});
 await layer.saved({objectApiNames:['CartLine'],recordChanges:[
  {objectApiName:'CartLine',operation:'delete',record:{Id:'l1'}}]});
 await layer.live({object:'CartLine',ids:['l2'],count:1,operation:'update'});
 assert.deepEqual(loads,[],'cart changes never reload the product grid');
 assert.equal(layer.get(id),before,'same snapshot: rows, order and window untouched');
 assert.deepEqual(layer.get(id).records.map(row=>row.Id),products.map(row=>row.Id));
 // A product change itself still refreshes the grid.
 await layer.saved({objectApiNames:['Product']});
 assert.ok(loads.some(load=>load.startsWith('Product:')),'product save still reloads the grid');
 loads.length=0;
 await layer.live({object:'Product',ids:['p3'],count:1,operation:'update'});
 assert.ok(loads.some(load=>load.startsWith('Product:')),'live product change still reloads the grid');
});
