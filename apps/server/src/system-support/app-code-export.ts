import type {Express,NextFunction,Request,Response} from 'express';
import {deflateRawSync} from 'node:zlib';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {appPackageObjects,appPackagePageApis,latestAppPackage,resolveAppId,type StoredScreen} from '../page-compiler/source/appPackage.js';
import type {CompilerObject,CompilerPage} from '../page-compiler/compilePage.js';

/**
 * App Studio's downloads, read only:
 *
 *  GET  /api/metadata/apps/:apiName/code-export       the app's INPUT file (what the Go converter
 *                                                     reads): one top-level "app" object with
 *                                                     its Settings (home pages per device, sign-in,
 *                                                     guest access, menu, colours), then the page
 *                                                     designs of its newest published package keyed
 *                                                     "<pageApi>.<variant>". "Publish the app first"
 *                                                     when the app has no published package.
 *  POST /api/metadata/apps/:apiName/code-export/zip   the app's page code rows, plus the
 *                                                     published code of every Print Template
 *                                                     the app PRINTs (same tenant, any app), run
 *                                                     through the plain converter as a .zip of a
 *                                                     React + TS app
 *
 * Same permission as publishing an app version (PageDefinition manage + App:<api> manage).
 * A template that has no published code in the tenant is listed in missingPrintTemplates,
 * never silently dropped.
 */
type Actor={tenant_id:string;user_id:string};
type Handler=(req:Request&{actor?:Actor},res:Response)=>Promise<void>;
const route=(handler:Handler)=>(req:Request,res:Response,next:NextFunction)=>{
 Promise.resolve(handler(req as Request&{actor?:Actor},res)).catch(next);
};
const actorOf=(req:Request&{actor?:Actor}):Actor=>{
 if(!req.actor?.tenant_id||!req.actor.user_id)throw new Error('Authenticated tenant required');
 return req.actor;
};
const apiName=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const appName=(req:Request)=>{
 const name=String(req.params.apiName??'');
 if(!apiName.test(name))throw new Error('Invalid App API name');
 return name;
};

/** One code file of one layout of one page: the row shape App Studio's download writes. */
export type AppCodeRow={page_api:string;layout_variant:string;version:number;path:string;content:string};
export type AppCodeExport={appApi:string;rows:AppCodeRow[];
 /** Templates the app prints, in name order (whether or not their code was found). */
 printTemplates:string[];
 /** Templates with no published code in this tenant. */
 missingPrintTemplates:string[]};

