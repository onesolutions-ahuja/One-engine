import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 allocatePublishVersion,goPublishRoot,registerPublishGoRoutes,
 type PublishGoConverter, type PublishGoDeps,
} from '../src/system-support/publish-go-routes.js';
import {
 convertApp,validateBundle,bundleToConvertArgs,
} from '../src/go-converter/index.mjs';

// A minimal bundle that passes validateBundle({real:true}) and converts ok
// with the REAL converter; only readBundle (the SQL read) is mocked.
const bundle=(over:Record<string,unknown>={})=>({
 kind:'go-publish-input-bundle',schemaVersion:1,
 tenantId:'tnt_1',appId:'app_1',version:3,
 tenant:{id:'tnt_1',slug:'demo-stores',name:'Demo Stores'},
 app:{apiName:'TILL',label:'Till App',homePages:{desktop:'home'}},
 pages:{'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',components:[
  {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{gap:12}},
  {id:'title',type:'smart_label',label:'Title',visible:true,parentId:'root',properties:{text:'Hello'}},
 ]}},
 schema:{objects:{Product:{label:'Product',fields:[{apiName:'Name',dataType:'text'}]}}},
 permissions:{
  roles:[{name:'Manager',
   objects:{Product:{read:true,fields:{Name:{read:true}}}},
   appAccess:{read:true,manage:true},customPermissions:[]}],
  customPermissions:[],assignments:[],
 },
 assets:[],flows:[],codeModules:[],
 ...over,
});

type Reply={status:number;body:Record<string,unknown>|null;error:Error|null};
function harness(options:{
 bundle?:Record<string,unknown>|(()=>Record<string,unknown>);
 deny?:string;
 env?:NodeJS.ProcessEnv;
 noPublishRoot?:boolean;
}={}){
 const root=mkdtempSync(join(tmpdir(),'publish-go-'));
 const rbacCalls:Array<[string,string,string,string]>=[];
 const readCalls:Array<{client:unknown;options:Record<string,unknown>}>=[] ;
 let released=0;
 const client={query:async()=>({rows:[]}),release:()=>{released++;}};
 const converter:PublishGoConverter={
  convertApp,validateBundle,bundleToConvertArgs,
  readBundle:async(c,opts)=>{
   readCalls.push({client:c,options:opts as Record<string,unknown>});
   const value=typeof options.bundle==='function'
    ?(options.bundle as ()=>Record<string,unknown>)()
    :(options.bundle??bundle());
   return structuredClone(value);
  },
 };
 const deps:PublishGoDeps={
  db:{pool:{connect:async()=>client}} as unknown as PublishGoDeps['db'],
  rbac:{require:async(tenantId,userId,resource,action)=>{
   rbacCalls.push([tenantId,userId,resource,action]);
   if(options.deny===resource)throw Error('Permission denied');
  }},
  ...(options.noPublishRoot?{}:{publishRoot:root}),
  ...(options.env?{env:options.env}:{}),
  converter,
 };
 let handler:((req:unknown,res:unknown,next:(e:Error)=>void)=>void)|null=null;
 let routePath='';
 registerPublishGoRoutes({
  post:(path:string,fn:typeof handler)=>{routePath=path;handler=fn;},
 } as never,deps);
 const call=async(body:Record<string,unknown>={},
  actor={tenant_id:'tnt_1',user_id:'usr_1'},apiName='TILL'):Promise<Reply>=>{
  const reply:Reply={status:200,body:null,error:null};
  const res={
   setHeader:()=>res,
   status:(code:number)=>{reply.status=code;return res;},
   json:(value:Record<string,unknown>)=>{reply.body=value;return res;},
  };
  handler!({actor,params:{apiName},body},res,(error:Error)=>{reply.error=error;});
  for(let i=0;i<200&&reply.body===null&&reply.error===null;i++)
   await new Promise(done=>setImmediate(done));
  return reply;
 };
 return {root,rbacCalls,readCalls,call,routePath:()=>routePath,
  released:()=>released,cleanup:()=>rmSync(root,{recursive:true,force:true})};
}
const versionsOf=(root:string)=>readdirSync(join(root,'tenants','tnt_1','apps','app_1','versions'))
 .sort((a,b)=>Number(a)-Number(b));

test('publish root: GO_PUBLISH_ROOT wins, else sibling of UNE_PAGE_CODE_ROOT, else by the server',()=>{
 assert.equal(goPublishRoot({GO_PUBLISH_ROOT:'/srv/go'} as NodeJS.ProcessEnv),'/srv/go');
 assert.equal(
  goPublishRoot({GO_PUBLISH_ROOT:'/srv/go',UNE_PAGE_CODE_ROOT:'/data/page-code'} as NodeJS.ProcessEnv),
  '/srv/go','explicit root beats the derived one');
 // Zero setup: sibling of the persistent code folder, never inside it
 // (the page-code scanner reads folders under it as tenant slugs).
 assert.equal(
  goPublishRoot({UNE_PAGE_CODE_ROOT:'/data/page-code'} as NodeJS.ProcessEnv),
  join('/data','go-published'));
 assert.equal(
  goPublishRoot({UNE_PAGE_CODE_ROOT:'/data/page-code/'} as NodeJS.ProcessEnv),
  join('/data','go-published'),'trailing slash derives the same folder');
 assert.match(goPublishRoot({} as NodeJS.ProcessEnv),/go-published\/?$/);
 assert.match(
  goPublishRoot({UNE_PAGE_CODE_ROOT:'relative/code'} as NodeJS.ProcessEnv),
  /go-published\/?$/,'relative code root is not a known persistent disk');
});

