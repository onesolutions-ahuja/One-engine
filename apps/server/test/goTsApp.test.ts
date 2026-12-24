/**
 * Publish GO's TS app, from the real SMARTTILL app: the same files the normal publish writes, three
 * more that join it to the Go server, and every server button matched to its Go action.
 */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import {convertApp} from '../src/go-converter/index.mjs';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';
import {GoAppFolder} from '../src/system-support/go-publish-folder.js';
import {goTsApp,type GoTsAppInput} from '../src/system-support/go-ts-app.js';
import {GO_SERVER} from '../src/system-support/go-ts-app-files.js';
import {buildTsApp} from '../src/system-support/publish-go-routes.js';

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
 return [key,{...readPageSource(files,apiName).page,apiName,variant}];
}));
const converted=convertApp({tenant:{id:'t1'},app:{id:'a1',apiName:fixture.appApi,label:'Till'},...pages},{memory:true,version:1,
 schema:{objects:Object.fromEntries(fixture.objects.map(object=>[object.apiName,(object.fields??[]).map(field=>field.apiName)]))}} as never);
const bindings=(converted.packages.functions as {bindings:Record<string,{events?:Record<string,unknown>}>}).bindings;
const input:GoTsAppInput={appApi:fixture.appApi,title:'Till',pages:Object.values(pages),objects:fixture.objects as never,
 home:'login',events:Object.fromEntries(Object.entries(bindings).filter(([,item])=>item.events)
  .map(([key,item])=>[key,Object.keys(item.events!)]))};
const app=goTsApp(input);

test('the TS app is the normal one: only the actions line of data/index.ts differs',()=>{
 const normal=generateStandaloneApp({appApi:fixture.appApi,title:'Till',home:'login',objects:fixture.objects as never,
  pages:Object.values(pages).map(page=>({apiName:page.apiName,variant:page.variant,page:page as never,
   pageCode:buildPageCode(compilePage(page as never,fixture.objects as never))}))});
 const mine=new Map(app.files.map(file=>[file.path,file.content]));
 for(const file of normal.files){
  const content=mine.get(file.path);
  mine.delete(file.path);
  if(file.path==='data/index.ts')assert.equal(content!.replace('./go-actions','./actions').replaceAll('"',"'"),file.content.replaceAll('"',"'"));
  else assert.equal(content,file.content,file.path);
 }
 assert.deepEqual([...mine.keys()].sort(),['data/go-actions.ts','go-main.tsx','go-server.ts']);
});

test('every button the pages send to the server has its Go action',()=>{
 let calls=0;
 for(const file of app.files){
  if(!/^pages|^popups|^prints/.test(file.path))continue;
  for(const [,page,key] of file.content.matchAll(/runAction\(\s*actionInput\([^)]*\),\s*['"]([^'"]+)['"],\s*['"]([^'"]+)['"]/g)){
   calls++;
   const action=app.actions[page!]?.[key!];
   assert.ok(action,page+' '+key);
   assert.ok(bindings[action.bindingKey]?.events?.[action.event],action.bindingKey);
  }
 }
 assert.ok(calls>100,calls+' actions');
 assert.deepEqual(app.issues.filter(issue=>issue.startsWith('ERROR')),[]);
});

test('an action Go does not have is named, a lost home page stops the build',()=>{
 const less=goTsApp({...input,events:{}});
 assert.ok(less.issues.some(issue=>/^ERROR: the action .* that button will show an error/.test(issue)));
 const old=goTsApp({appApi:'shop',title:'Shop',objects:[],events:{},pages:[{apiName:'front',variant:'Desktop',components:[
  {id:'b',type:'smart_button',label:'Pay',properties:{actionFlows:{click:{actionType:'Something'}}}}]}]});
 assert.ok(old.issues.some(issue=>issue.startsWith('ERROR: Pay.click on front is not a formula')),old.issues.join());
 assert.throws(()=>goTsApp({...input,home:'gone'}),/Home page gone is not in the build/);
});