/** PRINT(name, …) in a page design. A formula that prints a variable is not a name: skipped. */
const PRINT_NAME=/\bPRINT\(\s*(?:\\?["'])?([A-Za-z][A-Za-z0-9_]{0,79})/g;

export function printTemplateNames(pages:readonly unknown[]):string[]{
 const names=new Set<string>();
 for(const page of pages){
  const text=JSON.stringify((page as {components?:unknown} | null)?.components??[]);
  for(const match of text.matchAll(PRINT_NAME))names.add(match[1]!);
 }
 return [...names].sort();
}

/** The newest code version of every layout of one page (any app it belongs to). */
async function newestPageRows(db:SqlPersistence,tenantId:string,pageApi:string):Promise<AppCodeRow[]>{
 const versions=await db.query<{layout_variant:string;version:number}>(
  `SELECT DISTINCT ON (layout_variant) layout_variant,version FROM md_page_code_versions
   WHERE tenant_id=$1 AND page_api=$2 ORDER BY layout_variant,version DESC`,[tenantId,pageApi]);
 const rows:AppCodeRow[]=[];
 for(const row of versions.rows){
  const files=await db.query<{path:string;content:string}>(
   `SELECT path,content FROM md_page_code_version_files
    WHERE tenant_id=$1 AND page_api=$2 AND layout_variant=$3 AND version=$4
    ORDER BY path`,[tenantId,pageApi,row.layout_variant,row.version]);
  for(const file of files.rows)
   rows.push({page_api:pageApi,layout_variant:String(row.layout_variant),version:Number(row.version),
    path:String(file.path),content:String(file.content)});
 }
 return rows;
}

/** The pages of the app's live App Studio version (else its newest), as App Studio lists them. */
async function appVersionPageApis(db:SqlPersistence,tenantId:string,appApi:string):Promise<string[]>{
 const found=await db.query<{page_api:string}>(
  `SELECT DISTINCT page_api FROM md_app_version_pages WHERE tenant_id=$1 AND app_api=$2
   AND version=(SELECT version FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2
    ORDER BY published DESC,version DESC LIMIT 1)
   ORDER BY page_api`,[tenantId,appApi]).catch(()=>({rows:[] as {page_api:string}[]}));
 return found.rows.map(row=>String(row.page_api));
}

/** The app's own pages: the newest stored package when there is one, else the newest code. */
async function appPageRows(db:SqlPersistence,tenantId:string,appApi:string):
 Promise<{rows:AppCodeRow[];designs:unknown[]}>{
 const stored=await latestAppPackage(db,tenantId,appApi).catch(()=>null);
 if(stored&&Object.keys(stored.pages).length){
  const rows:AppCodeRow[]=[],designs:unknown[]=[];
  for(const screen of Object.values(stored.pages) as StoredScreen[]){
   designs.push(screen.page);
   for(const [path,content] of Object.entries(screen.files))
    rows.push({page_api:String(screen.pageApi),layout_variant:String(screen.variant),
     version:Number(screen.version),path:String(path),content:String(content)});
  }
  // The package leaves out a screen it could not build (SMARTTILL's package kept only kds and
  // settings_2, so the app opened on a blank KDS with no till). Every page of the app's
  // version is still in the app: a missing one is read from its newest code.
  const packaged=new Set(rows.map(row=>row.page_api));
  for(const pageApi of await appVersionPageApis(db,tenantId,appApi))
   if(!packaged.has(pageApi))rows.push(...await newestPageRows(db,tenantId,pageApi));
  return {rows,designs};
 }
 const appId=await resolveAppId(db,tenantId,appApi);
 const pageApis=appId?await appPackagePageApis(db,tenantId,appId,appApi):[];
 const rows:AppCodeRow[]=[];
 for(const pageApi of pageApis)rows.push(...await newestPageRows(db,tenantId,pageApi));
 return {rows,designs:[]};
}

/* ---------------- the input file (the app's Settings and the page designs the Go converter reads) ---------------- */

/** The app's chosen start page on each device (md_app_home_pages, by form factor). */
export type AppInputHomePages={desktop:string;tablet:string;phone:string;custom:string};
/** The app's Settings, read-only: everything App Settings (AppManager, embedded in App Studio) can change. */
export type AppInputApp={apiName:string;label:string;homePages:AppInputHomePages;
 /** Sign-in settings: lock this app (PIN sign-in) and lock after idle minutes (0 = LOCKSCREEN() only). */
 signIn:{enabled:boolean;idleMinutes:number};
 settings:{description:string;brandColor:string;
  guestAccess:{enabled:boolean;pageApiName:string;profile:string;objectApiName:string};
  /** The menu: Objects then App Pages, in the order the app shows them, and its utilities. */
  navigationItems:string[];navigationPageApiNames:string[];
  navigationOrder:Array<{type:string;apiName:string}>;
  utilityItems:string[];runPublishedCode:boolean;revision:number}};
/**
 * The app's INPUT file: "app" (its Settings) and one key per page of its published app version
 * ("<pageApi>.<variant>"), each holding that page design exactly as Page Builder saved and
 * published it (read from the database, not back from generated code, so no page or property
 * is lost). No code files: the .zip download carries the converted output. null when the app
 * has no published version yet.
 */
export type AppInputExport={app:AppInputApp}&Record<string,unknown>;

const HOME_DEVICES=['desktop','tablet','phone','custom'] as const;
type AppSettingsRow={app_id:string;api_name:string;label:string;description:string|null;brand_color:string|null;
 revision:number|null;lock_enabled:boolean|null;lock_idle_minutes:number|null;guest_enabled:boolean|null;
 guest_page:string|null;guest_profile:string|null;guest_object:string|null;run_published_code:boolean|null};

/** The app's Settings as the App Settings dialog reads them (page apiNames, never ids). */
async function appSettingsExport(db:SqlPersistence,tenantId:string,appApi:string):Promise<AppInputApp>{
 const found=await db.query<AppSettingsRow>(
  `SELECT a.id AS app_id,COALESCE(m.api_name,a.api_name) AS api_name,COALESCE(m.label,a.label) AS label,
    COALESCE(m.description,'') AS description,COALESCE(m.brand_color,'#2563eb') AS brand_color,
    m.revision,m.lock_enabled,m.lock_idle_minutes,m.guest_enabled,
    m.guest_page,m.guest_profile,m.guest_object,m.run_published_code
   FROM md_apps a
   JOIN md_app_installations i ON i.tenant_id=$1 AND i.app_id=a.id
   LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
   WHERE COALESCE(m.api_name,a.api_name)=$2 AND a.enabled=true LIMIT 1`,[tenantId,appApi]);
 const row=found.rows[0];
 const homePages:AppInputHomePages={desktop:'',tablet:'',phone:'',custom:''};
 const navigation:Array<{entry_type:string;api_name:string}>=[],utilities:string[]=[];
 if(row){
  const [homes,menu,utilityRows]=await Promise.all([
   db.query<{form_factor:string;api_name:string}>(
    `SELECT h.form_factor,p.api_name FROM md_app_home_pages h
     JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
     WHERE h.tenant_id=$1 AND h.app_id=$2`,[tenantId,row.app_id]),
   db.query<{entry_type:string;api_name:string}>(
    `SELECT entry_type,api_name FROM md_tenant_app_navigation
     WHERE tenant_id=$1 AND app_id=$2 ORDER BY sort_order`,[tenantId,row.app_id]),
   db.query<{utility_name:string}>(
    `SELECT utility_name FROM md_tenant_app_utilities
     WHERE tenant_id=$1 AND app_id=$2 ORDER BY sort_order`,[tenantId,row.app_id])
  ]);
  for(const home of homes.rows){
   const device=String(home.form_factor).toLowerCase();
   if((HOME_DEVICES as readonly string[]).includes(device))
    homePages[device as keyof AppInputHomePages]=String(home.api_name??'');
  }
  navigation.push(...menu.rows.map(item=>({entry_type:String(item.entry_type),api_name:String(item.api_name)})));
  utilities.push(...utilityRows.rows.map(item=>String(item.utility_name)));
 }
 const navigationOrder=navigation.map(item=>({type:item.entry_type,apiName:item.api_name}));
 return {
  apiName:String(row?.api_name??appApi),
  label:String(row?.label??appApi),
  homePages,
  signIn:{enabled:row?.lock_enabled===true,idleMinutes:Number(row?.lock_idle_minutes??5)},
  settings:{
   description:String(row?.description??''),
   brandColor:String(row?.brand_color??'#2563eb'),
   guestAccess:{enabled:row?.guest_enabled===true,pageApiName:String(row?.guest_page??''),
    profile:String(row?.guest_profile??''),objectApiName:String(row?.guest_object??'')},
   navigationItems:navigationOrder.filter(item=>item.type==='Object').map(item=>item.apiName),
   navigationPageApiNames:navigationOrder.filter(item=>item.type==='App Page').map(item=>item.apiName),
   navigationOrder,utilityItems:utilities,
   runPublishedCode:true,
   revision:Number(row?.revision??0)
  }
 };
}

/** Loads one published page version (PageRuntime.version). */
export type PublishedPageLoader=(tenantId:string,pageApi:string,variant:string,version:number)=>Promise<unknown>;
/** Fields of a stored page that only describe the saved row, not the design. */
const ROW_ONLY=['updatedAt','draftRevision','readonlyVersion'];

/** The page rows of one app version; no version given = the published one. */
export async function appVersionPageRows(db:SqlPersistence,tenantId:string,appApi:string,version?:number){
 const byVersion=version!==undefined;
 return db.query<{page_api:string;layout_variant:string;page_version:number}>(
  `SELECT p.page_api,p.layout_variant,p.page_version FROM md_app_version_pages p
   JOIN md_app_versions v ON v.tenant_id=p.tenant_id AND v.app_api=p.app_api AND v.version=p.version
   WHERE v.tenant_id=$1 AND v.app_api=$2 AND `+(byVersion?'v.version=$3':'v.published=true')+`
   ORDER BY p.page_api,p.layout_variant`,byVersion?[tenantId,appApi,version]:[tenantId,appApi])
  .then(found=>found.rows).catch(()=>[]);
}

/** The input file of an app version (given), or of its published version (not given). */
export async function appInputExport(db:SqlPersistence,tenantId:string,appApi:string,
 loadPage:PublishedPageLoader,version?:number):Promise<AppInputExport|null>{
 const [rows,app]=await Promise.all([
  appVersionPageRows(db,tenantId,appApi,version),
  appSettingsExport(db,tenantId,appApi)
 ]);
 const pages:Record<string,unknown>={};
 for(const row of rows){
  const page=await loadPage(tenantId,row.page_api,row.layout_variant,Number(row.page_version));
  if(!page||typeof page!=='object')continue;
  const design={...page as Record<string,unknown>};
  for(const key of ROW_ONLY)delete design[key];
  pages[row.page_api+'.'+row.layout_variant]=design;
 }
 if(!Object.keys(pages).length)return null;
 return {app,...pages};
}

export async function appCodeExport(db:SqlPersistence,tenantId:string,appApi:string):Promise<AppCodeExport>{
 const {rows,designs}=await appPageRows(db,tenantId,appApi);
 const printTemplates=printTemplateNames(designs);
 const missingPrintTemplates:string[]=[];
 for(const template of printTemplates){
  if(template===appApi)continue;
  const templateRows=await newestPageRows(db,tenantId,template);
  if(!templateRows.length){missingPrintTemplates.push(template);continue;}
  // A shared template is copied into every app that prints it, so its rows travel with the app.
  rows.push(...templateRows);
 }
 return {appApi,rows,printTemplates,missingPrintTemplates};
}

/* ---------------- the zip (no dependency: deflate + a small local writer) ---------------- */

const CRC_TABLE=(()=>{
 const table=new Uint32Array(256);
 for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}
 return table;
})();
function crc32(bytes:Buffer):number{
 let crc=0xffffffff;
 for(const byte of bytes)crc=CRC_TABLE[(crc^byte)&0xff]!^(crc>>>8);
 return (crc^0xffffffff)>>>0;
}

/** A .zip of text files (each entry deflated), written by hand: no dependency. */
export function zipFiles(files:ReadonlyArray<{path:string;content:string}>):Buffer{
 const chunks:Buffer[]=[],central:Buffer[]=[];
 let offset=0;
 for(const file of files){
  const name=Buffer.from(file.path,'utf8');
  const data=Buffer.from(file.content,'utf8');
  const body=deflateRawSync(data);
  const crc=crc32(data);
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);
  local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(data.length,22);
  local.writeUInt16LE(name.length,26);
  chunks.push(local,name,body);
  const entry=Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);
  entry.writeUInt16LE(0x0800,8);entry.writeUInt16LE(8,10);
  entry.writeUInt32LE(crc,16);entry.writeUInt32LE(body.length,20);entry.writeUInt32LE(data.length,24);
  entry.writeUInt16LE(name.length,28);entry.writeUInt32LE(offset,42);
  central.push(entry,name);
  offset+=30+name.length+body.length;
 }
 const directory=Buffer.concat(central);
 const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
 end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...chunks,directory,end]);
}

