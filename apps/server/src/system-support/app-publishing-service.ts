import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {AppRuntime} from '../system-files/app-runtime.js';
import type {ObjectDefinitionService} from '../system-files/object-definition.js';
import type {PageRuntime} from '../system-files/page-runtime.js';
import type {FlowRuntime} from '../system-files/flow-runtime.js';
import type {ComponentLibraryService} from './component-library-service.js';
import type {MetadataPackage,MetadataPackageService} from './metadata-package-service.js';
import {installAppAssets,seedAppLogo,storeAppAssets,withTenantAssets} from './app-package-assets.js';
import {packageDigest} from './metadata-package-service.js';
import {pageLayoutVariant} from '../system-files/page-layout-version-runtime.js';
import {PublishFormulaError} from '../page-compiler/source/publishedPageCode.js';
import {uniqueComponentNames} from './page-design-check.js';
import {PlatformTenantService} from '../system-files/platform-tenant-service.js';
import {connectorApps} from '../app-seeders/connector-apps.js';
import {connectionKey} from '../expression-engine/FormulaConnections.js';
import {loadConnectionSnapshot,systemConnectorKeys,connectorAppForKey} from './tenant-connections.js';
import {collectAppRequiredFields,fieldTypeChanges,inTenantSpelling,ensureAppRequiredFields,lockAppRequiredFields,parseRequiredObjects,
 requiredFieldsPlan,type SourceObject} from './app-required-fields.js';
import {editedTemplates,appContents,goAppVersion,storeCopyEdited,writeStoreVersion} from './store-app-pages.js';
import {publishAppVersion} from './app-version-service.js';
import {editionInstalled,otherEdition,type StoreEdition} from './store-editions.js';
import {findGoApp,goPublishRoot} from './go-publish-folder.js';
import {UserActionError} from './screen-pairing-service.js';
import {dropStandalone} from '../page-compiler/standalone/standaloneStore.js';
import {detectAppPrerequisites,parsePrerequisites,connectorInstallNeeded,
 type AppPrerequisite,type ConnectorPrerequisite} from './app-prerequisites.js';

/**
 * AppExchange publishing for tenant-authored apps.
 *
 * A OneEngine holder publishes an app built in their own tenant (objects, fields,
 * pages, components, flows, layouts, permission sets, navigation and home pages)
 * as a versioned, global catalogue app. Any licensed tenant can then install it:
 * metadata the tenant already has is reused (objects gain only missing fields),
 * everything else is created, and nothing the tenant owns is overwritten.
 * Credentials are never published: flow callouts resolve to the installing
 * tenant's own Named Credential by name (for example from the WhatsApp Connector).
 *
 * An app can have two listings (see store-editions.ts): its TS version and its GO version. The TS one
 * holds the version live with Publish, the GO one the version its running GO app was made from.
 * The package always holds that whole version: all its pages, popups, the print
 * templates they print and the flows they call. After install it is a normal published version.
 * A tenant that edited its copy keeps it: store updates are locked for that app.
 *
 * Prerequisites are detected at publish (see app-prerequisites.ts). On install,
 * a missing system connector is installed together with the app when the user
 * confirms ("Install both"); optional ones (guarded by CONNECTED()) never block.
 */
type Actor={tenant_id:string;user_id:string};
type Selection={objects:string[];pages:string[];components:string[];flows:string[];
 objectConfigurations:string[];permissionSets:string[]};
const API=/^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const RESERVED_SETS=['OneEngine','PlatformDeveloper','TenantDeveloper'];
const KEYS:Array<keyof Selection>=['objects','pages','components','flows','objectConfigurations','permissionSets'];

function list(value:unknown,key:string):string[]{
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>200||value.some(v=>typeof v!=='string'||!API.test(v)))
  throw new Error('Invalid publish selection: '+key);
 return [...new Set(value as string[])];
}
const packageApiFor=(appApi:string)=>('App_'+appApi).slice(0,128);

export class AppPublishingService{
 private readonly platform:PlatformTenantService;
 constructor(private readonly db:SqlPersistence,private readonly rbac:RbacEngine,
  private readonly apps:AppRuntime,private readonly packages:MetadataPackageService,
  private readonly definitions:ObjectDefinitionService,private readonly pages:PageRuntime,
  private readonly library:ComponentLibraryService,private readonly flows:FlowRuntime,
  /** Publish GO for an installed app version. Null: live; otherwise why it is not. */
  private readonly goLive:(actor:Actor,appApi:string,version:number)=>Promise<string|null>){
  this.platform=new PlatformTenantService(db,rbac);
 }

 /** A tenant-authored (not catalogue) app in the actor's tenant. */
 private async sourceApp(tenant:string,appApi:string){
  if(!API.test(appApi))throw new Error('Invalid app');
  const {rows}=await this.db.query<{id:string;api_name:string;label:string;description:string;brand_color:string}>(`
   SELECT a.id,m.api_name,m.label,m.description,m.brand_color FROM md_apps a
   JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
   WHERE m.api_name=$2 AND a.tenant_owner_id=$1 AND a.enabled=true`,[tenant,appApi]);
  if(!rows[0])throw new Error('App not found: only apps built in this tenant can be published');
  return rows[0];
 }
 /** One listing of the app. latest: this listing's version; newest: the highest of both. */
 private async publication(tenant:string,sourceAppId:string,edition:StoreEdition){
  const {rows}=await this.db.query<{app_id:string;api_name:string;package_api:string;latest:number|null;newest:number|null;listed:boolean;removed:boolean;installs:number}>(`
   SELECT p.app_id,a.api_name,p.package_api,CASE WHEN $3='GO' THEN p.go_listed ELSE p.listed END AS listed,
    (CASE WHEN $3='GO' THEN p.go_removed_at ELSE p.removed_at END IS NOT NULL) AS removed,
    (SELECT count(*)::int FROM md_app_installations i WHERE i.app_id=p.app_id AND (EXISTS(SELECT 1 FROM md_app_store_copies c
       WHERE c.tenant_id=i.tenant_id AND c.app_id=i.app_id AND c.edition=$3 AND c.installed)
      OR $3='TS' AND NOT EXISTS(SELECT 1 FROM md_app_store_copies c WHERE c.tenant_id=i.tenant_id AND c.app_id=i.app_id AND c.installed))) AS installs,
    (SELECT max(version) FROM md_app_package_versions v WHERE v.app_id=p.app_id AND v.edition=$3) AS latest,
    (SELECT max(version) FROM md_app_package_versions v WHERE v.app_id=p.app_id) AS newest
   FROM md_app_publications p JOIN md_apps a ON a.id=p.app_id
   WHERE p.source_tenant_id=$1 AND p.source_app_id=$2`,[tenant,sourceAppId,edition]);
  return rows[0];
 }

