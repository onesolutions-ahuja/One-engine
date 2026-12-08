import test from 'node:test';
import assert from 'node:assert/strict';
import {fillComponentDefaults} from '../src/core/builders/PageBuilder/editor/fillComponentDefaults';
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

test('publish fills every page and layout of the app; set values never change',async()=>{
  const store=new Map<string,any>([
    ['Open/Desktop',layout('Open','Desktop',[component('a',{radius:1})])],
    ['Open/Mobile',layout('Open','Mobile',[component('m',{})])],
    ['Closed/Desktop',layout('Closed','Desktop',[component('b',{radius:0,caption:'Hi'})])],
    ['Closed/Custom',layout('Closed','Custom',[component('c',{padding:''})])],
    ['Closed/Tablet',layout('Closed','Tablet',[component('t',{})])], // follows Desktop: not touched
    ['Done/Desktop',layout('Done','Desktop',[component('d',fillComponentDefaults('Custom:smart_x',{radius:2},library,catalog))])],
  ]);
  const {request,puts}=fakeServer(store);
  const summaries=new Map([['Open',summary('Open','Desktop',['Mobile'])],['Closed',summary('Closed','Custom',['Custom'])],
    ['Done',summary('Done','Desktop',[])]]);
  const result=await fillAppPageDefaults(request,['Open','Closed','Done'],summaries,library,catalog,new Set(['Open/Desktop']));
  assert.deepEqual(result.failed,[]);
  assert.deepEqual(puts.sort(),['Closed/Custom','Closed/Desktop','Open/Mobile']);

  const mobile=store.get('Open/Mobile').components[0].properties;
  assert.equal(mobile.radius,8);assert.equal(mobile.caption,'');assert.equal(mobile.padding,12);assert.equal(mobile.size,'medium');
  // Pages that were never opened are filled too; values already set stay as they are.
  const closed=store.get('Closed/Desktop').components[0].properties;
  assert.equal(closed.radius,0);assert.equal(closed.caption,'Hi');assert.equal(closed.padding,12);
  assert.equal(store.get('Closed/Custom').components[0].properties.padding,'');
  assert.equal(store.get('Closed/Custom').components[0].properties.radius,8);
  assert.equal(store.get('Closed/Custom').layoutVariant,'Custom');
  assert.equal(store.get('Closed/Custom').draftRevision,3);
  // Skipped (saved another way) and inheriting layouts are left alone.
  assert.deepEqual(store.get('Open/Desktop').components[0].properties,{radius:1});
  assert.deepEqual(store.get('Closed/Tablet').components[0].properties,{});
});

test('a failed layout is reported, the others are still saved',async()=>{
  const store=new Map<string,any>([['Ok/Desktop',layout('Ok','Desktop',[component('a',{})])]]);
  const {request}=fakeServer(store);
  const result=await fillAppPageDefaults(request,['Ok','Missing'],new Map(),library,catalog);
  assert.equal(result.saved.length,1);
  assert.equal(result.failed.length,1);
  assert.match(result.failed[0],/^Missing \(Desktop\)/);
});

test('own layouts: Desktop, the layout the page opens in, and saved layouts',()=>{
  assert.deepEqual(ownPageLayouts(undefined),['Desktop']);
  assert.deepEqual(ownPageLayouts(summary('P','Custom',[])),['Desktop','Custom']);
  assert.deepEqual(ownPageLayouts(summary('P','Desktop',['Tablet','Mobile'])),['Desktop','Tablet','Mobile']);
});

test('Desktop is saved before the other layouts of the same page, which are read after it',async()=>{
  // Like the server: a device layout carries the Desktop revision it was read on; a stale one is refused.
  let desktopRevision=1;
  const store=new Map<string,any>([
    ['P/Desktop',layout('P','Desktop',[component('a',{})])],
    ['P/Custom',layout('P','Custom',[component('c',{})])],
  ]);
  const order:string[]=[];
  const request=async(path:string,init?:RequestInit)=>{
    const [,,variant,end]=path.match(/^\/metadata\/pages\/([^/]+)\/layouts\/([^/]+)\/(editor|draft)$/)!;
    if(end==='editor')return {page:{...structuredClone(store.get('P/'+variant)),
      ...(variant==='Desktop'?{}:{desktopDraftRevision:desktopRevision})}} as never;
    const body=JSON.parse(String(init?.body));
    if(variant!=='Desktop'&&body.desktopDraftRevision!==desktopRevision)
      throw new Error('Desktop parent changed; reload this device layout before saving');
    if(variant==='Desktop')desktopRevision++;
    order.push(variant);
    store.set('P/'+variant,body);
    return {page:body} as never;
  };
  const result=await fillAppPageDefaults(request,['P'],new Map([['P',summary('P','Custom',['Custom'])]]),library,catalog);
  assert.deepEqual(result.failed,[]);
  assert.deepEqual(order,['Desktop','Custom']);
});

test('a failed Publish says plainly that the server did not answer',async()=>{
  const {publishErrorText,startPublishQuiet,endPublishQuiet,publishQuiet}=await import('../src/core/builders/PageBuilder/editor/management/publishQuiet');
  assert.match(publishErrorText(new TypeError('Failed to fetch')),/server did not answer/);
  assert.equal(publishErrorText(new Error('Fix the 2 broken links')),'Fix the 2 broken links');
  startPublishQuiet();assert.equal(publishQuiet(),true);
  endPublishQuiet();assert.equal(publishQuiet(),true); // still quiet for a few seconds after
});
