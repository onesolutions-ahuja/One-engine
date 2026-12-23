import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 allocatePublishVersion,goPublishRoot,registerPublishGoRoutes,
 type PublishGoConverter, type PublishGoDeps,
} from '../src/system-support/publish-go-routes.js';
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

type PackageRow={
 tenant_id:string;app_id:string;app_api:string;version:number;
 app_version:number|null;manifest:Record<string,unknown>;
 ui:Record<string,unknown>;data:Record<string,unknown>;
 functions:Record<string,unknown>;permissions:Record<string,unknown>;
 report:Record<string,unknown>;created_by:string;created_at:Date;
};
type AssetRow={
 tenant_id:string;app_id:string;version:number;asset_id:string;path:string;
 name:string|null;content_type:string|null;checksum:string|null;
 byte_size:number;content:Buffer;
};
type ReportRow={
 tenant_id:string;app_api:string;app_id:string|null;
 status:'blocked'|'failed'|'published';
 version:number|null;app_version:number|null;
 report:Record<string,unknown>;reported_by:string;reported_at:Date;
};

/** In-memory md_go_published_packages + md_go_package_assets +
 *  md_go_publish_reports, implementing exactly the queries
 *  publish-go-routes.ts runs (incl. BEGIN/COMMIT/ROLLBACK, the primary
 *  keys, the keep-last-N delete, asset cascade and report upsert). */