/** The rows run through the plain converter, plus issues.json. */
export async function buildStandaloneAppZip(db:SqlPersistence,tenantId:string,appApi:string):
 Promise<{zip:Buffer;files:number;issues:string[]}>{
 const {rows,missingPrintTemplates}=await appCodeExport(db,tenantId,appApi);
 const [{readPageSource},{compilePage},{buildPageCode},{generateStandaloneApp}]=await Promise.all([
  import('../page-compiler/source/readPageSource.js'),
  import('../page-compiler/compilePage.js'),
  import('../page-compiler/code/pageCode.js'),
  import('../page-compiler/standalone/standaloneApp.js')
 ]);
 const objects=await appPackageObjects(tenantId).catch(()=>[]);
 const groups=new Map<string,Record<string,string>>();
 for(const row of rows){
  const key=row.page_api+'|'+row.layout_variant;
  const files=groups.get(key)??{};
  files[row.path]=row.content;
  groups.set(key,files);
 }
 const pages=[];
 for(const [key,files] of groups){
  const [pageApi,variant]=key.split('|') as [string,string];
  const read=readPageSource(files,pageApi);
  pages.push({apiName:pageApi,variant,page:read.page,
   pageCode:buildPageCode(compilePage(read.page as unknown as CompilerPage,objects as readonly CompilerObject[])),
   issues:read.issues});
 }
 if(!pages.length)throw new Error('This app has no code yet: publish it (or rebuild the app) first.');
 const app=generateStandaloneApp({appApi,title:appApi,pages,objects});
 // One line per missing template: the download knows why it is missing, so its message wins.
 const issues=app.issues.filter(issue=>!missingPrintTemplates.some(template=>
  issue.startsWith('PRINT '+template+': no page of that name')));
 for(const template of missingPrintTemplates)
  issues.push('PRINT '+template+': no published code in this company, so it cannot print');
 const files=[...app.files,{path:'issues.json',content:JSON.stringify({appApi,issues,notes:app.notes},null,2)+'\n'}];
 return {zip:zipFiles(files),files:files.length,issues};
}