 /** Everything publishable in this tenant, with a suggested selection for the app. */
 async discover(actor:Actor,appApi:string,edition:StoreEdition='TS'){
  await this.platform.requirePlatform(actor.tenant_id,actor.user_id);
  const app=await this.sourceApp(actor.tenant_id,appApi);
  const [navigation,homes,objects,pages,components,flows,sets,published]=await Promise.all([
   this.db.query<{entry_type:string;api_name:string}>(`SELECT entry_type,api_name FROM md_tenant_app_navigation
    WHERE tenant_id=$1 AND app_id=$2 ORDER BY sort_order`,[actor.tenant_id,app.id]),
   this.db.query<{api_name:string}>(`SELECT p.api_name FROM md_app_home_pages h
    JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
    WHERE h.tenant_id=$1 AND h.app_id=$2`,[actor.tenant_id,app.id]),
   this.definitions.list(actor.tenant_id) as Promise<Array<Record<string,unknown>>>,
   this.pages.list(actor.tenant_id) as Promise<Array<Record<string,unknown>>>,
   this.library.list(actor.tenant_id,actor.user_id) as Promise<Array<Record<string,unknown>>>,
   this.flows.list(actor.tenant_id) as Promise<Array<Record<string,unknown>>>,
   this.db.query<{api_name:string;label:string|null}>(`SELECT api_name,label FROM md_permission_sets
    WHERE tenant_id=$1 AND NOT (api_name=ANY($2::text[])) ORDER BY api_name`,[actor.tenant_id,RESERVED_SETS]),
   this.publication(actor.tenant_id,app.id,edition)
  ]);
  const customObjects=objects.filter(o=>o.kind!=='System Object');
  const required=navigation.rows.filter(n=>n.entry_type==='App Page').map(n=>n.api_name)
   .concat(homes.rows.map(h=>h.api_name));
  const go=edition==='GO'?await goAppVersion(this.db,actor.tenant_id,app.api_name):undefined;
  const contents=await appContents(this.db,this.pages,actor.tenant_id,app.api_name,required,go);
  const appPages=new Set([...contents.pages,...contents.templates]);
  const appFlows=flows.filter(f=>['Active','Draft'].includes(String(f.status))
   &&(f.appApiName===app.api_name||contents.words.has(String(f.apiName))));
  const objectNames=new Set(customObjects.map(o=>String(o.apiName)));
  const suggestedObjects=new Set(navigation.rows.filter(n=>n.entry_type==='Object'&&objectNames.has(n.api_name))
   .map(n=>n.api_name));
  for(const flow of appFlows)if(typeof flow.triggerObject==='string'&&objectNames.has(flow.triggerObject))
   suggestedObjects.add(flow.triggerObject);
  const libraryNames=new Set(components.map(c=>String(c.apiName)));
  const suggestedComponents=new Set<string>();
  for(const name of libraryNames)if(contents.words.has(name))suggestedComponents.add(name);
  const item=(apiName:string,label:unknown,suggested:boolean)=>({apiName,label:String(label||apiName),suggested});
  return {
   app:{apiName:app.api_name,label:app.label,description:app.description},
   edition,
   published:published?.latest&&!published.removed?{appExchangeApiName:published.api_name,latestVersion:published.latest??0,
    listed:published.listed,installs:published.installs}:null,
   liveVersion:contents.liveVersion,
   /** GO listing: the number of the running GO app (App versions, GO tab). */
   goVersion:go?.goVersion??null,
   included:{pages:contents.pages,templates:contents.templates,missingTemplates:contents.missingTemplates},
   nextVersion:(published?.newest??0)+1,
   navigation:navigation.rows.map(n=>({type:n.entry_type,apiName:n.api_name})),
   available:{
    objects:customObjects.map(o=>item(String(o.apiName),o.label,suggestedObjects.has(String(o.apiName)))),
    objectConfigurations:customObjects.map(o=>item(String(o.apiName),o.label,suggestedObjects.has(String(o.apiName)))),
    pages:pages.map(p=>item(String(p.apiName),p.label??p.title,appPages.has(String(p.apiName)))),
    components:components.map(c=>item(String(c.apiName),c.label,suggestedComponents.has(String(c.apiName)))),
    flows:flows.filter(f=>['Active','Draft'].includes(String(f.status)))
     .map(f=>item(String(f.apiName),f.label,appFlows.includes(f))),
    permissionSets:sets.rows.map(p=>item(p.api_name,p.label,false))
   }
  };
 }

