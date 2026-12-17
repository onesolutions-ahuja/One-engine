import test from 'node:test';
import assert from 'node:assert/strict';
import {createCompiledDataLayer} from '../src/core/pages/PageCompiler/compiledPageStore';

/** One Product list whose grid reads are `reads`, optionally filtered through
 * a lookup hop. The loader counts reads so a refresh (or the lack of one,
 * the quantity-badge rule) is exact. */
function productLayer(reads:string[]|null,filterFormula='',objects?:unknown){
 const compiled={apiName:'P',
  components:[{id:'grid',objectReads:reads}],
  dataSources:[{id:'products',objectApiName:'Product',components:['grid'],
   scope:{kind:'none'},complete:false,filters:null,filterLogic:'AND',
   ...(filterFormula?{filterFormula}:{}),stateInputs:[]}]} as never;
 const loads:string[]=[];
 const layer=createCompiledDataLayer(compiled,async(source)=>{
  loads.push(source.id);
  return {records:[{Id:'p1',Name:'Cola'}],total:1,predictable:true,paged:true};
 },()=>({}),objects as never);
 return {layer,loads};
}
const productObjects=[
 {apiName:'Product',fields:[
  {apiName:'Category',dataType:'Lookup(Category)',relationship:{targetObject:'Category'}},
  {apiName:'SoldQty',dataType:'Roll-Up Summary',rollup:{childObject:'CartLine'}}]},
 {apiName:'Category',fields:[{apiName:'Name'}]},
 {apiName:'CartLine',fields:[{apiName:'Quantity'}]}];

test('unknown-read (objectReads=null) list refreshes on any save and any live change',async()=>{
 const {layer,loads}=productLayer(null);
 await layer.start();
 loads.length=0;
 await layer.saved({objectApiNames:['CartLine']});
 assert.deepEqual(loads,['products'],'a save of another Object refreshes unknown reads');
 loads.length=0;
 await layer.live({object:'Category',ids:['c1'],count:1,operation:'update'});
 assert.deepEqual(loads,['products'],'a live change of another Object refreshes unknown reads');
});

test('known badge reads still do not reload the product grid on a cart change',async()=>{
 // The quantity badge: grid reads Product + CartLine, no filter hop, and no
 // Product field depends on CartLine. Neither saved() nor live() may reload.
 const objects=[{apiName:'Product',fields:[{apiName:'Name'}]},
  {apiName:'CartLine',fields:[{apiName:'Quantity'}]}];
 const {layer,loads}=productLayer(['Product','CartLine'],'@Product.Active = TRUE',objects);
 await layer.start();
 loads.length=0;
 await layer.saved({objectApiNames:['CartLine'],recordChanges:[
  {objectApiName:'CartLine',operation:'create',record:{Id:'l1',Quantity:1}}]});
 await layer.live({object:'CartLine',ids:['l1'],count:1,operation:'update'});
 assert.deepEqual(loads,[],'cart changes never reload the product grid');
});

test('live() expands dependents like saved(): a roll-up parent re-reads',async()=>{
 const {layer,loads}=productLayer(['Product'],'',productObjects);
 await layer.start();
 loads.length=0;
 // CartLine feeds Product.SoldQty (roll-up): the Product rows changed too.
 await layer.live({object:'CartLine',ids:['l1'],count:1,operation:'update'});
 assert.deepEqual(loads,['products'],'live child change reloads the roll-up parent list');
 loads.length=0;
 await layer.live({object:'Category',ids:['c1'],count:1,operation:'update'});
 assert.deepEqual(loads,[],'an unrelated live change reloads nothing');
});

test('lookup-hop filter membership refreshes when the lookup target is saved',async()=>{
 const {layer,loads}=productLayer(['Product','CartLine'],
  '@Product.Category.Name = "Drinks"',productObjects);
 await layer.start();
 loads.length=0;
 // Renaming the Category moves products in/out of this list.
 await layer.saved({objectApiNames:['Category']});
 assert.deepEqual(loads,['products'],'Category save reloads the hop-filtered list');
 loads.length=0;
 await layer.live({object:'Category',ids:['c1'],count:1,operation:'update'});
 assert.deepEqual(loads,['products'],'live Category change reloads the hop-filtered list');
 loads.length=0;
 // The badge path on the same grid: a cart change is not a filter hop and
 // must not reload (Product.SoldQty roll-up aside, this save is the badge
 // quantity path — see the roll-up test above for the dependent case).
 const badge=productLayer(['Product','CartLine'],'@Product.Category.Name = "Drinks"',
  [{apiName:'Product',fields:[{apiName:'Category',dataType:'Lookup(Category)',
    relationship:{targetObject:'Category'}}]},
   {apiName:'Category',fields:[{apiName:'Name'}]},
   {apiName:'CartLine',fields:[{apiName:'Quantity'}]}]);
 await badge.layer.start();
 badge.loads.length=0;
 await badge.layer.saved({objectApiNames:['CartLine']});
 await badge.layer.live({object:'CartLine',ids:['l1'],count:1,operation:'update'});
 assert.deepEqual(badge.loads,[],'cart change does not reload the hop-filtered grid');
});
