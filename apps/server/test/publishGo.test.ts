import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 goPublishRoot,registerPublishGoRoutes,
 type PublishGoConverter, type PublishGoDeps,
} from '../src/system-support/publish-go-routes.js';
import {GoAppFolder} from '../src/system-support/go-publish-folder.js';
import {GO_PACKAGE_DDL} from '../src/system-support/go-package-ddl.js';
import {
 convertApp,validateBundle,bundleToConvertArgs,
} from '../src/go-converter/index.mjs';

/** Files are copied without blocking the API, so a publish takes real time: wait for it (10 s at most). */
async function until(ready:()=>boolean):Promise<void>{
 for(const end=Date.now()+10_000;!ready()&&Date.now()<end;)await new Promise(done=>setTimeout(done,2));
}

// A minimal bundle that passes validateBundle({real:true}) and converts ok
// with the REAL converter; only readBundle (the SQL read) is mocked. The
// package store is a fake pool (below) holding md_go_published_packages /
// md_go_package_assets rows in memory.
const bundle=(over:Record<string,unknown>={})=>({
 kind:'go-publish-input-bundle',schemaVersion:1,
 tenantId:'tnt_1',appId:'app_1',version:3,
 tenant:{id:'tnt_1',slug:'demo-stores',name:'Demo Stores'},
 app:{apiName:'TILL',label:'Till App',homePages:{desktop:'home'}},
 pages:{'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',components:[
  {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{gap:12}},
  {id:'title',type:'smart_label',label:'Title',visible:true,parentId:'root',properties:{}},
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

type ReportRow={
 tenant_id:string;app_api:string;app_id:string|null;
 status:'blocked'|'failed'|'published';
 version:number|null;app_version:number|null;
 report:Record<string,unknown>;reported_by:string;reported_at:Date;
};

/** Only the last report is SQL: any other statement of a publish fails here,
 *  so an app file can never go into the database unseen. */
class FakeGoDb{
 reports:ReportRow[]=[];
 failReportWrite=false;
 client(){
  return {
   release:()=>undefined,
   query:async(sql:string,params:unknown[]=[]):Promise<{rows:Array<Record<string,unknown>>}>=>{
    const text=sql.replace(/\s+/g,' ').trim();
    if(text.startsWith('INSERT INTO md_go_publish_reports')){
     if(this.failReportWrite)throw new Error('report table unavailable');
     const [tenant_id,app_api,app_id,status,version,app_version,report,
      reported_by]=params as
      [string,string,string|null,ReportRow['status'],number|null,
       number|null,string,string];
     const row:ReportRow={tenant_id,app_api,app_id,status,version,
      app_version,report:JSON.parse(report),reported_by,
      reported_at:new Date()};
     const existing=this.reports.findIndex(item=>
      item.tenant_id===tenant_id&&item.app_api===app_api);
     if(existing>=0)this.reports[existing]=row;
     else this.reports.push(row);
     return {rows:[]};
    }
    if(text.startsWith('SELECT app_api,app_id,status')){
     const [tenantId,appApi]=params as string[];
     const row=this.reports.find(item=>
      item.tenant_id===tenantId&&item.app_api===appApi);
     return {rows:row?[{app_api:row.app_api,app_id:row.app_id,
      status:row.status,version:row.version,app_version:row.app_version,
      report:row.report,reported_by:row.reported_by,
      reported_at:row.reported_at}]:[]};
    }
    if(text.startsWith('SELECT asset_id,path')){
     const [tenantId,appId,version]=params as [string,string,number];
     return {rows:this.assets
      .filter(asset=>asset.tenant_id===tenantId&&asset.app_id===appId
       &&asset.version===version)
      .sort((a,b)=>a.path.localeCompare(b.path))
      .map(asset=>({asset_id:asset.asset_id,path:asset.path,name:asset.name,
       content_type:asset.content_type,checksum:asset.checksum,
       byte_size:asset.byte_size}))};
    }
    throw new Error('FakeGoDb: unexpected query: '+text);
   },
  };
 }
}

type Reply={status:number;body:Record<string,unknown>|null;error:Error|null};
function harness(options:{
 bundle?:Record<string,unknown>|(()=>Record<string,unknown>);
 deny?:string;
 env?:NodeJS.ProcessEnv;
 exportRoot?:string;
 failReportWrite?:boolean;
 buildApp?:PublishGoDeps['buildApp'];
}={}){
 const db=new FakeGoDb();
 const root=options.exportRoot??mkdtempSync(join(tmpdir(),'publish-go-'));
 made.push(root);
 db.failReportWrite=Boolean(options.failReportWrite);
 const rbacCalls:Array<[string,string,string,string]>=[];
 const readCalls:Array<{client:unknown;options:Record<string,unknown>}>=[] ;
 let released=0;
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
  db:{pool:{connect:async()=>{
   const client=db.client();
   return {...client,release:()=>{released++;}};
  }}} as unknown as PublishGoDeps['db'],
  rbac:{require:async(tenantId,userId,resource,action)=>{
   rbacCalls.push([tenantId,userId,resource,action]);
   if(options.deny===resource)throw Error('Permission denied');
  }},
  ...(options.env?{env:options.env}:{publishRoot:root}),
  converter,
  // The app itself is built for real in goTsApp.test.ts.
  buildApp:options.buildApp??(async(folder,version)=>{
   await folder.write(version,'web/index.html','<p>'+version+'</p>');
   return {issues:[],files:1};
  }),
 };
 const handlers=new Map<string,(req:unknown,res:unknown,next:(e:Error)=>void)=>void>();
 const paths=new Set<string>();
 registerPublishGoRoutes({
  post:(path:string,fn:never)=>{paths.add('POST '+path);handlers.set('POST '+path,fn);},
  get:(path:string,fn:never)=>{paths.add('GET '+path);handlers.set('GET '+path,fn);},
 } as never,deps);
 const call=async(method:'POST'|'GET',path:string,body:Record<string,unknown>={},
  actor={tenant_id:'tnt_1',user_id:'usr_1'},apiName='TILL'):Promise<Reply>=>{
  const reply:Reply={status:200,body:null,error:null};
  const res={
   setHeader:()=>res,
   status:(code:number)=>{reply.status=code;return res;},
   json:(value:Record<string,unknown>)=>{reply.body=value;return res;},
  };
  handlers.get(method+' '+path)!({actor,params:{apiName},body},res,
   (error:Error)=>{reply.error=error;});
  await until(()=>reply.body!==null||reply.error!==null);
  return reply;
 };
 return {db,root,rbacCalls,readCalls,paths,
  folder:(tenantId='tnt_1')=>new GoAppFolder(root,tenantId,'app_1'),
  publish:(body?:Record<string,unknown>,actor?:{tenant_id:string;user_id:string}) =>
   call('POST','/api/metadata/apps/:apiName/publish-go',body,actor),
  report:(actor?:{tenant_id:string;user_id:string}) =>
   call('GET','/api/metadata/apps/:apiName/publish-go/report',{},actor),
  latest:(actor?:{tenant_id:string;user_id:string}) =>
   call('GET','/api/metadata/apps/:apiName/go-package/latest',{},actor),
  released:()=>released};
}
type Harness=ReturnType<typeof harness>;
/** Publish and wait until the background build has said how it ended. */
async function published(h:Harness,body?:Record<string,unknown>,actor?:{tenant_id:string;user_id:string}):Promise<Reply>{
 const reply=await h.publish(body,actor);
 assert.equal(reply.status,200,JSON.stringify(reply.body??reply.error?.message));
 await until(()=>h.db.reports.some(row=>row.tenant_id===(actor?.tenant_id??'tnt_1')&&row.version===reply.body?.version
  &&/^(built|build-failed)$/.test(String((row.report.build as {status?:string}).status))));
 return reply;
}
const made:string[]=[];
test.after(()=>{for(const root of made)rmSync(root,{recursive:true,force:true});});

test('DDL: package + asset tables, latest index, cascade',()=>{
 assert.match(GO_PACKAGE_DDL,/CREATE TABLE IF NOT EXISTS md_go_published_packages/);
 assert.match(GO_PACKAGE_DDL,/tenant_id uuid NOT NULL REFERENCES md_tenants\(id\)/);
 assert.match(GO_PACKAGE_DDL,/PRIMARY KEY\(tenant_id,app_id,version\)/);
 assert.match(GO_PACKAGE_DDL,/md_go_published_packages_latest[\s\S]*\(tenant_id,app_api,version DESC\)/);
 assert.match(GO_PACKAGE_DDL,/CREATE TABLE IF NOT EXISTS md_go_package_assets/);
 assert.match(GO_PACKAGE_DDL,/content bytea NOT NULL/);
 assert.match(GO_PACKAGE_DDL,/ON DELETE CASCADE/);
 assert.match(GO_PACKAGE_DDL,/CREATE TABLE IF NOT EXISTS md_go_publish_reports/);
 assert.match(GO_PACKAGE_DDL,/status text NOT NULL CHECK\(status IN \('blocked','failed','published'\)\)/);
 assert.match(GO_PACKAGE_DDL,/report jsonb NOT NULL/);
 assert.match(GO_PACKAGE_DDL,/PRIMARY KEY\(tenant_id,app_api\)/);
});

test('folder export root: only an explicit GO_PUBLISH_ROOT, nothing derived',()=>{
 assert.equal(goPublishRoot({GO_PUBLISH_ROOT:'/srv/go'} as NodeJS.ProcessEnv),'/srv/go');
 assert.equal(goPublishRoot({} as NodeJS.ProcessEnv),null);
 assert.equal(
  goPublishRoot({NODE_ENV:'production',UNE_PAGE_CODE_ROOT:'/data/page-code'} as NodeJS.ProcessEnv),
  null,'UNE_PAGE_CODE_ROOT no longer derives a publish folder');
});

test('two publishes at once never get the same version, and an old broken build is cleared',async()=>{
 const root=mkdtempSync(join(tmpdir(),'go-folder-'));made.push(root);
 const folder=new GoAppFolder(root,'tnt_1','app_1');
 assert.equal(await folder.reserve(3),3,'the first version is the app version');
 assert.deepEqual((await Promise.all([folder.reserve(3),folder.reserve(3),folder.reserve(3)])).sort(),[4,5,6]);
 assert.deepEqual(await folder.versions(),[],'nothing is a version until it is complete');
 for(const version of [3,4,5,6])utimesSync(folder.building(version),new Date(0),new Date(0));
 assert.equal(await folder.reserve(3),3);
 assert.deepEqual(readdirSync(join(folder.dir,'versions')),['.building-3']);
});

test('an app file or id never leaves its folder',async()=>{
 const root=mkdtempSync(join(tmpdir(),'go-folder-'));made.push(root);
 assert.throws(()=>new GoAppFolder(root,'../x','app_1'));
 const folder=new GoAppFolder(root,'tnt_1','app_1'),version=await folder.reserve();
 for(const path of ['../ui.json','/etc/x','a/../../x',''])
  await assert.rejects(folder.write(version,path,'x'),/Unsafe file path/,path);
});

test('permission guard denied: 403 path, no bundle read, no row written',async()=>{
 for(const deny of ['PageDefinition','App:TILL']){
  const h=harness({deny});
  assert.ok(h.paths.has('POST /api/metadata/apps/:apiName/publish-go'));
  assert.ok(h.paths.has('GET /api/metadata/apps/:apiName/publish-go/report'));
  assert.ok(h.paths.has('GET /api/metadata/apps/:apiName/go-package/latest'));
  const reply=await h.publish();
  assert.equal(reply.error?.message,'Permission denied',deny);
  assert.equal(reply.body,null);
  assert.equal(h.readCalls.length,0,'no SQL bundle read for a denied user');
  assert.deepEqual(readdirSync(h.root),[]);
  assert.equal(h.db.reports.length,0,'denied = no report recorded');
 }
});

test('tenant comes from the session only, never the client body',async()=>{
 const h=harness();
 const reply=await published(h,{tenantId:'tnt_evil',tenant_id:'tnt_evil'});
 assert.equal(reply.error,null);
 assert.equal(reply.status,200);
 assert.deepEqual(h.rbacCalls,[
  ['tnt_1','usr_1','PageDefinition','manage'],
  ['tnt_1','usr_1','App:TILL','manage'],
 ]);
 assert.equal(h.readCalls.length,1);
 assert.deepEqual(h.readCalls[0]!.options,
  {tenantId:'tnt_1',appApi:'TILL',isolation:'repeatable-read'});
 assert.equal(h.released(),4,'the read and each report give their connection back');
 assert.equal(reply.body?.tenantId,'tnt_1');
 assert.deepEqual(readdirSync(join(h.root,'tenants')),['tnt_1']);
});

test('a bundle for another tenant is refused, no row written',async()=>{
 const h=harness({bundle:bundle({tenantId:'tnt_2',tenant:{id:'tnt_2',slug:'other',name:'Other'}})});
 const reply=await h.publish();
 assert.match(reply.error?.message??'',/does not match the signed-in tenant/);
 assert.deepEqual(readdirSync(h.root),[]);
 // The failure is the last report, readable back.
 assert.equal(h.db.reports.length,1);
 assert.equal(h.db.reports[0]?.status,'failed');
 assert.match(String(h.db.reports[0]?.report.error),/does not match/);
 const report=await h.report();
 assert.equal(report.status,200);
 assert.equal(report.body?.status,'failed');
 assert.equal((report.body?.report as Record<string,unknown>).status,'failed');
});

test('blocked bundle: 422 with bundle AND converter blockers in one list, no row',async()=>{
 // Bundle blocker (no pages) must not hide the converter blocker behind
 // it: one click reveals everything, grouped with counts.
 const broken=bundle({pages:{},app:{apiName:'TILL',label:'Till'}});
 const h=harness({bundle:broken});
 const reply=await h.publish();
 assert.equal(reply.error,null);
 assert.equal(reply.status,422);
 assert.equal(reply.body?.status,'blocked');
 const blocked=reply.body?.blocked as string[];
 assert.ok(blocked.some(reason=>/missing pages/.test(reason)),blocked.join('; '));
 assert.ok(blocked.some(reason=>/converter:/.test(reason)),blocked.join('; '));
 assert.equal(reply.body?.blockedCount,blocked.length);
 assert.deepEqual(readdirSync(join(h.folder().dir,'versions')),[],'blocked = no folder');
});

test('nasty tenant data warns+strips, never blocks: missing asset, duplicate id/system roles',async()=>{
 const nasty=bundle({
  pages:{'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',components:[
   {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{}},
   {id:'x',type:'smart_label',label:'First',visible:true,parentId:'root',properties:{}},
   {id:'x',type:'smart_image',label:'Dup',visible:true,parentId:'root',
    properties:{imageSource:'asset:11111111-2222-4333-8444-555555555555'}},
  ]}},
  permissions:{roles:[
   {name:'Manager',objects:{Product:{read:true,fields:{Name:{read:true},Ghost:{read:true}}},
     ObjectDefinition:{read:true,fields:{}}},appAccess:{read:true},customPermissions:['Nope']},
   {name:'Manager',objects:{},appAccess:{read:true},customPermissions:[]},
   {objects:{},customPermissions:[]},
  ],customPermissions:[],assignments:[{userId:'u1',roles:['Manager','GhostRole']}]},
 });
 const h=harness({bundle:nasty});
 const reply=await h.publish();
 assert.equal(reply.error,null,JSON.stringify(reply.body));
 assert.equal(reply.status,200,JSON.stringify(reply.body).slice(0,1500));
 const warnings=reply.body?.warnings as string[];
 for(const pattern of [/duplicate\/missing component id/,
   /image will be missing/,/role permission rules for things outside this app were left out/,/duplicate permission role/,
   /role without a name/,/unknown role GhostRole/])
  assert.ok(warnings.some(w=>pattern.test(w)),pattern+' in '+warnings.join('; '));
});

test('each publish is a new version folder, the last 10 are kept, nothing goes to SQL',async()=>{
 const h=harness();
 let reply=await published(h);
 assert.equal(reply.body?.version,3,'first version is the published app version');
 assert.equal(reply.body?.storage,'folder');
 assert.equal(reply.body?.path,join('tenants','tnt_1','apps','app_1','versions','3'));
 assert.equal((reply.body?.build as {status:string}).status,'queued');
 const counts=reply.body?.counts as Record<string,unknown>;
 assert.equal(counts.pages,1);
 assert.equal(counts.components,2);
 const files=readdirSync(h.folder().versionDir(3)).sort();
 assert.deepEqual(files,['data.json','functions.json','manifest.json','permissions.json','ui.json','web']);
 assert.equal(JSON.parse(readFileSync(join(h.folder().versionDir(3),'ui.json'),'utf8')).kind,'go-publish-ui-package');

 for(let i=0;i<11;i++)reply=await published(h);
 assert.equal(reply.body?.version,14);
 assert.deepEqual(await h.folder().versions(),[5,6,7,8,9,10,11,12,13,14]);
 assert.deepEqual((h.db.reports[0]!.report.build as {pruned:number[]}).pruned,[4]);

 const latest=await h.latest();
 assert.equal(latest.status,200);
 assert.equal(latest.body?.version,14);
 assert.equal(latest.body?.appVersion,3);
 assert.equal((latest.body?.manifest as Record<string,unknown>).version,14);
 assert.equal(latest.body?.createdBy,'usr_1');
 assert.deepEqual(h.rbacCalls.at(-1),['tnt_1','usr_1','App:TILL','read']);
});

test('blocked conversion: 422 summary, no folder left behind',async()=>{
 const badPages={'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',pageType:'Print Template',components:[
  {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{}},
  {id:'x',type:'smart_card_grid',label:'X',visible:true,parentId:'root',properties:{objectApiName:'NoSuchObject',titleField:'Name'}},
 ]}};
 let current:Record<string,unknown>=bundle();
 const h=harness({bundle:()=>current});
 // Blocked as the very first publish: no version at all.
 current=bundle({pages:badPages});
 let reply=await h.publish();
 assert.equal(reply.status,422);
 assert.equal(reply.body?.status,'blocked');
 assert.ok(((reply.body?.blocked as string[])??[]).length>0);
 assert.deepEqual(readdirSync(join(h.folder().dir,'versions')),[]);

 // A good publish, then a blocked one: the good version stays latest.
 current=bundle();
 reply=await published(h);
 assert.deepEqual(await h.folder().versions(),[3]);
 current=bundle({pages:badPages});
 reply=await h.publish();
 assert.equal(reply.status,422);
 assert.deepEqual(readdirSync(join(h.folder().dir,'versions')),['3'],'nothing half made');
 const latest=await h.latest();
 assert.equal(latest.body?.version,3);
});

test('no folder set on the server: told plainly, nothing published',async()=>{
 const h=harness({env:{NODE_ENV:'production'} as NodeJS.ProcessEnv});
 const reply=await h.publish();
 assert.match(String(reply.error?.message),/GO_PUBLISH_ROOT is not set/);
 assert.equal(h.readCalls.length,0);
 assert.equal((await h.latest()).status,404);
});

test('tenant isolation: other tenant sees 404 and keeps its own versions',async()=>{
 let current:Record<string,unknown>=bundle();
 const h=harness({bundle:()=>current});
 await published(h);
 // Nothing published for tnt_2 yet, even though tnt_1 has a package.
 const other=await h.latest({tenant_id:'tnt_2',user_id:'usr_2'});
 assert.equal(other.status,404);
 assert.match(String(other.body?.error),/No GO app/);
 // tnt_2 publishes the same app id: its own version line from 3.
 current=bundle({tenantId:'tnt_2',tenant:{id:'tnt_2',slug:'other',name:'Other'}});
 const reply=await published(h,{},{tenant_id:'tnt_2',user_id:'usr_2'});
 assert.equal(reply.body?.version,3);
 assert.deepEqual(await h.folder('tnt_1').versions(),[3]);
 assert.deepEqual(await h.folder('tnt_2').versions(),[3]);
 assert.equal((await h.latest()).body?.tenantId,'tnt_1');
 assert.equal((await h.latest({tenant_id:'tnt_2',user_id:'usr_2'})).body?.tenantId,'tnt_2');
});

test('latest with nothing published is 404; read guard still applies',async()=>{
 const h=harness();
 const reply=await h.latest();
 assert.equal(reply.status,404);
 assert.deepEqual(h.rbacCalls,[['tnt_1','usr_1','App:TILL','read']]);
 const denied=harness({deny:'App:TILL'});
 const blocked=await denied.latest();
 assert.equal(blocked.error?.message,'Permission denied');
 assert.equal(blocked.body,null);
});

test('explicit version converts that recorded version, not only the live one',async()=>{
 const h=harness();
 const reply=await h.publish({version:4});
 assert.equal(reply.status,200);
 assert.deepEqual(h.readCalls[0]!.options,
  {tenantId:'tnt_1',appApi:'TILL',version:4,isolation:'repeatable-read'});
});

test('pictures are files of the version, listed in the manifest and in latest',async()=>{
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
 const reply=await published(h);
 assert.equal((reply.body?.counts as Record<string,unknown>).assets,1);
 const asset={path:'assets/'+assetId+'.png'},dir=h.folder().versionDir(3);
 assert.deepEqual([...readFileSync(join(dir,asset.path))],[1,2,3,4]);
 const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
 assert.deepEqual(manifest.assets.map((item:{path:string})=>item.path),[asset.path]);
 const ui=readFileSync(join(dir,'ui.json'),'utf8');
 assert.ok(ui.includes(asset.path));
 assert.ok(!ui.includes('asset:'+assetId));
 const latest=await h.latest();
 assert.deepEqual(latest.body?.assets,[{
  id:assetId,path:asset.path,name:'logo.png',contentType:'image/png',
  checksum:'abc',byteSize:4,
 }]);
});

test('a folder that cannot be written is told, nothing published',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'publish-go-fail-'));made.push(dir);
 const file=join(dir,'not-a-folder');
 writeFileSync(file,'x');
 const h=harness({exportRoot:join(file,'go')});
 const reply=await h.publish();
 assert.match(String(reply.error?.message),/folder cannot be written/);
});

