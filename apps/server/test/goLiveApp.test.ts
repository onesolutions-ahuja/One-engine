/**
 * Publish GO's app, from the real SMARTTILL app: the live UI's own page files, every button that
 * saves matched to its Go action, and what stays with the main server named in the report.
 */
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {convertApp} from '../src/go-converter/index.mjs';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {PageScriptService} from '../src/page-compiler/pageScriptService.js';
import {goEvent,goLiveApp,type GoLiveInput} from '../src/system-support/go-live-app.js';
import {MAIN_OBJECTS} from '../src/system-support/go-main-objects.js';
import {goLivePages} from '../src/system-support/go-live-pages.js';
import {GoAppFolder} from '../src/system-support/go-publish-folder.js';
import {buildLiveApp,drawnByLiveUi} from '../src/system-support/publish-go-routes.js';

type Row={page_api:string;layout_variant:string;path:string;content:string};
const fixture=JSON.parse(readFileSync(new URL('./fixtures/apps/smarttill-real.json',import.meta.url),'utf8')) as
 {appApi:string;objects:Array<{apiName:string;fields?:Array<{apiName:string}>}>;rows:Row[]};
const sources=new Map<string,Record<string,string>>();
for(const row of fixture.rows){
 const key=row.page_api+'.'+row.layout_variant;
 sources.set(key,{...sources.get(key),[row.path]:row.content});
}
const pages=Object.fromEntries([...sources].map(([key,files])=>{
 const [apiName,variant]=key.split('.') as [string,string];
 return [key,{...readPageSource(files,apiName).page,apiName,variant} as Record<string,unknown>&{apiName:string;variant:string}];
}));
const converted=convertApp({tenant:{id:'t1'},app:{id:'a1',apiName:fixture.appApi,label:'Till'},...pages},{memory:true,version:1,
 schema:{objects:Object.fromEntries(fixture.objects.map(object=>[object.apiName,(object.fields??[]).map(field=>field.apiName)]))}} as never);
const bindings=(converted.packages.functions as {bindings:Record<string,{events?:Record<string,unknown>}>}).bindings;
const events=Object.fromEntries(Object.entries(bindings).filter(([,item])=>item.events).map(([key,item])=>[key,item.events!]));
const input:GoLiveInput={tenantId:'t1',appApi:fixture.appApi,objects:fixture.objects as never,events,
 pages:Object.values(pages).map(page=>({apiName:page.apiName,variant:page.variant,page}))};
const app=goLiveApp(input);

test('each page has the very code file the live app gives it',()=>{
 const scripts=new PageScriptService();
 for(const {apiName,variant,page} of input.pages){
  const answer=JSON.parse(app.files.find(file=>file.path==='pages/'+apiName+'.'+variant+'.json')!.content);
  assert.deepEqual(answer.page,JSON.parse(JSON.stringify(page)));
  if(page.pageType==='Print Template'){assert.equal(answer.script,undefined);continue;}
  const {buildId,built}=scripts.buildAppPage('t1',fixture.appApi,page as never,fixture.objects as never);
  assert.equal(answer.script.buildId,buildId);
  assert.match(answer.script.ticket,/^[A-Za-z0-9_-]{43}$/,'the live UI accepts it');
  assert.equal(app.files.find(file=>file.path==='code/'+buildId+'.js')!.content,built.code);
 }
});

test('every action has its Go action, or the main server runs it and the report says so',()=>{
 let own=0;
 for(const code of Object.values(app.builds))for(const [key,action] of Object.entries(code.actions)){
  if(action.main)continue;
  own++;
  const [root]=action.event.split('__');
  assert.ok(bindings[action.bindingKey]?.events?.[root!],key+' '+JSON.stringify(action));
  assert.ok(![...MAIN_OBJECTS].some(name=>JSON.stringify(bindings[action.bindingKey]!.events![root!]).includes('"object":"'+name+'"')),key);
 }
 assert.ok(own>100,own+' actions');
 assert.deepEqual(app.issues.filter(issue=>issue.startsWith('ERROR')),[]);
 const none=goLiveApp({...input,events:{}});
 assert.ok(none.issues.some(issue=>/^The main server runs the action .*: it could not be converted for GO$/.test(issue)));
 assert.ok(Object.values(none.builds).every(code=>Object.values(code.actions).every(action=>action.main)));
});

test('a message box answer has one name on both servers',()=>{
 for(const [live,go] of [['click','click'],['click__yes','click__box1__yes'],['click__no','click__box1__no'],
  ['click__box2__yes','click__box2__yes'],['click__box1__no__box1__yes','click__box1__no__box1__yes']])assert.equal(goEvent(live!),go);
});

