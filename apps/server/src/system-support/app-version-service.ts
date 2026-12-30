import type {Express,Request,Response,NextFunction} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {PageRuntime} from '../system-files/page-runtime.js';
import {pageLayoutVariant} from '../system-files/page-layout-version-runtime.js';
import {PublishFormulaError} from '../page-compiler/source/publishedPageCode.js';
import {answerWhenReady} from './long-answer.js';
import {uniqueComponentNames} from './page-design-check.js';
import {rebuildStandalone,type StandaloneBuilder} from '../page-compiler/standalone/standaloneStore.js';
import {assertMetadataPackageEditable} from './metadata-package-service.js';
import {deletePagePermanently} from './page-permanent-delete.js';
import {pageTargets} from './store-app-pages.js';
import {assertPrintTemplateUnused} from './print-template-lock.js';
import type {PoolClient} from 'pg';
import {existsSync} from 'node:fs';
import {prunePageVersions} from './page-property-storage.js';
import {goPublishRoot,goSources} from './go-publish-folder.js';
import {exportInventoryCsv,inventoryDefinitions,type InventoryPage} from './page-inventory-csv.js';

/**
 * App versions: every Save of an app (from Page Builder) records which saved revision of each
 * page layout the app had, plus the broken links found then. The last 7 are kept, and always the
 * first, the live one, the last 7 published with Publish and those the listed GO versions were made
 * from; page copies no kept version uses are deleted. Publishing a version makes exactly those page revisions live; a
 * version with broken links cannot be published. Page revisions themselves are the existing
 * immutable md_page_layout_versions rows, so a version stores references, not copies.
 */
export {APP_VERSION_DDL} from './app-version-ddl.js';

export const APP_VERSIONS_KEPT=7;
const apiName=/^[A-Za-z][A-Za-z0-9_]*$/;
type Actor={tenant_id:string;user_id:string};
type Handler=(req:Request&{actor?:Actor},res:Response)=>Promise<void>;
const route=(handler:Handler)=>(req:Request,res:Response,next:NextFunction)=>{
 Promise.resolve(handler(req as Request&{actor?:Actor},res)).catch(next);
};
const actorOf=(req:Request&{actor?:Actor}):Actor=>{
 if(!req.actor?.tenant_id||!req.actor.user_id)throw new Error('Authenticated tenant required');
 return req.actor;
};

export type AppVersionRow={version:number;published:boolean;
 /** Made live with Publish at some time (the TS app); a save, or one used for Publish GO only, was not. */
 tsPublished:boolean;errorCount:number;errors:string[];pages:number;
 /** The version's pages: menu pages in menu order first, then popups. */
 pageList:{apiName:string;menu:boolean}[];homePage:string;
 createdAt:string;createdBy:string;modifiedAt:string;modifiedBy:string};
export type BrokenLinkInput={page:string;component:string;message:string};

/** Broken links arrive from the builder; kept short and as plain text lines. */
export function errorLines(input:unknown):string[]{
 if(!Array.isArray(input))return [];
 return input.slice(0,200).flatMap(item=>{
  if(!item||typeof item!=='object')return [];
  const {page,component,message}=item as Record<string,unknown>;
  const text=[page,component,message].map(part=>String(part??'').replace(/[\r\n\t]+/g,' ').trim().slice(0,160))
   .filter(Boolean).join(' · ');
  return text?[text]:[];
 });
}

