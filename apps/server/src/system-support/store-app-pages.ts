import {findGoApp,goPublishRoot} from './go-publish-folder.js';
import type {StoreEdition} from './store-editions.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {PageRuntime} from '../system-files/page-runtime.js';
import type {MetadataPackage} from './metadata-package-service.js';
import {recordAppVersion} from './app-version-service.js';

/**
 * The pages of an AppExchange app, on both sides of the store.
 *
 * Publisher: an app's package holds every page of its live App Studio version, the popups those
 * pages open and the print templates they print. Nothing is ticked by hand, so nothing is missed.
 * Tenant: the installed pages become a normal App Studio version, ready to publish. A tenant that
 * has edited its copy keeps it: store updates never write over it.
 */
const VARIANTS=['Desktop','Tablet','Mobile','Custom'] as const;
type Variant=typeof VARIANTS[number];
/** What decides a page's part in the app is its saved type, never its name. */
const APP_TYPES=['App Page','In-Screen Page'];
const TEMPLATE='Print Template';

/** Pages opened with SCREEN(...) and templates printed with PRINT(...) / CREATEPDF(...). */
export function pageTargets(text:string):{screens:string[];templates:string[]}{
 const find=(names:string)=>[...new Set([...text.matchAll(
  new RegExp('\\b(?:'+names+')\\s*\\(\\s*(?:\\\\?["\'])?([A-Za-z][A-Za-z0-9_]*)','gi'))].map(match=>match[1]))];
 return {screens:find('SCREEN'),templates:find('PRINT|CREATEPDF')};
}

export type AppContents={liveVersion:number|null;pages:string[];templates:string[];missingTemplates:string[];words:Set<string>};

/** The app version the running GO app was made from, with the layout versions it has ('page/Variant');
 * null when no GO app runs, or its saved version is not known any more. */
export async function goAppVersion(db:Pick<SqlPersistence,'query'>,tenant:string,app:string,
 root=goPublishRoot()):Promise<{version:number;goVersion:number;layouts:Map<string,number>}|null>{
 const running=root?await findGoApp(root,tenant,app):null;
 const version=running?(await running.folder.source(running.current.version,running.current))?.appVersion:null;
 if(!running||!Number.isInteger(version))return null;
 const {rows}=await db.query<{page_api:string;layout_variant:string;page_version:number}>(`SELECT page_api,layout_variant,page_version
  FROM md_app_version_pages WHERE tenant_id=$1 AND app_api=$2 AND version=$3`,[tenant,app,version]);
 return rows.length?{version:version as number,goVersion:running.current.version,
  layouts:new Map(rows.map(row=>[row.page_api+'/'+row.layout_variant,row.page_version]))}:null;
}

/** Everything the app's live version shows or prints, read from its published layouts; or everything one
 * saved version does (go: the one its GO app runs), read from that version's own layouts. */