test('version allocation never rewrites an existing folder',()=>{
 const h=harness();
 try{
  assert.equal(allocatePublishVersion(h.root,'tnt_1','app_1',3),3);
  assert.equal(allocatePublishVersion(h.root,'tnt_1','app_1',undefined),1);
 }finally{h.cleanup();}
});

test('permission guard denied: 403 path, no bundle read, nothing written',async()=>{
 for(const deny of ['PageDefinition','App:TILL']){
  const h=harness({deny});
  try{
   assert.equal(h.routePath(),'/api/metadata/apps/:apiName/publish-go');
   const reply=await h.call();
   assert.equal(reply.error?.message,'Permission denied',deny);
   assert.equal(reply.body,null);
   assert.equal(h.readCalls.length,0,'no SQL bundle read for a denied user');
   assert.equal(existsSync(join(h.root,'tenants')),false);
  }finally{h.cleanup();}
 }
});

test('tenant comes from the session only, never the client body',async()=>{
 const h=harness();
 try{
  const reply=await h.call({tenantId:'tnt_evil',tenant_id:'tnt_evil'});
  assert.equal(reply.error,null);
  assert.equal(reply.status,200);
  assert.deepEqual(h.rbacCalls,[
   ['tnt_1','usr_1','PageDefinition','manage'],
   ['tnt_1','usr_1','App:TILL','manage'],
  ]);
  assert.equal(h.readCalls.length,1);
  assert.deepEqual(h.readCalls[0]!.options,
   {tenantId:'tnt_1',appApi:'TILL',isolation:'repeatable-read'});
  assert.equal(h.released(),1,'dedicated pool client released');
  assert.equal(existsSync(join(h.root,'tenants','tnt_evil')),false);
  assert.equal(reply.body?.tenantId,'tnt_1');
 }finally{h.cleanup();}
});

test('a bundle for another tenant is refused, nothing written',async()=>{
 const h=harness({bundle:bundle({tenantId:'tnt_2',tenant:{id:'tnt_2',slug:'other',name:'Other'}})});
 try{
  const reply=await h.call();
  assert.match(reply.error?.message??'',/does not match the signed-in tenant/);
  assert.equal(existsSync(join(h.root,'tenants')),false);
 }finally{h.cleanup();}
});

test('blocked bundle: 422 with every blocker, no partial write',async()=>{
 const broken=bundle();
 delete (broken as Record<string,unknown>).schema;
 delete (broken as Record<string,unknown>).permissions;
 const h=harness({bundle:broken});
 try{
  const reply=await h.call();
  assert.equal(reply.error,null);
  assert.equal(reply.status,422);
  assert.equal(reply.body?.status,'blocked');
  const blocked=reply.body?.blocked as string[];
  assert.ok(blocked.some(reason=>/schema/.test(reason)),blocked.join('; '));
  assert.ok(blocked.some(reason=>/permissions\.roles/.test(reason)),blocked.join('; '));
  assert.equal(existsSync(join(h.root,'tenants')),false,'nothing written');
 }finally{h.cleanup();}
});

test('success writes the package; each publish is a new folder, last 10 kept',async()=>{
 const h=harness();
 try{
  let reply=await h.call();
  assert.equal(reply.status,200);
  assert.equal(reply.body?.status,'published');
  assert.equal(reply.body?.version,3,'first folder is the published app version');
  assert.equal(reply.body?.appVersion,3);
  assert.equal(reply.body?.path,join('tenants','tnt_1','apps','app_1','versions','3'));
  const counts=reply.body?.counts as Record<string,unknown>;
  assert.equal(counts.pages,1);
  assert.equal(counts.components,2);
  for(const file of ['ui.json','permissions.json','functions.json','data.json','manifest.json'])
   assert.equal(existsSync(join(h.root,String(reply.body?.path),file)),true,file);

  // Re-publishing the same app version 11 more times: new folder each time
  // (4..14), and only the last 10 folders survive.
  for(let i=0;i<11;i++)reply=await h.call();
  assert.equal(reply.status,200);
  assert.equal(reply.body?.version,14);
  assert.deepEqual(versionsOf(h.root),
   ['5','6','7','8','9','10','11','12','13','14']);
  const index=JSON.parse(readFileSync(join(h.root,'tenants','index.json'),'utf8'));
  assert.equal(index.tenants.tnt_1.apps.app_1.latestVersion,14);
 }finally{h.cleanup();}
});