export async function listAppVersions(db:SqlPersistence,tenant:string,app:string):Promise<AppVersionRow[]>{
 const {rows}=await db.query<{version:number;published:boolean;ts_published:boolean|null;error_count:number;error_text:string;home_page:string;
  created_at:Date;modified_at:Date;created_email:string|null;modified_email:string|null}>(`
  SELECT v.version,v.published,v.ts_published,v.error_count,v.error_text,v.home_page,
   v.created_at,v.modified_at,c.email AS created_email,m.email AS modified_email
  FROM md_app_versions v
  LEFT JOIN md_users c ON c.tenant_id=v.tenant_id AND c.id=v.created_by
  LEFT JOIN md_users m ON m.tenant_id=v.tenant_id AND m.id=v.modified_by
  WHERE v.tenant_id=$1 AND v.app_api=$2 ORDER BY v.version DESC`,[tenant,app]);
 const pageRows=(await db.query<{version:number;page_api:string;menu_position:number|null}>(`
  SELECT version,page_api,MIN(menu_position) AS menu_position FROM md_app_version_pages
  WHERE tenant_id=$1 AND app_api=$2 GROUP BY version,page_api`,[tenant,app])).rows;
 const listOf=(version:number)=>pageRows.filter(row=>row.version===version)
  .sort((a,b)=>(a.menu_position??1e9)-(b.menu_position??1e9)||a.page_api.localeCompare(b.page_api))
  .map(row=>({apiName:row.page_api,menu:row.menu_position!==null}));
 return rows.map(row=>{
  const pageList=listOf(row.version);
  return {version:row.version,published:row.published,tsPublished:row.ts_published===true,errorCount:row.error_count,
   errors:row.error_text?row.error_text.split('\n'):[],pages:pageList.length,pageList,homePage:row.home_page??'',
   createdAt:new Date(row.created_at).toISOString(),createdBy:row.created_email??'',
   modifiedAt:new Date(row.modified_at).toISOString(),modifiedBy:row.modified_email??''};
 });
}

/** The app versions the listed GO versions were made from; null when the running one's cannot be said for certain. */
export async function goVersionsInUse(client:Pick<PoolClient,'query'>,tenant:string,app:string):Promise<number[]|null>{
 const root=goPublishRoot();
 if(!root||!existsSync(root)){
  // This process cannot see the GO apps (the worker, or a disk that is away): are there any?
  const {rowCount}=await client.query('SELECT 1 FROM md_go_publish_reports WHERE tenant_id=$1 LIMIT 1',[tenant]);
  return rowCount?null:[];
 }
 try{
  const running=await goSources(root,tenant),own=app.toLowerCase();
  // A GO app published under a name the app no longer has counts for every app of the tenant.
  const names=new Set((await client.query<{app:string}>('SELECT DISTINCT lower(app_api) AS app FROM md_app_versions WHERE tenant_id=$1',[tenant])).rows.map(row=>row.app));
  const mine=[...running].filter(([name])=>name===own||!names.has(name)).map(([,versions])=>versions);
  return mine.includes(null)?null:[...new Set((mine as number[][]).flat())];
 }catch(error){
  console.error('The running GO app could not be read; no version of '+app+' is deleted',error);
  return null;
 }
}
/** Keep the newest versions (and always the first, the live one, the newest published with Publish and those the
 * listed GO versions were made from; all of them when that is not known), then wipe for good the pages deleted
 * in App Studio that no kept version of any app still uses. */
export async function pruneAppVersions(client:PoolClient,tenant:string,app:string):Promise<void>{
 const inGo=await goVersionsInUse(client,tenant,app);
 if(inGo)await client.query(`DELETE FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2 AND published=false
  AND version NOT IN (SELECT version FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2
   ORDER BY version DESC LIMIT $3)
  AND version NOT IN (SELECT version FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2 AND ts_published
   ORDER BY version DESC LIMIT $3)
  AND version>(SELECT min(version) FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2)
  AND NOT version=ANY($4::integer[])`,[tenant,app,APP_VERSIONS_KEPT,inGo]);
 await purgeDeletedPages(client,tenant);
 await prunePageVersions(client,tenant);
}
async function purgeDeletedPages(client:PoolClient,tenant:string):Promise<void>{
 const {rows}=await client.query<{page_api:string;page_id:string|null;enabled:boolean|null}>(`
  SELECT d.page_api,p.id AS page_id,p.enabled FROM md_app_deleted_pages d
  LEFT JOIN md_page_definitions p ON p.tenant_id=d.tenant_id AND p.api_name=d.page_api
  WHERE d.tenant_id=$1 AND NOT EXISTS(SELECT 1 FROM md_app_version_pages v
   WHERE v.tenant_id=d.tenant_id AND v.page_api=d.page_api)`,[tenant]);
 for(const row of rows){
  // Still hidden and used by no kept version: nothing can bring it back, so it goes for good.
  if(row.page_id&&row.enabled===false)await deletePagePermanently(client,tenant,row.page_id,row.page_api);
  await client.query('DELETE FROM md_app_deleted_pages WHERE tenant_id=$1 AND page_api=$2',[tenant,row.page_api]);
 }
}

/** Record the app as saved now: the current draft revision of every layout of its pages, its
 * menu order (menu: App Page names in order) and its start page. */
