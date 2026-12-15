import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {keepUnchanged} from '../src/core/workspace/SetupShell/metadataSelection';
import {runningAppId} from '../src/core/workspace/SetupShell/useSetupMetadata';
import {isStandalonePagePresentation} from '../src/core/pages/PageRuntime/pageRuntimePresentation';
import {watchPopupSaves} from '../src/core/pages/PageRuntime/popupSaves';
import {firstShownAs,optimisticIdPrefix} from '../src/core/pages/PageRuntime/optimisticIds';
import {drawOwnTap,newTapLedger} from '../src/core/pages/PageCompiler/pageLiveWiring';

const read=(file:string)=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8');

test('a fresh load with the same metadata keeps the same objects, so the open page is not built again',()=>{
 const shown=[{apiName:'Cart',fields:[{apiName:'Total'}]}];
 assert.equal(keepUnchanged(shown,structuredClone(shown)),shown);
 const changed=[{apiName:'Cart',fields:[{apiName:'Total'},{apiName:'Tax'}]}];
 assert.equal(keepUnchanged(shown,changed),changed);
});

test('a running app starts from the sign-in answer, not from the full workspace',()=>{
 assert.equal(runningAppId({kind:'app-page',appId:'SMARTTILL'}),'SMARTTILL');
 assert.equal(runningAppId({kind:'app-home',appId:'SMARTTILL'}),'SMARTTILL');
 // Record lists, Setup and the Records app need the full workspace.
 assert.equal(runningAppId({kind:'app-page',appId:'Records'}),undefined);
 assert.equal(runningAppId({kind:'record-list',appId:'SMARTTILL'}),undefined);
 assert.equal(runningAppId({kind:'setup'}),undefined);
 const loader=read('core/workspace/SetupShell/useSetupMetadata.ts');
 assert.match(loader,/bootRuntime\.current \?\?= takeBootAppRuntime\(appId\)/);
 // Leaving the app: page summaries (no components) never reach Setup or Page Builder.
 assert.match(loader,/if \(appOnly && !runningAppId\(route\)\) \{[\s\S]*?setMetadataLoaded\(false\);[\s\S]*?setPages\(\[\]\);/);
});

test('a page summary says it is drawn full screen without its components',()=>{
 assert.equal(isStandalonePagePresentation({layoutMode:'free-canvas',components:[],standalonePresentation:true}),true);
 assert.equal(isStandalonePagePresentation({layoutMode:'free-canvas',components:[],standalonePresentation:false}),false);
});

const saved=(target:EventTarget,detail:unknown)=>target.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{detail}));
test('a popup that saved nothing refreshes nothing; one that saved refreshes only that',()=>{
 const target=new EventTarget() as unknown as Window;
 const quiet=watchPopupSaves('popup-1',target);
 saved(target,{pageSessionKey:'another-page',objectApiNames:['Product']});
 saved(target,{pageSessionKey:'popup-1',objectApiNames:[]});
 saved(target,{pageSessionKey:'popup-1',objectApiNames:['Cart'],optimistic:'0ba57001'});
 assert.equal(quiet.notice(true),null);
 quiet.stop();
 const busy=watchPopupSaves('popup-2',target);
 saved(target,{pageSessionKey:'popup-2',objectApiNames:['Cart']});
 saved(target,{pageSessionKey:'popup-2',objectApiNames:['CartLine','Cart']});
 assert.deepEqual(busy.notice(true),{objectApiNames:['Cart','CartLine']});
 busy.stop();
});

test('when it is not known what changed, the whole page is read again as before',()=>{
 const target=new EventTarget() as unknown as Window;
 const flow=watchPopupSaves('popup-3',target);
 saved(target,{pageSessionKey:'popup-3',objectApiNames:['Cart']});
 saved(target,{pageSessionKey:'popup-3'});
 assert.deepEqual(flow.notice(true),{});
 flow.stop();
 // The live stream is down: changes of other tills were missed too.
 const offline=watchPopupSaves('popup-4',target);
 assert.deepEqual(offline.notice(false),{});
 offline.stop();
});

test('a save that lands after the popup closed still reaches the page',()=>{
 const target=new EventTarget() as unknown as Window;
 const watched=watchPopupSaves('popup-5',target);
 const late:unknown[]=[];
 assert.equal(watched.notice(true),null);
 watched.closed(detail=>late.push(detail));
 saved(target,{pageSessionKey:'popup-5',objectApiNames:['Cart']});
 assert.deepEqual(late,[{objectApiNames:['Cart']}]);
 watched.stop();
});

test('popups the app package does not hold are fetched ahead, one at a time',()=>{
 const runtime=read('core/pages/PageRuntime/pageRuntimeViews.tsx');
 assert.doesNotMatch(runtime,/if\(runPublishedCode\)return;/);
 assert.match(runtime,/\.filter\(item=>!onDevice\(item\.apiName,item\.pageType==='In-Screen Page'\)\)/);
 assert.match(runtime,/while\(running<1&&queue\.length\)/);
});

test('a saved cart line keeps the place of the line shown before the save finished',async()=>{
 const ledger=newTapLedger();
 const batch='0ba57002',provisional=optimisticIdPrefix(batch)+'0001';
 const target={apiName:'till',pageSessionKey:'till',dataSources:[],
  data:{saved:async()=>undefined,live:async()=>undefined,reload:async()=>undefined}} as never;
 await drawOwnTap(target,{optimistic:batch,changes:[{objectApiName:'CartLine',operation:'create',record:{Id:provisional,Product:'p1'}}]},ledger);
 await drawOwnTap(target,{replaces:batch,changes:[{objectApiName:'CartLine',operation:'create',record:{Id:'line-1',Product:'p1'}}]},ledger);
 assert.equal(firstShownAs('line-1'),provisional);
 assert.equal(firstShownAs('line-2'),undefined);
 // The cart draws the row under that key, and keeps its picture and name.
 assert.match(read('component-libraries/smart_cart/SmartCart.jsx'),/row\?\.__rowKey\?\?row\?\.Id/);
});
