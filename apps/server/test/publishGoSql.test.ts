/**
 * PublishGO end to end on a real server and a real PostgreSQL: baseline
 * schema + startup DDL, seeded tenant/app/pages/schema/roles/assets, then
 * POST publish-go and GET go-package/latest over HTTP. The package row,
 * asset bytea, keep-last-10 prune, blocked-no-row and tenant isolation are
 * verified in SQL, not against a fake pool.
 *
 * Set GO_PUBLISH_E2E_EXPORT to a real app export JSON (and optionally
 * GO_PUBLISH_E2E_DATA to its converted data.json, for the object/field
 * inventory) to seed that app into SQL rows instead of the synthetic till.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
const exportPath=process.env.GO_PUBLISH_E2E_EXPORT;
const dataPath=process.env.GO_PUBLISH_E2E_DATA;

type Component=Record<string,any>;
type Page=Record<string,any>;

const syntheticPages=():Record<string,Page>=>{
 const asset='asset:11111111-2222-4333-8444-555555555555';
 const components:Component[]=[
  {id:'root',type:'Custom:smart_container',label:'Root',region:'main',visible:true,
   position:{x:0,y:0,width:1920,height:1080},properties:{gap:12}},
  {id:'logo',type:'Custom:smart_image',label:'Logo',region:'main',visible:true,parentId:'root',
   position:{x:20,y:20,width:160,height:60},properties:{imageSource:asset}},
  {id:'title',type:'Custom:smart_label',label:'Title',region:'main',visible:true,parentId:'root',
   position:{x:200,y:20,width:600,height:60},
   properties:{textSource:'=@Product.Name & " £" & TEXT(@Product.Price)',textSize:24}},
  {id:'pay',type:'Custom:smart_button',label:'Pay',region:'main',visible:true,parentId:'root',
   position:{x:20,y:120,width:220,height:64},
   properties:{label:'Pay',actionFlows:{click:{actionType:'Formula',formula:'SCREEN(manager_pin, popup)'}}}},
  {id:'grid',type:'Custom:smart_card_grid',label:'Products',region:'main',visible:true,parentId:'root',
   position:{x:20,y:220,width:900,height:600},
   properties:{objectApiName:'Product',titleField:'Name',imageSource:asset}},
  {id:'cart',type:'Custom:smart_cart',label:'Cart',region:'main',visible:true,parentId:'root',
   position:{x:960,y:220,width:700,height:600},
   properties:{objectApiName:'Cart',customButton1Label:'Remove',customButton2Label:'Discount',
    customButton3Label:'Hold'}},
  // No @Cart here: the TS app generator (both publishes) cannot build a page that lists an
  // Object and also reads one field of it in a label ("cart" is declared twice).
  {id:'sys',type:'Custom:smart_label',label:'Sys',region:'main',visible:true,parentId:'root',
   position:{x:20,y:860,width:900,height:40},
   properties:{textSource:'=TEXT(@OrderLine.CreatedAt) & TEXT(@Order.CreatedDate) & TEXT(@Invoice.CreatedAt) & TEXT(@Customer.CreatedAt) & TEXT(@Till.LastModifiedDate) & @GRN.Name & IF(OR(@ThisTenant.Permission.Till.Refund,@ThisTenant.Permission.Till.AllowNegativeStock),"yes","no")'}},
  {id:'dock',type:'Custom:smart_dock',label:'Dock',region:'main',visible:true,parentId:'root',
   position:{x:20,y:980,width:900,height:80},
   properties:{dockItem1Icon:'shopping-cart',dockItem1Label:'Till',dockActiveItem:1}},
 ];
 const page=(apiName:string,variant:string,comps:Component[],extra:Page={}):Page=>({
  apiName,variant,label:apiName,pageType:'App Page',targetObject:'',recordMode:'View',
  layoutMode:'free-canvas',template:'main-sidebar',canvasWidth:1920,canvasHeight:1080,
  canvasFillColor:'#ffffff',status:'Active',devices:[variant],components:comps,...extra});
 return {
  'till.Desktop':page('till','Desktop',components),
  // Sparse device override: inherits Desktop, only the title is overridden.
  'till.Custom':page('till','Custom',[
   {...components[2],properties:{...components[2].properties,textSize:32}}],
   {inheritsDesktop:true,desktopBaseVersion:1}),
  'manager_pin.Desktop':page('manager_pin','Desktop',[
   {id:'pin',type:'Custom:smart_numpad',label:'PIN',region:'main',visible:true,
    position:{x:0,y:0,width:400,height:600},properties:{}}]),
 };
};

const syntheticSchema=():Record<string,string[]>=>({
 Product:['Name','Price','SKU','Category','Image'],
 Customer:['Name','Email'],
 Invoice:['Name','Total','Customer','Status'],
 InvoiceLine:['Invoice','Product','Quantity','UnitPrice','Total'],
 Cart:['Name','Total','Customer','Status'],
 StaffMember:['Name','Role','Pin'],
 Till:['Name','Location'],
 Company:['Name','MaxDiscountPercent'],
 // No system fields seeded (CreatedAt/Name/...): runtime supplies them.
 OrderLine:['Quantity'],Order:['Total'],GRN:['Reference'],
});

test('PublishGO reads an app from PostgreSQL and publishes it to its folder (real DB)',
 {skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const {encodeMetadataValue}=await import('../src/system-files/component-runtime.js');

 const schema='publish_go_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
 await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query(
  "SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace"
  +" WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);
 isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 let server:ReturnType<ReturnType<typeof createSystemServer>['listen']>|undefined;
 try{
  // Fresh-install path, exactly as the SQL smokes: schema.sql, then the
  // startup migrations (baseline + every *_DDL incl. GO_PACKAGE_DDL) twice.
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  await applySystemMigrations(db);
  await db.verifySchema();

  // ---- app input: real export seeded into rows, or the synthetic till ----
  let appApi='quidtill',appLabel='Quidtill';
  let pages:Record<string,Page>=syntheticPages();
  let objects:Record<string,string[]>=syntheticSchema();
  if(exportPath){
   const exported=JSON.parse(readFileSync(exportPath,'utf8'));
   appApi=exported.app.apiName;appLabel=exported.app.label??appApi;
   pages=Object.fromEntries(Object.entries(exported).filter(([k])=>k!=='app')) as Record<string,Page>;
   if(dataPath){
    const data=JSON.parse(readFileSync(dataPath,'utf8'));
    objects=Object.fromEntries(Object.entries(data.schema.objects)
     .map(([name,def]:[string,any])=>[name,def.fields as string[]]));
    // The observed inventory misses fields only named in action/VB code
    // (GiftCard.Balance etc.); real SQL schema carries them, so seed them.
    const text=JSON.stringify(exported);
    for(const object of Object.keys(objects)){
     const found=new Set(objects[object]);
     for(const m of text.matchAll(new RegExp('\\b'+object+'\\.([A-Z][A-Za-z0-9_]*)','g')))
      found.add(m[1]!);
     objects[object]=[...found];
    }
    // Rollup/table-only fields the scan cannot attribute to an object.
    const extraFields:Record<string,string[]>={GiftCard:['Balance','CreatedAt','IncomingTotal','OutgoingTotal'],
     Product:['EatOutVatRate','VatRate','InStock','GiftCardValue'],FieldAccess:['Field'],
     StockTransferLine:['Variant'],CartLine:['Course','OptionGroup'],
     ProductComboItem:['OptionGroup'],Appointment:['CheckInNotes','Location'],
     StockCountLine:['Variant'],PurchaseLine:['Variant'],Customer:['AccountOnHold']};
    for(const [object,fields] of Object.entries(extraFields))
     objects[object]=[...new Set([...(objects[object]??[]),...fields])];
   }
  }
  const assetIds=[...new Set(JSON.stringify(pages)
   .match(/asset:([0-9a-fA-F-]{36})/g)?.map(s=>s.slice(6).toLowerCase())??[])];
  if(!assetIds.length)assetIds.push('11111111-2222-4333-8444-555555555555');

  // ---- seed tenant, user, permissions ------------------------------------
  const auth=new AuthenticationService(db),password='PublishGo-E2E-1!';
  const tenant=(await db.query<{id:string}>(
   "INSERT INTO md_tenants(slug,name,status) VALUES('go-e2e','Go E2E','ACTIVE') RETURNING id")).rows[0]!.id;
  const user=(await db.query<{id:string}>(
   'INSERT INTO md_users(tenant_id,email,password_hash,display_name) VALUES($1,$2,$3,$4) RETURNING id',
   [tenant,'owner@example.test',await auth.hashPassword(password),'Owner'])).rows[0]!.id;
  const deniedUser=(await db.query<{id:string}>(
   'INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,$3) RETURNING id',
   [tenant,'denied@example.test',await auth.hashPassword(password)])).rows[0]!.id;
  // No custom-permission definition rows: Till.Refund is granted by rule
  // only, Till.AllowNegativeStock by nobody. Neither may block publish.
  const makeSet=async(apiName:string,rules:Array<[string,string,string]>)=>{
   const id=(await db.query<{id:string}>(
    'INSERT INTO md_permission_sets(tenant_id,api_name,label) VALUES($1,$2,$2) RETURNING id',
    [tenant,apiName])).rows[0]!.id;
   for(const [resource,action,effect] of rules)
    await db.query('INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect)'
     +' VALUES($1,$2,$3,$4,$5)',[tenant,id,resource,action,effect]);
   return id;
  };
  const allSet=await makeSet('All',[['*','*','allow']]);
  const managerSet=await makeSet('Manager',[
   ['App:'+appApi,'read','allow'],['App:'+appApi,'manage','allow'],
   ['PageDefinition','manage','allow'],
   ['CustomPermission:Till.Refund','read','allow'],
   ['Product','read','allow'],['Product','edit','allow'],['Product.Name','read','allow'],
  ]);
  for(const setId of [allSet,managerSet])
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id)'
    +' VALUES($1,$2,$3)',[tenant,user,setId]);
  // Live blocker shape: platform Administrator/Developer sets carry
  // system-object rules outside the app schema, other-app access, an
  // undeclared custom permission and an unknown field. PublishGO must
  // strip+warn these, never block, never grant.
  const adminSet=await makeSet('Administrator',[
   ['ObjectDefinition','read','allow'],['ObjectDefinition','manage','allow'],
   ['SetupAudit','read','allow'],
   ['NamedCredential','read','allow'],['FieldDefinition','manage','allow'],
   ['App:some_other_app','read','allow'],['App:some_other_app','manage','allow'],
   ['CustomPermission:Till.Undeclared','read','allow'],
   ['Product.GhostField','read','allow'],['Product','read','allow'],
   ['SetupAudit','export','deny'],
  ]);
  const developerSet=await makeSet('Developer',[
   ['NamedCredential','manage','allow'],['ObjectDefinition','create','allow'],
   ['Tab:Product','read','allow'],['FlowDefinition','manage','allow'],
  ]);
  for(const setId of [adminSet,developerSet])
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id)'
    +' VALUES($1,$2,$3)',[tenant,user,setId]);
  // Profile (inherits Administrator) + group with a mute on a system rule.
  const profile=(await db.query<{id:string}>(
   "INSERT INTO md_profiles(tenant_id,api_name,label) VALUES($1,'TillProfile','Till Profile') RETURNING id",
   [tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_profile_permission_sets(tenant_id,profile_id,permission_set_id)'
   +' VALUES($1,$2,$3)',[tenant,profile,adminSet]);
  await db.query('INSERT INTO md_user_profiles(tenant_id,user_id,profile_id) VALUES($1,$2,$3)'
   +' ON CONFLICT(tenant_id,user_id) DO UPDATE SET profile_id=EXCLUDED.profile_id',
   [tenant,user,profile]);
  const group=(await db.query<{id:string}>(
   "INSERT INTO md_permission_set_groups(tenant_id,api_name,label) VALUES($1,'TillGroup','Till Group') RETURNING id",
   [tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_group_sets(tenant_id,group_id,permission_set_id)'
   +' VALUES($1,$2,$3)',[tenant,group,developerSet]);
  await db.query('INSERT INTO md_permission_group_mutes(tenant_id,group_id,resource,action)'
   +" VALUES($1,$2,'NamedCredential','manage')",[tenant,group]);
  await db.query('INSERT INTO md_user_permission_groups(tenant_id,user_id,group_id)'
   +' VALUES($1,$2,$3)',[tenant,user,group]);
  const role=(await db.query<{id:string}>(
   "INSERT INTO md_roles(tenant_id,api_name,label) VALUES($1,'Manager','Manager') RETURNING id",
   [tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_role_permission_sets(tenant_id,role_id,permission_set_id)'
   +' VALUES($1,$2,$3)',[tenant,role,managerSet]);
  await db.query('INSERT INTO md_user_roles(tenant_id,user_id,role_id) VALUES($1,$2,$3)',
   [tenant,user,role]);

  // ---- seed app, schema, assets -------------------------------------------
  const appId=(await db.query<{id:string}>(
   'INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES($1,$2,true,$3) RETURNING id',
   [appApi,appLabel,tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_app_entitlements(tenant_id,app_id,active) VALUES($1,$2,true)',
   [tenant,appId]);
  await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[tenant,appId]);
  await db.query('INSERT INTO md_tenant_app_metadata(tenant_id,app_id,api_name,label)'
   +' VALUES($1,$2,$3,$4)',[tenant,appId,appApi,appLabel]);
  await db.query('INSERT INTO md_app_sign_in_settings(tenant_id,app_api,expires_after)'
   +" VALUES($1,$2,'5m')",[tenant,appApi]);
  for(const [object,fields] of Object.entries(objects)){
   await db.query('INSERT INTO md_object_definitions(tenant_id,api_name,label) VALUES($1,$2,$2)',
    [tenant,object]);
   for(const field of [...new Map(fields.map(f=>[f.toLowerCase(),f])).values()])
    await db.query('INSERT INTO md_field_definitions(tenant_id,object_api,api_name,label,data_type)'
     +" VALUES($1,$2,$3,$3,'text')",[tenant,object,field]);
  }
  const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
  for(const id of assetIds)
   await db.query('INSERT INTO md_tenant_media_assets'
    +'(id,tenant_id,name,content_type,byte_size,checksum,content,created_by)'
    +' VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [id,tenant,'logo.png','image/png',png.length,createHash('sha256').update(png).digest('hex'),png,user]);

  // ---- seed pages as layout snapshots + EAV property rows ------------------
  const pageIds=new Map<string,string>();
  const variantsByPage=new Map<string,Array<[string,Page]>>();
  for(const [key,page] of Object.entries(pages)){
   const variant=page.layoutVariant??page.variant??key.split('.').at(-1)??'Desktop';
   if(!variantsByPage.has(page.apiName))variantsByPage.set(page.apiName,[]);
   variantsByPage.get(page.apiName)!.push([variant,page]);
  }
  for(const [apiName,variants] of variantsByPage){
   const first=variants[0]![1];
   const pageId=(await db.query<{id:string}>(
    'INSERT INTO md_page_definitions(tenant_id,api_name,title,enabled) VALUES($1,$2,$3,true) RETURNING id',
    [tenant,apiName,first.label??apiName])).rows[0]!.id;
   pageIds.set(apiName,pageId);
   await db.query('INSERT INTO md_lightning_page_details'
    +'(tenant_id,page_id,page_type,target_object,layout_mode,template,canvas_width,canvas_height,status,devices)'
    +' VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [tenant,pageId,first.pageType??'App Page',first.targetObject??'',
     first.layoutMode??'free-canvas',first.template??null,
     first.canvasWidth??1920,first.canvasHeight??1080,first.status??'Active',
     first.devices??['Desktop']]);
   for(const [variant,page] of variants){
    await db.query('INSERT INTO md_page_layout_versions'
     +'(tenant_id,page_id,variant,version,page_label,layout_mode,template,canvas_width,canvas_height,'
     +'canvas_fill_color,inherits_desktop,canvas_fill_override,desktop_base_version,'
     +'custom_target_enabled,custom_target_min_width,custom_target_max_width)'
     +' VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
     [tenant,pageId,variant,page.label??apiName,page.layoutMode??'free-canvas',
      page.template??null,page.canvasWidth??1920,page.canvasHeight??1080,
      page.canvasFillColor??'#ffffff',Boolean(page.inheritsDesktop),
      Boolean(page.canvasFillOverride),
      variant==='Desktop'?null:(page.desktopBaseVersion??1),
      Boolean(page.customTargetEnabled),page.customTargetMinWidth??320,
      page.customTargetMaxWidth??10000]);
    await db.query('INSERT INTO md_page_layout_heads'
     +'(tenant_id,page_id,variant,draft_version,published_version) VALUES($1,$2,$3,1,1)',
     [tenant,pageId,variant]);
    const components=(page.components??[]) as Component[];
    for(const [index,c] of components.entries()){
     await db.query('INSERT INTO md_page_layout_version_nodes'
      +'(tenant_id,page_id,variant,version,component_key,component_type,label,region,visible,sort_order)'
      +' VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9)',
      [tenant,pageId,variant,c.id,c.type,c.label??'',c.region??'main',c.visible!==false,index]);
     const extra=Object.fromEntries(Object.entries(c)
      .filter(([k])=>!['id','type','label','region','visible','properties'].includes(k)));
     const props:Array<{path:string;kind:string;text:string|null}>=[] ;
     encodeMetadataValue(c.properties??{},'/props',props);
     encodeMetadataValue(extra,'/extra',props);
     for(const p of props)
      await db.query('INSERT INTO md_page_layout_version_properties'
       +'(tenant_id,page_id,variant,version,component_key,property_path,value_kind,value_text)'
       +' VALUES($1,$2,$3,1,$4,$5,$6,$7)',
       [tenant,pageId,variant,c.id,p.path,p.kind,p.text]);
    }
   }
  }
  const homeApi=variantsByPage.has('login')?'login':[...variantsByPage.keys()][0]!;
  await db.query('INSERT INTO md_app_home_pages(tenant_id,app_id,form_factor,page_id)'
   +' VALUES($1,$2,$3,$4)',[tenant,appId,'desktop',pageIds.get(homeApi)]);
  let menu=0;
  for(const apiName of variantsByPage.keys())
   await db.query('INSERT INTO md_tenant_app_navigation(tenant_id,app_id,entry_type,api_name,sort_order)'
    +" VALUES($1,$2,'App Page',$3,$4)",[tenant,appId,apiName,menu++]);

  // Nasty tenant data that must warn+strip, never block: case-variant
  // duplicate object/field, empty object, weird permission resources.
  await db.query("INSERT INTO md_object_definitions(tenant_id,api_name,label) VALUES($1,'EmptyThing','Empty') ON CONFLICT DO NOTHING",[tenant]);
  const nastySet=await makeSet('Nasty',[
   ['Weird:Thing','read','allow'],['Product..Name','read','allow'],
   ['CustomPermission:','read','allow'],['App:','read','allow'],
   ['product.name','read','allow'],['EmptyThing','read','allow'],
  ]);
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id)'
   +' VALUES($1,$2,$3)',[tenant,user,nastySet]);

  // App versions: 625 live, 626 recorded-but-not-live (the PublishGO flow).
  for(const [version,published] of [[625,true],[626,false]] as const){
   await db.query('INSERT INTO md_app_versions(tenant_id,app_api,version,published,home_page)'
    +' VALUES($1,$2,$3,$4,$5)',[tenant,appApi,version,published,homeApi]);
   let position=0;
   for(const [apiName,variants] of variantsByPage)
    for(const [variant] of variants)
     await db.query('INSERT INTO md_app_version_pages'
      +'(tenant_id,app_api,version,page_api,layout_variant,page_version,menu_position)'
      +' VALUES($1,$2,$3,$4,$5,1,$6)',[tenant,appApi,version,apiName,variant,position++]);
  }
  // Nasty page only in 626: duplicate component id, missing asset,
  // bad sort/filter entries (warn+strip, never block).
  // Unknown component/property/formula/VB block instead — unit-tested.
  const nastyPageId=(await db.query<{id:string}>(
   "INSERT INTO md_page_definitions(tenant_id,api_name,title,enabled) VALUES($1,'nasty_page','Nasty',true) RETURNING id",
   [tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_lightning_page_details'
   +'(tenant_id,page_id,page_type,layout_mode,canvas_width,canvas_height,status,devices)'
   +" VALUES($1,$2,'App Page','free-canvas',1920,1080,'Active','{Desktop}')",[tenant,nastyPageId]);
  await db.query('INSERT INTO md_page_layout_versions'
   +'(tenant_id,page_id,variant,version,page_label,layout_mode,canvas_width,canvas_height)'
   +" VALUES($1,$2,'Desktop',1,'Nasty','free-canvas',1920,1080)",[tenant,nastyPageId]);
  const nastyComponents:Component[]=[
   {id:'root',type:'Custom:smart_container',label:'Root',region:'main',visible:true,properties:{}},
   {id:'magic',type:'Custom:smart_image',label:'Magic',region:'main',visible:true,parentId:'root',
    properties:{imageSource:'asset:99999999-8888-4777-8666-555555555555'}},
   {id:'magic',type:'Custom:smart_label',label:'Dup',region:'main',visible:true,parentId:'root',
    properties:{text:'dup'}},
   {id:'grid',type:'Custom:smart_card_grid',label:'Grid',region:'main',visible:true,parentId:'root',
    properties:{objectApiName:'Product',titleField:'Name',
     tableSort:'Name sideways, Price desc',sortDirection:'sideways',
     filters:[{field:'Name',operator:'SoundsLike',value:'x'},
      {field:'Bad Field!',operator:'Equals',value:'y'}],filterLogic:'XOR'}},
  ];
  for(const [index,c] of nastyComponents.entries()){
   await db.query('INSERT INTO md_page_layout_version_nodes'
    +'(tenant_id,page_id,variant,version,component_key,component_type,label,region,visible,sort_order)'
    +' VALUES($1,$2,$3,1,$4,$5,$6,$7,true,$8)',
    [tenant,nastyPageId,'Desktop',c.id+'_'+index,c.type,c.label,'main',index]);
   const extra=Object.fromEntries(Object.entries(c)
    .filter(([k])=>!['id','type','label','region','visible','properties'].includes(k)));
   const props:Array<{path:string;kind:string;text:string|null}>=[];
   encodeMetadataValue(c.properties??{},'/props',props);
   encodeMetadataValue({...extra,id:c.id},'/extra',props);
   for(const prop of props)
    await db.query('INSERT INTO md_page_layout_version_properties'
     +'(tenant_id,page_id,variant,version,component_key,property_path,value_kind,value_text)'
     +' VALUES($1,$2,$3,1,$4,$5,$6,$7)',
     [tenant,nastyPageId,'Desktop',c.id+'_'+index,prop.path,prop.kind,prop.text]);
  }
  await db.query('INSERT INTO md_app_version_pages'
   +'(tenant_id,app_api,version,page_api,layout_variant,page_version,menu_position)'
   +' VALUES($1,$2,626,$3,$4,1,999)',[tenant,appApi,'nasty_page','Desktop']);
  // Duplicate tuple for same page/variant in 626 (reader dedupes+warns).
  await db.query('INSERT INTO md_app_version_pages'
   +'(tenant_id,app_api,version,page_api,layout_variant,page_version,menu_position)'
   +' VALUES($1,$2,626,$3,$4,1,1000)',[tenant,appApi,'nasty_page','Desktop'])
   .catch(()=>undefined);

  // Ten old versions: the next publish must prune back to the last 7.
  const publishRoot=mkdtempSync(join(tmpdir(),'publish-go-sql-'));
  process.env.GO_PUBLISH_ROOT=publishRoot;
  // The live UI is built with the web app; its place here holds only a first page.
  const uiDir=mkdtempSync(join(tmpdir(),'go-ui-'));
  writeFileSync(join(uiDir,'index.html'),'<html data-go-app=""><base href="/"><title>App</title></html>');
  process.env.GO_UI_DIR=uiDir;
  const versions=join(publishRoot,'tenants',tenant,'apps',appId,'versions');
  for(let version=600;version<610;version++)mkdirSync(join(versions,String(version)),{recursive:true});

  // ---- drive the real HTTP endpoint ----------------------------------------
  server=createSystemServer(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address() as {port:number};
  const base='http://127.0.0.1:'+address.port+'/api';
  const http=async(method:string,path:string,token?:string,body?:unknown)=>{
   const response=await fetch(base+path,{method,
    headers:{...(token?{authorization:'Bearer '+token}:{}),
     ...(body===undefined?{}:{'content-type':'application/json'})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,
    body:await response.json().catch(()=>null) as Record<string,any>};
  };
  const login=async(email:string)=>{
   const answer=await http('POST','/auth/login',undefined,
    {tenantSlug:'go-e2e',email,password});
   assert.equal(answer.status,200,JSON.stringify(answer.body));
   return String(answer.body.access_token);
  };
  const token=await login('owner@example.test');

  // No permission set: guard denies before any conversion.
  const deniedToken=await login('denied@example.test');
  assert.equal((await http('POST',`/metadata/apps/${appApi}/publish-go`,deniedToken,{version:626})).status,403);

  const published=await http('POST',`/metadata/apps/${appApi}/publish-go`,token,{version:626});
  assert.equal(published.status,200,JSON.stringify(published.body).slice(0,2000));
  assert.equal(published.body.status,'published');
  assert.equal(published.body.version,626);
  assert.equal(published.body.storage,'folder');
  assert.ok(published.body.counts.components>0,JSON.stringify(published.body.counts));
  assert.ok(published.body.counts.assets>=1,JSON.stringify(published.body.counts));
  // System/unused rules stripped with warnings, in reply and stored report.
  const publishWarnings=(published.body.warnings??[]) as string[];
  // One line says how many rules for things outside the app were left out.
  assert.ok(publishWarnings.some(w=>/^\d+ role permission rules for things outside this app were left out/.test(w)),
   JSON.stringify(publishWarnings).slice(0,1000));
  // Reader strips system rules before packaging; warnings carry them.
  for(const pattern of [/unknown filter operator/,/unknown tableSort/])
   assert.ok(publishWarnings.some(w=>pattern.test(w)),
    pattern+' in '+JSON.stringify(publishWarnings).slice(0,2000));
  assert.ok(publishWarnings.filter(w=>/stripped/.test(w)).length>=3,
   JSON.stringify(publishWarnings).slice(0,1000));
  let stored:any;
  for(const end=Date.now()+300_000;Date.now()<end;await new Promise(done=>setTimeout(done,250))){
   stored=(await http('GET',`/metadata/apps/${appApi}/publish-go/report`,token)).body?.report;
   if(['built','build-failed'].includes(stored?.build?.status))break;
  }
  assert.equal(stored?.build?.status,'built',JSON.stringify(stored?.build));
  const inVersion=(name:string)=>readFileSync(join(versions,'626',name));
  const permRow={permissions:JSON.parse(inVersion('permissions.json').toString()),report:stored};
  const adminRole=permRow.permissions.roles.find((r:any)=>r.name==='Administrator');
  assert.ok(adminRole,'Administrator role in package');
  for(const systemObject of ['ObjectDefinition','SetupAudit','NamedCredential','FieldDefinition'])
   assert.ok(!(systemObject in adminRole.objects),systemObject+' must be stripped');
  // Custom permission granted by rule, no definition row: kept + declared
  // (runtime grants by rule), as are the app-referenced Till.Refund /
  // Till.AllowNegativeStock with no definition rows seeded.
  assert.ok('Till.Undeclared' in adminRole.customPermissions);
  for(const perm of ['Till.Refund','Till.Undeclared',
   ...(exportPath?[]:['Till.AllowNegativeStock'])])
   assert.ok(permRow.permissions.customPermissions.includes(perm),perm+' declared');
  assert.ok(!('GhostField' in (adminRole.objects.Product?.fields??{})));
  assert.ok(permRow.permissions.roles.some((r:any)=>r.name==='Profile:TillProfile'));
  assert.ok(permRow.permissions.roles.some((r:any)=>r.name==='Group:TillGroup'));
  assert.ok((permRow.report.warnings??[]).some((w:string)=>/role permission rules for things outside this app/.test(w)),
   'stored report carries strip warnings');

  const latest=await http('GET',`/metadata/apps/${appApi}/go-package/latest`,token);
  assert.equal(latest.status,200,JSON.stringify(latest.body).slice(0,500));
  assert.equal(latest.body.version,626);
  assert.ok(latest.body.assets.length>=1);

  // Folder contents + retention; the database holds no app.
  assert.equal(readdirSync(versions).length,7,'keep-last-7 prune');
  assert.deepEqual(stored.build.pruned,[600,601,602,603]);
  // The GO tab: the new version knows its saved version, and its pages can be put back in the builder.
  const goList=await http('GET',`/metadata/apps/${appApi}/go-versions`,token);
  assert.equal(goList.status,200,JSON.stringify(goList.body));
  assert.deepEqual(goList.body.versions.map((row:any)=>[row.version,row.running,row.appVersion,row.canEdit]),
   [[626,true,626,true],...[609,608,607,606,605,604].map(version=>[version,false,null,false])]);
  assert.equal(goList.body.versions[0].builtBy,'owner@example.test');
  assert.ok(goList.body.versions[0].pageList.some((page:any)=>page.apiName==='nasty_page'));
  assert.equal((await http('GET',`/metadata/apps/${appApi}/go-versions`,deniedToken)).status,403);
  assert.equal((await http('POST',`/metadata/apps/${appApi}/go-versions/609/restore`,deniedToken,{})).status,403);
  assert.equal((await http('POST',`/metadata/apps/${appApi}/go-versions/609/restore`,token,{})).status,422,'an unfinished version never runs');
  assert.equal((await http('POST',`/metadata/apps/${appApi}/go-versions/626/restore`,token,{})).status,200);
  assert.match(inVersion('web/index.html').toString(),/<base href="\/">/);
  assert.ok(inVersion(latest.body.assets[0].path).length>0);
  for(const table of ['md_go_published_packages','md_go_package_assets','md_go_published_files'])
   assert.equal((await db.query('SELECT count(*)::int n FROM '+table)).rows[0]!.n,0,table);

  // Blocked conversion leaves no version: a version with print templates only has no page to open.
  const badPageId=(await db.query<{id:string}>(
   "INSERT INTO md_page_definitions(tenant_id,api_name,title,enabled) VALUES($1,'bad_page','Bad',true) RETURNING id",
   [tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_lightning_page_details'
   +'(tenant_id,page_id,page_type,layout_mode,canvas_width,canvas_height,status,devices)'
   +" VALUES($1,$2,'Print Template','free-canvas',1920,1080,'Active','{Desktop}')",[tenant,badPageId]);
  await db.query('INSERT INTO md_page_layout_versions'
   +'(tenant_id,page_id,variant,version,page_label,layout_mode,canvas_width,canvas_height)'
   +" VALUES($1,$2,'Desktop',1,'Bad','free-canvas',1920,1080)",[tenant,badPageId]);
  await db.query('INSERT INTO md_page_layout_version_nodes'
   +'(tenant_id,page_id,variant,version,component_key,component_type,label,sort_order)'
   +" VALUES($1,$2,'Desktop',1,'x','Custom:smart_card_grid','X',0)",[tenant,badPageId]);
  const badProps:Array<{path:string;kind:string;text:string|null}>=[];
  encodeMetadataValue({objectApiName:'NoSuchObject',titleField:'Name'},'/props',badProps);
  for(const prop of badProps)
   await db.query('INSERT INTO md_page_layout_version_properties'
    +'(tenant_id,page_id,variant,version,component_key,property_path,value_kind,value_text)'
    +' VALUES($1,$2,$3,1,$4,$5,$6,$7)',
    [tenant,badPageId,'Desktop','x',prop.path,prop.kind,prop.text]);
  await db.query('INSERT INTO md_app_versions(tenant_id,app_api,version,published) VALUES($1,$2,627,false)',
   [tenant,appApi]);
  await db.query('INSERT INTO md_app_version_pages'
   +'(tenant_id,app_api,version,page_api,layout_variant,page_version) VALUES($1,$2,627,$3,$4,1)',
   [tenant,appApi,'bad_page','Desktop']);
  const blocked=await http('POST',`/metadata/apps/${appApi}/publish-go`,token,{version:627});
  assert.equal(blocked.status,422,JSON.stringify(blocked.body).slice(0,1000));
  assert.ok((blocked.body.blocked as string[]).length>=1);
  assert.equal(blocked.body.blockedCount,(blocked.body.blocked as string[]).length);
  assert.equal(readdirSync(versions).length,7,'a blocked publish leaves nothing');
  const stillLatest=await http('GET',`/metadata/apps/${appApi}/go-package/latest`,token);
  assert.equal(stillLatest.body.version,626);

  // Tenant isolation: another tenant with the same app api sees no package.
  const tenant2=(await db.query<{id:string}>(
   "INSERT INTO md_tenants(slug,name,status) VALUES('go-e2e-2','Go E2E 2','ACTIVE') RETURNING id")).rows[0]!.id;
  const user2=(await db.query<{id:string}>(
   'INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,$3) RETURNING id',
   [tenant2,'owner2@example.test',await auth.hashPassword(password)])).rows[0]!.id;
  const set2=(await db.query<{id:string}>(
   "INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'All') RETURNING id",[tenant2])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id)'
   +' VALUES($1,$2,$3)',[tenant2,user2,set2]);
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect)"
   +" VALUES($1,$2,'*','*','allow')",[tenant2,set2]);
  const login2=await http('POST','/auth/login',undefined,
   {tenantSlug:'go-e2e-2',email:'owner2@example.test',password});
  assert.equal(login2.status,200,JSON.stringify(login2.body));
  assert.equal((await http('GET',`/metadata/apps/${appApi}/go-package/latest`,
   String(login2.body.access_token))).status,404);

  console.log('PUBLISHGO E2E OK',JSON.stringify({
   appApi,pages:variantsByPage.size,variants:Object.keys(pages).length,
   counts:published.body.counts,
   build:stored.build,
  }));
 }finally{
  if(process.env.GO_PUBLISH_ROOT)rmSync(process.env.GO_PUBLISH_ROOT,{recursive:true,force:true});
  if(process.env.GO_UI_DIR)rmSync(process.env.GO_UI_DIR,{recursive:true,force:true});
  delete process.env.GO_PUBLISH_ROOT;delete process.env.GO_UI_DIR;
  server?.closeAllConnections();server?.close();
  await db.close().catch(()=>undefined);
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
 }
});