export async function recordAppVersion(db:SqlPersistence,tenant:string,app:string,pageNames:readonly string[],
 errors:readonly string[],actor:string,menu:readonly string[]=[],home=''):Promise<number>{
 const menuNames=[...new Set(menu.filter(name=>apiName.test(name)))].slice(0,500);
 const names=[...new Set([...menuNames,...pageNames.filter(name=>apiName.test(name))])].slice(0,500);
 const start=apiName.test(home)?home:'';
 return db.transaction(async client=>{
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['md_app_versions:'+tenant+':'+app]);
  const heads=names.length?(await client.query<{api_name:string;variant:string;draft_version:number}>(`
   SELECT p.api_name,h.variant,h.draft_version FROM md_page_layout_heads h
   JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
   WHERE h.tenant_id=$1 AND p.api_name=ANY($2::text[]) AND p.enabled=true AND h.draft_version IS NOT NULL
   -- A save of one of these pages waits: it may not delete the copy this version is about to name.
   ORDER BY h.page_id,h.variant FOR SHARE OF h`,
   [tenant,names])).rows:[];
  const next=(await client.query<{next:number}>(`SELECT COALESCE(MAX(version),0)+1 AS next
   FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2`,[tenant,app])).rows[0].next;
  await client.query(`INSERT INTO md_app_versions(tenant_id,app_api,version,error_count,error_text,created_by,modified_by,home_page)
   VALUES($1,$2,$3,$4,$5,$6,$6,$7)`,[tenant,app,next,errors.length,errors.join('\n'),actor,start]);
  for(const head of heads){
   const position=menuNames.indexOf(head.api_name);
   await client.query(`INSERT INTO md_app_version_pages
    (tenant_id,app_api,version,page_api,layout_variant,page_version,menu_position) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [tenant,app,next,head.api_name,head.variant,head.draft_version,position<0?null:position]);
  }
  await pruneAppVersions(client,tenant,app);
  return next;
 });
}

/**
 * Two components of one page with the same name (an old import): the page is saved again, which
 * gives the second one its own name. Pages without any are not touched.
 */
export async function repairComponentNames(db:SqlPersistence,pages:PageRuntime,tenant:string,actor:string):Promise<string[]>{
 const {rows}=await db.query<{api_name:string;variant:string}>(`SELECT p.api_name,h.variant
  FROM md_page_definitions p JOIN md_page_layout_heads h ON h.tenant_id=p.tenant_id AND h.page_id=p.id
  JOIN md_page_layout_version_properties v ON v.tenant_id=h.tenant_id AND v.page_id=h.page_id
   AND v.variant=h.variant AND v.version=h.draft_version AND v.property_path='/props/navigatorName'
  WHERE p.tenant_id=$1 AND p.enabled=true AND btrim(COALESCE(v.value_text,''))<>''
   AND NOT EXISTS(SELECT 1 FROM md_metadata_package_components c JOIN md_metadata_package_installations i
    ON i.tenant_id=c.tenant_id AND i.package_api=c.package_api AND i.active AND i.package_type='Managed'
    WHERE c.tenant_id=p.tenant_id AND c.component_type='page' AND c.component_api=p.api_name)
  GROUP BY p.api_name,h.variant
  HAVING count(*)>count(DISTINCT regexp_replace(lower(btrim(v.value_text)),'[ -]+','_','g'))
  ORDER BY p.api_name,(h.variant<>'Desktop')`,[tenant]);
 for(const row of rows){
  const variant=pageLayoutVariant(row.variant);
  const page=await pages.editor(tenant,row.api_name,variant) as unknown as Record<string,unknown>&{components:unknown[]};
  await pages.saveLayoutDraft(tenant,row.api_name,variant,{...page,desktopDraftRevision:undefined,
   components:uniqueComponentNames(page.components)},actor);
 }
 return rows.map(row=>row.api_name+'.'+row.variant);
}

/** App Studio page bar ×, applied on Save: the page is hidden (not wiped) while a kept version
 * still uses it, so Restore can bring it back. Wiped for good when none does. */
export async function deleteAppPage(db:SqlPersistence,tenant:string,app:string,page:string,actor:string):Promise<void>{
 if(!apiName.test(page))throw new Error('Invalid Page API name');
 await assertMetadataPackageEditable(db,tenant,'page',page);
 await db.transaction(async client=>{
  const found=await client.query<{id:string;page_type:string|null}>(`SELECT p.id,d.page_type FROM md_page_definitions p
   LEFT JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
   WHERE p.tenant_id=$1 AND p.api_name=$2`,[tenant,page]);
  if(!found.rowCount)throw new Error('Page not found');
  if(found.rows[0].page_type==='Record Page')throw new Error('Record pages are not deleted from App Studio');
  await assertPrintTemplateUnused(client,tenant,page);
  await client.query('UPDATE md_page_definitions SET enabled=false WHERE tenant_id=$1 AND id=$2',[tenant,found.rows[0].id]);
  await client.query(`UPDATE md_lightning_page_details SET status='Draft' WHERE tenant_id=$1 AND page_id=$2`,
   [tenant,found.rows[0].id]);
  await client.query(`INSERT INTO md_app_deleted_pages(tenant_id,app_api,page_api,deleted_by) VALUES($1,$2,$3,$4)
   ON CONFLICT(tenant_id,page_api) DO UPDATE SET app_api=EXCLUDED.app_api,deleted_by=EXCLUDED.deleted_by,deleted_at=now()`,
   [tenant,app,page,actor]);
  await purgeDeletedPages(client,tenant);
 });
}

/** Restore: the app goes back to that version in the builder (nothing goes live). Deleted pages
 * come back, each page's draft becomes the revision the version had, and the caller sets the
 * app's menu and start page to what the version had. Pages wiped earlier are listed as missing. */
export async function restoreAppVersion(db:SqlPersistence,pages:PageRuntime,tenant:string,app:string,
 version:number,actor:string):Promise<{menu:string[];popups:string[];home:string;missing:string[]}>{
 const found=await db.query<{home_page:string}>(`SELECT home_page FROM md_app_versions
  WHERE tenant_id=$1 AND app_api=$2 AND version=$3`,[tenant,app,version]);
 if(!found.rowCount)throw new Error('App version not found');
 const {rows}=await db.query<{page_api:string;layout_variant:string;page_version:number;menu_position:number|null;
  page_id:string|null;enabled:boolean|null;draft_version:number|null}>(`
  SELECT a.page_api,a.layout_variant,a.page_version,a.menu_position,p.id AS page_id,p.enabled,h.draft_version
  FROM md_app_version_pages a
  LEFT JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND p.api_name=a.page_api
  LEFT JOIN md_page_layout_heads h ON h.tenant_id=p.tenant_id AND h.page_id=p.id AND h.variant=a.layout_variant
  WHERE a.tenant_id=$1 AND a.app_api=$2 AND a.version=$3 ORDER BY a.page_api,a.layout_variant`,[tenant,app,version]);
 const missing=[...new Set(rows.filter(row=>!row.page_id).map(row=>row.page_api))];
 const present=rows.filter(row=>row.page_id);
 for(const name of new Set(present.filter(row=>row.enabled===false).map(row=>row.page_api))){
  await assertMetadataPackageEditable(db,tenant,'page',name);
  await db.transaction(async client=>{
   await client.query('UPDATE md_page_definitions SET enabled=true WHERE tenant_id=$1 AND api_name=$2',[tenant,name]);
   await client.query('DELETE FROM md_app_deleted_pages WHERE tenant_id=$1 AND page_api=$2',[tenant,name]);
  });
 }
 for(const row of present){
  if(row.draft_version===row.page_version)continue;
  await pages.rollbackLayout(tenant,row.page_api,pageLayoutVariant(row.layout_variant),row.page_version,actor);
 }
 const position=new Map<string,number|null>();
 for(const row of present)position.set(row.page_api,row.menu_position??position.get(row.page_api)??null);
 const menu=[...position].filter(([,at])=>at!==null).sort((a,b)=>(a[1] as number)-(b[1] as number)).map(([name])=>name);
 const popups=[...position].filter(([,at])=>at===null).map(([name])=>name).sort();
 const home=menu.includes(found.rows[0].home_page)?found.rows[0].home_page:(menu[0]??'');
 return {menu,popups,home,missing};
}

/** Delete one saved version. The published (Live) version and those a listed GO version was made from are never deleted. */
export async function deleteAppVersion(db:SqlPersistence,tenant:string,app:string,version:number):Promise<void>{
 await db.transaction(async client=>{
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['md_app_versions:'+tenant+':'+app]);
  const found=await client.query<{published:boolean}>(`SELECT published FROM md_app_versions
   WHERE tenant_id=$1 AND app_api=$2 AND version=$3`,[tenant,app,version]);
  if(!found.rowCount)throw new Error('App version not found');
  if(found.rows[0].published)throw new Error('The live version cannot be deleted. Publish another version first.');
  const inGo=await goVersionsInUse(client,tenant,app);
  if(!inGo||inGo.includes(version))throw new Error(inGo?'A GO version was made from this version, so its pages are kept for that.'
   :'The GO app is being published or cannot be read. Try again later.');
  await client.query('DELETE FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2 AND version=$3',[tenant,app,version]);
  await purgeDeletedPages(client,tenant);
  await prunePageVersions(client,tenant);
 });
}

/** What publishing stored: the live version's own standalone build (or why it could not be built). */
export type PublishResult={standalone:{version:number|null;issues:string[];error:string|null}};

/** Make one saved app version live: each of its page layouts is restored as the draft (when it
 * is not already) and published. Pages already live at that revision are left alone.
 * The app's standalone build is rebuilt on EVERY publish, even when no page layout changed: a
 * fix to the build itself must reach the app on the next publish, not never. */
export async function publishAppVersion(db:SqlPersistence,pages:PageRuntime,tenant:string,app:string,
 version:number,actor:string,build?:StandaloneBuilder,
 /** An app from AppExchange: checked before it was listed, and run as its GO app (no TS build). */
 fromStore=false):Promise<PublishResult>{
 const found=await db.query<{error_count:number}>(`SELECT error_count FROM md_app_versions
  WHERE tenant_id=$1 AND app_api=$2 AND version=$3`,[tenant,app,version]);
 if(!found.rowCount)throw new Error('App version not found');
 const errors=found.rows[0].error_count;
 if(errors>0)throw new Error('Fix the '+errors+' broken link'+(errors===1?'':'s')+' in this version before publishing it');
 const {rows}=await db.query<{page_api:string;layout_variant:string;page_version:number;
  draft_version:number|null;published_version:number|null}>(`
  SELECT a.page_api,a.layout_variant,a.page_version,h.draft_version,h.published_version
  FROM md_app_version_pages a
  JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND p.api_name=a.page_api AND p.enabled=true
  LEFT JOIN md_page_layout_heads h ON h.tenant_id=p.tenant_id AND h.page_id=p.id AND h.variant=a.layout_variant
  WHERE a.tenant_id=$1 AND a.app_api=$2 AND a.version=$3 ORDER BY a.page_api,a.layout_variant`,[tenant,app,version]);
 const hidden=await db.query<{page_api:string}>(`SELECT DISTINCT a.page_api FROM md_app_version_pages a
  LEFT JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND p.api_name=a.page_api
  WHERE a.tenant_id=$1 AND a.app_api=$2 AND a.version=$3 AND (p.id IS NULL OR p.enabled=false)`,[tenant,app,version]);
 if(hidden.rowCount)throw new Error('This version uses deleted pages ('+hidden.rows.map(row=>row.page_api).join(', ')
  +'). Restore it first, save, then publish.');
 // App Studio: a page belongs to the app it is built in; nothing is assigned by hand. Every App
 // page and popup of the version is made the app's own (App Default, every device) if it is not yet.
 await db.query(`INSERT INTO md_lightning_page_activation
   (tenant_id,page_id,assignment_id,scope,app_api,desktop,phone,tablet,custom,sort_order)
  SELECT p.tenant_id,p.id,'app-studio-'||$2,'App Default',$2,true,true,true,true,
   COALESCE((SELECT MAX(x.sort_order)+1 FROM md_lightning_page_activation x WHERE x.tenant_id=p.tenant_id AND x.page_id=p.id),0)
  FROM md_page_definitions p
  JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
  WHERE p.tenant_id=$1 AND p.enabled=true AND d.page_type IN ('App Page','In-Screen Page')
   AND p.api_name IN (SELECT page_api FROM md_app_version_pages WHERE tenant_id=$1 AND app_api=$2 AND version=$3)
   AND NOT EXISTS(SELECT 1 FROM md_lightning_page_activation a WHERE a.tenant_id=p.tenant_id AND a.page_id=p.id AND a.app_api=$2)
  ON CONFLICT DO NOTHING`,[tenant,app,version]);
 // Formula errors on any page stop the whole publish, before anything goes live.
 const problems:string[]=[];
 if(!fromStore){
  const printed=new Set<string>();
  for(const row of rows){
   const variant=pageLayoutVariant(row.layout_variant);
   const page=await pages.version(tenant,row.page_api,variant,row.page_version);
   for(const name of pageTargets(JSON.stringify((page as {components?:unknown}).components??[])).templates)printed.add(name);
   problems.push(...(await pages.publishIssues(tenant,page,variant)).map(issue=>row.page_api+': '+issue));
  }
  // The receipts and labels it prints go live with it.
  const templates=(await db.query<{api_name:string;variant:string;draft_version:number}>(`SELECT p.api_name,h.variant,h.draft_version
   FROM md_page_definitions p JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id AND d.page_type='Print Template'
   JOIN md_page_layout_heads h ON h.tenant_id=p.tenant_id AND h.page_id=p.id AND h.variant='Desktop' AND h.draft_version IS NOT NULL
   WHERE p.tenant_id=$1 AND p.enabled=true AND p.api_name=ANY($2::text[]) ORDER BY p.api_name`,[tenant,[...printed]])).rows;
  for(const row of templates){
   const page=await pages.version(tenant,row.api_name,'Desktop',row.draft_version);
   problems.push(...(await pages.publishIssues(tenant,page,'Desktop')).map(issue=>row.api_name+': '+issue));
  }
 }
 if(problems.length)throw new PublishFormulaError([...new Set(problems)],'this app version');
 for(const row of rows){
  if(row.published_version===row.page_version&&row.draft_version===row.page_version)continue;
  const variant=pageLayoutVariant(row.layout_variant);
  await assertMetadataPackageEditable(db,tenant,'page',row.page_api);
  if(row.draft_version!==row.page_version)await pages.rollbackLayout(tenant,row.page_api,variant,row.page_version,actor);
    await pages.publishLayout(tenant,row.page_api,variant,row.page_version,actor,true,!fromStore);
 }
 await db.transaction(async client=>{
  await client.query(`UPDATE md_app_versions SET published=(version=$3),
   ts_published=ts_published IS TRUE OR (version=$3 AND $5::boolean),
   modified_by=CASE WHEN version=$3 OR published THEN $4::uuid ELSE modified_by END,
   modified_at=CASE WHEN version=$3 OR published THEN now() ELSE modified_at END
   WHERE tenant_id=$1 AND app_api=$2`,[tenant,app,version,actor,!fromStore]);
  await pruneAppVersions(client,tenant,app);
 });
  if(fromStore)return {standalone:{version:null,issues:[],error:null}};
  await pages.rebuildAppPackage(tenant,app);
 // Always, after the version is live: the app link opens this build, and publishing with no page
 // change used to leave the app with no build at all (version 0, "publish it" forever).
 const standalone=await rebuildStandalone(db,{tenantId:tenant,appApi:app,
  loadPage:(page,variant)=>pages.metadata(tenant,page,variant)},build);
 return {standalone:{version:standalone.build?.version??null,
  issues:standalone.build?.issues??[],error:standalone.error}};
}

export function registerAppVersionRoutes(app:Express,db:SqlPersistence,rbac:RbacEngine,pages:PageRuntime){
 const appName=(req:Request)=>{
  const name=String(req.params.apiName??'');
  if(!apiName.test(name))throw new Error('Invalid App API name');
  return name;
 };
 app.get('/api/metadata/apps/:apiName/versions',route(async(req,res)=>{
  const actor=actorOf(req),name=appName(req);
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'read');
  res.setHeader('Cache-Control','private, no-store');
  res.json({versions:await listAppVersions(db,actor.tenant_id,name)});
 }));
 /** One CSV of the whole app as it was in that version: every page, in the layout it opens in
  * (its default layout; all saved layouts when none is set). Same columns as Upload CSV. */
 app.get('/api/metadata/apps/:apiName/versions/:version/inventory',route(async(req,res)=>{
  const actor=actorOf(req),name=appName(req);
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'read');
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
  const version=Number(req.params.version);
  if(!Number.isSafeInteger(version)||version<1)throw new Error('Invalid app version');
  const {rows}=await db.query<{page_api:string;layout_variant:string;page_version:number;default_layout:string|null}>(`
   SELECT a.page_api,a.layout_variant,a.page_version,d.creation_layout_variant AS default_layout
   FROM md_app_version_pages a
   JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND p.api_name=a.page_api
   LEFT JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
   WHERE a.tenant_id=$1 AND a.app_api=$2 AND a.version=$3
   ORDER BY a.menu_position NULLS LAST,a.page_api,a.layout_variant`,[actor.tenant_id,name,version]);
  if(!rows.length)throw new Error('App version not found');
  let csv='';
  for(const row of rows.filter(item=>!item.default_layout||item.default_layout===item.layout_variant)){
   const variant=pageLayoutVariant(row.layout_variant);
   const page=await pages.version(actor.tenant_id,row.page_api,variant,row.page_version) as unknown as InventoryPage;
   const part=exportInventoryCsv(page,await inventoryDefinitions(db,actor.tenant_id,page.components,variant),variant)
    .replace(/\r?\n$/,'');
   const cut=part.search(/\r?\n/);
   if(!csv)csv=part;else if(cut>=0)csv+='\r\n'+part.slice(cut).replace(/^\r?\n/,'');
  }
  res.setHeader('Cache-Control','private, no-store');
  res.json({csv:csv+'\r\n'});
 }));
 // The code download lives in app-code-export.ts: it returns the same rows and adds the
 // published code of every Print Template the app PRINTs.
 app.post('/api/metadata/apps/:apiName/versions',route(async(req,res)=>{
  const actor=actorOf(req),name=appName(req);
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  const pageNames=Array.isArray(req.body?.pages)?req.body.pages.filter((item:unknown):item is string=>typeof item==='string'):[];
  await repairComponentNames(db,pages,actor.tenant_id,actor.user_id);
  const strings=(value:unknown)=>Array.isArray(value)?value.filter((item:unknown):item is string=>typeof item==='string'):[];
  const version=await recordAppVersion(db,actor.tenant_id,name,pageNames,errorLines(req.body?.errors),actor.user_id,
   strings(req.body?.menu),typeof req.body?.home==='string'?req.body.home:'');
  res.setHeader('Cache-Control','private, no-store');
  res.json({version,versions:await listAppVersions(db,actor.tenant_id,name)});
 }));
 app.post('/api/metadata/apps/:apiName/versions/:version/publish',route(async(req,res)=>{
  const actor=actorOf(req),name=appName(req);
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  const version=Number(req.params.version);
  if(!Number.isSafeInteger(version)||version<1)throw new Error('Invalid app version');
  res.setHeader('Cache-Control', 'private, no-store');
  await answerWhenReady(res,async()=>{
   const published=await publishAppVersion(db,pages,actor.tenant_id,name,version,actor.user_id);
   return {versions:await listAppVersions(db,actor.tenant_id,name),standalone:published.standalone};
  });
 }));
 const manage=async(req:Request&{actor?:Actor})=>{
  const actor=actorOf(req),name=appName(req);
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  return {actor,name};
 };
 const versionOf=(req:Request)=>{
  const version=Number(req.params.version);
  if(!Number.isSafeInteger(version)||version<1)throw new Error('Invalid app version');
  return version;
 };
 app.post('/api/metadata/apps/:apiName/versions/:version/restore',route(async(req,res)=>{
  const {actor,name}=await manage(req);
  const restored=await restoreAppVersion(db,pages,actor.tenant_id,name,versionOf(req),actor.user_id);
  res.setHeader('Cache-Control','private, no-store');
  res.json(restored);
 }));
 app.delete('/api/metadata/apps/:apiName/versions/:version',route(async(req,res)=>{
  const {actor,name}=await manage(req);
  await deleteAppVersion(db,actor.tenant_id,name,versionOf(req));
  res.setHeader('Cache-Control','private, no-store');
  res.json({versions:await listAppVersions(db,actor.tenant_id,name)});
 }));
 app.post('/api/metadata/apps/:apiName/pages/:pageApi/delete',route(async(req,res)=>{
  const {actor,name}=await manage(req);
  await deleteAppPage(db,actor.tenant_id,name,String(req.params.pageApi??''),actor.user_id);
  res.status(204).end();
 }));
}
