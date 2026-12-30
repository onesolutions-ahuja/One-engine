import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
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
 const {renameQuidtillPrintTemplates}=await import('../src/app-seeders/quidtill-print-templates.js');
 const {clearOldMainAccount,deleteRemovedTenantApps}=await import('../src/app-seeders/removed-tenant-apps.js');
 const {backfillAppAssets}=await import('../src/system-support/app-package-assets.js');
 const {ASSETS_BY_ID_QUERY}=await import('../src/go-converter/sql-input/queries.mjs') as unknown as {ASSETS_BY_ID_QUERY:string};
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
  // The pictures its pages show, and one of a product: the maker's own.
  const pictures=[...new Set([...JSON.stringify(fixture.rows).matchAll(/asset:([0-9a-f-]{36})/g)].map(match=>match[1]))].sort();
  assert.ok(pictures.length>3);
  const productPicture='00000000-0000-4000-8000-00000000beef';
  const bytes=(id:string)=>Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64'),Buffer.from(id)]);
  const makerUser=(await db.query<{id:string}>('SELECT id FROM md_users WHERE tenant_id=$1 LIMIT 1',[makerId])).rows[0].id;
  for(const id of [...pictures,productPicture])await db.query(`INSERT INTO md_tenant_media_assets(id,tenant_id,name,content_type,byte_size,checksum,content,created_by)
   VALUES($1,$2,$3,'image/png',$4,$5,$6,$7)`,[id,makerId,id+'.png',bytes(id).length,createHash('sha256').update(bytes(id)).digest('hex'),bytes(id),makerUser]);
  await ok(maker,'POST','/records/Product',{Name:'Cola',ImageUrl:'asset:'+productPicture});
  /** The company has each picture of the design once, under its own ids, and its pages show those. */
  const pictured=async(slug:string)=>{
   const own=(await db.query<{id:string;name:string;content:Buffer}>('SELECT id,name,content FROM md_tenant_media_assets WHERE tenant_id=$1 ORDER BY name',[await tenant(slug)])).rows;
   assert.deepEqual(own.map(row=>row.name),pictures.map(id=>id+'.png'));
   for(const row of own){assert.ok(!pictures.includes(row.id));assert.ok(row.content.equals(bytes(row.name.slice(0,36))));}
   const used=JSON.stringify((await db.query(`SELECT DISTINCT v.value_text FROM md_page_layout_version_properties v
    JOIN md_page_layout_heads h ON h.tenant_id=v.tenant_id AND h.page_id=v.page_id AND h.variant=v.variant AND h.published_version=v.version
    WHERE v.tenant_id=$1 AND v.value_text LIKE '%asset:%'`,[await tenant(slug)])).rows);
   for(const id of pictures)assert.ok(!used.includes(id),'still the maker\'s picture '+id);
   for(const row of own)assert.ok(used.includes('asset:'+row.id),row.name+' is shown nowhere');
  };
  // Its pages show the company's logo: a new company starts with the one the app was designed with.
  const logo=(color:string)=>JSON.stringify({logoUrl:'https://logos.example.com/'+color+'.png'});
  await db.query("INSERT INTO md_tenant_settings(tenant_id,setting_key,properties) VALUES($1,'company-profile',$2::jsonb) ON CONFLICT(tenant_id,setting_key) DO UPDATE SET properties=EXCLUDED.properties",[makerId,logo('maker')]);
  await db.query("INSERT INTO md_tenant_settings(tenant_id,setting_key,properties) VALUES($1,'company-profile',$2::jsonb) ON CONFLICT(tenant_id,setting_key) DO UPDATE SET properties=EXCLUDED.properties",[await tenant('shopb'),logo('own')]);
  const staff=async(token:string)=>(await ok(token,'GET','/records/StaffMember')).records.map((row:Body)=>[row.Name,row.Role]);
  await db.query("UPDATE md_apps SET api_name='smarttill' WHERE tenant_owner_id IS NOT NULL");
  const {version}=await ok(maker,'POST','/metadata/apps/smarttill/versions',{pages:names,menu:[names[0]],home:names[0]});
  assert.equal(await twice(),1,'saving the app gives the second one its own name');
  await ok(maker,'POST','/metadata/apps/smarttill/versions/'+version+'/publish',{});
  // The GO listing takes what the maker's own GO app runs.
  const goBuilt=async(token:string)=>{
   assert.equal((await ok(token,'POST','/metadata/apps/smarttill/publish-go',{})).status,'published');
   let build:Body={};
   for(let i=0;i<240&&!['built','build-failed'].includes(build.status);i++){
    await new Promise(resolve=>setTimeout(resolve,500));
    build=(await ok(token,'GET','/metadata/apps/smarttill/publish-go/report')).report?.build??{};
   }
   assert.equal(build.status,'built',JSON.stringify(build).slice(0,3000));
  };
  await goBuilt(maker);

  const install=async(slug:string)=>{
   const token=await login(slug);
   await ok(token,'POST','/connector-apps/smarttill/licence',{active:true,expiresAt:null});
   const plan=await ok(token,'GET','/apps/smarttill/install-preview?edition=GO');
   assert.equal(plan.canInstall,true,JSON.stringify(plan).slice(0,3000));
   const started=Date.now();
   const result=await ok(token,'POST','/apps/smarttill/install',{installPrerequisites:true,edition:'GO'});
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
   const found=await ok(maker,'GET','/platform/apps/smarttill/publish?edition=GO');
   return Object.fromEntries(['objects','objectConfigurations','components','flows','permissionSets'].map(key=>
    [key,(found.available[key] as Body[]).filter(item=>all||item.suggested).map(item=>item.apiName)]));
  };
  // As the dialog ticks it.
  await ok(maker,'POST','/platform/apps/smarttill/publish?edition=GO',{description:'Till',pages:[],...await choose(false)});
  const shopA=await install('shopa');
  await computed(shopA,false);
  assert.match((await ok(shopA,'GET','/tenant/brand')).logo,/maker\.png$/);
  assert.deepEqual(await staff(shopA),[['Owner','Admin']]);
  // As shops made before have it: corrected once, by the next install.
  const owner=(await ok(shopA,'GET','/records/StaffMember')).records[0].Id;
  await ok(shopA,'PATCH','/records/StaffMember/'+owner,{Role:'Owner',Name:'Till Owner'});
  await db.query("DELETE FROM md_system_migrations WHERE version LIKE 'owner-staff-role-v2:%'");
  await pictured('shopa');
  assert.equal((await db.query('SELECT 1 FROM md_app_package_assets')).rowCount,pictures.length);
  // A package listed before that: the names are still made unique on install.
  await db.query("UPDATE md_app_package_manifests SET metadata_package=replace(metadata_package::text,'\"PrThanks\"','\"PrGift\"')::jsonb");
  // Everything ticked: a new tenant, and an update of the one that has it.
  await ok(maker,'POST','/platform/apps/smarttill/publish?edition=GO',{description:'Till',pages:[],...await choose(true)});
  // An app listed before pictures were stored with it: the maker's own are used.
  await db.query('DELETE FROM md_app_package_assets');
  const shopB=await install('shopb');
  await computed(shopB,true);
  assert.match((await ok(shopB,'GET','/tenant/brand')).logo,/own\.png$/);
  await pictured('shopb');
  // The server's start does it too, once: a role chosen later stays.
  const {correctOwnerRoles}=await import('../src/app-seeders/owner-staff.js');
  assert.equal(await correctOwnerRoles(db),1);
  assert.deepEqual(await staff(shopA),[['Till Owner','Admin']]);
  assert.equal(await correctOwnerRoles(db),0);
  await install('shopa');
  await computed(shopA,true);
  assert.deepEqual(await staff(shopA),[['Till Owner','Admin']]);
  await pictured('shopa');
  for(const token of [shopA,shopB])for(const [key] of files){
   const path='/metadata/pages/'+key.split('|')[0]+'/layouts/'+key.split('|')[1]+'/editor';
   const [mine,theirs]=await Promise.all([ok(maker,'GET',path),ok(token,'GET',path)]);
   const shape=(page:Body)=>page.components.map((item:Body)=>[item.id,item.type,item.label,item.region,item.visible,item.position,Object.keys(item.properties).length]);
   assert.deepEqual(shape(theirs.page),shape(mine.page),key);
  }

  // Installed from the GO listing is live as the GO app, and not as the TS one.
  for(const token of [shopA,shopB])
   assert.deepEqual((await ok(token,'GET','/go-publish/apps')).apps.map((row:Body)=>row.apiName),['smarttill']);
  // A shop whose pages still name the maker's pictures (installed before they came along) sees them too:
  // from the app it has installed. Nobody else does, and a product's picture is nobody else's.
  await db.query('DELETE FROM md_app_package_assets');await db.query("DELETE FROM md_system_migrations WHERE version='app-package-assets-v1'");
  assert.equal(await backfillAppAssets(db),pictures.length);assert.equal(await backfillAppAssets(db),0);
  const picture=async(token:string,id:string)=>{const answer=await fetch(base+'/media-assets/'+id+'/raw',{headers:{authorization:'Bearer '+token}});
   return answer.ok?Buffer.from(await answer.arrayBuffer()).equals(bytes(id)):false;};
  for(const id of pictures){assert.equal(await picture(shopA,id),true);assert.equal(await picture(await login('single'),id),false);}
  assert.equal(await picture(shopA,productPicture),false);assert.equal(await picture(maker,productPicture),true);
  const bundled=await db.query(ASSETS_BY_ID_QUERY,[await tenant('shopa'),[...pictures,productPicture]]);
  assert.deepEqual(bundled.rows.map((row:Body)=>row.id).sort(),pictures);
  // A company's own receipt survives an app update; a template it never touched is updated.
  const paper=async(token:string,name:string,label?:string)=>{
   const path='/metadata/pages/'+name+'/layouts/Desktop',{page}=await ok(token,'GET',path+'/editor');
   if(label===undefined)return String(page.components[0].label);
   await ok(token,'PUT',path+'/draft',{...page,components:page.components.map((item:Body,index:number)=>index?item:{...item,label})});
   await ok(token,'POST',path+'/publish',{});return label;
  };
  await paper(shopB,'smart_till_receipt_print','OUR RECEIPT');
  await paper(maker,'smart_till_receipt_print','MAKER RECEIPT');await paper(maker,'smart_till_bill_print','MAKER BILL');
  await ok(maker,'POST','/platform/apps/smarttill/publish?edition=GO',{description:'Till',pages:[],...await choose(true)});
  for(let i=0;i<2;i++)await install('shopb');
  assert.deepEqual([await paper(shopB,'smart_till_receipt_print'),await paper(shopB,'smart_till_bill_print')],['OUR RECEIPT','MAKER BILL']);
  await install('shopa');
  assert.deepEqual([await paper(shopA,'smart_till_receipt_print'),await paper(shopA,'smart_till_bill_print')],['MAKER RECEIPT','MAKER BILL']);
  // And again with the next update: still its own.
  await ok(maker,'POST','/platform/apps/smarttill/publish?edition=GO',{description:'Till',pages:[],...await choose(true)});
  await install('shopb');assert.equal(await paper(shopB,'smart_till_receipt_print'),'OUR RECEIPT');
  // Uninstalled: gone from the menus with everything it brought kept, and an install brings it back.
  const goNames=async(token:string)=>(await ok(token,'GET','/go-publish/apps')).apps.map((row:Body)=>row.apiName);
  await ok(shopA,'POST','/records/Product',{Name:'Kept'});
  await ok(shopA,'DELETE','/metadata/apps/smarttill');
  assert.deepEqual((await ok(shopA,'GET','/metadata/apps')).apps,[]);assert.deepEqual(await goNames(shopA),[]);
  await computed(shopA,true);await pictured('shopa');
  await install('shopa');
  assert.deepEqual(await goNames(shopA),['smarttill']);
  assert.ok((await ok(shopA,'GET','/records/Product')).records.some((row:Body)=>row.Name==='Kept'));

  // Apps the owner had deleted for good: the one the store app is made from is never one of them.
  const key=(name:string)=>'Tenant_'+makerId.replace(/-/g,'')+'_'+name;
  const spare=(await db.query<{id:string}>("INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES($1,'Spare',true,$2) RETURNING id",[key('Spare'),makerId])).rows[0].id;
  await db.query("INSERT INTO md_tenant_app_metadata(tenant_id,app_id,api_name,label) VALUES($1,$2,'Spare','Spare')",[makerId,spare]);
  await db.query('INSERT INTO md_app_entitlements(tenant_id,app_id,active) VALUES($1,$2,true)',[makerId,spare]);
  await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[makerId,spare]);
  const source=(await db.query<{api_name:string}>('SELECT a.api_name FROM md_apps a JOIN md_app_publications p ON p.source_app_id=a.id')).rows[0].api_name;
  const counts=async()=>(await db.query(`SELECT (SELECT count(*) FROM md_records) r,(SELECT count(*) FROM md_object_definitions) o,
   (SELECT count(*) FROM md_page_definitions) p,(SELECT count(*) FROM md_flow_definitions) f,(SELECT count(*) FROM md_app_versions) v`)).rows[0];
  const had=await counts();
  assert.deepEqual(await deleteRemovedTenantApps(db,[key('Spare'),source]),{removed:['Spare'],kept:['smarttill']});
  assert.deepEqual(await counts(),had);
  assert.equal((await db.query('SELECT 1 FROM md_apps WHERE id=$1',[spare])).rowCount,0);
  assert.deepEqual((await ok(maker,'GET','/metadata/apps')).apps.map((row:Body)=>row.apiName),['smarttill']);
  // The main account's old apps and pages: gone for good, except a page the kept app has or names.
  const oldApp=(await db.query<{id:string}>("INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES($1,'Old',true,$2) RETURNING id",[key('OldKiosk'),makerId])).rows[0].id;
  await db.query("INSERT INTO md_tenant_app_metadata(tenant_id,app_id,api_name,label) VALUES($1,$2,'oldkiosk','Old')",[makerId,oldApp]);
  for(const apiName of ['old_welcome','old_named','old_menu']){
   await ok(maker,'PUT','/metadata/pages/'+apiName,{apiName,label:apiName,targetObject:'',pageType:'App Page',recordMode:'View',layoutMode:'free-canvas',template:'main-sidebar',
    canvasWidth:800,canvasHeight:600,canvasFillColor:'#ffffff',status:'Active',devices:['Desktop'],activationAssignments:[],
    components:[{id:'t1',type:'Text',label:'Text',region:'main',visible:true,position:{x:0,y:0,width:10,height:10},properties:{}}]});
   await ok(maker,'POST','/metadata/pages/'+apiName+'/layouts/Desktop/publish',{}).catch(()=>undefined);
  }
  await db.query(`UPDATE md_page_layout_version_properties v SET value_text='OPENPAGE(old_named)' WHERE v.tenant_id=$1 AND (v.page_id,v.variant,v.version,v.component_key,v.property_path)=(SELECT v.page_id,v.variant,v.version,v.component_key,v.property_path FROM md_page_layout_version_properties v
   JOIN md_page_definitions p ON p.tenant_id=v.tenant_id AND p.id=v.page_id JOIN md_page_layout_heads h ON h.tenant_id=v.tenant_id AND h.page_id=v.page_id AND h.variant=v.variant AND h.published_version=v.version
   WHERE v.tenant_id=$1 AND p.api_name='smart_till_billing_mp' AND v.value_kind='string' LIMIT 1)`,[makerId]);
  const whole=await counts(),list={tenant:'maker',apps:['oldkiosk','smarttill'],pages:['old_welcome','old_named','old_menu','smart_till_billing_mp','not_there']};
  const cleared=await clearOldMainAccount(db,list,'smarttill');
  assert.deepEqual(cleared?.failed,[]);
  assert.deepEqual([cleared?.apps,cleared?.pages.sort(),cleared?.kept.sort()],[['oldkiosk'],['old_menu','old_welcome'],['old_named','smart_till_billing_mp']]);
  assert.deepEqual(await counts(),{...whole,p:String(Number(whole.p)-2)});
  assert.equal(await clearOldMainAccount(db,list,'smarttill'),null);
  assert.deepEqual((await ok(maker,'GET','/metadata/apps')).apps.map((row:Body)=>row.apiName),['smarttill']);
  // The till's print templates take Quidtill's name everywhere; one that nothing prints goes.
  const templates=async()=>(await db.query<{api_name:string}>(`SELECT p.api_name FROM md_page_definitions p JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
   WHERE p.tenant_id=$1 AND d.page_type='Print Template' ORDER BY 1`,[makerId])).rows.map(row=>row.api_name);
  const oldNames=await templates();assert.ok(oldNames.length>=5&&oldNames.every(name=>name.startsWith('smart_till_')));
  await ok(maker,'PUT','/metadata/pages/smart_till_never_print',{apiName:'smart_till_never_print',label:'Never',targetObject:'Invoice',pageType:'Print Template',recordMode:'View',
   layoutMode:'free-canvas',template:'main-sidebar',canvasWidth:800,canvasHeight:600,canvasFillColor:'#ffffff',status:'Active',devices:['Desktop'],components:[],activationAssignments:[]});
  const done=await renameQuidtillPrintTemplates(db,'maker','smarttill'),newNames=oldNames.map(name=>name.replace('smart_till_','quidtill_'));
  console.log('TEMPLATES',JSON.stringify(done));
  assert.ok(done?.removed.includes('smart_till_never_print'));assert.deepEqual(done?.renamed,await templates());
  assert.ok(done!.renamed.every(name=>newNames.includes(name)));assert.ok(done!.renamed.includes('quidtill_receipt_print'));
  assert.equal((await db.query(`SELECT 1 FROM md_page_layout_version_properties WHERE tenant_id=$1 AND value_text ~ '(PRINT|CREATEPDF)\\(\\s*smart_till_'`,[makerId])).rowCount,0);
  assert.equal(await renameQuidtillPrintTemplates(db,'maker','smarttill'),null);
  for(const name of ['quidtill_receipt_print','smart_till_receipt_print'])
   assert.equal((await ok(maker,'GET','/apps/smarttill/print-templates/'+name+'?formFactor=Desktop')).page.apiName,'quidtill_receipt_print',name);
  // Published again, the store app has them by their new names, and none is missing.
  const again=await ok(maker,'GET','/platform/apps/smarttill/publish?edition=GO');
  await ok(maker,'POST','/platform/apps/smarttill/publish?edition=GO',{description:'Till',pages:[],...await choose(true)});
  await install('shopb');
  for(const name of done!.renamed)assert.equal((await ok(shopB,'GET','/apps/smarttill/print-templates/'+name+'?formFactor=Desktop')).page.apiName,name);
  assert.ok(again);
  // The TS app is made when a tenant publishes it itself in App Studio.
  const live=(await ok(shopB,'GET','/metadata/apps/smarttill/versions')).versions.find((row:Body)=>row.published);
  const ts=await ok(shopB,'POST','/metadata/apps/smarttill/versions/'+live.version+'/publish',{});
  assert.ok(ts.standalone.version>0,JSON.stringify(ts.standalone));assert.equal(ts.standalone.error,null);
  await goBuilt(shopB);
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  rmSync(goRoot,{recursive:true,force:true});
  server?.closeAllConnections();server?.close();
  await db.pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