export async function appContents(db:Pick<SqlPersistence,'query'>,pages:Pick<PageRuntime,'metadata'|'version'>,
 tenant:string,app:string,required:readonly string[],go?:{version:number;layouts:ReadonlyMap<string,number>}|null):Promise<AppContents>{
 const live=go!==undefined?{rows:go?[{version:go.version}]:[]}:await db.query<{version:number}>(
  'SELECT version FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2 AND published=true',[tenant,app]);
 const liveVersion=live.rows[0]?.version??null;
 const listed=liveVersion===null?[]:(await db.query<{page_api:string}>(`SELECT DISTINCT page_api FROM md_app_version_pages
  WHERE tenant_id=$1 AND app_api=$2 AND version=$3`,[tenant,app,liveVersion])).rows.map(row=>row.page_api);
 const types=new Map((await db.query<{api_name:string;page_type:string}>(`SELECT p.api_name,d.page_type
  FROM md_page_definitions p JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
  WHERE p.tenant_id=$1 AND p.enabled=true`,[tenant])).rows.map(row=>[row.api_name,row.page_type]));
 const found=new Set<string>(),missing=new Set<string>(),words=new Set<string>();
 const queue=[...new Set([...listed,...required])].filter(name=>types.has(name));
 while(queue.length){
  const name=queue.shift()!;
  if(found.has(name))continue;
  found.add(name);
  const layouts:unknown[]=[];
  const own=[...go?.layouts.keys()??[]].some(key=>key.startsWith(name+'/'));
  for(const variant of VARIANTS){
   const version=go?.layouts.get(name+'/'+variant);
   if(own&&!version)continue;
   layouts.push((version?await pages.version(tenant,name,variant,version):await pages.metadata(tenant,name,variant)).components);
  }
  const text=JSON.stringify(layouts);
  for(const word of text.match(/[A-Za-z][A-Za-z0-9_]*/g)??[])words.add(word);
  const targets=pageTargets(text);
  for(const target of targets.screens)if(types.get(target)==='In-Screen Page')queue.push(target);
  for(const target of targets.templates){
   if(types.get(target)===TEMPLATE)queue.push(target);else if(!types.has(target))missing.add(target);
  }
 }
 const all=[...found].sort();
 return {liveVersion,pages:all.filter(name=>types.get(name)!==TEMPLATE),
  templates:all.filter(name=>types.get(name)===TEMPLATE),missingTemplates:[...missing].sort(),words};
}

/** True when the tenant changed its copy after the store last wrote it: a newer or other live
 * version, or saved page changes. Store updates are then locked for that app. */
export async function storeCopyEdited(db:Pick<SqlPersistence,'query'>,tenant:string,appId:string,app:string):Promise<boolean>{
 const [store,versions]=await Promise.all([
  // One row per installed listing (TS, GO): the newest is what the pages hold now.
  db.query<{app_version:number}>('SELECT app_version FROM md_app_store_copies WHERE tenant_id=$1 AND app_id=$2 ORDER BY app_version DESC',[tenant,appId]),
  db.query<{latest:number|null;live:number|null}>(`SELECT max(version) AS latest,max(version) FILTER (WHERE published) AS live
   FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2`,[tenant,app])]);
 const {latest,live}=versions.rows[0]??{latest:null,live:null};
 const written=store.rows[0]?.app_version;
 if(written===undefined)return latest!==null;
 if(latest!==written||(live!==null&&!store.rows.some(row=>row.app_version===live)))return true;
 const drafts=await db.query(`SELECT 1 FROM md_app_version_pages v
  JOIN md_page_definitions p ON p.tenant_id=v.tenant_id AND p.api_name=v.page_api
  JOIN md_page_layout_heads h ON h.tenant_id=p.tenant_id AND h.page_id=p.id AND h.variant=v.layout_variant
  WHERE v.tenant_id=$1 AND v.app_api=$2 AND v.version=$3 AND h.draft_version IS DISTINCT FROM v.page_version LIMIT 1`,
  [tenant,app,written]);
 return Boolean(drafts.rowCount);
}

/** Print templates the company changed after the store last wrote them. Its own receipt stays its own,
 * with every later update too (own_templates). */
export async function editedTemplates(db:Pick<SqlPersistence,'query'>,tenant:string,appId:string,names:readonly string[]):Promise<Set<string>>{
 return new Set((await db.query<{api_name:string}>(`SELECT DISTINCT p.api_name FROM (SELECT max(written_at) AS written_at
   FROM md_app_store_copies WHERE tenant_id=$1 AND app_id=$2) s
  JOIN md_page_definitions p ON p.tenant_id=$1 AND p.enabled=true AND p.api_name=ANY($3::text[])
  JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id AND d.page_type=$4
  JOIN md_page_layout_heads h ON h.tenant_id=p.tenant_id AND h.page_id=p.id
  JOIN md_page_layout_versions v ON v.tenant_id=h.tenant_id AND v.page_id=h.page_id AND v.variant=h.variant
   AND v.version IN (h.draft_version,h.published_version)
  WHERE v.created_at>s.written_at OR EXISTS(SELECT 1 FROM md_app_store_copies c
   WHERE c.tenant_id=$1 AND c.app_id=$2 AND p.api_name=ANY(c.own_templates))`,[tenant,appId,[...names],TEMPLATE])).rows.map(row=>row.api_name));
}