type FileRow={tenant_id:string;app_id:string;version:number;path:string;content:string};
class FakeGoDb{
 packages:PackageRow[]=[];
 assets:AssetRow[]=[];
 files:FileRow[]=[];
 reports:ReportRow[]=[];
 failReportWrite=false;
 private snapshot:{packages:PackageRow[];assets:AssetRow[];files:FileRow[]}|null=null;
 client(){
  return {
   release:()=>undefined,
   query:async(sql:string,params:unknown[]=[]):Promise<{rows:Array<Record<string,unknown>>}>=>{
    const text=sql.replace(/\s+/g,' ').trim();
    if(text==='BEGIN'){
     this.snapshot=structuredClone({packages:this.packages,assets:this.assets,files:this.files});
     return {rows:[]};
    }
    if(text==='COMMIT'){this.snapshot=null;return {rows:[]};}
    if(text==='ROLLBACK'){
     if(this.snapshot){this.packages=this.snapshot.packages;this.assets=this.snapshot.assets;this.files=this.snapshot.files;}
     this.snapshot=null;return {rows:[]};
    }
    if(text.startsWith('SELECT COALESCE(MAX(version),0)')){
     const [tenantId,appId]=params as string[];
     const versions=this.packages
      .filter(row=>row.tenant_id===tenantId&&row.app_id===appId)
      .map(row=>row.version);
     return {rows:[{max_version:versions.length?Math.max(...versions):0}]};
    }
    if(text.startsWith('INSERT INTO md_go_published_packages')){
     const [tenant_id,app_id,app_api,version,app_version,manifest,ui,data,
      functions,permissions,report,created_by]=params as
      [string,string,string,number,number|null,string,string,string,string,string,string,string];
     if(this.packages.some(row=>row.tenant_id===tenant_id
      &&row.app_id===app_id&&row.version===version)){
      const error=new Error('duplicate key value violates unique constraint') as
       Error&{code:string};
      error.code='23505';throw error;
     }
     this.packages.push({tenant_id,app_id,app_api,version,app_version,
      manifest:JSON.parse(manifest),ui:JSON.parse(ui),data:JSON.parse(data),
      functions:JSON.parse(functions),permissions:JSON.parse(permissions),
      report:JSON.parse(report),created_by,created_at:new Date()});
     return {rows:[]};
    }
    if(text.startsWith('INSERT INTO md_go_package_assets')){
     const [tenant_id,app_id,version,asset_id,path,name,content_type,
      checksum,byte_size,content]=params as
      [string,string,number,string,string,string|null,string|null,string|null,number,Buffer];
     this.assets.push({tenant_id,app_id,version,asset_id,path,name,
      content_type,checksum,byte_size,content});
     return {rows:[]};
    }
    if(text.startsWith('INSERT INTO md_go_published_files')){
     const [tenant_id,app_id,version,path,content]=params as
      [string,string,number,string,string];
     this.files.push({tenant_id,app_id,version,path,content});
     return {rows:[]};
    }
    if(text.startsWith('DELETE FROM md_go_published_packages')){
     const [tenantId,appId,keep]=params as [string,string,number];
     const kept=new Set(this.packages
      .filter(row=>row.tenant_id===tenantId&&row.app_id===appId)
      .map(row=>row.version).sort((a,b)=>b-a).slice(0,keep));
     const removed=this.packages.filter(row=>row.tenant_id===tenantId
      &&row.app_id===appId&&!kept.has(row.version));
     this.packages=this.packages.filter(row=>!removed.includes(row));
     // Foreign key ON DELETE CASCADE.
     this.assets=this.assets.filter(asset=>!removed.some(row=>
      row.tenant_id===asset.tenant_id&&row.app_id===asset.app_id
      &&row.version===asset.version));
     this.files=this.files.filter(file=>!removed.some(row=>
      row.tenant_id===file.tenant_id&&row.app_id===file.app_id
      &&row.version===file.version));
     return {rows:removed.map(row=>({version:row.version}))};
    }
    if(text.startsWith('SELECT app_id,app_api,version')){
     const [tenantId,appApi]=params as string[];
     const row=this.packages
      .filter(item=>item.tenant_id===tenantId&&item.app_api===appApi)
      .sort((a,b)=>b.version-a.version)[0];
     return {rows:row?[{app_id:row.app_id,app_api:row.app_api,
      version:row.version,app_version:row.app_version,manifest:row.manifest,
      created_by:row.created_by,created_at:row.created_at}]:[]};
    }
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
 codegen?:PublishGoDeps['codegen'];
}={}){
 const db=new FakeGoDb();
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
  ...(options.exportRoot?{publishRoot:options.exportRoot}:{}),
  env:options.env??({} as NodeJS.ProcessEnv),
  converter,
  ...(options.codegen?{codegen:options.codegen}:{}),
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
 return {db,rbacCalls,readCalls,paths,
  publish:(body?:Record<string,unknown>,actor?:{tenant_id:string;user_id:string}) =>
   call('POST','/api/metadata/apps/:apiName/publish-go',body,actor),
  report:(actor?:{tenant_id:string;user_id:string}) =>
   call('GET','/api/metadata/apps/:apiName/publish-go/report',{},actor),
  latest:(actor?:{tenant_id:string;user_id:string}) =>
   call('GET','/api/metadata/apps/:apiName/go-package/latest',{},actor),
  released:()=>released};
}
const versionsOf=(h:ReturnType<typeof harness>,tenantId='tnt_1')=>
 h.db.packages.filter(row=>row.tenant_id===tenantId)
  .map(row=>row.version).sort((a,b)=>a-b);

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

test('version allocation never rewrites a stored version',()=>{
 assert.equal(allocatePublishVersion(0,3),3,'first version is the app version');
 assert.equal(allocatePublishVersion(3,3),4,'re-publish takes the next version');
 assert.equal(allocatePublishVersion(10,3),11);
 assert.equal(allocatePublishVersion(0,undefined),1);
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
  assert.equal(h.db.packages.length,0);
  assert.equal(h.db.reports.length,0,'denied = no report recorded');
 }
});

test('tenant comes from the session only, never the client body',async()=>{
 const h=harness();
 const reply=await h.publish({tenantId:'tnt_evil',tenant_id:'tnt_evil'});
 assert.equal(reply.error,null);
 assert.equal(reply.status,200);
 assert.deepEqual(h.rbacCalls,[
  ['tnt_1','usr_1','PageDefinition','manage'],
  ['tnt_1','usr_1','App:TILL','manage'],
 ]);
 assert.equal(h.readCalls.length,1);
 assert.deepEqual(h.readCalls[0]!.options,
  {tenantId:'tnt_1',appApi:'TILL',isolation:'repeatable-read'});
 assert.equal(h.released(),2,'publish + report pool clients released');
 assert.equal(reply.body?.tenantId,'tnt_1');
 assert.equal(h.db.packages[0]?.tenant_id,'tnt_1');
 assert.equal(h.db.packages.some(row=>row.tenant_id==='tnt_evil'),false);
});

test('a bundle for another tenant is refused, no row written',async()=>{
 const h=harness({bundle:bundle({tenantId:'tnt_2',tenant:{id:'tnt_2',slug:'other',name:'Other'}})});
 const reply=await h.publish();
 assert.match(reply.error?.message??'',/does not match the signed-in tenant/);
 assert.equal(h.db.packages.length,0);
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
 assert.equal(h.db.packages.length,0,'blocked = no row');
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
 assert.equal(h.db.packages.length,1);
});

test('success stores the package in SQL; each publish is a new version, last 10 kept',async()=>{
 const h=harness();
 let reply=await h.publish();
 assert.equal(reply.status,200);
 assert.equal(reply.body?.status,'published');
 assert.equal(reply.body?.version,3,'first version is the published app version');
 assert.equal(reply.body?.appVersion,3);
 assert.equal(reply.body?.storage,'sql');
 assert.equal(reply.body?.path,null,'no folder export without GO_PUBLISH_ROOT');
 const counts=reply.body?.counts as Record<string,unknown>;
 assert.equal(counts.pages,1);
 assert.equal(counts.components,2);
 assert.equal(h.db.packages.length,1);
 const row=h.db.packages[0]!;
 assert.equal(row.app_id,'app_1');
 assert.equal(row.app_api,'TILL');
 assert.equal(row.app_version,3);
 assert.equal(row.created_by,'usr_1');
 assert.equal(row.manifest.version,3);
 assert.equal((row.ui as {kind:string}).kind,'go-publish-ui-package');
 assert.ok(row.data&&row.functions&&row.permissions&&row.report);

 // Re-publishing the same app version 11 more times: new version each
 // time (4..14), and only the last 10 rows survive.
 for(let i=0;i<11;i++)reply=await h.publish();
 assert.equal(reply.status,200);
 assert.equal(reply.body?.version,14);
 assert.deepEqual(versionsOf(h),[5,6,7,8,9,10,11,12,13,14]);
 assert.deepEqual(reply.body?.pruned,[4]);

 const latest=await h.latest();
 assert.equal(latest.status,200);
 assert.equal(latest.body?.version,14);
 assert.equal(latest.body?.appVersion,3);
 assert.equal((latest.body?.manifest as Record<string,unknown>).version,14);
 assert.deepEqual(latest.body?.assets,[]);
 assert.equal(latest.body?.ui,undefined,'latest returns manifest, not full packages');
 assert.deepEqual(h.rbacCalls.at(-1),['tnt_1','usr_1','App:TILL','read']);
});

test('blocked conversion: 422 summary, no row left behind',async()=>{
 const badPages={'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',pageType:'Print Template',components:[
  {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{}},
  {id:'x',type:'smart_card_grid',label:'X',visible:true,parentId:'root',properties:{objectApiName:'NoSuchObject',titleField:'Name'}},
 ]}};
 let current:Record<string,unknown>=bundle();
 const h=harness({bundle:()=>current});
 // Blocked as the very first publish: no row at all.
 current=bundle({pages:badPages});
 let reply=await h.publish();
 assert.equal(reply.status,422);
 assert.equal(reply.body?.status,'blocked');
 assert.ok(((reply.body?.blocked as string[])??[]).length>0);
 assert.equal(h.db.packages.length,0,'blocked = no row');

 // A good publish, then a blocked one: the good version stays latest.
 current=bundle();
 reply=await h.publish();
 assert.equal(reply.status,200);
 assert.deepEqual(versionsOf(h),[3]);
 current=bundle({pages:badPages});
 reply=await h.publish();
 assert.equal(reply.status,422);
 assert.deepEqual(versionsOf(h),[3],'no partial version row');
 const latest=await h.latest();
 assert.equal(latest.body?.version,3);
});