export function registerAppCodeExport(app:Express,db:SqlPersistence,rbac:RbacEngine,loadPage:PublishedPageLoader){
 // The permission publishing an app version needs: reading the app's code is the same right.
 const allowed=async(req:Request&{actor?:Actor},name:string)=>{
  const actor=actorOf(req);
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  return actor;
 };
 app.get('/api/metadata/apps/:apiName/code-export',route(async(req,res)=>{
  const name=appName(req);
  const actor=await allowed(req,name);
  // The saved version as the converter's input, not its output: the zip is the output.
  const input=await appInputExport(db,actor.tenant_id,name,loadPage);
  res.setHeader('Cache-Control','private, no-store');
  if(!input){res.status(400).json({error:'Publish the app first'});return;}
  res.json(input);
 }));
 app.post('/api/metadata/apps/:apiName/code-export/zip',route(async(req,res)=>{
  const name=appName(req);
  const actor=await allowed(req,name);
  const built=await buildStandaloneAppZip(db,actor.tenant_id,name);
  const fileName=name.replace(/[^A-Za-z0-9_.-]+/g,'_')+'_app.zip';
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-App-Issues',String(built.issues.length));
  // The browser app reads JSON (it carries its token in a header); curl and links get the zip.
  if(String(req.query.format??'')==='base64'){
   res.json({fileName,base64:built.zip.toString('base64'),files:built.files,issues:built.issues});
   return;
  }
  res.setHeader('Content-Type','application/zip');
  res.setHeader('Content-Disposition','attachment; filename="'+fileName+'"');
  res.end(built.zip);
 }));
}