type PackagedPage=MetadataPackage['contents']['pages'][number]&{layouts?:Array<Record<string,unknown>>};
/** Write the package's pages as drafts and record them as the tenant's next App Studio version.
 * Runs inside the install transaction. Pages the tenant already owned are left alone. */
export async function writeStoreVersion(db:SqlPersistence,pages:PageRuntime,actor:{tenant_id:string;user_id:string},
 app:{id:string;api:string;storeVersion:number},pkg:MetadataPackage,menu:readonly string[],home:string,
 /** Pages this same install has just saved: only their layouts are left to write. */
 saved:ReadonlySet<string>,
 /** The company's own versions of print templates: not written over. */
 keep:ReadonlySet<string>,
 /** Which listing this is; both: the other one is installed too; keepPublished: that other one is live from
  * the pages' published design, so that stays as it is. */
 listing:{edition:StoreEdition;both:boolean;keepPublished:boolean}):Promise<number>{
 const tenant=actor.tenant_id;
 const owned=new Set((await db.query<{component_api:string}>(`SELECT component_api FROM md_metadata_package_components
  WHERE tenant_id=$1 AND package_api=$2 AND component_type='page' AND component_state='Active'`,
  [tenant,pkg.package.apiName])).rows.map(row=>row.component_api));
 const names:string[]=[];
 for(const page of pkg.contents.pages as PackagedPage[]){
  const type=String((page as Record<string,unknown>).pageType);
  if(APP_TYPES.includes(type))names.push(page.apiName);
  if(!owned.has(page.apiName)||keep.has(page.apiName))continue;
  const {layouts=[],...base}=page;
  const current=await pages.metadata(tenant,page.apiName) as unknown as Record<string,unknown>;
  if(!saved.has(page.apiName)&&!listing.keepPublished){
   await pages.save(tenant,page.apiName,{...base,revision:current.revision,
    activationAssignments:current.activationAssignments});
  }
  const desktop={...base,layoutVariant:'Desktop'} as Record<string,unknown>;
  // A device layout the publisher no longer has of its own shows the Desktop design again.
  const packaged=new Set((layouts as Array<Record<string,unknown>>).map(layout=>layout.layoutVariant));
  const stale=(await db.query<{variant:string}>(`SELECT h.variant FROM md_page_layout_heads h
   JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
   WHERE h.tenant_id=$1 AND p.api_name=$2 AND h.variant<>'Desktop' AND (h.published_version IS NOT NULL OR $3)`,[tenant,page.apiName,listing.both])).rows
   .filter(row=>!packaged.has(row.variant)).map(row=>({...desktop,layoutVariant:row.variant}));
  for(const layout of [desktop,...layouts,...stale] as Array<Record<string,unknown>>){
   const variant=layout.layoutVariant as Variant;
   // Inside the install's own transaction, on the newest draft: there is no other edit to check for.
   await pages.writeLayoutDraft(tenant,page.apiName,variant,{...layout,apiName:page.apiName,label:page.label,
    activationAssignments:current.activationAssignments,draftRevision:undefined,desktopDraftRevision:undefined},actor.user_id);
   // Templates are not part of a version's page list: they go live with the app's own publish.
   if(type===TEMPLATE)await pages.publishLayout(tenant,page.apiName,variant,undefined,actor.user_id,true,false);
  }
 }
 const version=await recordAppVersion(db,tenant,app.api,names,[],actor.user_id,menu,home);
 await db.query(`INSERT INTO md_app_store_copies(tenant_id,app_id,store_version,app_version,own_templates,edition) VALUES($1,$2,$3,$4,$5::text[],$6)
  ON CONFLICT(tenant_id,app_id,edition) DO UPDATE SET store_version=EXCLUDED.store_version,app_version=EXCLUDED.app_version,
  own_templates=EXCLUDED.own_templates,installed=true,written_at=now()`,[tenant,app.id,app.storeVersion,version,[...keep],listing.edition]);
 return version;
}