test('last report: 404 when none, same guards as POST, blocked then success overwrites',async()=>{
 const badPages={'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',pageType:'Print Template',components:[
  {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{}},
  {id:'x',type:'smart_card_grid',label:'X',visible:true,parentId:'root',properties:{objectApiName:'NoSuchObject',titleField:'Name'}},
 ]}};
 let current:Record<string,unknown>=bundle({pages:badPages});
 const h=harness({bundle:()=>current});

 // Nothing attempted yet: 404, after the POST guards (manage + manage).
 let report=await h.report();
 assert.equal(report.status,404);
 assert.match(String(report.body?.error),/No PublishGO report/);
 assert.deepEqual(h.rbacCalls,[
  ['tnt_1','usr_1','PageDefinition','manage'],
  ['tnt_1','usr_1','App:TILL','manage'],
 ]);
 for(const deny of ['PageDefinition','App:TILL']){
  const denied=harness({deny});
  const blocked=await denied.report();
  assert.equal(blocked.error?.message,'Permission denied',deny);
  assert.equal(blocked.body,null);
 }

 // Blocked attempt is stored as the last report, full list included.
 const blockedReply=await h.publish({version:3});
 assert.equal(blockedReply.status,422);
 assert.equal(h.db.reports.length,1);
 const blockedRow=h.db.reports[0]!;
 assert.equal(blockedRow.tenant_id,'tnt_1');
 assert.equal(blockedRow.app_api,'TILL');
 assert.equal(blockedRow.app_id,'app_1');
 assert.equal(blockedRow.status,'blocked');
 assert.equal(blockedRow.version,null);
 assert.equal(blockedRow.app_version,3);
 assert.equal(blockedRow.reported_by,'usr_1');
 assert.deepEqual(blockedRow.report.blocked,blockedReply.body?.blocked);
 report=await h.report();
 assert.equal(report.status,200);
 assert.equal(report.body?.status,'blocked');
 assert.equal(report.body?.appApi,'TILL');
 assert.equal(report.body?.appId,'app_1');
 assert.equal(report.body?.appVersion,3);
 assert.deepEqual((report.body?.report as Record<string,unknown>).blocked,
  blockedReply.body?.blocked);
 assert.equal(report.body?.reportedBy,'usr_1');
 assert.ok(report.body?.reportedAt);
 // Another tenant has no report for this app.
 assert.equal((await h.report({tenant_id:'tnt_2',user_id:'usr_2'})).status,404);

 // A later success overwrites the same single row.
 current=bundle();
 const done=await published(h,{version:3});
 assert.equal(h.db.reports.length,1,'one last-report row per tenant + app');
 const publishedRow=h.db.reports[0]!;
 assert.equal(publishedRow.status,'published');
 assert.equal(publishedRow.version,3);
 assert.equal(publishedRow.app_version,3);
 assert.deepEqual(publishedRow.report.warnings,done.body?.warnings);
 report=await h.report();
 assert.equal(report.body?.status,'published');
 assert.equal(report.body?.version,3);
 assert.equal((report.body?.report as Record<string,unknown>).status,'published');
});

