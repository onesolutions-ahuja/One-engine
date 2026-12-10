import test from 'node:test';
import assert from 'node:assert/strict';
import {fillAppPageDefaults,ownPageLayouts} from '../src/core/builders/PageBuilder/editor/management/fillAppPageDefaults';

const library=[{apiName:'smart_x',surfaces:['page'],propertyDefinitions:[
  {propertyKey:'radius',kind:'NUMBER',defaultValue:8},
  {propertyKey:'caption',kind:'TEXT',defaultValue:''}]}] as never;
const catalog={components:['smart_x'],properties:[{id:'padding',components:['smart_x'],default:12}]} as never;

const component=(id:string,properties:Record<string,unknown>)=>({id,type:'Custom:smart_x',label:id,properties});
const layout=(name:string,variant:string,components:unknown[])=>({apiName:name,label:name,layoutVariant:variant,
  draftRevision:3,components});
const summary=(apiName:string,primary:string,authored:string[])=>({apiName,primary,
  layouts:['Desktop','Custom','Tablet','Mobile'].map(variant=>({variant,components:1,authored:variant==='Desktop'||authored.includes(variant),
    published:true,updatedAt:null}))}) as never;

/** The server as the builder sees it: GET editor reads a layout, PUT draft stores it. */
function fakeServer(store:Map<string,any>){
  const puts:string[]=[];
  const request=async(path:string,init?:RequestInit)=>{
    const [,name,variant,end]=path.match(/^\/metadata\/pages\/([^/]+)\/layouts\/([^/]+)\/(editor|draft)$/)!;
    const key=decodeURIComponent(name)+'/'+variant;
    if(end==='editor')return {page:structuredClone(store.get(key))} as never;
    puts.push(key);
    store.set(key,JSON.parse(String(init?.body)));
    return {page:store.get(key)} as never;
  };
  return {request,puts};
}

test('publish writes no defaults: no page or layout is changed',async()=>{
  const store=new Map<string,any>([
    ['Open/Desktop',layout('Open','Desktop',[component('a',{})])],
    ['Open/Mobile',layout('Open','Mobile',[component('m',{})])],
    ['Closed/Desktop',layout('Closed','Desktop',[component('b',{radius:0,caption:'Hi'})])],
  ]);
  const {request,puts}=fakeServer(store);
  const summaries=new Map([['Open',summary('Open','Desktop',['Mobile'])],['Closed',summary('Closed','Desktop',[])]]);
  const result=await fillAppPageDefaults(request,['Open','Closed'],summaries,library,catalog);
  assert.deepEqual(result,{saved:[],failed:[]});
  assert.deepEqual(puts,[]);
  assert.deepEqual(store.get('Open/Mobile').components[0].properties,{});
  assert.deepEqual(store.get('Closed/Desktop').components[0].properties,{radius:0,caption:'Hi'});
});

test('own layouts: Desktop, the layout the page opens in, and saved layouts',()=>{
  assert.deepEqual(ownPageLayouts(undefined),['Desktop']);
  assert.deepEqual(ownPageLayouts(summary('P','Custom',[])),['Desktop','Custom']);
  assert.deepEqual(ownPageLayouts(summary('P','Desktop',['Tablet','Mobile'])),['Desktop','Tablet','Mobile']);
});

test('a failed Publish says plainly that the server did not answer',async()=>{
  const {publishErrorText,startPublishQuiet,endPublishQuiet,publishQuiet}=await import('../src/core/builders/PageBuilder/editor/management/publishQuiet');
  assert.match(publishErrorText(new TypeError('Failed to fetch')),/server did not answer/);
  assert.equal(publishErrorText(new Error('Fix the 2 broken links')),'Fix the 2 broken links');
  startPublishQuiet();assert.equal(publishQuiet(),true);
  endPublishQuiet();assert.equal(publishQuiet(),true); // still quiet for a few seconds after
});