test('blocked conversion: 422 summary, no partial version left behind',async()=>{
 const badPages={'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',components:[
  {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{}},
  {id:'x',type:'Custom:magic',label:'Magic',visible:true,parentId:'root',properties:{}},
 ]}};
 let current:Record<string,unknown>=bundle();
 const h=harness({bundle:()=>current});
 try{
  // Blocked as the very first publish: no version, no index, no tenant folder.
  current=bundle({pages:badPages});
  let reply=await h.call();
  assert.equal(reply.status,422);
  assert.equal(reply.body?.status,'blocked');
  assert.ok(((reply.body?.blocked as string[])??[]).length>0);
  assert.equal(existsSync(join(h.root,'tenants','tnt_1')),false);
  assert.equal(existsSync(join(h.root,'tenants','index.json')),false);

  // A good publish, then a blocked one: the good version stays latest and
  // the blocked attempt leaves no new folder.
  current=bundle();
  reply=await h.call();
  assert.equal(reply.status,200);
  assert.deepEqual(versionsOf(h.root),['3']);
  current=bundle({pages:badPages});
  reply=await h.call();
  assert.equal(reply.status,422);
  assert.deepEqual(versionsOf(h.root),['3'],'no partial version folder');
  const index=JSON.parse(readFileSync(join(h.root,'tenants','index.json'),'utf8'));
  assert.equal(index.tenants.tnt_1.apps.app_1.latestVersion,3);
  assert.equal(existsSync(join(h.root,'tenants','tnt_1','apps','app_1','versions','3','ui.json')),true);
 }finally{h.cleanup();}
});

test('production root: neither env blocked; UNE_PAGE_CODE_ROOT alone publishes zero-setup',async()=>{
 const h=harness({noPublishRoot:true,env:{NODE_ENV:'production'} as NodeJS.ProcessEnv});
 try{
  const reply=await h.call({version:4});
  assert.equal(reply.error,null);
  assert.equal(reply.status,422);
  assert.equal(reply.body?.status,'blocked');
  const blocked=reply.body?.blocked as string[];
  assert.match(blocked[0]??'',/GO_PUBLISH_ROOT/);
  assert.match(blocked[0]??'',/kept across deploys/);
  assert.equal(h.readCalls.length,0,'blocked before any SQL read');
 }finally{h.cleanup();}
 // Zero setup: only UNE_PAGE_CODE_ROOT set (as on prod) — package lands in
 // its sibling go-published folder, nothing inside the code folder.
 const derived=harness({noPublishRoot:true,env:{
  NODE_ENV:'production',
  UNE_PAGE_CODE_ROOT:join(tmpdir(),'publish-go-derived','page-code'),
 } as NodeJS.ProcessEnv});
 try{
  const reply=await derived.call();
  assert.equal(reply.error,null);
  assert.equal(reply.status,200);
  assert.equal(reply.body?.status,'published');
  const sibling=join(tmpdir(),'publish-go-derived','go-published');
  assert.equal(existsSync(join(sibling,String(reply.body?.path),'ui.json')),true,
   'package written to the derived sibling folder');
  assert.equal(existsSync(join(tmpdir(),'publish-go-derived','page-code')),false,
   'nothing written inside the code folder');
  rmSync(join(tmpdir(),'publish-go-derived'),{recursive:true,force:true});
 }finally{derived.cleanup();}
 // Dev/test default still works without the env var.
 const dev=harness({env:{NODE_ENV:'development'} as NodeJS.ProcessEnv});
 try{
  const reply=await dev.call();
  assert.equal(reply.status,200);
 }finally{dev.cleanup();}
});

test('explicit version converts that recorded version, not only the live one',async()=>{
 const h=harness();
 try{
  const reply=await h.call({version:4});
  assert.equal(reply.status,200);
  assert.deepEqual(h.readCalls[0]!.options,
   {tenantId:'tnt_1',appApi:'TILL',version:4,isolation:'repeatable-read'});
 }finally{h.cleanup();}
});

test('assets emitted into the package and listed in the manifest',async()=>{
 const assetId='55555555-5555-4555-8555-555555555555';
 const withAsset=bundle({
  pages:{'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',components:[
   {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{gap:12}},
   {id:'grid',type:'smart_card_grid',label:'Products',visible:true,parentId:'root',
    properties:{objectApiName:'Product',imageSource:'asset:'+assetId}},
  ]}},
  assets:[{id:assetId,name:'logo.png',contentType:'image/png',checksum:'abc',
   byteSize:4,contentBase64:Buffer.from([1,2,3,4]).toString('base64')}],
 });
 const h=harness({bundle:withAsset});
 try{
  const reply=await h.call();
  assert.equal(reply.status,200,JSON.stringify(reply.body));
  const dir=join(h.root,String(reply.body?.path));
  const assetPath='assets/'+assetId+'.png';
  assert.equal(readFileSync(join(dir,assetPath)).length,4);
  const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
  assert.deepEqual(manifest.assets.map((a:{path:string})=>a.path),[assetPath]);
  assert.ok(manifest.packages.includes(assetPath));
  const ui=readFileSync(join(dir,'ui.json'),'utf8');
  assert.ok(ui.includes(assetPath));
  assert.ok(!ui.includes('asset:'+assetId));
  assert.equal((reply.body?.counts as Record<string,unknown>).assets,1);
 }finally{h.cleanup();}
});
