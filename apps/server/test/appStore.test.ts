/** AppExchange on a real database: publish an App Studio app, install it elsewhere, hide it,
 * update it, keep an edited copy safe, and delete it from the store. */
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import test from 'node:test';
import {pageTargets} from '../src/system-support/store-app-pages.js';
import {packageDigest} from '../src/system-support/metadata-package-service.js';

test('popups and print templates are read from page formulas',()=>{
 assert.deepEqual(pageTargets(JSON.stringify({a:'=ACTIONS(SCREEN("pay", popup), PRINT(receipt, 1))',b:'CREATEPDF( "bill")',c:'BLUEPRINT(no)'})),
  {screens:['pay'],templates:['receipt','bill']});
});
test('a package digest does not depend on key order',()=>{
 assert.equal(packageDigest({b:1,a:[{d:1,c:2}]}),packageDigest({a:[{c:2,d:1}],b:1}));
 assert.notEqual(packageDigest({a:[1,2]}),packageDigest({a:[2,1]}));
});

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('an app goes through the store and back (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {TenantProvisioning}=await import('../src/system-files/tenant-provisioning.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const schema='app_store_'+Date.now(),password='Local-test-Pw-12345';
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 let server:import('node:http').Server|undefined;
 // Installing an app publishes it as the company's GO app.
 const goRoot=mkdtempSync(join(tmpdir(),'app-store-go-')),goUi=join(goRoot,'ui');
 mkdirSync(goUi);writeFileSync(join(goUi,'index.html'),'<title>x</title><div data-go-app=""></div>');
 const before={GO_PUBLISH_ROOT:process.env.GO_PUBLISH_ROOT,GO_UI_DIR:process.env.GO_UI_DIR};
 process.env.GO_PUBLISH_ROOT=join(goRoot,'apps');process.env.GO_UI_DIR=goUi;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  for(const slug of ['maker','shopa','shopb'])await new TenantProvisioning(db).provision({slug,name:slug,
   domain:slug+'.example.org',developerEmail:'admin@'+slug+'.example.org',developerPassword:password});
  server=createSystemServer(db).listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');
  const base='http://127.0.0.1:'+address.port+'/api';
  type Body=Record<string,any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const call=async(token:string,method:string,path:string,body?:unknown)=>{
   const response=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
   const text=await response.text();
   return {status:response.status,body:(text?JSON.parse(text):null) as Body};
  };
  const ok=async(...input:Parameters<typeof call>)=>{const r=await call(...input);assert.ok(r.status<300,input[1]+' '+input[2]+' '+r.status+' '+JSON.stringify(r.body).slice(0,600));return r.body;};
  const login=async(slug:string)=>(await ok('','POST','/auth/login',{tenantSlug:slug,email:'admin@'+slug+'.example.org',password})).access_token as string;
  const maker=await login('maker'),shopA=await login('shopa'),shopB=await login('shopb');
  const store=async(token:string)=>((await ok(token,'GET','/connector-apps/catalog')).records as Body[]).find(row=>row.AppKey__c==='shoptill');
  const button=(formula:string,name='Go')=>[{id:name,type:'Custom:smart_button',label:'Go',region:'main',visible:true,position:{x:10,y:10,width:120,height:40},
   properties:{libraryComponentId:'smart_button',navigatorName:name,label:name,actionFlows:{click:{actionType:'Formula',formula}}}}];
  const page=(apiName:string,pageType:string,components:unknown[]=[],app=false)=>({apiName,label:apiName,targetObject:'',pageType,recordMode:'View',
   layoutMode:'free-canvas',template:'main-sidebar',canvasWidth:1920,canvasHeight:1080,canvasFillColor:'#ffffff',status:'Active',devices:['Desktop'],components,
   activationAssignments:app?[{id:'a',scope:'App Default',appId:'shoptill',profileId:null,recordTypeId:null,formFactors:['Desktop']}]:[]});
  const design=async(token:string,name:string,components:unknown[],variant='Desktop')=>{
   const {page:draft}=await ok(token,'GET','/metadata/pages/'+name+'/layouts/'+variant+'/editor') as {page:Body};
   await ok(token,'PUT','/metadata/pages/'+name+'/layouts/'+variant+'/draft',{...draft,components});
  };
  const release=async(token:string,pages:string[])=>{
   const {version}=await ok(token,'POST','/metadata/apps/shoptill/versions',{pages,menu:['till_home'],home:'till_home'});
   await ok(token,'POST','/metadata/apps/shoptill/versions/'+version+'/publish',{});
   return version as number;
  };
  const live=async(token:string)=>((await ok(token,'GET','/metadata/apps/shoptill/versions')).versions as Body[]).find(row=>row.published);

  await ok(maker,'PUT','/metadata/pages/till_home',page('till_home','App Page'));
  await ok(maker,'POST','/metadata/apps',{apiName:'shoptill',label:'Shop Till',description:'Till',brandColor:'#0b57d0',navigationItems:[],
   navigationPageApiNames:['till_home'],navigationOrder:[{type:'App Page',apiName:'till_home'}],utilityItems:[],homePageApiName:'till_home'});
  // An app made before internal keys existed holds its plain name in the catalogue.
  await db.query("UPDATE md_apps SET api_name='shoptill' WHERE tenant_owner_id IS NOT NULL");
  await ok(maker,'PUT','/metadata/pages/till_reports',page('till_reports','App Page',[],true));
  await ok(maker,'PUT','/metadata/pages/till_pay',page('till_pay','In-Screen Page',[],true));
  await ok(maker,'PUT','/metadata/pages/till_receipt',page('till_receipt','Print Template'));
  await design(maker,'till_home',button('=SCREEN(till_pay, popup)'));
  await design(maker,'till_reports',[]);
  // Built for the Custom layout only: its Desktop design stays empty.
  await design(maker,'till_reports',button('=SCREEN(till_home)','Back'),'Custom');
  await design(maker,'till_pay',button('=PRINT(till_receipt, "00000000-0000-4000-8000-000000000001")'));

  assert.equal((await call(maker,'POST','/platform/apps/shoptill/publish',{})).status,400,'not published in App Studio yet');
  // Save keeps a page with an error and says so; publishing the app names it, on a printed page too.
  const {page:receipt}=await ok(maker,'GET','/metadata/pages/till_receipt/layouts/Desktop/editor');
  const wrong=await ok(maker,'PUT','/metadata/pages/till_receipt/layouts/Desktop/draft',{...receipt,components:button('=SCREEN(till_home)','Session')});
  assert.match(wrong.warnings.join(),/Session is a reserved formula name/);
  const {version:first}=await ok(maker,'POST','/metadata/apps/shoptill/versions',{pages:['till_home','till_reports','till_pay'],menu:['till_home'],home:'till_home'});
  const refused=await call(maker,'POST','/metadata/apps/shoptill/versions/'+first+'/publish',{});
  assert.equal(refused.status,400);assert.match(refused.body.error,/till_receipt: Session is a reserved formula name/);
  assert.deepEqual((await ok(maker,'PUT','/metadata/pages/till_receipt/layouts/Desktop/draft',{...wrong.page,components:button('=SCREEN(till_home)','Total')})).warnings,[]);
  await release(maker,['till_home','till_reports','till_pay']);
  assert.equal(await store(shopA),undefined,'App Studio publish stays in the tenant');
  assert.equal((await call(shopA,'POST','/platform/apps/shoptill/publish',{})).status,403);

  // A page whose device layout is at version 1 while its Desktop version 1 is gone.
  const old=(await db.query<{tenant_id:string;id:string}>("SELECT tenant_id,id FROM md_page_definitions p WHERE api_name='till_pay' AND tenant_id=(SELECT id FROM md_tenants WHERE slug='maker')")).rows[0];
  await db.query("DELETE FROM md_page_layout_heads WHERE tenant_id=$1 AND page_id=$2 AND variant='Tablet'",[old.tenant_id,old.id]);
  await db.query("DELETE FROM md_page_layout_versions WHERE tenant_id=$1 AND page_id=$2 AND variant='Tablet'",[old.tenant_id,old.id]);
  await db.query(`INSERT INTO md_page_layout_versions SELECT (jsonb_populate_record(v,'{"variant":"Tablet","version":1,"inherits_desktop":false}')).*
   FROM md_page_layout_versions v WHERE tenant_id=$1 AND page_id=$2 AND variant='Desktop' ORDER BY version DESC LIMIT 1`,[old.tenant_id,old.id]);
  await db.query("INSERT INTO md_page_layout_heads(tenant_id,page_id,variant,draft_version,published_version) VALUES($1,$2,'Tablet',1,1)",[old.tenant_id,old.id]);
  assert.equal((await db.query("DELETE FROM md_page_layout_versions WHERE tenant_id=$1 AND page_id=$2 AND variant='Desktop' AND version=1",[old.tenant_id,old.id])).rowCount,1);
  // Its own Object, with a layout given to a profile only the maker has.
  await ok(maker,'POST','/metadata/objects',{apiName:'TillItem',label:'Till item',pluralLabel:'Till items',fields:[{apiName:'Price',label:'Price',dataType:'Number(16,2)'},{apiName:'Note',label:'Note',dataType:'Text'},{apiName:'Code',label:'Code',dataType:'Text(80)'}]});
  await db.query("INSERT INTO md_profiles(tenant_id,api_name,label) VALUES($1,'MakerOnly','Maker only')",[old.tenant_id]);
  const assigned=await db.query(`INSERT INTO md_object_page_layout_assignments(tenant_id,object_api,profile_id,record_type_id,layout_id)
   SELECT t.tenant_id,t.object_api,p.id,t.record_type_id,(SELECT l.layout_id FROM md_object_page_layouts l WHERE l.tenant_id=$1 AND l.object_api='TillItem' LIMIT 1)
   FROM md_object_record_types t JOIN md_profiles p ON p.tenant_id=t.tenant_id AND p.api_name='MakerOnly' WHERE t.tenant_id=$1 AND t.object_api='TillItem' LIMIT 1`,[old.tenant_id]);
  assert.equal(assigned.rowCount,1);
  // The app brings a permission set, and a flow that calls the maker's own API connection.
  const rbac=await ok(maker,'GET','/metadata/permissions');
  const seller='00000000-0000-4000-8000-0000000000aa';
  await ok(maker,'PUT','/metadata/permissions',{...rbac,permissionSets:[...rbac.permissionSets,{id:seller,apiName:'TillSeller',label:'Till seller',
   systemPermissions:[],objectPermissions:{User:{read:true},TillItem:{read:true}},fieldPermissions:{},appPermissions:{shoptill:true}}]});
  // A right on something only the maker has.
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'App:OnlyMaker','read','allow')",[old.tenant_id,seller]);
  const saved=await ok(maker,'POST','/named-credentials',{name:'VendorMail',label:'Vendor mail',protocol:'HTTPS',baseUrl:'https://mail.example.org/',authType:'None',headerName:''});
  await ok(maker,'PUT','/metadata/flows/send_vendor',{apiName:'send_vendor',label:'Send vendor',flowType:'Autolaunched Flow',status:'Active',appApiName:'shoptill',
   elements:[{id:1,type:'Start',label:'Start',config:{}},{id:2,type:'HTTP Callout',label:'Send',config:{namedCredentialId:(saved.credential??saved).id,method:'POST',path:'send',body:'{}'}},{id:3,type:'End',label:'End',config:{}}],
   connectors:[{id:'c1',from:1,to:2,kind:'normal'},{id:'c2',from:2,to:3,kind:'normal'}],resources:[],startConfig:{},tests:[]});
  // List: nothing ticked, and still complete.
  const found=await ok(maker,'GET','/platform/apps/shoptill/publish');
  assert.deepEqual(found.included,{pages:['till_home','till_pay','till_reports'],templates:['till_receipt'],missingTemplates:[]});
  await ok(maker,'POST','/platform/apps/shoptill/publish',{description:'Till for shops',permissionSets:['TillSeller'],objects:['TillItem'],objectConfigurations:['TillItem']});
  assert.equal(await store(maker).then(row=>row?.Installed__c),true,'the publisher sees its own app, once');
  assert.equal((await ok(maker,'GET','/metadata/apps')).apps.filter((row:Body)=>row.apiName==='shoptill').length,1);
  assert.equal((await store(shopA))?.Installed__c,false);

  // Install: a normal published version, open to use.
  const install=async(token:string)=>{await ok(token,'POST','/connector-apps/shoptill/licence',{});return ok(token,'POST','/apps/shoptill/install',{});};
  for(const shop of [shopA,shopB]){
   const result=await install(shop);
   assert.equal(result.publishWarning,undefined);
   // Nothing to set up first: an empty connection is added, not connected until the shop fills it in.
   assert.deepEqual(result.flowWarnings,[]);assert.deepEqual(result.needsKeys,['HTTP callout "VendorMail"']);
   const empty=(await db.query<{secret:unknown;base_url:string}>("SELECT c.secret_ciphertext AS secret,c.base_url FROM md_named_credentials c JOIN md_tenants t ON t.id=c.tenant_id WHERE t.slug=$1 AND c.name='VendorMail'",[shop===shopA?'shopa':'shopb'])).rows;
   assert.deepEqual(empty,[{secret:null,base_url:'https://not-set-up.invalid/'}]);
   assert.equal((await ok(shop,'GET','/metadata/flows/send_vendor')).flow.status,'Active');
   assert.equal((await ok(shop,'GET','/metadata/objects/TillItem')).object.fields.some((field:Body)=>field.apiName==='Price'),true);
   const set=(await ok(shop,'GET','/metadata/permissions')).permissionSets.find((row:Body)=>row.apiName==='TillSeller');
   assert.equal(set.objectPermissions.TillItem.read,true);assert.deepEqual(Object.keys(set.appPermissions).filter(name=>set.appPermissions[name]),['shoptill']);
   const version=await live(shop);
   assert.equal(version?.version,1);
   assert.deepEqual((version?.pageList as Body[]).map(row=>row.apiName).sort(),['till_home','till_pay','till_reports']);
   assert.equal((await ok(shop,'GET','/metadata/pages/till_home')).page.components.length,1);
   const custom=(await ok(shop,'GET','/metadata/pages/till_reports/layouts/Custom/editor')).page;
   assert.equal(custom.components.length,1);assert.ok(custom.publishedRevision>0);
   assert.equal((await ok(shop,'GET','/metadata/pages/till_receipt')).page.pageType,'Print Template');
  }

  // The installed app is the shop's own to release: a new App Studio version, then Publish GO.
  {
   await new TenantProvisioning(db).provision({slug:'shopgo',name:'shopgo',domain:'shopgo.example.org',developerEmail:'admin@shopgo.example.org',developerPassword:password});
   const shop=await login('shopgo');
   // The shop already has this Object, with other sizes for the same types.
   await ok(shop,'POST','/metadata/objects',{apiName:'TillItem',label:'Till item',pluralLabel:'Till items',
    fields:[{apiName:'Price',label:'Price',dataType:'Number'},{apiName:'Note',label:'Note',dataType:'Text(255)'},{apiName:'Code',label:'Code',dataType:'Text'}]});
   await install(shop);
   const types=(await ok(shop,'GET','/metadata/objects/TillItem')).object.fields as Body[];
   assert.deepEqual(['Price','Note','Code'].map(name=>types.find(field=>field.apiName===name)?.dataType),['Number','Text','Text']);
   assert.equal(await release(shop,['till_home','till_reports','till_pay']),2);
   assert.equal((await live(shop))?.version,2);
   assert.equal((await ok(shop,'POST','/metadata/apps/shoptill/publish-go',{})).status,'published');
   let build:Body={};
   for(let i=0;i<120&&!['built','build-failed'].includes(build.status);i++){
    await new Promise(resolve=>setTimeout(resolve,500));
    build=(await ok(shop,'GET','/metadata/apps/shoptill/publish-go/report')).report?.build??{};
   }
   assert.equal(build.status,'built',JSON.stringify(build));
   assert.deepEqual((await ok(shop,'GET','/go-publish/apps')).apps.map((row:Body)=>row.apiName),['shoptill']);
   // Saved and published on many times since: the version the running GO app was made from keeps its pages.
   const saveOften=async(times:number)=>{for(let i=0;i<times;i++){
    await design(shop,'till_home',button('=SCREEN(till_pay, popup)','Go'+i));
    await ok(shop,'POST','/metadata/apps/shoptill/versions',{pages:['till_home','till_reports','till_pay'],menu:['till_home'],home:'till_home'});
   }};
   await saveOften(1);await ok(shop,'POST','/metadata/apps/shoptill/versions/3/publish',{});await saveOften(9);
   const kept=((await ok(shop,'GET','/metadata/apps/shoptill/versions')).versions as Body[]).map(row=>row.version);
   assert.deepEqual(kept,[12,11,10,9,8,7,6,3,2,1],'the 7 newest, the live one, the GO one and the first');
   const used=(await db.query<{page_api:string;layout_variant:string;page_version:number}>(`SELECT page_api,layout_variant,page_version FROM md_app_version_pages
    WHERE tenant_id=(SELECT id FROM md_tenants WHERE slug='shopgo') AND version=2`)).rows;
   assert.ok(used.length>=3);
   for(const row of used)await ok(shop,'GET','/metadata/pages/'+row.page_api+'/layouts/'+row.layout_variant+'/versions/'+row.page_version);
   assert.match(JSON.stringify((await call(shop,'DELETE','/metadata/apps/shoptill/versions/2')).body),/GO version was made from this version/);
  }

  // Hide: gone from the store for others, kept where installed. Show brings it back.
  await ok(maker,'PUT','/platform/apps/shoptill/publish/listing',{listed:false});
  await new TenantProvisioning(db).provision({slug:'shopc',name:'shopc',domain:'shopc.example.org',developerEmail:'admin@shopc.example.org',developerPassword:password});
  const shopC=await login('shopc');
  assert.equal(await store(shopC),undefined);
  assert.equal((await call(shopC,'POST','/apps/shoptill/install',{})).status,409);
  assert.equal((await store(shopA))?.Installed__c,true);
  await ok(maker,'PUT','/platform/apps/shoptill/publish/listing',{listed:true});
  assert.ok(await store(shopC));

  // Shop B edits its copy. Then the publisher releases version 2.
  await design(shopB,'till_home',[...button('=SCREEN(till_pay, popup)'),...button('=SCREEN(till_reports)','Mine')]);
  await release(shopB,['till_home','till_reports','till_pay']);
  await design(maker,'till_home',[]);
  await release(maker,['till_home','till_reports','till_pay']);
  await ok(maker,'POST','/platform/apps/shoptill/publish',{});
  assert.equal((await ok(shopA,'GET','/metadata/pages/till_home')).page.components.length,1,'no update by itself');
  assert.equal((await ok(shopA,'GET','/apps/shoptill/install-preview')).locked,false);
  await ok(shopA,'POST','/apps/shoptill/install',{});
  assert.equal((await live(shopA))?.version,2,'the update is the next version, so version 1 can be restored');
  assert.equal((await ok(shopA,'GET','/metadata/pages/till_home')).page.components.length,0,'updated page is live');
  assert.equal((await ok(shopB,'GET','/apps/shoptill/install-preview')).locked,true);
  assert.equal((await call(shopB,'POST','/apps/shoptill/install',{})).status,409,'an edited copy is locked');
  assert.equal((await ok(shopB,'GET','/metadata/pages/till_home')).page.components.length,2,'edited page untouched');

  // Delete from the store: installed copies stay and work; publishing again continues the numbers.
  await ok(maker,'DELETE','/platform/apps/shoptill/publish');
  assert.equal(await store(shopC),undefined);
  assert.equal((await store(shopA))?.Installed__c,true);
  assert.equal((await ok(shopA,'GET','/metadata/pages/till_home')).page.apiName,'till_home');
  assert.equal((await ok(maker,'GET','/platform/apps/shoptill/publish')).published,null);
  assert.equal((await ok(maker,'POST','/platform/apps/shoptill/publish',{})).version,3);
  assert.ok(await store(shopC));

  // The maker cannot uninstall its own app. One uninstalled before that rule comes back as it was, listed or not.
  const refusedOwn=await call(maker,'DELETE','/metadata/apps/shoptill');
  assert.equal(refusedOwn.status,409);assert.match(refusedOwn.body.error,/made in your company/);
  assert.equal((await store(maker))?.Own__c,true);assert.equal((await store(shopA))?.Own__c,undefined);
  const own=(await db.query<{tenant_id:string;app_id:string}>(`SELECT m.tenant_id,m.app_id FROM md_tenant_app_metadata m
   JOIN md_apps a ON a.id=m.app_id AND a.tenant_owner_id=m.tenant_id WHERE m.api_name='shoptill'`)).rows[0];
  const makerPages=(await ok(maker,'GET','/metadata/apps/shoptill/versions')).versions;
  for(const listed of [true,false]){
   if(!listed)await ok(maker,'DELETE','/platform/apps/shoptill/publish');
   for(const table of ['md_app_home_pages','md_app_installations'])
    await db.query('DELETE FROM '+table+' WHERE tenant_id=$1 AND app_id=$2',[own.tenant_id,own.app_id]);
   assert.equal((await ok(maker,'GET','/metadata/apps')).apps.some((row:Body)=>row.apiName==='shoptill'),false);
   assert.equal((await ok(maker,'GET','/apps/shoptill/install-preview')).packaged,false);
   await ok(maker,'POST','/apps/shoptill/install',{});
   const back=(await ok(maker,'GET','/metadata/apps')).apps.filter((row:Body)=>row.apiName==='shoptill');
   assert.equal(back.length,1);assert.equal(back[0].homePageApiName,'till_home');
   assert.deepEqual((await ok(maker,'GET','/metadata/apps/shoptill/versions')).versions,makerPages);
  }
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  rmSync(goRoot,{recursive:true,force:true});
  if(server){server.closeAllConnections();server.close();}
  await db.close();
  await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});

