/** AppExchange on a real database: publish an App Studio app, install it elsewhere, hide it,
 * update it, keep an edited copy safe, and delete it from the store. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
  await release(maker,['till_home','till_reports','till_pay']);
  assert.equal(await store(shopA),undefined,'App Studio publish stays in the tenant');
  assert.equal((await call(shopA,'POST','/platform/apps/shoptill/publish',{})).status,403);

  // List: nothing ticked, and still complete.
  const found=await ok(maker,'GET','/platform/apps/shoptill/publish');
  assert.deepEqual(found.included,{pages:['till_home','till_pay','till_reports'],templates:['till_receipt'],missingTemplates:[]});
  await ok(maker,'POST','/platform/apps/shoptill/publish',{description:'Till for shops'});
  assert.equal(await store(maker).then(row=>row?.Installed__c),true,'the publisher sees its own app, once');
  assert.equal((await ok(maker,'GET','/metadata/apps')).apps.filter((row:Body)=>row.apiName==='shoptill').length,1);
  assert.equal((await store(shopA))?.Installed__c,false);

  // Install: a normal published version, open to use.
  const install=async(token:string)=>{await ok(token,'POST','/connector-apps/shoptill/licence',{});return ok(token,'POST','/apps/shoptill/install',{});};
  for(const shop of [shopA,shopB]){
   const result=await install(shop);
   assert.equal(result.publishWarning,undefined);
   const version=await live(shop);
   assert.equal(version?.version,1);
   assert.deepEqual((version?.pageList as Body[]).map(row=>row.apiName).sort(),['till_home','till_pay','till_reports']);
   assert.equal((await ok(shop,'GET','/metadata/pages/till_home')).page.components.length,1);
   const custom=(await ok(shop,'GET','/metadata/pages/till_reports/layouts/Custom/editor')).page;
   assert.equal(custom.components.length,1);assert.ok(custom.publishedRevision>0);
   assert.equal((await ok(shop,'GET','/metadata/pages/till_receipt')).page.pageType,'Print Template');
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
 }finally{
  if(server){server.closeAllConnections();server.close();}
  await db.close();
  await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