test('one version folder holds the plain app and what the browser opens',async()=>{
 const root=mkdtempSync(join(tmpdir(),'go-ts-app-'));
 try{
  const folder=new GoAppFolder(root,'t1','a1'),version=await folder.reserve(7);
  await buildTsApp(folder,version,input);
  const web=readdirSync(folder.building(version,'web')).sort();
  assert.equal(web.length,6,web.join(' '));
  const script=web.find(name=>/^app\.[0-9a-f]{16}\.js$/.test(name))!;
  const read=(...path:string[])=>readFileSync(folder.building(version,...path));
  const code=read('web',script).toString();
  assert.deepEqual(gunzipSync(read('web',script+'.gz')).toString(),code);
  assert.match(read('web','index.html').toString(),new RegExp('<base href="/">[^]*src="'+script));
  assert.deepEqual(JSON.parse(read('web','build.json').toString()),{version:7});
  assert.ok(code.includes('/api/go/ui'));
  assert.ok(!code.includes('location.pathname'),'the app knows its name without its address');
  assert.deepEqual(JSON.parse(read('actions.json').toString()),app.actions);
  assert.ok(read('source','App.tsx').length>0);
 }finally{rmSync(root,{recursive:true,force:true});}
});

/** go-server.ts run on its own: which address each call goes to. */
function router(answers:(address:string,body:{reads?:Array<{object:string}>})=>unknown){
 const asked:string[]=[];
 const window={fetch:async(address:string,init?:{body?:string})=>{
  asked.push(address);
  return new Response(JSON.stringify(answers(address,JSON.parse(init?.body??'{}'))));
 },setInterval:()=>0} as {fetch:(address:string,init?:unknown)=>Promise<Response>;setInterval:()=>number};
 const code=transformSync(GO_SERVER,{loader:'ts',format:'cjs'}).code;
 vm.runInNewContext(code,{window,Response,URL,document:{baseURI:'https://x.test/till_go/'},location:{reload:()=>undefined},
  require:()=>({rowsNow:()=>({})}),module:{exports:{}},exports:{}});
 asked.length=0;
 return {asked,call:window.fetch};
}

test('busy calls go to the Go server, sign-in and the rest stay',async()=>{
 const {asked,call}=router(()=>({}));
 for(const [from,to] of [
  ['/api/records/Cart?limit=1','/api/go/ui/records/Cart?limit=1'],['/api/records/Cart/1','/api/go/ui/records/Cart/1'],
  ['/api/records/User?limit=1','/api/records/User?limit=1'],['/api/live-changes','/api/go/ui/live-changes'],
  ['/api/apps/TILL/actions','/api/go/ui/apps/TILL/actions'],['/api/till-device/current','/api/go/ui/till-device/current'],
  ['/api/auth/app/session','/api/auth/app/session'],['/api/action-formulas/create-pdf','/api/action-formulas/create-pdf'],
  ['/api/recordsets','/api/recordsets'],
 ]){
  asked.length=0;await call(from!);
  assert.deepEqual(asked,[to]);
 }
 const save=(object:string)=>({body:JSON.stringify({writes:[{op:'create',object:'Cart'},{op:'create',object}]})});
 asked.length=0;await call('/api/records-transaction',save('CartLine'));await call('/api/records-transaction',save('User'));
 assert.deepEqual(asked,['/api/go/ui/records-transaction','/api/records-transaction'],'one save is never split');
});

test('a page that also lists users gets its answers in the order asked',async()=>{
 const {asked,call}=router((address,body)=>({answers:body.reads!.map(read=>address+' '+read.object),
  ...(address.includes('/go/')?{totals:[5]}:{})}));
 const answer=await (await call('/api/records-batch',{body:JSON.stringify({totals:[{}],
  reads:['Cart','User','CartLine','Tenant'].map(object=>({object,query:''}))})})).json();
 assert.equal(asked.length,2);
 assert.deepEqual(answer,{totals:[5],answers:['/api/go/ui/records-batch Cart','/api/records-batch User',
  '/api/go/ui/records-batch CartLine','/api/records-batch Tenant']});
});