test('the TS and the GO listing of one app are published, installed, updated and removed apart (PostgreSQL)',{skip:!url,timeout:900_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {TenantProvisioning}=await import('../src/system-files/tenant-provisioning.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {STORE_EDITION_DDL}=await import('../src/system-support/store-editions.js');
 const {findGoApp}=await import('../src/system-support/go-publish-folder.js');
 const schema='app_store_duo_'+Date.now(),password='Local-test-Pw-12345';
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 let server:import('node:http').Server|undefined;
 const goRoot=mkdtempSync(join(tmpdir(),'app-store-duo-')),goUi=join(goRoot,'ui'),root=join(goRoot,'apps');
 mkdirSync(goUi);writeFileSync(join(goUi,'index.html'),'<title>x</title><div data-go-app=""></div>');
 const before={GO_PUBLISH_ROOT:process.env.GO_PUBLISH_ROOT,GO_UI_DIR:process.env.GO_UI_DIR};
 process.env.GO_PUBLISH_ROOT=root;process.env.GO_UI_DIR=goUi;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  for(const slug of ['maker','shopa','shopb','shopc'])await new TenantProvisioning(db).provision({slug,name:slug,
   domain:slug+'.example.org',developerEmail:'admin@'+slug+'.example.org',developerPassword:password});
  server=createSystemServer(db).listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');
  const base='http://127.0.0.1:'+address.port+'/api';
  type Body=Record<string,any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const call=async(token:string,method:string,path:string,body?:unknown)=>{
   const response=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
   const text=await response.text();
   return {status:response.status,body:(text?JSON.parse(text):null) as Body};
  };
  const ok=async(...input:Parameters<typeof call>)=>{const r=await call(...input);assert.ok(r.status<300,input[1]+' '+input[2]+' '+r.status+' '+JSON.stringify(r.body).slice(0,600));return r.body;};
  const login=async(slug:string)=>(await ok('','POST','/auth/login',{tenantSlug:slug,email:'admin@'+slug+'.example.org',password})).access_token as string;
  const [maker,shopA,shopB,shopC]=[await login('maker'),await login('shopa'),await login('shopb'),await login('shopc')];
  const idOf=async(slug:string)=>(await db.query<{id:string}>('SELECT id FROM md_tenants WHERE slug=$1',[slug])).rows[0].id;
  const [A,B,M]=[await idOf('shopa'),await idOf('shopb'),await idOf('maker')];
  const cards=async(token:string)=>((await ok(token,'GET','/connector-apps/catalog')).records as Body[]).filter(row=>row.AppKey__c==='duo')
   .map(row=>[row.Name,row.Edition__c,row.Installed__c,row.PackageVersion__c,row.InstalledPackageVersion__c]);
  const buttons=(count:number)=>Array.from({length:count},(_,index)=>({id:'b'+index,type:'Custom:smart_button',label:'B'+index,region:'main',visible:true,
   position:{x:10,y:10+60*index,width:120,height:40},properties:{libraryComponentId:'smart_button',navigatorName:'B'+index,label:'B'+index,
    actionFlows:{click:{actionType:'Formula',formula:'=SCREEN(duo_pay, popup)'}}}}));
  const page=(apiName:string,pageType:string)=>({apiName,label:apiName,targetObject:'',pageType,recordMode:'View',layoutMode:'free-canvas',
   template:'main-sidebar',canvasWidth:1920,canvasHeight:1080,canvasFillColor:'#ffffff',status:'Active',devices:['Desktop'],components:[],activationAssignments:[]});
  const design=async(token:string,name:string,count:number)=>{
   const {page:draft}=await ok(token,'GET','/metadata/pages/'+name+'/layouts/Desktop/editor') as {page:Body};
   await ok(token,'PUT','/metadata/pages/'+name+'/layouts/Desktop/draft',{...draft,components:buttons(count)});
  };
  const save=async(token:string,pages=['duo_home','duo_pay'])=>(await ok(token,'POST','/metadata/apps/duo/versions',{pages,menu:['duo_home'],home:'duo_home'})).version as number;
  const publishGo=async(version:number)=>{
   assert.equal((await ok(maker,'POST','/metadata/apps/duo/publish-go',{version})).status,'published');
   for(let i=0;i<120;i++){
    const build=(await ok(maker,'GET','/metadata/apps/duo/publish-go/report')).report?.build??{};
    if(build.status==='built'&&(await findGoApp(root,M,'duo'))?.current.appVersion===version)return;
    assert.notEqual(build.status,'build-failed',JSON.stringify(build));
    await new Promise(resolve=>setTimeout(resolve,250));
   }
   assert.fail('GO was not built');
  };
  const live=async(token:string,name='duo_home')=>((await ok(token,'GET','/metadata/pages/'+name)).page.components as unknown[]).length;
  /** What the company's GO app runs: its own version, and how many buttons its home page has there. */
  const go=async(tenant:string)=>{
   const found=await findGoApp(root,tenant,'duo');
   if(!found)return null;
   const {rows:[row]}=await db.query<{n:number}>(`SELECT count(*)::int AS n FROM md_app_version_pages a
    JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND p.api_name=a.page_api
    JOIN md_page_layout_version_nodes c ON c.tenant_id=p.tenant_id AND c.page_id=p.id AND c.variant=a.layout_variant AND c.version=a.page_version
    WHERE a.tenant_id=$1 AND a.app_api='duo' AND a.version=$2 AND a.page_api='duo_home' AND a.layout_variant='Desktop'`,[tenant,found.current.appVersion]);
   return {version:found.current.version,buttons:row.n};
  };
  const ts=async(tenant:string)=>(await db.query<{version:number;hash:string}>("SELECT version,hash FROM md_app_standalone WHERE tenant_id=$1 AND app_api='duo' ORDER BY version DESC LIMIT 1",[tenant])).rows[0]??null;
  const pages=async(tenant:string)=>(await db.query<{n:number}>("SELECT count(*)::int AS n FROM md_page_definitions WHERE tenant_id=$1 AND api_name LIKE 'duo%'",[tenant])).rows[0].n;
  const install=async(token:string,edition:string)=>{
   await ok(token,'POST','/connector-apps/duo/licence',{});
   const result=await ok(token,'POST','/apps/duo/install',{edition});
   assert.equal(result.publishWarning,undefined);return result;
  };

  await ok(maker,'PUT','/metadata/pages/duo_home',page('duo_home','App Page'));
  await ok(maker,'POST','/metadata/apps',{apiName:'duo',label:'Duo',description:'Two ways',brandColor:'#0b57d0',navigationItems:[],
   navigationPageApiNames:['duo_home'],navigationOrder:[{type:'App Page',apiName:'duo_home'}],utilityItems:[],homePageApiName:'duo_home'});
  await ok(maker,'PUT','/metadata/pages/duo_pay',page('duo_pay','In-Screen Page'));
  await design(maker,'duo_pay',1);await design(maker,'duo_home',1);
  const first=await save(maker);await ok(maker,'POST','/metadata/apps/duo/versions/'+first+'/publish',{});
  assert.equal((await call(maker,'POST','/platform/apps/duo/publish?edition=GO',{})).status,400,'no GO app yet');
  await design(maker,'duo_home',2);
  const second=await save(maker);await publishGo(second);

  // Only the GO version goes to the store: what GO runs, not what is live with Publish.
  assert.equal((await ok(maker,'GET','/platform/apps/duo/publish')).liveVersion,first);
  assert.equal((await ok(maker,'GET','/platform/apps/duo/publish?edition=GO')).liveVersion,second);
  assert.equal((await ok(maker,'POST','/platform/apps/duo/publish?edition=GO',{})).version,1);
  assert.equal(await live(maker),1,'publishing GO to the store leaves the TS app alone');
  assert.deepEqual(await cards(shopA),[['Duo GO','GO',false,1,undefined]]);
  assert.equal(await go(A),null,'on the store is not live: only Install makes it live');
  await install(shopA,'GO');
  assert.equal((await go(A))?.buttons,2);assert.equal(await ts(A),null);

  // The TS version too: a second card, with the next number; the installed GO one has no update.
  assert.equal((await ok(maker,'POST','/platform/apps/duo/publish',{})).version,2);
  assert.deepEqual(await cards(shopA),[['Duo','TS',false,2,undefined],['Duo GO','GO',true,1,1]]);
  const goBefore=await go(A);
  await install(shopA,'TS');
  assert.ok(await ts(A));assert.equal(await live(shopA),1);
  assert.deepEqual(await go(A),goBefore,'installing TS leaves GO as it runs');
  assert.equal(await pages(A),2,'one set of pages');

  // TS first, then GO, which has the lower number here.
  await install(shopB,'TS');
  assert.equal(await go(B),null);
  const tsBefore=await ts(B);assert.ok(tsBefore);
  await install(shopB,'GO');
  assert.equal((await go(B))?.buttons,2);
  assert.equal(await live(shopB),1,'installing GO leaves TS as it is live');assert.deepEqual(await ts(B),tsBefore);

  // A newer GO version, with a new page: only the GO card has an update, and only GO changes.
  await ok(maker,'PUT','/metadata/pages/duo_new',page('duo_new','App Page'));
  await design(maker,'duo_new',1);await design(maker,'duo_home',3);
  await publishGo(await save(maker,['duo_home','duo_pay','duo_new']));
  assert.equal((await ok(maker,'POST','/platform/apps/duo/publish?edition=GO',{})).version,3);
  assert.deepEqual(await cards(shopA),[['Duo','TS',true,2,2],['Duo GO','GO',true,3,1]]);
  assert.equal((await ok(shopA,'GET','/apps/duo/install-preview?edition=GO')).locked,false);
  const tsA=await ts(A);
  await install(shopA,'GO');
  assert.equal((await go(A))?.buttons,3);assert.equal(await live(shopA),1);assert.deepEqual(await ts(A),tsA);
  assert.equal(await pages(A),3);
  assert.deepEqual(await cards(shopA),[['Duo','TS',true,2,2],['Duo GO','GO',true,3,3]]);
  // And the other way round.
  await design(maker,'duo_home',4);
  const fourth=await save(maker,['duo_home','duo_pay']);await ok(maker,'POST','/metadata/apps/duo/versions/'+fourth+'/publish',{});
  assert.equal((await ok(maker,'POST','/platform/apps/duo/publish',{})).version,4);
  const goA=await go(A);
  await install(shopA,'TS');
  assert.equal(await live(shopA),4);assert.notDeepEqual(await ts(A),tsA);assert.deepEqual(await go(A),goA);
  assert.equal((await ok(shopA,'GET','/metadata/pages/duo_new')).page.status,'Active','a page only GO uses stays');

  // Uninstall one: the other keeps running. Installing it again never gives a GO number twice.
  await ok(shopA,'DELETE','/metadata/apps/duo?edition=GO');
  assert.equal(await go(A),null);assert.deepEqual((await ok(shopA,'GET','/go-publish/apps')).apps,[]);
  assert.equal(await live(shopA),4);assert.ok(await ts(A));
  assert.deepEqual((await cards(shopA)).map(row=>row[2]),[true,false]);
  await install(shopA,'GO');
  const again=await go(A);
  assert.equal(again?.buttons,3);assert.ok(again!.version>goA!.version);
  await ok(shopB,'DELETE','/metadata/apps/duo?edition=TS');
  assert.equal(await ts(B),null);assert.equal((await go(B))?.buttons,2);
  assert.deepEqual((await cards(shopB)).map(row=>row[2]),[false,true]);
  // The last one: the app itself goes, and comes back.
  await ok(shopB,'DELETE','/metadata/apps/duo?edition=GO');
  assert.deepEqual((await cards(shopB)).map(row=>row[2]),[false,false]);
  await install(shopB,'GO');
  assert.deepEqual((await cards(shopB)).map(row=>row[2]),[false,true]);assert.equal((await go(B))?.buttons,3);

  // An edited copy is locked for both listings.
  await design(shopB,'duo_home',7);await save(shopB,['duo_home','duo_pay','duo_new']);
  await publishGo(await save(maker,['duo_home','duo_pay','duo_new']));
  await ok(maker,'POST','/platform/apps/duo/publish?edition=GO',{});
  for(const edition of ['TS','GO']){
   assert.equal((await ok(shopB,'GET','/apps/duo/install-preview?edition='+edition)).locked,true,edition);
   assert.equal((await call(shopB,'POST','/apps/duo/install',{edition})).status,409,edition);
  }

  // Hide and delete one listing: the other stays on the store.
  await ok(maker,'PUT','/platform/apps/duo/publish/listing?edition=GO',{listed:false});
  assert.deepEqual((await cards(shopC)).map(row=>row[1]),['TS']);
  assert.equal((await call(shopC,'POST','/apps/duo/install',{edition:'GO'})).status,409);
  await ok(maker,'PUT','/platform/apps/duo/publish/listing?edition=GO',{listed:true});
  await ok(maker,'DELETE','/platform/apps/duo/publish');
  assert.deepEqual((await cards(shopC)).map(row=>row[1]),['GO']);
  await install(shopC,'GO');
  assert.equal((await call(shopC,'POST','/apps/duo/install',{edition:'web'})).status,400);

  // A database from before the two listings: what shops installed counts as the GO listing.
  await db.query("DELETE FROM md_app_store_copies WHERE edition='TS'");
  await db.query('ALTER TABLE md_app_store_copies DROP CONSTRAINT md_app_store_copies_pkey');
  await db.query('ALTER TABLE md_app_store_copies DROP COLUMN edition,DROP COLUMN installed');
  await db.query('ALTER TABLE md_app_store_copies ADD PRIMARY KEY(tenant_id,app_id)');
  for(let i=0;i<2;i++)await db.query(STORE_EDITION_DDL);
  assert.deepEqual((await cards(shopC)).map(row=>[row[1],row[2]]),[['GO',true]]);
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  if(server){server.closeAllConnections();server.close();}
  await db.close();rmSync(goRoot,{recursive:true,force:true});
  await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
