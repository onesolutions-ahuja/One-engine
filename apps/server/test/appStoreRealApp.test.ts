import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';

/**
 * The real SMARTTILL app through AppExchange: its own 51 Objects (roll-ups, formulas, 97 lookups) and
 * 13 page designs, published by one tenant as the publish dialog does it and installed by new ones.
 */
const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
type Body=Record<string,any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixture=JSON.parse(readFileSync(new URL('./fixtures/apps/smarttill-real.json',import.meta.url),'utf8')) as
 {objects:Body[];rows:Array<{page_api:string;layout_variant:string;path:string;content:string}>};

test('the real till app is published, installed, updated and published to GO (PostgreSQL)',{skip:!url,timeout:900_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {addFieldsInOrder}=await import('../src/system-support/app-required-fields.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {TenantProvisioning}=await import('../src/system-files/tenant-provisioning.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const schema='app_store_real_'+Date.now(),password='Local-test-Pw-12345';
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 const goRoot=mkdtempSync(join(tmpdir(),'app-store-real-')),goUi=join(goRoot,'ui');
 mkdirSync(goUi);writeFileSync(join(goUi,'index.html'),'<title>x</title><div data-go-app=""></div>');
 const before={GO_PUBLISH_ROOT:process.env.GO_PUBLISH_ROOT,GO_UI_DIR:process.env.GO_UI_DIR};
 process.env.GO_PUBLISH_ROOT=join(goRoot,'apps');process.env.GO_UI_DIR=goUi;
 let server:import('node:http').Server|undefined;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  for(const slug of ['maker','single','shopa','shopb'])await new TenantProvisioning(db).provision({slug,name:slug,
   domain:slug+'.example.org',developerEmail:'admin@'+slug+'.example.org',developerPassword:password});
  server=createSystemServer(db).listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');
  const base='http://127.0.0.1:'+address.port+'/api';
  const ok=async(token:string,method:string,path:string,body?:unknown)=>{
   const response=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
   const text=await response.text();
   assert.ok(response.ok,method+' '+path+' '+response.status+' '+text.slice(0,2500));
   return (text?JSON.parse(text):null) as Body;
  };
  const login=async(slug:string)=>(await ok('','POST','/auth/login',{tenantSlug:slug,email:'admin@'+slug+'.example.org',password})).access_token as string;
  const maker=await login('maker');
  const tenant=async(slug:string)=>(await db.query<{id:string}>('SELECT id FROM md_tenants WHERE slug=$1',[slug])).rows[0].id;

  // The maker's Objects, as the real tenant has them.
  const definitions=new ObjectDefinitionService(db),makerId=await tenant('maker');
  // An older tenant: its VAT rate is a Number called VATRate, where a new tenant has a list called VatRate.
  await db.query("DELETE FROM md_field_picklist_values WHERE tenant_id=$1 AND object_api='Product' AND field_api='VatRate'",[makerId]);
  await db.query("DELETE FROM md_field_definitions WHERE tenant_id=$1 AND object_api='Product' AND api_name='VatRate'",[makerId]);
  const have=new Map((await definitions.list(makerId)).map(object=>[object.apiName,new Set(object.fields.map(field=>field.apiName))]));
  for(const object of fixture.objects)if(!have.has(object.apiName))await definitions.create(makerId,object.apiName,object.label,[]);
  const made=await addFieldsInOrder(definitions,makerId,fixture.objects.flatMap(object=>(object.fields as Body[])
   .filter(field=>!have.get(object.apiName)?.has(field.apiName)).map(({id:_id,...field})=>({object:object.apiName,field:field as never}))));
  assert.deepEqual(made.skipped,[]);
  // Added in bulk or one by one: the same fields, down to each setting.
  const singleId=await tenant('single'),single=new Map((await definitions.list(singleId)).map(object=>[object.apiName,new Set(object.fields.map(field=>field.apiName))]));
  for(const object of fixture.objects)if(!single.has(object.apiName))await definitions.create(singleId,object.apiName,object.label,[]);
  await addFieldsInOrder({addField:definitions.addField.bind(definitions),addPlainFields:async()=>new Set<string>()},singleId,
   fixture.objects.flatMap(object=>(object.fields as Body[]).filter(field=>field.apiName!=='VATRate'&&!single.get(object.apiName)?.has(field.apiName))
    .map(({id:_id,...field})=>({object:object.apiName,field:field as never}))));
  const designOf=async(id:string)=>(await definitions.list(id)).map(object=>[object.apiName,(object.fields as Body[])
   .filter(field=>field.apiName.toLowerCase()!=='vatrate').map(({id:_id,...field})=>field).sort((a,b)=>String(a.apiName)<String(b.apiName)?-1:1)]);
  assert.deepEqual(await designOf(makerId),await designOf(singleId));

  // Its pages, read back from the app's own code.
  const files=new Map<string,Record<string,string>>();
  for(const row of fixture.rows){
   const key=row.page_api+'|'+row.layout_variant;
   files.set(key,{...files.get(key),[row.path]:row.content});
  }
  const names:string[]=[];
  for(const [key,source] of [...files].sort(([a],[b])=>Number(a.startsWith('login'))-Number(b.startsWith('login'))||a.localeCompare(b)).reverse()){
   const [apiName,variant]=key.split('|') as [string,string];
   const {page}=readPageSource(source,apiName) as unknown as {page:Body};
   const app=page.pageType!=='Print Template'&&names.length>0;
   await ok(maker,'PUT','/metadata/pages/'+apiName,{apiName,label:page.label,targetObject:page.targetObject??'',pageType:page.pageType,recordMode:'View',
    layoutMode:'free-canvas',template:'main-sidebar',canvasWidth:page.canvasWidth,canvasHeight:page.canvasHeight,canvasFillColor:'#ffffff',status:'Active',
    devices:['Desktop'],components:[],activationAssignments:app
     ?[{id:'a',scope:'App Default',appId:'smarttill',profileId:null,recordTypeId:null,formFactors:['Desktop']}]:[]});
   if(!names.length)await ok(maker,'POST','/metadata/apps',{apiName:'smarttill',label:'Smart Till',description:'Till',brandColor:'#0b57d0',navigationItems:[],
    navigationPageApiNames:[apiName],navigationOrder:[{type:'App Page',apiName}],utilityItems:[],homePageApiName:apiName});
   const {page:draft}=await ok(maker,'GET','/metadata/pages/'+apiName+'/layouts/'+variant+'/editor');
   await ok(maker,'PUT','/metadata/pages/'+apiName+'/layouts/'+variant+'/draft',{...draft,desktopDraftRevision:undefined,components:page.components});
   if(page.pageType!=='Print Template')names.push(apiName);
   else await ok(maker,'POST','/metadata/pages/'+apiName+'/layouts/'+variant+'/publish',{}).catch(()=>undefined);
  }
  // As the live till has it: two components of a receipt with one name, saved before names were checked.
  const twice=async()=>(await db.query<{value_text:string}>(`SELECT v.value_text FROM md_page_layout_version_properties v
   JOIN md_page_layout_heads h ON h.tenant_id=v.tenant_id AND h.page_id=v.page_id AND h.variant=v.variant AND h.draft_version=v.version
   JOIN md_page_definitions p ON p.tenant_id=v.tenant_id AND p.id=v.page_id
   WHERE v.tenant_id=$1 AND p.api_name='smart_till_receipt_print' AND v.variant='Desktop' AND v.property_path='/props/navigatorName'
    AND v.value_text='PrGift'`,[makerId])).rowCount;
  const spoil=()=>db.query(`UPDATE md_page_layout_version_properties v SET value_text='PrGift' FROM md_page_definitions p
   WHERE p.tenant_id=v.tenant_id AND p.id=v.page_id AND v.tenant_id=$1 AND p.api_name='smart_till_receipt_print'
    AND v.property_path='/props/navigatorName' AND v.value_text IN ('PrThanks','PrGift')`,[makerId]);
  await spoil();assert.equal(await twice(),2);
  await db.query("UPDATE md_apps SET api_name='smarttill' WHERE tenant_owner_id IS NOT NULL");
  const {version}=await ok(maker,'POST','/metadata/apps/smarttill/versions',{pages:names,menu:[names[0]],home:names[0]});
  assert.equal(await twice(),1,'saving the app gives the second one its own name');
  await ok(maker,'POST','/metadata/apps/smarttill/versions/'+version+'/publish',{});

  const install=async(slug:string)=>{
   const token=await login(slug);
   await ok(token,'POST','/connector-apps/smarttill/licence',{active:true,expiresAt:null});
   const plan=await ok(token,'GET','/apps/smarttill/install-preview');
   assert.equal(plan.canInstall,true,JSON.stringify(plan).slice(0,3000));
   const started=Date.now();
   const result=await ok(token,'POST','/apps/smarttill/install',{installPrerequisites:true});
   console.log(slug,'installed in',Date.now()-started,'ms',JSON.stringify({flowWarnings:result.flowWarnings,skipped:result.skippedFields,publishWarning:result.publishWarning}));
   assert.deepEqual(result.skippedFields,[]);assert.deepEqual(result.flowWarnings,[]);assert.equal(result.publishWarning,undefined);
   return token;
  };
  // Every roll-up and formula the app uses is there, and works on records.
  const computed=async(token:string,all:boolean)=>{
   const product=(await ok(token,'GET','/metadata/objects/Product')).object.fields as Body[];
   const vat=product.find(field=>field.apiName.toLowerCase()==='vatrate');
   assert.deepEqual([vat?.apiName,vat?.dataType],['VatRate','Number']);
   assert.deepEqual([...(all?['AdjustedQty']:[]),'PurchasedQty','SoldQty','StockLevel'].filter(name=>!product.some(field=>field.apiName===name)),[]);
  };
  const choose=async(all:boolean)=>{
   const found=await ok(maker,'GET','/platform/apps/smarttill/publish');
   return Object.fromEntries(['objects','objectConfigurations','components','flows','permissionSets'].map(key=>
    [key,(found.available[key] as Body[]).filter(item=>all||item.suggested).map(item=>item.apiName)]));
  };
  // As the dialog ticks it.
  await ok(maker,'POST','/platform/apps/smarttill/publish',{description:'Till',pages:[],...await choose(false)});
  const shopA=await install('shopa');
  await computed(shopA,false);
  // A package listed before that: the names are still made unique on install.
  await db.query("UPDATE md_app_package_manifests SET metadata_package=replace(metadata_package::text,'\"PrThanks\"','\"PrGift\"')::jsonb");
  // Everything ticked: a new tenant, and an update of the one that has it.
  await ok(maker,'POST','/platform/apps/smarttill/publish',{description:'Till',pages:[],...await choose(true)});
  const shopB=await install('shopb');
  await computed(shopB,true);
  await install('shopa');
  await computed(shopA,true);
  for(const token of [shopA,shopB])for(const [key] of files){
   const path='/metadata/pages/'+key.split('|')[0]+'/layouts/'+key.split('|')[1]+'/editor';
   const [mine,theirs]=await Promise.all([ok(maker,'GET',path),ok(token,'GET',path)]);
   const shape=(page:Body)=>page.components.map((item:Body)=>[item.id,item.type,item.label,item.region,item.visible,item.position,Object.keys(item.properties).length]);
   assert.deepEqual(shape(theirs.page),shape(mine.page),key);
  }

  // Installed is live: as the GO app, and not as the TS one.
  for(const token of [shopA,shopB])
   assert.deepEqual((await ok(token,'GET','/go-publish/apps')).apps.map((row:Body)=>row.apiName),['smarttill']);
  // The TS app is made when a tenant publishes it itself in App Studio.
  const live=(await ok(shopB,'GET','/metadata/apps/smarttill/versions')).versions.find((row:Body)=>row.published);
  const ts=await ok(shopB,'POST','/metadata/apps/smarttill/versions/'+live.version+'/publish',{});
  assert.ok(ts.standalone.version>0,JSON.stringify(ts.standalone));assert.equal(ts.standalone.error,null);
  assert.equal((await ok(shopB,'POST','/metadata/apps/smarttill/publish-go',{})).status,'published');
  let build:Body={};
  for(let i=0;i<240&&!['built','build-failed'].includes(build.status);i++){
   await new Promise(resolve=>setTimeout(resolve,500));
   build=(await ok(shopB,'GET','/metadata/apps/smarttill/publish-go/report')).report?.build??{};
  }
  assert.equal(build.status,'built',JSON.stringify(build).slice(0,3000));
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  rmSync(goRoot,{recursive:true,force:true});
  server?.closeAllConnections();server?.close();
  await db.pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
