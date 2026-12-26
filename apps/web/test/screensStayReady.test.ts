/**
 * Screens stay ready: a tab nobody looks at stands still and costs a tap nothing, and what changed
 * meanwhile is there as it opens. A popup starts with the rows the till holds.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCompiledDataLayer} from '../src/core/pages/PageCompiler/compiledPageStore';
import {createTabGate,gatedSubscribe} from '../src/core/pages/PageRuntime/keptTabs';
import {samePopup,type PopupScreen} from '../src/core/pages/PageRuntime/screenFormula';
import {componentFormulaDependencies} from '../src/core/components/RegisteredComponent/PageFormulaScope';
import {compiledSourceLoader} from '../src/core/pages/PageCompiler/compiledSourceLoader';

const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
function page(state:Record<string,unknown>,delay=0,held?:(id:string)=>unknown){
 const compiled={apiName:'P',components:['Product','Report'].map(id=>({id:'c-'+id,objectReads:[id]})),
  dataSources:['Product','Report'].map(id=>({id,objectApiName:id,components:['c-'+id],scope:{kind:'none'},complete:false,filters:null,
   filterLogic:'AND',stateInputs:id==='Product'?['CategoryTabs']:[]}))} as never;
 const loads:string[]=[];
 const load=Object.assign(async(source:{id:string})=>{
  loads.push(source.id);const picked=JSON.stringify(state);if(delay)await wait(delay);
  return {records:[{Id:source.id+'1',Name:picked}],total:1,predictable:true,paged:true};
 },held?{held:(source:{id:string})=>held(source.id)}:{});
 return {layer:createCompiledDataLayer(compiled,load as never,()=>state),loads};
}

test('a save does not read the lists of tabs nobody looks at; the tab reads its list as it opens',async()=>{
 const {layer,loads}=page({});
 layer.subscribe('Product',()=>undefined);
 const close=layer.subscribe('Report',()=>undefined);
 await layer.start({shownFirst:true});
 close();loads.length=0;
 for(let i=0;i<5;i++)await layer.saved({objectApiNames:['Report']});
 await layer.live({object:'Report',ids:['x'],count:1,operation:'update'});
 assert.deepEqual(loads,[]);
 assert.equal(layer.get('Report').records.length,1,'the rows of before are still there to show');
 layer.subscribe('Report',()=>undefined);await wait(5);
 assert.deepEqual(loads,['Report']);
 layer.stop();
});

test('going back to a category shows its rows at once, never those of another; a save forgets them',async()=>{
 const state:Record<string,unknown>={collectionSelections:{categorytabs:{Id:'wine'}}};
 const {layer}=page(state,20);
 layer.subscribe('Product',()=>undefined);
 await layer.start({shownFirst:true});
 const shown=()=>String(layer.get('Product').records[0]?.Name);
 state.collectionSelections={categorytabs:{Id:'beer'}};
 const first=layer.stateChanged(['categorytabs']);
 assert.match(shown(),/wine/,'not known yet: the rows of before stay until its own arrive');
 await first;assert.match(shown(),/beer/);
 state.collectionSelections={categorytabs:{Id:'wine'}};
 const back=layer.stateChanged(['categorytabs']);
 assert.match(shown(),/wine/,'at once');
 await back;
 await layer.saved({objectApiNames:['Product']});
 state.collectionSelections={categorytabs:{Id:'beer'}};
 const again=layer.stateChanged(['categorytabs']);
 assert.match(shown(),/wine/,'after a save it is read, not remembered');
 await again;assert.match(shown(),/beer/);
 layer.stop();
});

test('a popup has the rows an open screen holds in its first paint, and reads them as ever',async()=>{
 const {layer,loads}=page({},0,id=>id==='Product'?{records:[{Id:'held'}],total:1,predictable:true,paged:true}:null);
 layer.prime();
 assert.equal(layer.get('Product').records[0].Id,'held');assert.equal(layer.get('Product').loading,false);
 assert.equal(layer.get('Report').loading,true);
 layer.subscribe('Product',()=>undefined);
 await layer.start({shownFirst:true});
 assert.deepEqual(loads,['Product']);assert.equal(layer.get('Product').records[0].Id,'Product1');
 layer.stop();
});

test('held rows are asked for with the list\'s own exact filter, else not at all',()=>{
 const asked:unknown[]=[];
 const objects=[{apiName:'Cart',fields:[{apiName:'Status',dataType:'Text'},{apiName:'Total',dataType:'Currency'}]}] as never;
 const loader=compiledSourceLoader(objects,()=>({sessionId:'s'}),async()=>({records:[],total:0}),null,undefined,(_source,pairs)=>{asked.push(pairs);return [{Id:'1'}];});
 const source=(filters:unknown)=>({id:'a',objectApiName:'Cart',components:[],scope:{kind:'none'},complete:false,filterLogic:'',stateInputs:[],filters}) as never;
 assert.equal(loader.held(source([{field:'Status',operator:'Equals',value:'Open'}]),{})?.records.length,1);
 assert.deepEqual(asked,[[['Status','Open']]]);
 assert.equal(loader.held(source([{field:'Total',operator:'Greater Than',value:'5'}]),{}),null);
 assert.equal(loader.held(source([]),{}),null,'no filter: never every record');
 assert.equal(asked.length,1);
});

test('a hidden tab hears nothing, and hears once as it opens if something was missed',()=>{
 const outer=createTabGate(null),gate=createTabGate(outer);gate.follow();
 const heard=new Set<()=>void>();let calls=0,left=0;
 const subscribe=(listener:()=>void)=>{heard.add(listener);return ()=>{left++;heard.delete(listener);};};
 const say=()=>heard.forEach(listener=>listener());
 const stop=gatedSubscribe(gate,subscribe,()=>{calls++;});
 say();assert.equal(calls,1);
 gate.hide(true);say();say();assert.equal(calls,1);
 gate.hide(false);assert.equal(calls,2);
 gate.hide(true);gate.hide(false);assert.equal(calls,2,'nothing missed: nothing drawn');
 // Hidden with the page it is on.
 outer.hide(true);assert.equal(gate.paused,true);say();assert.equal(calls,2);
 outer.hide(false);assert.equal(calls,3);
 stop();assert.equal(heard.size,0);
 // A list is really let go of meanwhile.
 left=0;const list=gatedSubscribe(gate,subscribe,()=>{calls++;},true);
 gate.hide(true);assert.equal(left,1);assert.equal(heard.size,0);
 gate.hide(false);assert.equal(heard.size,1);assert.equal(calls,4,'looked at again as it opens');
 list();assert.equal(heard.size,0);
});

test('the same popup asked for twice is one popup',()=>{
 const pay:PopupScreen={page:'pay',sessionId:'s',recordId:'1',instance:'a',inScreen:true,parentKey:'till'};
 assert.equal(samePopup(pay,{...pay,instance:'b'}),true);
 for(const other of [{recordId:'2'},{page:'confirm'},{tab:'Pages:1'},{parentKey:'a'},{print:true}])assert.equal(samePopup(pay,{...pay,instance:'b',...other}),false);
});

test('what a component reads is found in all its settings, not in the components it holds',()=>{
 const shared={label:'=@ThisPage.Shared.recordId'};
 const child={$$typeof:Symbol.for('react.element'),props:{label:'=@ThisPage.Child.recordId'}};
 const props=()=>({label:'=@ThisPage.One.recordId & @ThisPage.Two.recordId',deep:{list:[shared,{again:shared}]},children:[child],objects:[{x:'@ThisPage.Never.recordId'}]});
 const reads=componentFormulaDependencies(props()).join('|').toLowerCase();
 assert.equal(reads,'one.recordid|shared.recordid|two.recordid');
 assert.equal(componentFormulaDependencies(props()).join('|').toLowerCase(),reads,'the same when remembered');
 const loop:Record<string,unknown>={label:'=@ThisPage.Loop.recordId'};loop.self=loop;
 assert.equal(componentFormulaDependencies(loop).join().toLowerCase(),'loop.recordid');
});