test('production with no env at all publishes to SQL (no root blocker)',async()=>{
 const h=harness({env:{NODE_ENV:'production'} as NodeJS.ProcessEnv});
 const reply=await h.publish({version:4});
 assert.equal(reply.error,null);
 assert.equal(reply.status,200);
 assert.equal(reply.body?.status,'published');
 assert.equal(h.db.packages.length,1);
 // UNE_PAGE_CODE_ROOT alone (old zero-setup) writes no folder either.
 const codeRoot=join(tmpdir(),'publish-go-sql-only','page-code');
 const derived=harness({env:{
  NODE_ENV:'production',UNE_PAGE_CODE_ROOT:codeRoot,
 } as NodeJS.ProcessEnv});
 const second=await derived.publish();
 assert.equal(second.status,200);
 assert.equal(second.body?.path,null);
 assert.equal(existsSync(join(tmpdir(),'publish-go-sql-only')),false,
  'nothing written to any folder');
});

test('tenant isolation: other tenant sees 404 and keeps its own versions',async()=>{
 let current:Record<string,unknown>=bundle();
 const h=harness({bundle:()=>current});
 assert.equal((await h.publish()).status,200);
 // Nothing published for tnt_2 yet, even though tnt_1 has a package.
 const other=await h.latest({tenant_id:'tnt_2',user_id:'usr_2'});
 assert.equal(other.status,404);
 assert.match(String(other.body?.error),/No Go package/);
 // tnt_2 publishes the same app id: its own version line from 3.
 current=bundle({tenantId:'tnt_2',tenant:{id:'tnt_2',slug:'other',name:'Other'}});
 const reply=await h.publish({},{tenant_id:'tnt_2',user_id:'usr_2'});
 assert.equal(reply.status,200);
 assert.equal(reply.body?.version,3);
 assert.deepEqual(versionsOf(h,'tnt_1'),[3]);
 assert.deepEqual(versionsOf(h,'tnt_2'),[3]);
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

test('assets stored as rows, listed in the manifest and in latest',async()=>{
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
 const reply=await h.publish();
 assert.equal(reply.status,200,JSON.stringify(reply.body));
 assert.equal((reply.body?.counts as Record<string,unknown>).assets,1);
 assert.equal(h.db.assets.length,1);
 const asset=h.db.assets[0]!;
 assert.equal(asset.asset_id,assetId);
 assert.equal(asset.path,'assets/'+assetId+'.png');
 assert.equal(asset.name,'logo.png');
 assert.equal(asset.content_type,'image/png');
 assert.equal(asset.checksum,'abc');
 assert.equal(asset.byte_size,4);
 assert.deepEqual([...asset.content],[1,2,3,4]);
 const row=h.db.packages[0]!;
 const manifestAssets=row.manifest.assets as Array<{path:string}>;
 assert.deepEqual(manifestAssets.map(a=>a.path),[asset.path]);
 assert.ok((row.manifest.packages as string[]).includes(asset.path));
 const ui=JSON.stringify(row.ui);
 assert.ok(ui.includes(asset.path));
 assert.ok(!ui.includes('asset:'+assetId));
 const latest=await h.latest();
 assert.deepEqual(latest.body?.assets,[{
  id:assetId,path:asset.path,name:'logo.png',contentType:'image/png',
  checksum:'abc',byteSize:4,
 }]);
});

test('GO_PUBLISH_ROOT set: package also exported to that folder',async()=>{
 const root=mkdtempSync(join(tmpdir(),'publish-go-export-'));
 try{
  const h=harness({env:{NODE_ENV:'production',GO_PUBLISH_ROOT:root} as NodeJS.ProcessEnv,
   codegen:{generate:()=>new Map([['main.go','package main']]),
    buildGenerated:async()=>({steps:[{name:'go build',ok:true,ms:1}],totalMs:1})}});
  const reply=await h.publish();
  assert.equal(reply.status,200,JSON.stringify(reply.body));
  assert.equal(h.db.packages.length,1,'SQL row is the publish');
  assert.equal(reply.body?.path,join('tenants','tnt_1','apps','app_1','versions','3'));
  assert.equal(reply.body?.exportedPath,reply.body?.path);
  for(const file of ['ui.json','permissions.json','functions.json','data.json','manifest.json','main.go'])
   assert.equal(existsSync(join(root,String(reply.body?.path),file)),true,file);
  assert.equal(h.db.files.length,1,'generated files stored in SQL');
  // Build runs async; current.json flips only after build success.
  await until(()=>existsSync(join(root,'tenants','tnt_1','apps','app_1','current.json')));
  const pointer=JSON.parse(readFileSync(
   join(root,'tenants','tnt_1','apps','app_1','current.json'),'utf8'));
  assert.equal(pointer.version,3);
  // The report is written just after the pointer flips.
  await until(()=>JSON.stringify(h.db.reports).includes('"built"'));
  const report=await h.report();
  assert.equal(((report.body?.report as Record<string,unknown>).build as
   Record<string,unknown>).status,'built');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('folder export failure is a warning, the SQL publish still stands',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'publish-go-export-fail-'));
 try{
  const file=join(dir,'not-a-folder');
  writeFileSync(file,'x');
  const h=harness({exportRoot:join(file,'go')});
  const reply=await h.publish();
  assert.equal(reply.status,200,JSON.stringify(reply.body));
  assert.equal(reply.body?.status,'published');
  assert.equal(reply.body?.path,null);
  assert.equal(h.db.packages.length,1);
  const warnings=reply.body?.warnings as string[];
  assert.ok(warnings.some(warning=>/folder write/.test(warning)),warnings.join('; '));
 }finally{rmSync(dir,{recursive:true,force:true});}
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
 const published=await h.publish({version:3});
 assert.equal(published.status,200);
 assert.equal(h.db.reports.length,1,'one last-report row per tenant + app');
 const publishedRow=h.db.reports[0]!;
 assert.equal(publishedRow.status,'published');
 assert.equal(publishedRow.version,3);
 assert.equal(publishedRow.app_version,3);
 assert.deepEqual(publishedRow.report.warnings,published.body?.warnings);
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
  assert.equal(h.db.packages.length,1);
  assert.equal(h.db.reports.length,0);

  const broken=harness({failReportWrite:true,
   bundle:bundle({pages:{},app:{apiName:'TILL',label:'Till'}})});
  const blocked=await broken.publish();
  assert.equal(blocked.error,null);
  assert.equal(blocked.status,422,'blocked reply is not masked either');
  assert.equal(blocked.body?.status,'blocked');
  assert.equal(broken.db.reports.length,0);
 }finally{console.error=originalError;}
 assert.equal(logged.length,2,'both report-write failures logged');
});

test('generated Go code that cannot be written never stops the publish',async()=>{
 const {CodegenError,generate}=await import('../src/go-codegen/index.mjs');
 const h=harness({codegen:{
  generate:(pkg:Record<string,unknown>,options:{go?:boolean}={})=>{
   if(options.go!==false)throw new CodegenError('unsupported step FOO');
   return generate(pkg,options);
  },
  buildGenerated:async()=>({steps:[],totalMs:0})}});
 const reply=await h.publish();
 assert.equal(reply.status,200,JSON.stringify(reply.body));
 assert.ok((reply.body?.warnings as string[]).some(line=>/^ERROR: unsupported step FOO/.test(line)));
 assert.equal(h.db.packages.length,1);
});

test('codegen failure blocks publish, nothing stored',async()=>{
 const {CodegenError}=await import('../src/go-codegen/index.mjs');
 const h=harness({codegen:{
  generate:()=>{throw new CodegenError('unsupported step FOO');},
  buildGenerated:async()=>({steps:[],totalMs:0})}});
 const reply=await h.publish();
 assert.equal(reply.status,422,JSON.stringify(reply.body));
 const blocked=reply.body?.blocked as string[];
 assert.ok(blocked.some(reason=>/codegen-blocked: unsupported step FOO/.test(reason)),
  blocked.join('; '));
 assert.equal(h.db.packages.length,0,'codegen-blocked = no row');
 assert.equal(h.db.files.length,0);
});

test('build failure keeps previous current pointer, status in report',async()=>{
 const root=mkdtempSync(join(tmpdir(),'publish-go-build-fail-'));
 try{
  const appDir=join(root,'tenants','tnt_1','apps','app_1');
  const h=harness({exportRoot:root,codegen:{
   generate:()=>new Map([['main.go','package main']]),
   buildGenerated:async()=>{throw Object.assign(
    new Error('go build failed: boom'),{steps:[{name:'go build',ok:false,ms:1}]});}}});
  const reply=await h.publish();
  assert.equal(reply.status,200,JSON.stringify(reply.body));
  assert.equal((reply.body?.build as Record<string,unknown>).status,'queued');
  for(let i=0;i<100;i++){
   const report=await h.report();
   const build=(report.body?.report as Record<string,unknown>)?.build as
    Record<string,unknown>|undefined;
   if(build?.status==='build-failed')break;
   await new Promise(done=>setImmediate(done));
  }
  const report=await h.report();
  const build=(report.body?.report as Record<string,unknown>).build as
   Record<string,unknown>;
  assert.equal(build.status,'build-failed');
  assert.equal(existsSync(join(appDir,'current.json')),false,
   'previous version stays live: pointer not flipped');
 }finally{rmSync(root,{recursive:true,force:true});}
});