 /** Publish the next version of a tenant app to AppExchange. */
 async publish(actor:Actor,appApi:string,body:unknown,edition:StoreEdition='TS'){
  await this.platform.requirePlatform(actor.tenant_id,actor.user_id);
  if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('Invalid publish request');
  const x=body as Record<string,unknown>;
  const selection=Object.fromEntries(KEYS.map(k=>[k,list(x[k],k)])) as Selection;
  if(x.description!==undefined&&(typeof x.description!=='string'||x.description.length>4000))
   throw new Error('Invalid app description');
  const app=await this.sourceApp(actor.tenant_id,appApi);
  const existing=await this.publication(actor.tenant_id,app.id,edition);
  const version=x.version===undefined?(existing?.newest??0)+1:Number(x.version);
  if(!Number.isSafeInteger(version)||version<1||version<=(existing?.newest??0))
   throw new Error('Invalid version: must be greater than the published version '+(existing?.newest??0));
  const [navigation,homes,flows,library]=await Promise.all([
   this.db.query<{entry_type:'Object'|'App Page';api_name:string;sort_order:number}>(`
    SELECT entry_type,api_name,sort_order FROM md_tenant_app_navigation
    WHERE tenant_id=$1 AND app_id=$2 ORDER BY sort_order`,[actor.tenant_id,app.id]),
   this.db.query<{api_name:string;form_factor:string}>(`SELECT p.api_name,h.form_factor FROM md_app_home_pages h
    JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
    WHERE h.tenant_id=$1 AND h.app_id=$2`,[actor.tenant_id,app.id]),
   this.flows.list(actor.tenant_id) as Promise<Array<Record<string,unknown>>>,
   this.library.list(actor.tenant_id,actor.user_id) as Promise<Array<Record<string,unknown>>>
  ]);
  // Always the app's live version, complete: what the publisher ticked can only add to it.
  const go=edition==='GO'?await goAppVersion(this.db,actor.tenant_id,app.api_name):undefined;
  const contents=await appContents(this.db,this.pages,actor.tenant_id,app.api_name,[
   ...navigation.rows.filter(n=>n.entry_type==='App Page').map(n=>n.api_name),...homes.rows.map(h=>h.api_name)],go);
  if(contents.liveVersion===null)throw new Error(edition==='GO'?'Invalid publish: press Publish GO in App Studio first'
   :'Invalid publish: publish the app in App Studio first');
  const withOwn=(ticked:string[],own:Iterable<string>)=>[...new Set([...ticked,...own])];
  selection.pages=withOwn(selection.pages,[...contents.pages,...contents.templates]);
  selection.flows=withOwn(selection.flows,flows.filter(f=>['Active','Draft'].includes(String(f.status))
   &&(f.appApiName===app.api_name||contents.words.has(String(f.apiName)))).map(f=>String(f.apiName)));
  selection.components=withOwn(selection.components,library.map(c=>String(c.apiName)).filter(name=>contents.words.has(name)));
  const activeFlows=await this.db.query<{api_name:string}>(`SELECT DISTINCT api_name FROM md_flow_definitions
   WHERE tenant_id=$1 AND active=true AND archived=false AND api_name=ANY($2::text[])`,[actor.tenant_id,selection.flows]);
  const packageApi=existing?.package_api??packageApiFor(app.api_name);
  const manifest=await this.packages.export(actor.tenant_id,actor.user_id,{
   apiName:packageApi,label:app.label,version,type:'Unlocked',...selection
  },{portablePages:true,...(go?{pageVersions:go.layouts}:{})});
  await this.assertNoDesignErrors(actor.tenant_id,manifest.contents.pages);
  const prerequisites=await this.detectPrerequisites(actor.tenant_id,manifest.contents);
  // App field seeder: every Object and field the packaged pages and flows use (design only).
  const requiredFields=collectAppRequiredFields({pages:manifest.contents.pages,flows:manifest.contents.flows},
   await this.definitions.list(actor.tenant_id) as unknown as SourceObject[]);
  return this.db.transaction(async client=>{
   let appId=existing?.app_id;
   if(!appId){
    const clash=await client.query<{id:string;api_name:string}>('SELECT id,api_name FROM md_apps WHERE lower(api_name)=lower($1)',[app.api_name]);
    if(clash.rows[0]?.id===app.id){
     // An older app holds its plain name in the catalogue itself. It moves to the internal key new
     // apps get (the tenant's own name for it is unchanged), with its short links.
     const key='Tenant_'+actor.tenant_id.replace(/-/g,'')+'_'+app.api_name;
     const {rows:[links]}=await client.query<{links:unknown}>(
      "SELECT COALESCE(jsonb_agg(to_jsonb(r)||jsonb_build_object('app_api',$2::text)),'[]'::jsonb) AS links FROM md_app_route_aliases r WHERE app_api=$1",
      [clash.rows[0].api_name,key]);
     await client.query('DELETE FROM md_app_route_aliases WHERE app_api=$1',[clash.rows[0].api_name]);
     await client.query('UPDATE md_apps SET api_name=$2 WHERE id=$1',[app.id,key]);
     await client.query('INSERT INTO md_app_route_aliases SELECT * FROM jsonb_populate_recordset(NULL::md_app_route_aliases,$1::jsonb)',
      [JSON.stringify(links.links)]);
    }else if(clash.rowCount)throw new Error('Duplicate AppExchange app name: '+app.api_name+' is already in the catalogue');
    appId=(await client.query<{id:string}>(`INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id,app_type)
     VALUES($1,$2,true,NULL,'Application') RETURNING id`,[app.api_name,app.label])).rows[0].id;
    await client.query(`INSERT INTO md_app_publications(app_id,source_tenant_id,source_app_id,package_api,created_by)
     VALUES($1,$2,$3,$4,$5)`,[appId,actor.tenant_id,app.id,packageApi,actor.user_id]);
   }else{
    await client.query('UPDATE md_apps SET label=$2 WHERE id=$1',[appId,app.label]);
   }
   await client.query('UPDATE md_app_publications SET '+(edition==='GO'?'go_listed=true,go_removed_at':'listed=true,removed_at')+'=NULL WHERE app_id=$1',[appId]);
   await client.query(`INSERT INTO md_app_package_versions(app_id,version,published,description,brand_color,edition)
    VALUES($1,$2,true,$3,$4,$5)`,[appId,version,
    typeof x.description==='string'?x.description:app.description,app.brand_color,edition]);
   for(const n of navigation.rows)await client.query(`INSERT INTO md_app_package_navigation
    (app_id,version,entry_type,api_name,sort_order) VALUES($1,$2,$3,$4,$5)`,
    [appId,version,n.entry_type,n.api_name,n.sort_order]);
   // Home pages are packaged pages, applied after install (not legacy page templates).
   await client.query(`INSERT INTO md_app_package_manifests
    (app_id,version,metadata_package,activate_flows,home_pages,published_by,prerequisites,required_fields)
    VALUES($1,$2,$3::jsonb,$4::text[],$5::jsonb,$6,$7::jsonb,$8::jsonb)`,[appId,version,JSON.stringify(manifest),
    activeFlows.rows.map(r=>r.api_name),
    JSON.stringify(homes.rows.map(h=>({pageApi:h.api_name,formFactor:h.form_factor}))),actor.user_id,
    JSON.stringify(prerequisites),JSON.stringify(requiredFields)]);
   // The pictures its design uses travel with it (records, and their pictures, never do).
   await storeAppAssets(this.db,appId,actor.tenant_id,manifest.contents);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details)
    VALUES($1,$2,'app-exchange.published',$3::jsonb)`,[actor.tenant_id,actor.user_id,JSON.stringify({
     app:app.api_name,version,packageApi,digest:manifest.digest,
     counts:Object.fromEntries(KEYS.map(k=>[k,selection[k].length]))})]);
   return {appExchangeApiName:app.api_name,edition,version,packageApi,digest:manifest.digest,
    activateFlows:activeFlows.rows.map(r=>r.api_name),prerequisites,
    requiredFields:requiredFields.reduce((n,o)=>n+o.fields.length,0)};
  });
 }

 /** What is listed has no errors, so a company that installs it never meets one. */
 private async assertNoDesignErrors(tenant:string,packaged:MetadataPackage['contents']['pages']){
  const problems:string[]=[];
  for(const page of packaged as Array<Record<string,unknown>&{layouts?:Array<Record<string,unknown>>}>){
   const {layouts=[],...desktop}=page;
   for(const layout of [{...desktop,layoutVariant:'Desktop'},...layouts])
    problems.push(...(await this.pages.publishIssues(tenant,layout,pageLayoutVariant(layout.layoutVariant)))
     .map(issue=>String(page.apiName)+': '+issue));
  }
  if(problems.length)throw new PublishFormulaError([...new Set(problems)],'this app');
 }

 private async storeEntry(actor:Actor,appApi:string,edition:StoreEdition){
  await this.platform.requirePlatform(actor.tenant_id,actor.user_id);
  const app=await this.sourceApp(actor.tenant_id,appApi);
  const entry=await this.publication(actor.tenant_id,app.id,edition);
  if(!entry?.latest||entry.removed)throw new Error('App is not in AppExchange: '+app.label);
  return entry;
 }
 /** Hide the app from the store, or show it again. Tenants that installed it keep it. */
 async setListed(actor:Actor,appApi:string,listed:unknown,edition:StoreEdition='TS'){
  if(typeof listed!=='boolean')throw new Error('Invalid store setting');
  const entry=await this.storeEntry(actor,appApi,edition);
  await this.db.transaction(async client=>{
   await client.query('UPDATE md_app_publications SET '+(edition==='GO'?'go_listed':'listed')+'=$2 WHERE app_id=$1',[entry.app_id,listed]);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details)
    VALUES($1,$2,$3,$4::jsonb)`,[actor.tenant_id,actor.user_id,
    listed?'app-exchange.listed':'app-exchange.hidden',JSON.stringify({app:entry.api_name,edition})]);
  });
  return {listed};
 }
 /** Delete the app from the store: its stored packages go, installed copies stay. Publishing it
  * again continues the version numbers, so those tenants can still get a later update. */
 async removeFromStore(actor:Actor,appApi:string,edition:StoreEdition='TS'){
  const entry=await this.storeEntry(actor,appApi,edition);
  await this.db.transaction(async client=>{
   await client.query('UPDATE md_app_publications SET '+(edition==='GO'?'go_listed=false,go_removed_at':'listed=false,removed_at')+'=now() WHERE app_id=$1',[entry.app_id]);
   await client.query(`DELETE FROM md_app_package_manifests m USING md_app_package_versions v
    WHERE m.app_id=$1 AND v.app_id=m.app_id AND v.version=m.version AND v.edition=$2`,[entry.app_id,edition]);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details)
    VALUES($1,$2,'app-exchange.removed',$3::jsonb)`,[actor.tenant_id,actor.user_id,
    JSON.stringify({app:entry.api_name,edition,installs:entry.installs})]);
  });
  return {removed:true};
 }

 /** Latest published manifest of a catalogue app visible to this tenant, if any. */
 private async manifest(tenant:string,appApi:string,edition:StoreEdition){
  if(!API.test(appApi))throw new Error('Invalid app');
  const {rows}=await this.db.query<{app_id:string;version:number;metadata_package:MetadataPackage;
   activate_flows:string[];home_pages:Array<{pageApi:string;formFactor:string}>;prerequisites:unknown;
   required_fields:unknown;listed:boolean|null;own:boolean|null;installed:boolean;installed_version:number|null}>(`
   SELECT a.id AS app_id,v.version,mf.metadata_package,mf.activate_flows,mf.home_pages,mf.prerequisites,
    mf.required_fields,CASE WHEN $3='GO' THEN pub.go_listed ELSE pub.listed END AS listed,(pub.source_tenant_id=$1) AS own,
    -- Installed before copies were kept: it counts as the TS listing.
    (i.app_id IS NOT NULL AND (pub.app_id IS NULL OR c.app_id IS NOT NULL OR $3='TS' AND NOT EXISTS(SELECT 1 FROM md_app_store_copies o
      WHERE o.tenant_id=$1 AND o.app_id=a.id AND o.installed))) AS installed,
    COALESCE(c.store_version,CASE WHEN pub.app_id IS NULL OR NOT EXISTS(SELECT 1 FROM md_app_store_copies o
      WHERE o.tenant_id=$1 AND o.app_id=a.id) THEN iv.version END) AS installed_version FROM md_apps a
   LEFT JOIN md_app_publications pub ON pub.app_id=a.id
   LEFT JOIN md_app_installations i ON i.tenant_id=$1 AND i.app_id=a.id
   LEFT JOIN md_tenant_app_installed_versions iv ON iv.tenant_id=$1 AND iv.app_id=a.id
   LEFT JOIN md_app_store_copies c ON c.tenant_id=$1 AND c.app_id=a.id AND c.edition=$3 AND c.installed
   LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
   JOIN LATERAL (SELECT version FROM md_app_package_versions
    WHERE app_id=a.id AND published=true AND edition=$3 ORDER BY version DESC LIMIT 1) v ON true
   LEFT JOIN md_app_package_manifests mf ON mf.app_id=a.id AND mf.version=v.version
   WHERE COALESCE(m.api_name,a.api_name)=$2 AND a.enabled=true AND a.tenant_owner_id IS NULL`,[tenant,appApi,edition]);
  const found=rows[0];
  if(!found&&edition==='GO')throw new Error('App is not in AppExchange as a GO app');
  // Its own app: the company that built it already has the pages. Installing switches the app on again.
  if(found?.own)return undefined;
  if(found?.listed===false)throw new Error('App is not in AppExchange any more');
  if(!found?.metadata_package)return undefined;
  const required=parseRequiredObjects(found.required_fields);
  const {digest:_digest,...body}=found.metadata_package;
  const own=await inTenantSpelling(this.db,tenant,{body,required},
   [...required,...body.contents.objects as unknown as typeof required]);
  // Listed before names were made unique: two components with one name get their own here.
  const twice=own.value.body.contents.pages.map(page=>{
   const {layouts}=page as typeof page&{layouts?:Array<Record<string,unknown>&{components:unknown[]}>};
   return {...page,components:uniqueComponentNames(page.components as unknown[]),
    ...(layouts?{layouts:layouts.map(layout=>({...layout,components:uniqueComponentNames(layout.components)}))}:{})} as typeof page;
  });
  const renamed=JSON.stringify(twice)!==JSON.stringify(own.value.body.contents.pages);
  const {design,assets}=await withTenantAssets(this.db,found.app_id,tenant,
   {...own.value.body.contents,pages:twice});
  if(own.changed||renamed||assets.length){
   const adapted={...own.value.body,contents:design};
   found.metadata_package={...adapted,digest:packageDigest(adapted)};
   found.required_fields=own.value.required;
  }
  return {...found,assets};
 }
 /** Nothing left to add from this package. A higher number may be the other listing's: then this one counts
  * only when it was itself installed at this version. */
 private async packageCurrent(tenant:string,pkg:MetadataPackage,installedVersion:number|null){
  const {rows}=await this.db.query<{version:number;active:boolean}>(`SELECT version,active
   FROM md_metadata_package_installations WHERE tenant_id=$1 AND package_api=$2`,[tenant,pkg.package.apiName]);
  return !!rows[0]?.active&&(rows[0].version===pkg.package.version
   ||rows[0].version>pkg.package.version&&(installedVersion??0)>=pkg.package.version);
 }

 /** Prerequisites found in the publisher's pages and flows (nothing ticked by hand). */
 private async detectPrerequisites(tenant:string,contents:MetadataPackage['contents']){
  const [{rows:bindings},labels]=await Promise.all([
   this.db.query<{credential_name:string;api_name:string}>(`
    SELECT b.credential_name,a.api_name FROM md_connector_app_credentials b
    JOIN md_apps a ON a.id=b.app_id AND a.app_type='ConnectorApp' AND a.tenant_owner_id IS NULL
    WHERE b.tenant_id=$1`,[tenant]),
   this.connectorLabels()
  ]);
  const publisherBindings=new Map<string,string>();
  for(const row of bindings as Array<{credential_name:string;api_name:string}>){
   const code=connectorApps[row.api_name as keyof typeof connectorApps];
   if(code)publisherBindings.set(row.credential_name.toLowerCase(),connectionKey(code));
  }
  return detectAppPrerequisites(contents as Parameters<typeof detectAppPrerequisites>[0],{
   systemKeys:systemConnectorKeys(),publisherBindings,
   connectorFor:key=>{
    const appApi=connectorAppForKey(key);
    return appApi?{appApi,label:labels.get(appApi)??appApi}:undefined;
   }});
 }
 private async connectorLabels(){
  const {rows}=await this.db.query<{api_name:string;label:string}>(`SELECT api_name,label FROM md_apps
   WHERE app_type='ConnectorApp' AND tenant_owner_id IS NULL`);
  return new Map<string,string>(rows.map((row:{api_name:string;label:string})=>[row.api_name,row.label]));
 }

 /**
  * Where each prerequisite stands in the installing tenant, in plain words.
  * Status: connected | needs-keys | will-install | needs-licence | optional-missing | missing.
  * Also returns credential aliases so packaged flows find this tenant's
  * connector credential even when it has a different (legacy) name.
  */
 private async prerequisiteStatus(actor:Actor,items:AppPrerequisite[]){
  type Status='connected'|'needs-keys'|'will-install'|'needs-licence'|'optional-missing'|'missing';
  type Row={kind:AppPrerequisite['kind'];label:string;name:string;optional:boolean;status:Status;
   blocking:boolean;message:string;appApi?:string;licensed?:boolean;credentialNames:string[]};
  if(!items.length)return {items:[] as Row[],aliases:{} as Record<string,string>};
  const connectors=items.filter((item):item is ConnectorPrerequisite=>item.kind==='connector');
  const [snapshot,{rows:apps},{rows:credentials},canGrant]=await Promise.all([
   loadConnectionSnapshot(this.db,actor.tenant_id),
   this.db.query<{api_name:string;installed:boolean;licensed:boolean;credential_name:string|null}>(`
    SELECT a.api_name,(i.app_id IS NOT NULL) AS installed,
     (COALESCE(e.active,false) AND (e.expires_at IS NULL OR e.expires_at>now())) AS licensed,
     b.credential_name
    FROM md_apps a
    LEFT JOIN md_app_installations i ON i.tenant_id=$1 AND i.app_id=a.id
    LEFT JOIN md_app_entitlements e ON e.tenant_id=$1 AND e.app_id=a.id
    LEFT JOIN md_connector_app_credentials b ON b.tenant_id=$1 AND b.app_id=a.id
    WHERE a.api_name=ANY($2::text[]) AND a.enabled=true AND a.tenant_owner_id IS NULL`,
    [actor.tenant_id,connectors.map(item=>item.appApi)]),
   this.db.query<{name:string;enabled:boolean}>(`SELECT name,enabled FROM md_named_credentials
    WHERE tenant_id=$1`,[actor.tenant_id]),
   connectors.length?this.rbac.allowed(actor.tenant_id,actor.user_id,'Licence','manage'):Promise.resolve(false)
  ]);
  type AppRow={api_name:string;installed:boolean;licensed:boolean;credential_name:string|null};
  const byApp=new Map<string,AppRow>((apps as AppRow[]).map((row:AppRow)=>[row.api_name,row]));
  const existing=new Map(credentials.map(row=>[connectionKey(row.name),row]));
  const aliases:Record<string,string>={};
  const rows:Row[]=items.map(item=>{
   if(item.kind==='connector'){
    const app=byApp.get(item.appApi);
    const what=item.optional?'Optional: turns on the '+item.label.replace(/\s*Connector$/i,'')+' features in this app.'
     :'Required by this app.';
    if(app?.installed){
     // Point the app's credential names at this tenant's own connector credential.
     if(app.credential_name)for(const name of item.credentialNames)
      if(name!==app.credential_name)aliases[name]=app.credential_name;
     const connected=snapshot.systemConnected.includes(item.key);
     return {kind:'connector',label:item.label,name:item.key,optional:item.optional,appApi:item.appApi,
      credentialNames:item.credentialNames,status:connected?'connected':'needs-keys',blocking:false,
      message:connected?item.label+' is connected.':item.label+' is installed. Enter its keys to use it. '+what};
    }
    if(!connectorInstallNeeded(item))return {kind:'connector',label:item.label,name:item.key,optional:true,
     appApi:item.appApi,credentialNames:item.credentialNames,status:'optional-missing',blocking:false,
     message:item.label+' is not installed. '+what+' Install it any time.'};
    // Installed with this app: its new credential uses the reserved onesys_ name.
    const fresh='onesys_'+connectionKey(connectorApps[item.appApi as keyof typeof connectorApps]??item.key);
    for(const name of item.credentialNames)if(name!==fresh)aliases[name]=fresh;
    const licensed=!!app?.licensed;
    if(!app||(!licensed&&!canGrant))return {kind:'connector',label:item.label,name:item.key,optional:item.optional,
     appApi:item.appApi,credentialNames:item.credentialNames,licensed,status:'needs-licence',blocking:true,
     message:item.label+' needs a licence before it can be installed with this app. '+what};
    return {kind:'connector',label:item.label,name:item.key,optional:item.optional,appApi:item.appApi,
     credentialNames:item.credentialNames,licensed,status:'will-install',blocking:false,
     message:'Also installs '+item.label+'. Enter its keys afterwards. '+what};
   }
   const key=connectionKey(item.name);
   const label='HTTP callout "'+item.name+'"';
   const own=existing.get(key);
   // The tenant may have written the name in other capitals.
   if(own?.enabled&&own.name!==item.name)aliases[item.name]=own.name;
   const row={kind:'callout' as const,label,name:item.name,credentialNames:[item.name]};
   if(snapshot.customConnected.includes(key))return {...row,optional:item.optional,status:'connected',blocking:false,
    message:label+' is connected.'};
   if(own?.enabled)return {...row,optional:item.optional,status:'needs-keys',blocking:false,
    message:label+' exists. Enter its keys to use it.'};
   if(item.optional&&!item.usedByFlows)return {...row,optional:true,status:'optional-missing',blocking:false,
    message:label+' is not set up. Optional: the matching features stay hidden until you create it.'};
   if(own)return {...row,optional:false,status:'missing',blocking:true,message:'Switch on '+label+' before installing this app.'};
   // A flow or page names a connection that must exist: an empty one is added, for the tenant to fill in.
   return {...row,optional:false,status:'will-install',blocking:false,
    message:'Adds '+label+' without an address or keys. Enter your own afterwards in Setup → Named Credentials.'};
  });
  return {items:rows,aliases};
 }

 /** An installed app the tenant edited gets no store updates (they would replace its work). */
 private async updateLocked(tenant:string,appApi:string,
  found:{app_id:string;version:number;installed:boolean;installed_version:number|null},alongside:boolean){
  // The first install of one listing beside an edited copy of the other would replace that work too.
  return (found.installed?found.version>(found.installed_version??0):alongside)
   &&await storeCopyEdited(this.db,tenant,found.app_id,appApi);
 }
 /** What installing this app will do in the actor's tenant. */
 async preview(actor:Actor,appApi:string,edition:StoreEdition='TS'){
  const found=await this.manifest(actor.tenant_id,appApi,edition);
  if(!found)return {packaged:false as const};
  const pkg=found.metadata_package;
  const upToDate=await this.packageCurrent(actor.tenant_id,pkg,found.installed_version);
  const alongside=await editionInstalled(this.db,actor.tenant_id,found.app_id,otherEdition(edition));
  const locked=await this.updateLocked(actor.tenant_id,appApi,found,alongside);
  const prerequisites=await this.prerequisiteStatus(actor,parsePrerequisites(found.prerequisites));
  const preview=upToDate?null:await this.packages.preview(actor.tenant_id,actor.user_id,pkg,
   {credentialAliases:prerequisites.aliases,alongside,alsoRequired:parseRequiredObjects(found.required_fields)});
  // Credentials of connectors installed together with the app are not "missing".
  const covered=new Set(prerequisites.items.filter(item=>item.status==='will-install')
   .flatMap(item=>item.credentialNames));
  const missingDependencies=(preview?.missingDependencies??[])
   .filter(item=>!(item.type==='named-credential'&&covered.has(item.apiName)));
  const owned=new Set(preview?[...preview.reused].map(r=>r.type+':'+r.apiName):[]);
  const create=(type:string,names:string[])=>names.filter(n=>!owned.has(type+':'+n));
  const c=pkg.contents;
  const prerequisitesBlock=prerequisites.items.some(item=>item.blocking);
  const required=parseRequiredObjects(found.required_fields);
  const own=await this.definitions.list(actor.tenant_id) as unknown as SourceObject[];
  const fields=requiredFieldsPlan(required,own);
  const changes=await fieldTypeChanges(this.db,actor.tenant_id,required,own);
  fields.conflicts=fields.conflicts.filter(item=>!changes.has(item.apiName));
  const packageFields=new Set(preview?.addedFields??[]);
  return {packaged:true as const,version:found.version,upToDate,locked,
   canInstall:!locked&&!prerequisitesBlock&&fields.conflicts.length===0
    &&(upToDate||!!preview&&missingDependencies.length===0&&preview.conflicts.length===0),
   create:{objects:create('object',c.objects.map(o=>o.apiName)),pages:create('page',c.pages.map(p=>p.apiName)),
    components:create('component',c.components.map(x=>x.apiName)),flows:create('flow',(c.flows??[]).map(f=>f.apiName)),
    permissionSets:create('permission-set',(c.permissionSets??[]).map(p=>p.apiName))},
   reused:preview?.reused??[],
   addedFields:[...packageFields,...fields.addFields.filter(name=>!packageFields.has(name))],
   missingDependencies,conflicts:[...(preview?.conflicts??[]),...fields.conflicts],
   activateFlows:found.activate_flows,
   prerequisites:prerequisites.items.map(({credentialNames:_names,licensed:_licensed,...item})=>item)};
 }

 /**
  * Install or upgrade an app. Catalogue apps with a published manifest get their
  * metadata upserted first, then the app (navigation, home pages, version) is
  * installed and the publisher's active flows are activated, all in one SQL
  * transaction. Apps without a manifest keep the existing install path.
  * With installPrerequisites, missing system connectors the app needs are
  * licensed (when the user may grant licences) and installed first, in the
  * same transaction. Their keys are entered afterwards by the user.
  */
 async install(actor:Actor,appApi:string,seed?:Parameters<AppRuntime['install']>[2],
  options:{installPrerequisites?:boolean;edition?:StoreEdition}={}){
  const edition=options.edition??'TS';
  const found=await this.manifest(actor.tenant_id,appApi,edition);
  if(!found){
   await this.apps.install(actor.tenant_id,appApi,seed,actor.user_id);
   // Uninstalling forgot the start page of the company's own app: its live version still knows it.
   await this.db.query(`INSERT INTO md_app_home_pages(tenant_id,app_id,form_factor,page_id)
    SELECT m.tenant_id,m.app_id,'desktop',p.id FROM md_tenant_app_metadata m
    JOIN md_apps a ON a.id=m.app_id AND a.tenant_owner_id=m.tenant_id
    JOIN md_app_versions v ON v.tenant_id=m.tenant_id AND v.app_api=m.api_name AND v.published=true
    JOIN md_page_definitions p ON p.tenant_id=m.tenant_id AND p.api_name=v.home_page AND p.enabled=true
    WHERE m.tenant_id=$1 AND m.api_name=$2
     AND NOT EXISTS(SELECT 1 FROM md_app_home_pages h WHERE h.tenant_id=m.tenant_id AND h.app_id=m.app_id)`,[actor.tenant_id,appApi]);
   return {packaged:false,flowWarnings:[]};
  }
  // The other listing, installed too: this install only adds, and what that one runs stays.
  const alongside=await editionInstalled(this.db,actor.tenant_id,found.app_id,otherEdition(edition));
  const keepPublished=alongside&&edition==='GO';
  if(await this.updateLocked(actor.tenant_id,appApi,found,alongside))
   throw new Error('App update locked: this app was edited in your workspace, so store updates would replace your changes');
  // Written on a first install and on an update; never over a copy the tenant edited.
  const write=(!found.installed||found.version>(found.installed_version??0))
   &&!await storeCopyEdited(this.db,actor.tenant_id,found.app_id,appApi);
  let appVersion:number|null=null;
  const installed=await this.db.transaction(async()=>{
   const pkg=found.metadata_package;
   const items=parsePrerequisites(found.prerequisites);
   let prerequisites=await this.prerequisiteStatus(actor,items);
   const blocking=prerequisites.items.filter(item=>item.blocking);
   if(blocking.length)throw new Error(blocking.map(item=>item.message).join(' '));
   const pending=prerequisites.items.filter(item=>item.status==='will-install');
   const connectors=pending.filter(item=>item.kind==='connector');
   if(connectors.length&&!options.installPrerequisites)
    throw new Error('Install '+connectors.map(item=>item.label).join(', ')+' first, or confirm installing it with this app.');
   for(const item of pending){
    if(!item.appApi){
     // No address and no key: it counts as not connected, and calls nothing, until the tenant fills it in.
     await this.db.query(`INSERT INTO md_named_credentials(tenant_id,name,label,protocol,base_url,auth_type,header_name,enabled)
      VALUES($1,$2,$2,'HTTPS','https://not-set-up.invalid/','Bearer','',true) ON CONFLICT(tenant_id,name) DO NOTHING`,
      [actor.tenant_id,item.name]);
     continue;
    }
    if(!item.licensed){
     await this.rbac.require(actor.tenant_id,actor.user_id,'Licence','manage');
     await this.db.query(`INSERT INTO md_app_entitlements(tenant_id,app_id,active,expires_at)
      SELECT $1,a.id,true,NULL FROM md_apps a
      WHERE a.api_name=$2 AND a.app_type='ConnectorApp' AND a.tenant_owner_id IS NULL AND a.enabled=true
      ON CONFLICT(tenant_id,app_id) DO UPDATE SET active=true,expires_at=NULL`,[actor.tenant_id,item.appApi]);
     await this.db.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details)
      VALUES($1,$2,'ConnectorLicenceGranted',$3::jsonb)`,[actor.tenant_id,actor.user_id,
      JSON.stringify({connector:item.appApi,reason:'app-prerequisite',app:appApi})]);
    }
    await this.apps.install(actor.tenant_id,item.appApi);
   }
   if(pending.length)prerequisites=await this.prerequisiteStatus(actor,items);
   await installAppAssets(this.db,found.app_id,actor,found.assets);
   await seedAppLogo(this.db,found.app_id,actor.tenant_id,found.metadata_package.contents);
   let result:Record<string,unknown>|null=null;
   const keep=await editedTemplates(this.db,actor.tenant_id,found.app_id,pkg.contents.pages.map(page=>page.apiName));
   const required=parseRequiredObjects(found.required_fields);
   const mine=keepPublished?new Set((await this.db.query<{api_name:string}>(`SELECT api_name FROM md_page_definitions
    WHERE tenant_id=$1 AND enabled=true AND api_name=ANY($2::text[])`,[actor.tenant_id,pkg.contents.pages.map(page=>page.apiName)])).rows.map(row=>row.api_name)):[];
   if(!(await this.packageCurrent(actor.tenant_id,pkg,found.installed_version)))
    result=await this.packages.install(actor.tenant_id,actor.user_id,pkg,
     {credentialAliases:prerequisites.aliases,permissionSetsLater:true,layoutsLater:write,alongside,keepPages:new Set([...keep,...mine]),alsoRequired:required}) as unknown as Record<string,unknown>;
   // App field seeder: missing Objects / fields are created, existing ones left as they are.
   const seeded=await ensureAppRequiredFields(this.definitions,actor.tenant_id,required);
   await this.apps.install(actor.tenant_id,appApi,seed,actor.user_id,found.version);
   if(result)await this.packages.installPermissionSets(actor.tenant_id,actor.user_id,pkg,
    (result.reused??[]) as Array<{type:string;apiName:string}>);
   // Locked while the app is installed; uninstall removes the locks.
   await lockAppRequiredFields(this.db,actor.tenant_id,found.app_id,required);
   // Keep a home page the tenant already chose; otherwise use the publisher's.
   for(const home of found.home_pages)await this.db.query(`
    INSERT INTO md_app_home_pages(tenant_id,app_id,form_factor,page_id)
    SELECT $1,$2,$3,p.id FROM md_page_definitions p
    WHERE p.tenant_id=$1 AND p.api_name=$4 AND p.enabled=true
    ON CONFLICT(tenant_id,app_id,form_factor) DO NOTHING`,
    [actor.tenant_id,found.app_id,home.formFactor,home.pageApi]);
   const flowWarnings:string[]=[];
   for(const name of found.activate_flows){
    try{
     const flow=await this.flows.loadEditor(actor.tenant_id,name) as Record<string,unknown>;
     if(flow.status==='Active')continue;
     await this.flows.saveEditor(actor.tenant_id,actor.user_id,name,{...flow,status:'Active'});
    }catch(error){
     flowWarnings.push(name+': '+(error instanceof Error?error.message:'could not be activated'));
    }
   }
   if(write)appVersion=await writeStoreVersion(this.db,this.pages,actor,
    {id:found.app_id,api:appApi,storeVersion:found.version},pkg,
    (await this.db.query<{api_name:string}>(`SELECT api_name FROM md_tenant_app_navigation
     WHERE tenant_id=$1 AND app_id=$2 AND entry_type='App Page' ORDER BY sort_order`,
     [actor.tenant_id,found.app_id])).rows.map(row=>row.api_name),found.home_pages[0]?.pageApi??'',
    new Set(result?.writtenPages as string[]??[]),keep,{edition,both:alongside,keepPublished});
   else await this.db.query(`UPDATE md_app_store_copies SET installed=true WHERE tenant_id=$1 AND app_id=$2 AND edition=$3`,
    [actor.tenant_id,found.app_id,edition]);
   return {packaged:true,version:found.version,keptTemplates:[...keep].sort(),reused:result?.reused??[],
    addedFields:[...new Set([...(result?.addedFields as string[]??[]),...seeded.addedFields])],flowWarnings,
    skippedFields:[...new Set([...(result?.skippedFields as string[]??[]),...seeded.skippedFields])],
    installedConnectors:connectors.map(item=>item.label),
    needsKeys:prerequisites.items.filter(item=>item.status==='needs-keys').map(item=>item.label)};
  });
  // Live straight away, as what was installed: the TS listing builds the company's TS app (/<app>), the
  // GO listing its GO app (/<app>_go). A problem never undoes the install.
  let publishWarning:string|undefined;
  if(appVersion!==null)try{
   if(edition==='TS'){
    const {standalone}=await publishAppVersion(this.db,this.pages,actor.tenant_id,appApi,appVersion,actor.user_id);
    if(standalone.error)publishWarning=standalone.error;
   }else{
    // With the TS version installed too, that one stays the version live with Publish.
    if(!keepPublished)await publishAppVersion(this.db,this.pages,actor.tenant_id,appApi,appVersion,actor.user_id,undefined,true);
    const problem=await this.goLive(actor,appApi,appVersion);
    if(problem)publishWarning=problem;
   }
  }catch(error){publishWarning=error instanceof Error?error.message:'could not be published';}
  return {...installed,edition,appVersion,...(publishWarning?{publishWarning}:{})};
 }

 /** Uninstall one listing. With the other one installed too only this one stops: its GO app no longer runs, or
  * its TS builds go; the pages, records and licence stay for the other. The last one uninstalls the app.
  * An app built in this company is never uninstalled here: that would take it out of App Studio too. */
 async uninstall(actor:Actor,appApi:string,edition?:StoreEdition){
  if((await this.db.query(`SELECT 1 FROM md_apps a JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
   WHERE m.api_name=$2 AND a.tenant_owner_id=$1`,[actor.tenant_id,appApi])).rowCount)
   throw new UserActionError('This app was made in your company, so it cannot be uninstalled here',409);
  const {rows:[app]}=await this.db.query<{id:string}>(`SELECT a.id FROM md_apps a
   JOIN md_app_installations i ON i.app_id=a.id AND i.tenant_id=$1
   LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
   WHERE COALESCE(m.api_name,a.api_name)=$2 AND a.tenant_owner_id IS NULL`,[actor.tenant_id,appApi]);
  const both=app&&edition&&await editionInstalled(this.db,actor.tenant_id,app.id,edition)
   &&await editionInstalled(this.db,actor.tenant_id,app.id,otherEdition(edition));
  if(!both)await this.apps.uninstall(actor.tenant_id,appApi);
  else if(edition==='GO'){
   const root=goPublishRoot();
   await (root?await findGoApp(root,actor.tenant_id,appApi):null)?.folder.stop();
  }else await dropStandalone(this.db,actor.tenant_id,appApi);
  if(app)await this.db.query(`UPDATE md_app_store_copies SET installed=false
   WHERE tenant_id=$1 AND app_id=$2 AND (edition=$3 OR NOT $4)`,[actor.tenant_id,app.id,edition??'TS',Boolean(both)]);
 }
}