test('the report names only what matters when the live UI draws the page',()=>{
 for(const [line,dropped] of [['ERROR: page "a.Desktop": Label, setting label: unknown field X.Y (not in supplied schema)',true],
  ['setting smart_table.x is not known to GO; kept as saved (x3)',true],['referenced asset:1 is not in the bundle; reference kept, image will be missing',true],
  ['ERROR: page "a.Desktop": PRINT names page "p", which this app does not have',false],['page a missing or disabled (enabled=false)',false]] as const)
  assert.equal(drawnByLiveUi(line),dropped,line);
});

/** A small app: a page with a wide layout, a pop-up, a print template, and a start page per profile. */
const design=(apiName:string,layoutVariant:string,more:Record<string,unknown>={})=>({page:{apiName,label:apiName,layoutVariant,pageType:'App Page',
 layoutMode:'free-canvas',components:[],...more}});
const live={
 pages:{
  resolveAppPage:async(_t:string,_a:string,name:string,factor:string)=>name!=='front'?null
   :factor==='Desktop'?design('front','Desktop'):factor==='Custom'?design('front','Custom',{customTargetEnabled:true,customTargetMinWidth:1200,customTargetMaxWidth:2000}):null,
  resolveInScreenPage:async(_t:string,_a:string,name:string,_f:string,type:string)=>name==='pay'&&type==='In-Screen Page'?design('pay','Desktop',{pageType:type})
   :name==='slip'&&type==='Print Template'?design('slip','Desktop',{pageType:type}):null,
  load:async(_t:string,name:string,variant:string)=>design(name,variant==='Custom'?'Custom':'Desktop'),
  list:async()=>[{apiName:'front',label:'Front',components:[{type:'Dashboard',properties:{standalonePresentation:true}}]},{apiName:'other',components:[]}],
 },
 apps:{homePage:async(_t:string,_a:string,_f:string,profile='')=>({apiName:profile==='p2'?'back':'front'}),homeLayoutVariant:async()=>'Desktop'},
 db:{query:async()=>({rows:[{profile_id:'p1'},{profile_id:'p2'}]})},
};
const snapshot=[['front','App Page'],['back','Home Page'],['pay','In-Screen Page'],['slip','Print Template']]
 .map(([apiName,pageType])=>({apiName,pageType,variant:'Desktop',components:[]}));

test('the same page opens as in the live app: layout, window width, pop-up, print, start page',async()=>{
 const {pages:files,routes,issues}=await goLivePages(live as never,'t1','shop',snapshot);
 assert.deepEqual(routes.pages.front,{by:{Desktop:'front.Desktop',Tablet:'front.Desktop',Phone:'front.Desktop',Custom:'front.Custom'},
  custom:{file:'front.Custom',min:1200,max:2000}});
 assert.equal(routes.popups.pay!.by.Phone,'pay.Desktop');
 assert.equal(routes.prints.slip!.by.Desktop,'slip.Desktop');
 assert.equal(routes.homes['']!.by.Desktop,'front.Desktop');
 assert.deepEqual(Object.keys(routes.homes),['','p2'],'only a profile with a start page of its own');
 assert.equal(routes.homes.p2!.by.Desktop,'back.Desktop');
 assert.deepEqual(files.map(file=>file.apiName+'.'+file.variant).sort(),['back.Desktop','front.Custom','front.Desktop','pay.Desktop','slip.Desktop']);
 assert.deepEqual(routes.summaries,[{apiName:'front',label:'Front',components:[],standalonePresentation:true,reportComponents:['Dashboard']}]);
 assert.deepEqual(issues,[]);
});

test('one version folder holds the live UI and its pages',async()=>{
 const root=mkdtempSync(join(tmpdir(),'go-live-app-'));
 try{
  const ui=join(root,'ui');
  mkdirSync(join(ui,'assets'),{recursive:true});
  writeFileSync(join(ui,'index.html'),'<html data-go-app=""><head><base href="/"><title>App</title></head></html>');
  writeFileSync(join(ui,'assets','index-1.js'),'run()');
  const folder=new GoAppFolder(join(root,'apps'),'t1','a1'),version=await folder.reserve(7);
  const small={tenantId:'t1',appApi:'shop',title:'Shop & <Co>',pages:snapshot,objects:[],events:{}};
  await buildLiveApp(folder,version,small,{live,uiDir:ui} as never);
  const read=(...path:string[])=>readFileSync(folder.building(version,...path));
  assert.match(read('web','index.html').toString(),/data-go-app="shop"[^]*<title>Shop &#38; &#60;Co&#62;<\/title>/);
  assert.equal(statSync(folder.building(version,'web','assets','index-1.js')).ino,statSync(join(ui,'assets','index-1.js')).ino,
   'the UI takes its room once, whatever the number of versions');
  assert.equal(gunzipSync(read('live','pages','front.Desktop.json.gz')).toString(),read('live','pages','front.Desktop.json').toString());
  assert.ok(Object.keys(JSON.parse(read('live.json').toString()).builds).length>0);
  await assert.rejects(buildLiveApp(folder,version,small,{live,uiDir:join(root,'none')} as never),/live UI for GO apps is not on this server/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
