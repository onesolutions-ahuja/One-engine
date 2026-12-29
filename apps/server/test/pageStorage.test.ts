/** Saved pages in compact rows (page-property-storage.ts): what a page shows is the same before and after
 * the move, the old table name still reads and writes, and only the needed page copies are kept. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
type Block=Record<string,any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const LAYOUTS=['Desktop','Tablet','Mobile','Custom'] as const;
type Layout=typeof LAYOUTS[number];

test('saved pages: the move, the old name, and which copies are kept (PostgreSQL)',{skip:!url,timeout:300_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {applyPagePropertyStorage}=await import('../src/system-support/page-property-storage.js');
 const {PageRuntime}=await import('../src/system-files/page-runtime.js');
 const {listGoVersions}=await import('../src/system-support/go-version-routes.js');
 const {TS_PUBLISHED_FILL}=await import('../src/system-support/app-version-ddl.js');
 const {recordAppVersion,listAppVersions,goVersionsInUse,restoreAppVersion,deleteAppVersion,publishAppVersion}=await import('../src/system-support/app-version-service.js');
 const {deletePagePermanently}=await import('../src/system-support/page-permanent-delete.js');
 const schema='page_storage_'+Date.now(),setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 const goRoot=mkdtempSync(join(tmpdir(),'page-storage-')),goBefore=process.env.GO_PUBLISH_ROOT;process.env.GO_PUBLISH_ROOT=goRoot;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);await applySystemMigrations(db);
  const tenant=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('shop','shop') RETURNING id")).rows[0].id;
  const user=(await db.query<{id:string}>("INSERT INTO md_users(tenant_id,email,display_name,password_hash) VALUES($1,'a@shop.example','A','x') RETURNING id",[tenant]).catch(async()=>
   db.query<{id:string}>("INSERT INTO md_users(tenant_id,email) VALUES($1,'a@shop.example') RETURNING id",[tenant]))).rows[0].id;
  const pages=new PageRuntime(db);
  const block=(id:string,extra:Block={}):Block=>({id,type:'Text',label:id,region:'main',visible:true,position:{x:3,y:1,width:10},
   properties:{navigatorName:'N'+id,text:id,...extra}});
  const odd={zeta:1,alpha:{},list:[],nested:{b:[{y:1,x:null},'t',true,-0.5],a:'é "q" \\ \n'},'we/ird~key':{k:false},empty:'',nul:null};
  const make=(name:string,components:Block[])=>pages.save(tenant,name,{apiName:name,label:name,targetObject:'',pageType:'In-Screen Page',recordMode:'View',
   layoutMode:'free-canvas',template:'main-sidebar',canvasWidth:1920,canvasHeight:1080,canvasFillColor:'#ffffff',status:'Active',devices:['Desktop','Phone'],components,activationAssignments:[]});
  const design=async(name:string,layout:Layout,change:(blocks:Block[])=>Block[]=blocks=>blocks)=>{
   const editor=await pages.editor(tenant,name,layout) as unknown as {components:Block[]};
   await pages.saveLayoutDraft(tenant,name,layout,{...editor,components:change(structuredClone(editor.components))},user);
  };
  const release=(name:string,layout:Layout)=>pages.publishLayout(tenant,name,layout,undefined,user,true);
  const copies=async(name:string,layout:Layout)=>(await db.query<{version:number}>(`SELECT v.version FROM md_page_layout_versions v
   JOIN md_page_definitions p ON p.id=v.page_id WHERE v.tenant_id=$1 AND p.api_name=$2 AND v.variant=$3 ORDER BY 1`,[tenant,name,layout])).rows.map(row=>row.version);

  await make('plain',[block('a',odd),block('b')]);await design('plain','Desktop');await release('plain','Desktop');
  await make('phone',[block('a',odd),block('b')]);await design('phone','Desktop');await release('phone','Desktop');
  await design('phone','Mobile',blocks=>{delete blocks[0].properties.empty;return [blocks[1],{...blocks[0],label:'Small'},block('own',odd)];});await release('phone','Mobile');
  await make('empty',[]);await design('empty','Desktop');await design('empty','Custom',()=>[block('k',odd)]);await release('empty','Custom');

  // A new page saves its design once; the other layouts are first copies without rows, shown from Desktop.
  const stored=async(name:string)=>(await db.query<{variant:string;nodes:number}>(`SELECT v.variant,(SELECT count(*) FROM md_page_layout_version_nodes n
    WHERE n.tenant_id=v.tenant_id AND n.page_id=v.page_id AND n.variant=v.variant AND n.version=v.version)::integer AS nodes
   FROM md_page_layout_versions v JOIN md_page_definitions p ON p.id=v.page_id WHERE v.tenant_id=$1 AND p.api_name=$2 AND v.version=1 ORDER BY 1`,[tenant,name])).rows.map(row=>row.variant+row.nodes);
  assert.deepEqual(await stored('plain'),['Custom0','Desktop2','Mobile0','Tablet0']);
  const plain=await pages.metadata(tenant,'plain','Mobile');
  assert.deepEqual([plain.components.map(item=>item.id),plain.publishedRevision,plain.inheritsDesktop,plain.canvasWidth],[['a','b'],1,false,390]);
  assert.deepEqual(plain.components[0].properties,block('a',odd).properties);

  /** Everything a page shows, in every layout: live, draft and each stored copy. */
  const everything=async()=>{
   const seen:Record<string,unknown>={};
   for(const name of ['plain','phone','empty'])for(const layout of LAYOUTS){
    seen[name+layout]=[await pages.metadata(tenant,name,layout),await pages.editor(tenant,name,layout),await pages.layoutHistory(tenant,name,layout)];
    for(const version of await copies(name,layout))seen[name+layout+version]=await pages.version(tenant,name,layout,version);
   }
   return JSON.stringify(seen);
  };

  const before=await everything();
  // The tables as releases before this one have them, with full first copies: the move changes nothing shown.
  await db.query(`INSERT INTO md_page_layout_version_nodes(tenant_id,page_id,variant,version,component_key,component_type,label,region,visible,sort_order)
    SELECT v.tenant_id,v.page_id,v.variant,1,n.component_key,n.component_type,n.label,n.region,n.visible,n.sort_order FROM md_page_layout_versions v
    JOIN md_page_layout_version_nodes n ON n.tenant_id=v.tenant_id AND n.page_id=v.page_id AND n.variant='Desktop' AND n.version=1 WHERE v.desktop_seed;
   INSERT INTO md_page_layout_version_properties SELECT v.tenant_id,v.page_id,v.variant,1,p.component_key,p.property_path,p.value_kind,p.value_text FROM md_page_layout_versions v
    JOIN md_page_layout_version_properties p ON p.tenant_id=v.tenant_id AND p.page_id=v.page_id AND p.variant='Desktop' AND p.version=1 WHERE v.desktop_seed;
   UPDATE md_page_layout_versions SET desktop_seed=false,inherits_desktop=false,desktop_base_version=NULL WHERE desktop_seed;
   CREATE TABLE old_settings AS SELECT * FROM md_page_layout_version_properties;
   DROP VIEW md_page_layout_version_properties;DROP TABLE md_page_layout_property_values,md_page_property_names;
   ALTER TABLE md_page_layout_version_nodes DROP COLUMN node_id;ALTER TABLE old_settings RENAME TO md_page_layout_version_properties;
   ALTER TABLE md_page_layout_version_properties ADD PRIMARY KEY(tenant_id,page_id,variant,version,component_key,property_path)`);
  const audits=async()=>(await db.query<{n:number}>('SELECT count(*)::integer AS n FROM md_setup_audit_events')).rows[0].n;
  const written=await audits();
  const settings='SELECT * FROM md_page_layout_version_properties p WHERE EXISTS(SELECT 1 FROM md_page_layout_versions v WHERE v.tenant_id=p.tenant_id AND v.page_id=p.page_id AND v.variant=p.variant AND v.version=p.version AND (v.variant=\'Desktop\' OR v.version>1)) ORDER BY 1,2,3,4,5,6';
  const rows=(await db.query(settings)).rows;
  assert.deepEqual(await db.transaction(client=>applyPagePropertyStorage(client)),{moved:true,desktopCopies:9});
  assert.equal(await audits(),written,'the move writes no audit rows');
  assert.deepEqual((await db.query(settings)).rows,rows);
  assert.equal(await everything(),before);
  assert.deepEqual(await db.transaction(client=>applyPagePropertyStorage(client)),{moved:false,desktopCopies:0});
  assert.equal(await everything(),before);
  const after=await pages.metadata(tenant,'plain','Tablet');
  assert.equal(JSON.stringify(after.components),JSON.stringify(plain.components));

  // The old name reads and writes, as the previous release does after a failed deploy.
  const at="tenant_id=$1 AND page_id=(SELECT id FROM md_page_definitions WHERE tenant_id=$1 AND api_name='plain') AND variant='Desktop' AND version=2 AND component_key='b'";
  assert.equal((await db.query(`UPDATE md_page_layout_version_properties SET value_text='new' WHERE ${at} AND property_path='/props/text'`,[tenant])).rowCount,1);
  await db.query(`INSERT INTO md_page_layout_version_properties SELECT tenant_id,page_id,variant,version,component_key,'/props/brand~1new','number','4' FROM md_page_layout_version_nodes WHERE ${at}`,[tenant]);
  assert.deepEqual((await pages.metadata(tenant,'plain','Desktop')).components[1].properties,{navigatorName:'Nb',text:'new','brand/new':4});
  assert.equal((await db.query(`DELETE FROM md_page_layout_version_properties WHERE ${at} AND property_path='/props/brand~1new'`,[tenant])).rowCount,1);
  await assert.rejects(db.query(`INSERT INTO md_page_layout_version_properties VALUES($1,gen_random_uuid(),'Desktop',1,'x','/props','object',NULL)`,[tenant]),{code:'23503'});

  // Kept: first, live, draft, newest, what an app version uses and the Desktop copy a phone layout builds on.
  for(let index=0;index<4;index++)await design('phone','Desktop',blocks=>[...blocks,block('n'+index)]);
  assert.deepEqual(await copies('phone','Desktop'),[1,2,6]);
  const version=()=>recordAppVersion(db,tenant,'till',['plain','phone'],[],user);
  for(let index=1;index<=10;index++){
   await design('plain','Desktop',blocks=>[...blocks.filter(item=>item.id!=='v'),block('v',{index})]);
   await version();
   if(index===2)await db.query("UPDATE md_app_versions SET published=(version=2) WHERE tenant_id=$1",[tenant]);
  }
  assert.deepEqual((await listAppVersions(db,tenant,'till')).map(row=>row.version),[10,9,8,7,6,5,4,2,1],'the 7 newest, the first and the live one');
  assert.deepEqual(await copies('plain','Desktop'),[1,2,3,4,6,7,8,9,10,11,12]);
  for(const row of (await db.query<{page_version:number}>("SELECT page_version FROM md_app_version_pages WHERE tenant_id=$1 AND page_api='plain' AND layout_variant='Desktop'",[tenant])).rows)
   assert.ok((await pages.version(tenant,'plain','Desktop',row.page_version)).components.length);
  assert.equal((await db.query("SELECT 1 FROM md_setup_audit_events WHERE table_name IN ('md_page_layout_property_values','md_page_property_names')")).rowCount,0);

  // A restored older design is saved on under a number never used before.
  await pages.rollbackLayout(tenant,'plain','Desktop',4,user);await version();
  assert.ok((await copies('plain','Desktop')).includes(12));
  await design('plain','Desktop');assert.equal((await copies('plain','Desktop')).at(-1),13);

  // The version the running GO app was made from, whatever happened to that app since.
  const goApp=join(goRoot,'tenants',tenant,'apps','app1'),inGo=()=>db.transaction(client=>goVersionsInUse(client,tenant,'till'));
  const goVersion=(number:number,source?:number)=>{
   mkdirSync(join(goApp,'versions',String(number)),{recursive:true});writeFileSync(join(goApp,'versions',String(number),'live.json'),'{}');
   if(source)writeFileSync(join(goApp,'versions',String(number),'source.json'),JSON.stringify({appVersion:source,pages:[]}));
  };
  const running=(version:number,appVersion:number,builtAt=new Date().toISOString(),appApi='till')=>
   writeFileSync(join(goApp,'current.json'),JSON.stringify({version,appApi,tenantId:tenant,appId:'app1',appVersion,builtAt}));
  assert.deepEqual(await inGo(),[],'no GO app');
  goVersion(20);running(20,6);assert.deepEqual(await inGo(),[6],'published before versions named their source');
  goVersion(21,7);running(21,7);assert.deepEqual(await inGo(),[7],'the older one is no longer known, and holds nothing back');
  running(20,7,new Date(Date.now()+600_000).toISOString());assert.equal(await inGo(),null,'put back by hand to a version that names no source');
  goVersion(20,6);assert.deepEqual(await inGo(),[6,7],'every listed GO version keeps its own');
  running(20,6,undefined,'oldname');assert.deepEqual(await inGo(),[6,7],'published under a name the app no longer has');
  running(20,6);
  await db.query("INSERT INTO md_go_publish_reports(tenant_id,app_api,status,version,app_version,report) VALUES($1,'till','failed',22,11,'{}')",[tenant]);
  assert.deepEqual(await inGo(),[6,7],'a failed publish changes nothing');
  mkdirSync(join(goApp,'versions','.building-22'));assert.equal(await inGo(),null,'being built');
  const versions=async()=>(await listAppVersions(db,tenant,'till')).map(row=>row.version);
  const all=await versions();await version();assert.deepEqual(await versions(),[12,...all],'nothing is deleted while that is not known');
  rmSync(join(goApp,'versions','.building-22'),{recursive:true});
  for(let index=0;index<9;index++)await version();
  assert.deepEqual(await versions(),[21,20,19,18,17,16,15,7,6,2,1]);

  // The GO tab: from which save each version was made, and whether its pages can still be put back.
  const goRows=()=>listGoVersions(db,goRoot,tenant,'till');
  const at7=(await db.query<{page_version:number}>("SELECT page_version FROM md_app_version_pages WHERE tenant_id=$1 AND version=7 AND page_api='plain' AND layout_variant='Desktop'",[tenant])).rows[0].page_version;
  const source=(version:number,appVersion:number|null,pageVersion=at7)=>writeFileSync(join(goApp,'versions',String(version),'source.json'),
   JSON.stringify({appVersion,builtBy:user,pages:[{page:'plain',layout:'Desktop',version:pageVersion},{page:'receipt',layout:'Desktop',version:3}]}));
  source(21,7);
  let rows7=await goRows();
  assert.deepEqual(rows7.map(row=>[row.version,row.running,row.appVersion,row.canEdit]),[[21,false,7,true],[20,true,6,true]]);
  assert.ok(rows7[0]!.builtBy.includes('@'));assert.ok(rows7[0]!.pageList.some(page=>page.apiName==='plain'));
  assert.deepEqual(await listGoVersions(db,goRoot,randomUUID(),'till'),[],'another company sees nothing');
  source(21,7,at7+1);assert.equal((await goRows())[0]!.canEdit,false,'made from another copy of that page');
  source(21,5);assert.equal((await goRows())[0]!.canEdit,false,'that save is gone');
  source(21,null);assert.equal((await goRows())[0]!.canEdit,false,'not known');
  source(21,7);
  // Edit: the draft becomes exactly those copies, and what is live stays.
  const heads=async()=>(await db.query<{draft_version:number;published_version:number}>("SELECT h.draft_version,h.published_version FROM md_page_layout_heads h JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id WHERE h.tenant_id=$1 AND p.api_name='plain' AND h.variant='Desktop'",[tenant])).rows[0]!;
  const liveBefore=(await heads()).published_version;
  await restoreAppVersion(db,pages,tenant,'till',7,user);
  assert.equal((await heads()).published_version,liveBefore);
  assert.deepEqual((await pages.editor(tenant,'plain','Desktop')).components,(await pages.version(tenant,'plain','Desktop',at7)).components);

  // Versions published with Publish: the newest 7 stay, however many saves follow.
  await db.query('UPDATE md_app_versions SET ts_published=NULL,modified_at=created_at WHERE tenant_id=$1',[tenant]);
  await db.query("UPDATE md_app_versions SET modified_at=created_at+interval '1 hour' WHERE tenant_id=$1 AND version=15",[tenant]);
  await db.query(TS_PUBLISHED_FILL);
  const ts=async()=>(await listAppVersions(db,tenant,'till')).filter(row=>row.tsPublished).map(row=>row.version);
  assert.deepEqual(await ts(),[],'no TS build: published for GO only');
  await db.query("INSERT INTO md_app_standalone(tenant_id,app_api,version,hash,js) VALUES($1,'till',1,'x','')",[tenant]);
  await db.query('UPDATE md_app_versions SET ts_published=NULL WHERE tenant_id=$1',[tenant]);
  await db.query(TS_PUBLISHED_FILL);
  assert.deepEqual(await ts(),[15,2],'the live one, and the one that was live');
  for(let index=0;index<9;index++)await version();
  assert.deepEqual(await versions(),[30,29,28,27,26,25,24,15,7,6,2,1]);
  assert.deepEqual(await ts(),[15,2]);
  await assert.rejects(deleteAppVersion(db,tenant,'till',7),/GO version was made/);
  const live=async()=>(await listAppVersions(db,tenant,'till')).filter(row=>row.published).map(row=>row.version);
  await publishAppVersion(db,pages,tenant,'till',29,user,undefined,true);
  assert.deepEqual([await live(),await ts()],[[29],[15,2]],'an AppExchange app runs as GO');
  await publishAppVersion(db,pages,tenant,'till',28,user,async()=>{throw new Error('no build here');});
  assert.deepEqual([await live(),await ts()],[[28],[28,15,2]]);
  writeFileSync(join(goApp,'current.json'),'{');assert.equal(await inGo(),null,'cannot be read');
  process.env.GO_PUBLISH_ROOT=join(goRoot,'away');assert.equal(await inGo(),null,'the disk is away');process.env.GO_PUBLISH_ROOT=goRoot;

  // A deleted page leaves nothing behind.
  const gone=(await db.query<{id:string}>("SELECT id FROM md_page_definitions WHERE tenant_id=$1 AND api_name='empty'",[tenant])).rows[0].id;
  await db.transaction(client=>deletePagePermanently(client,tenant,gone,'empty'));
  assert.equal((await db.query('SELECT 1 FROM md_page_layout_property_values v WHERE NOT EXISTS(SELECT 1 FROM md_page_layout_version_nodes n WHERE n.node_id=v.node_id)')).rowCount,0);
  assert.equal((await db.query('SELECT 1 FROM md_page_layout_version_nodes WHERE page_id=$1',[gone])).rowCount,0);
 }finally{
  if(goBefore===undefined)delete process.env.GO_PUBLISH_ROOT;else process.env.GO_PUBLISH_ROOT=goBefore;
  rmSync(goRoot,{recursive:true,force:true});
  await db.pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