test('report-write failure never fails the publish (success or blocked)',async()=>{
 const originalError=console.error;
 const logged:unknown[][]=[];
 console.error=(...args:unknown[])=>{logged.push(args);};
 try{
  const h=harness({failReportWrite:true});
  const reply=await h.publish();
  assert.equal(reply.error,null);
  assert.equal(reply.status,200,'publish stands without its report row');
  assert.equal(reply.body?.status,'published');
  await until(()=>existsSync(join(h.folder().dir,'current.json')));
  assert.equal(h.db.reports.length,0);

  const broken=harness({failReportWrite:true,
   bundle:bundle({pages:{},app:{apiName:'TILL',label:'Till'}})});
  const blocked=await broken.publish();
  assert.equal(blocked.error,null);
  assert.equal(blocked.status,422,'blocked reply is not masked either');
  assert.equal(blocked.body?.status,'blocked');
  assert.equal(broken.db.reports.length,0);
 }finally{console.error=originalError;}
 assert.ok(logged.length>=2,'the report-write failures are logged');
});

test('a failed build keeps the version that is live and leaves no folder',async()=>{
 let fails=false;
 const h=harness({buildApp:async(folder,version)=>{
  await folder.write(version,'web/index.html','half');
  if(fails)throw new Error('Home page till is not in the build');
  return {issues:['ERROR: a button'],files:1};
 }});
 await published(h);
 const good=h.db.reports[0]!.report;
 assert.equal((good.build as {status:string}).status,'built');
 assert.ok((good.warnings as string[]).includes('ERROR: a button'),'what the TS app could not do is in the report');
 fails=true;
 await published(h);
 const build=h.db.reports[0]!.report.build as {status:string;error:string};
 assert.equal(build.status,'build-failed');
 assert.match(build.error,/Home page till/);
 assert.equal((await h.folder().current())?.version,3);
 assert.deepEqual(readdirSync(join(h.folder().dir,'versions')),['3']);
});
