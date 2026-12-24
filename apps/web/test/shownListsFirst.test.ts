/**
 * A page reads the lists on screen first. Lists on hidden tabs (reports, kitchen, stock) are read when
 * their tab opens, or quietly one at a time once the screen has its rows; nothing is ever left out.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCompiledDataLayer} from '../src/core/pages/PageCompiler/compiledPageStore';

const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
function page(ids:string[],answer:(id:string)=>Promise<void>=async()=>undefined){
 const compiled={apiName:'P',components:ids.map(id=>({id:'c-'+id,objectReads:[id]})),
  dataSources:ids.map(id=>({id,objectApiName:id,components:['c-'+id],scope:{kind:'none'},complete:false,filters:null,
   filterLogic:'AND',stateInputs:id==='Report'?['day']:[]}))} as never;
 const loads:string[]=[];let running=0,most=0;
 const layer=createCompiledDataLayer(compiled,async source=>{
  loads.push(source.id);running++;most=Math.max(most,running);
  try{await answer(source.id);}finally{running--;}
  return {records:[{Id:source.id+'1',Name:'row '+loads.length}],total:1,predictable:true,paged:true};
 },()=>({}));
 return {layer,loads,most:()=>most};
}

test('only the lists on screen are read as the page opens',async()=>{
 const {layer,loads}=page(['Product','Cart','Report','Kitchen']);
 layer.subscribe('Product',()=>undefined);layer.subscribe('Cart',()=>undefined);
 layer.subscribe('Kitchen',()=>undefined,true);// the page's own watcher does not draw it
 await layer.start({shownFirst:true});
 assert.deepEqual(loads,['Product','Cart']);
 layer.stop();
});

test('a hidden tab is read once when it opens, and refreshes like any list from then on',async()=>{
 const {layer,loads}=page(['Product','Report']);
 layer.subscribe('Product',()=>undefined);
 await layer.start({shownFirst:true});
 assert.equal(layer.get('Report').loading,true,'not read yet: it shows as loading, never as empty');
 // Not read yet: a save, a live change or a page value has nothing of it to refresh.
 await layer.saved({objectApiNames:['Report']});
 await layer.live({object:'Report',ids:['x'],count:1,operation:'update'});
 await layer.stateChanged(['day']);
 assert.deepEqual(loads,['Product']);
 let drawn=0;
 const close=layer.subscribe('Report',()=>{drawn++;});
 await wait(5);
 assert.deepEqual(loads,['Product','Report']);
 assert.equal(drawn,1);assert.equal(layer.get('Report').records.length,1);
 // The tab closes and opens again: its rows are still there, and changes still reach it.
 close();layer.subscribe('Report',()=>undefined);await wait(5);
 assert.equal(loads.length,2);
 await layer.stateChanged(['day']);
 assert.equal(loads.length,3);
 layer.stop();
});

test('hidden lists follow by themselves, one at a time, after the screen has its rows',async()=>{
 const {layer,loads,most}=page(['Product','Report','Kitchen','Stock'],()=>wait(20));
 layer.subscribe('Product',()=>undefined);
 await layer.start({shownFirst:true});
 assert.deepEqual(loads,['Product']);
 await wait(2600);
 assert.deepEqual(loads,['Product','Report','Kitchen','Stock'],'nothing is left out');
 assert.equal(most(),1,'never two at once');
 layer.stop();
});

test('a closed page reads nothing more',async()=>{
 const {layer,loads}=page(['Product','Report']);
 layer.subscribe('Product',()=>undefined);
 await layer.start({shownFirst:true});
 layer.stop();await wait(1800);
 assert.deepEqual(loads,['Product']);
});

test('a new page session drops the hidden rows of the old one, even an answer still on its way',async()=>{
 let release:()=>void=()=>undefined;let hold=false;
 const {layer,loads}=page(['Product','Report'],async id=>{if(hold&&id==='Report')await new Promise<void>(resolve=>{release=resolve;});});
 layer.subscribe('Product',()=>undefined);
 await layer.start({shownFirst:true});
 hold=true;
 const close=layer.subscribe('Report',()=>undefined);await wait(5);close();
 await layer.start({shownFirst:true});// Clear sale / Hold
 release();await wait(5);
 assert.deepEqual(layer.get('Report').records,[],'the late answer of the old session is not kept');
 assert.deepEqual(loads,['Product','Report','Product']);
 hold=false;layer.subscribe('Report',()=>undefined);await wait(5);
 assert.equal(layer.get('Report').records.length,1);
 layer.stop();
});

test('without shownFirst every list is read at once, as before',async()=>{
 const {layer,loads}=page(['Product','Report','Kitchen']);
 await layer.start();
 assert.deepEqual(loads,['Product','Report','Kitchen']);
});
