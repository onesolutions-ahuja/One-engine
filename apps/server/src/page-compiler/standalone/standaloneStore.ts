/**
 * The app's standalone build, per tenant.
 *
 *   <UNE_PAGE_CODE_ROOT>/<tenantId>/<APP>/standalone/v<N>/   the plain app's files (edit here)
 *   md_app_standalone                                         the same build (js, css, html)
 *
 * Publishing an app builds its own standalone app from that tenant's page code (the app's
 * pages and every print template it PRINTs), bundles it with esbuild, and keeps the newest 10
 * builds. The app link serves the newest build of the signed-in user's tenant.
 *
 * The bundle imports nothing of Une: React and the router are the only imports, kept
 * external so the page's builder preview and the plain app share the same copies.
 */
import {createHash} from 'node:crypto';
import {cp,mkdir,mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import {build as esbuild,type Plugin} from 'esbuild';
import {landingBuildPages} from '../../system-support/landing-gate-service.js';
import type {SqlPersistence} from '../../system-files/sql-persistence.js';
import {appCodeExport} from '../../system-support/app-code-export.js';
import {generateStandaloneApp,standaloneFolderOf} from './standaloneApp.js';
import {joinServerFiles,serverModuleIssue,serverModuleJs} from './serverActions.js';
import {pageCodeRoot} from '../source/pageCodeFolder.js';
import {latestPageCodeVersion} from '../source/pageCodeVersionStore.js';
import {recordPublishedPageCode} from '../source/publishedPageCode.js';

const SAFE=/^[A-Za-z0-9_.-]{1,80}$/;
/** The app's files this build owns: a rebuild replaces them. */
const KEEP=10;

export type StandaloneBuild={appApi:string;version:number;hash:string;fileCount:number;
 issues:string[];builtAt:string};
/** One page's server actions, as its page.server.ts declares them. */
export type ServerModules=Record<string,string>;
/** The page API name a page.server.ts declares (the key its actions are called by). */
const declaredPage=/export const pageApi = ["']([A-Za-z0-9_.-]{1,120})["']/;
export const pageServerFiles=async(files:ReadonlyArray<{path:string;content:string}>):Promise<ServerModules>=>{
 const modules:ServerModules={};
 for(const file of files){
  if(!/^(pages|popups|prints)\/[^/]+\/[^/]+\.server\.ts$/.test(file.path))continue;
  const declared=declaredPage.exec(file.content);
  if(!declared)continue;
  // A page's tab server files join its own: ONE module per page, as the server runs it.
  const folder=file.path.slice(0,file.path.lastIndexOf('/')+1);
  const joined=joinServerFiles(file.content,module=>files.find(other=>other.path===folder+module)?.content);
  // Stored as plain JavaScript (the types stripped): the endpoint loads it as it is.
  try{
   modules[declared[1]!]=await serverModuleJs(joined);
  }catch(error){
   // The page that failed, not only "Transform failed with 3 errors".
   throw new Error('page.server.ts of '+declared[1]+': '+failureDetail(error));
  }
 }
 return modules;
};
/** The page.server.ts files of a build's folder (a developer's edits are read back). */
async function folderServerModules(folder:string):Promise<ServerModules|undefined>{
 const modules:ServerModules={};
 let found=false;
 for(const root of ['pages','popups','prints']){
  const pages=join(folder,root);
  const exists=await stat(pages).then(()=>true,()=>false);
  if(!exists)continue;
  found=true;
  for(const entry of await readdir(pages,{withFileTypes:true})){
   if(!entry.isDirectory())continue;
   const names=await readdir(join(pages,entry.name)).catch(()=>[] as string[]);
   const file=names.find(name=>name.endsWith('.server.ts'));
   const own=file?await readFile(join(pages,entry.name,file),'utf8').catch(()=>''):'';
   // Its tabs' server files join it: ONE module per page, as the server runs it.
   const content=joinServerFiles(own,module=>{
    try{return readFileSync(join(pages,entry.name,module),'utf8');}catch{return undefined;}
   });
   const declared=declaredPage.exec(content);
   if(!declared)continue;
   // Checked on save, as the page's own code is: no imports, and nothing of the browser.
   const issue=serverModuleIssue(content);
   if(issue){
    // Only this page keeps the actions it had: the app's other pages still run theirs.
    console.error(file+' of '+entry.name+' not used: '+issue);
    continue;
   }
   try{
    modules[declared[1]!]=await serverModuleJs(content);
   }catch(error){
    console.error(file+' of '+entry.name+' not used: '+failureDetail(error));
   }
  }
 }
 return found?modules:undefined;
}

/** The folder of one build. `<root>/<tenantId>/<APP>/standalone/v<N>`. */
export function standaloneFolder(tenantId:string,appApi:string,version:number):string|null{
 const root=pageCodeRoot();
 if(!root||!SAFE.test(tenantId)||!SAFE.test(appApi))return null;
 return join(root,tenantId,appApi,'standalone','v'+version);
}

const hashOf=(js:string,css:string)=>createHash('sha256').update(js).update('\u0000').update(css)
 .digest('base64url').slice(0,32);

/**
 * The converter that made a build. Raise it with every change to the converter: a build made by
 * an older one is made again the first time the app is opened, so a deploy alone brings every
 * app its fixes (no republish needed).
 */
export const CONVERTER_VERSION='2026-12-17.1';
/** True when a build was made by this converter. */
export const madeByThisConverter=(html:string):boolean=>
 html.includes('<meta name="converter" content="'+CONVERTER_VERSION+'" />');

/** The page of a served bundle: one file, drawn by the browser at its own address. */
export const standaloneHtml=(title:string):string=>`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="converter" content="${CONVERTER_VERSION}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title.replace(/[<>&]/g,'')}</title>
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="app.js"></script>
  </body>
</html>
`;

/** This server's own node_modules: where the served bundle reads React from. */
function dependencyModules():string[]{
 try{ return [dirname(dirname(createRequire(import.meta.url).resolve('react')))]; }
 catch{ return []; }
}

/** The app's plain files -> one app.js and one .css (esbuild; React is bundled in). Old split builds keep their chunk-*.js. */
export async function bundleApp(folder:string,
 /** Only these pages are in the bundle; any other is a stand-in that asks for the full app. */
 only?:readonly string[]):Promise<{js:string;css:string;chunks:Record<string,string>}>{
 const out=join(folder,only?'build-landing':'build');
 await mkdir(out,{recursive:true});
 await esbuild({entryPoints:[join(folder,'main.tsx')],absWorkingDir:folder,outdir:out,
  entryNames:'app',bundle:true,format:'esm',platform:'browser',target:'es2020',jsx:'automatic',
  // ONE file (about 180 KB zipped, cached for good by its hash). A split build was ~200 tiny
  // page files fetched in ~10 rounds (each import found only after the one before loaded):
  // ~7 s to open the till, and a popup waited for its own files the first time it opened.
  // App.tsx still writes each page as import(): in one file that import is already there.
  splitting:false,
  loader:{'.css':'css'},  assetNames:'[name]',
  // The browser installs nothing and the page carries no import map, so React and the router are
  // bundled into app.js: one file that resolves no bare import.
  nodePaths:dependencyModules(),
  // A production build: React's development build is four times the size and checks every
  // render. Minified, the app is one small file instead of 2.3 MB of development code.
  minify:true,legalComments:'none',
  define:{'process.env.NODE_ENV':'"production"'},
  ...(only?{plugins:[onlyPages(only)]}:{}),
  logLevel:'silent'});
 return {js:await readFile(join(out,'app.js'),'utf8'),css:await readFile(join(out,'app.css'),'utf8')
  .catch(()=>''),chunks:await chunksOf(out)};
}

/** Leaves every page that is not named out of the bundle: not its code, texts, styles or formulas. */
const onlyPages=(only:readonly string[]):Plugin=>{
 const kept=new Set(only.map(standaloneFolderOf));
 return {name:'landing-pages',setup(build){
  build.onResolve({filter:/^\.\/(?:pages|popups|prints)\//},args=>{
   // App.tsx and print.tsx import the pages; inside a page every import is its own.
   if(!/[\\/](?:App|print)\.tsx$/.test(args.importer))return undefined;
   return kept.has(args.path.split('/')[2]??'')?undefined:{path:args.path,namespace:'landing'};
  });
  build.onLoad({filter:/.*/,namespace:'landing'},()=>({loader:'tsx',resolveDir:build.initialOptions.absWorkingDir,
   contents:"import { useEffect } from 'react';\nimport { openFullApp } from 'landing-data';\n"
    +'export default function NotYet() { useEffect(() => { void openFullApp(); }, []); return null; }\n'}));
  build.onResolve({filter:/^landing-data$/},()=>({path:join(build.initialOptions.absWorkingDir??'','data','index.ts')}));
 }};
};
export type LandingBuild={hash:string;js:string;css:string;html:string};
/** The start build of an app with a landing gate, or null. */
async function landingBuild(db:SqlPersistence,input:{tenantId:string;appApi:string},folder:string):Promise<LandingBuild|null>{
 const pages=await landingBuildPages(db,input.tenantId,input.appApi);
 if(!pages)return null;
 const bundled=await bundleApp(folder,pages);
 return {hash:hashOf(bundled.js,bundled.css),js:bundled.js,css:bundled.css,html:standaloneHtml(input.appApi)};
}
const readLanding=(value:unknown):LandingBuild|null=>{
 const row=value as Partial<LandingBuild>|null;
 return row&&typeof row==='object'&&typeof row.hash==='string'&&typeof row.js==='string'
  ?{hash:row.hash,js:row.js,css:String(row.css??''),html:String(row.html??'')}:null;
};

/** The page files a split build wrote next to app.js (app.css already holds all their styles). */
async function chunksOf(out:string):Promise<Record<string,string>>{
 const chunks:Record<string,string>={};
 for(const name of (await readdir(out)).sort())
  if(CHUNK.test(name))chunks[name]=await readFile(join(out,name),'utf8');
 return chunks;
}
/** A page file of a split build: chunk-<hash>.js. */
export const CHUNK=/^chunk-[A-Za-z0-9_-]{4,64}\.js$/;

/** PRINT(name, …) in a page's code: the template the app prints. */
const PRINT_NAME=/\bPRINT\(\s*(?:\\?["'])?([A-Za-z][A-Za-z0-9_]{0,79})/g;
const printNamesOf=(rows:ReadonlyArray<{content:string}>):string[]=>{
 const names=new Set<string>();
 for(const row of rows)for(const match of row.content.matchAll(PRINT_NAME))names.add(match[1]!);
 return [...names].sort();
};

/**
 * Publishing an app publishes every print template it PRINTs: each layout of the template
 * gets its code version now, so the app's own build carries the template's pages with it.
 * A template that cannot be read is left to the download's missingPrintTemplates list.
 */
export async function publishPrintTemplates(db:SqlPersistence,input:{tenantId:string;
 appApi:string;names:readonly string[];
 loadPage:(pageApi:string,variant:'Desktop'|'Tablet'|'Mobile'|'Custom')=>Promise<unknown>}):Promise<string[]>{
 const published:string[]=[];
 for(const pageApi of input.names){
  if(pageApi===input.appApi)continue;
  const {rows}=await db.query<{variant:string}>(`SELECT DISTINCT h.variant FROM md_page_layout_heads h
   JOIN md_page_definitions p ON p.id=h.page_id AND p.tenant_id=h.tenant_id
   WHERE h.tenant_id=$1 AND p.api_name=$2 ORDER BY h.variant`,[input.tenantId,pageApi]);
  const variants=(rows.length?rows.map(row=>row.variant):['Desktop']) as Array<'Desktop'|'Tablet'|'Mobile'|'Custom'>;
  for(const variant of variants){
   if(!['Desktop','Tablet','Mobile','Custom'].includes(variant))continue;
   const known=await latestPageCodeVersion(db,input.tenantId,pageApi,variant).catch(()=>null);
   if(known)continue;
   const version=await recordPublishedPageCode(db,{tenantId:input.tenantId,pageApi,variant,
    loadPage:()=>input.loadPage(pageApi,variant)}).catch(()=>null);
   if(version!==null)published.push(pageApi+' / '+variant);
  }
 }
 return published;
}

/** The page "/" opens: the live version's home page, else the newest version's, else
 *  the app's chosen home page (App Manager / App Studio, same row the runtime reads),
 *  else the first page that has components. Never an empty page: with no home set, the
 *  old fallback took the first page by name, which for SmartTill is kds — a page with
 *  no components, so the app opened blank white. */
export async function resolveStandaloneHome(db:SqlPersistence,tenantId:string,appApi:string,
 pages:readonly {apiName:string;page:{components?:readonly unknown[]}}[]):Promise<string>{
 let home=(await db.query<{home_page:string}>(`SELECT home_page FROM md_app_versions
  WHERE tenant_id=$1 AND app_api=$2 ORDER BY published DESC,version DESC LIMIT 1`,
  [tenantId,appApi]).catch(()=>({rows:[] as {home_page:string}[]}))).rows[0]?.home_page??'';
 if(!home)home=(await db.query<{api_name:string}>(`SELECT p.api_name FROM md_app_home_pages h
   JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
   JOIN md_apps a ON a.tenant_id=h.tenant_id AND a.id=h.app_id
   WHERE h.tenant_id=$1 AND a.api_name=$2 AND h.form_factor='desktop'`,
   [tenantId,appApi]).catch(()=>({rows:[] as {api_name:string}[]}))).rows[0]?.api_name??'';
 if(!home)home=pages.find(page=>(page.page.components?.length??0)>0)?.apiName??'';
 return home;
}

/** What the app's PRINT(name) needs published first: the app's own page code, templates too. */
export async function buildStandalone(db:SqlPersistence,input:{tenantId:string;appApi:string;
 /** Publishes a print template the app uses (the page runtime of this server). */
 loadPage?:(pageApi:string,variant:'Desktop'|'Tablet'|'Mobile'|'Custom')=>Promise<unknown>}):
 Promise<StandaloneBuild|null>{
 let exported=await appCodeExport(db,input.tenantId,input.appApi);
 // Every template the app prints is published with the app (item B5), then read again.
 if(input.loadPage){
  const names=printNamesOf(exported.rows);
  const missing=names.filter(name=>name!==input.appApi&&!exported.rows.some(row=>row.page_api===name));
  if(missing.length){
   await publishPrintTemplates(db,{tenantId:input.tenantId,appApi:input.appApi,names:missing,
    loadPage:input.loadPage});
   exported=await appCodeExport(db,input.tenantId,input.appApi);
  }
 }
 // An app's pages need not include one named after the app (SMARTTILL's start at login):
 // any published page is enough to build it.
 if(!exported.rows.length)return null;
 const {readPageSource}=await import('../source/readPageSource.js');
 const {compilePage}=await import('../compilePage.js');
 const {buildPageCode}=await import('../code/pageCode.js');
 const {appPackageObjects}=await import('../source/appPackage.js');
 const objects=await appPackageObjects(input.tenantId).catch(()=>[]);
 const groups=new Map<string,Record<string,string>>();
 for(const row of exported.rows){
  const key=row.page_api+'|'+row.layout_variant;
  const files=groups.get(key)??{};
  files[row.path]=row.content;
  groups.set(key,files);
 }
 const pages=[];
 // A page that cannot be read is left out and named in the build's issues, never dropped silently.
 const leftOut:string[]=[];
 for(const [key,files] of groups){
  const [pageApi,variant]=key.split('|') as [string,string];
  try{
   const read=readPageSource(files,pageApi);
   pages.push({apiName:pageApi,variant,page:read.page,
    pageCode:buildPageCode(compilePage(read.page as never,objects as never)),issues:read.issues});
  }catch(error){
   leftOut.push(pageApi+' ('+variant+'): left out, it does not build: '+(error instanceof Error?error.message:String(error)));
  }
 }
 if(!pages.length)return null;
 // A and B write the components and the page logic when both halves are in this build.
 const home=await resolveStandaloneHome(db,input.tenantId,input.appApi,pages);
 // An app without its home page opens on some other page (a blank KDS, not the till):
 // that build never goes live, the app keeps its last build and the publish shows why.
 if(home&&!pages.some(page=>page.apiName===home))
  throw new Error('Home page '+home+' is not in the build'+(leftOut.length?': '+leftOut.join('; '):''));
 const app=generateStandaloneApp({appApi:input.appApi,title:input.appApi,pages,objects,
  ...(home?{home}:{})});
 // One line per template that cannot print, exactly as the download reports it.
 const issues=[...leftOut,...app.issues];
 for(const template of exported.missingPrintTemplates)
  issues.push('PRINT '+template+': no published code in this company, so it cannot print');
 const {rows}=await db.query<{version:number}>(`SELECT COALESCE(max(version),0) AS version
  FROM md_app_standalone WHERE tenant_id=$1 AND app_api=$2`,[input.tenantId,input.appApi]);
 const version=Number(rows[0]?.version??0)+1;
 const folder=standaloneFolder(input.tenantId,input.appApi,version)
  ??join(await mkdtemp(join(tmpdir(),'une-standalone-')),'v'+version);
 await mkdir(folder,{recursive:true});
 for(const file of app.files){
  const target=join(folder,file.path);
  await mkdir(dirname(target),{recursive:true});
  await writeFile(target,file.content,'utf8');
 }
 const bundled=await bundleApp(folder);
 const html=standaloneHtml(input.appApi);
 const hash=hashOf(bundled.js,bundled.css);
 // Every page's data actions, for POST /api/apps/:app/actions (one call, one transaction each).
 const server=await pageServerFiles(app.files);
 const landing=await landingBuild(db,input,folder);
 await db.query(`INSERT INTO md_app_standalone(tenant_id,app_api,version,hash,js,css,html,issues,file_count,server,chunks,landing)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(tenant_id,app_api,version) DO UPDATE SET
  hash=EXCLUDED.hash,js=EXCLUDED.js,css=EXCLUDED.css,html=EXCLUDED.html,
  issues=EXCLUDED.issues,file_count=EXCLUDED.file_count,server=EXCLUDED.server,chunks=EXCLUDED.chunks,landing=EXCLUDED.landing,built_at=now()`,
  [input.tenantId,input.appApi,version,hash,bundled.js,bundled.css,html,
   JSON.stringify(issues),app.files.length,JSON.stringify(server),JSON.stringify(bundled.chunks),landing&&JSON.stringify(landing)]);
 await trimStandalone(db,input.tenantId,input.appApi);
 return {appApi:input.appApi,version,hash,fileCount:app.files.length,issues,builtAt:new Date().toISOString()};
}

/** Keep the newest 10 builds: older rows and their folders are removed. */
export async function trimStandalone(db:SqlPersistence,tenantId:string,appApi:string,keep=KEEP):Promise<void>{
 const {rows}=await db.query<{version:number}>(
  `DELETE FROM md_app_standalone WHERE tenant_id=$1 AND app_api=$2 AND version NOT IN (
   SELECT version FROM md_app_standalone WHERE tenant_id=$1 AND app_api=$2
   ORDER BY version DESC LIMIT $3) RETURNING version`,[tenantId,appApi,Math.max(1,Math.floor(keep))]);
 for(const row of rows){
  const folder=standaloneFolder(tenantId,appApi,Number(row.version));
  if(folder)await rm(folder,{recursive:true,force:true}).catch(()=>{});
 }
}

/** The files one build serves: the app page, its styles and its code. */
export const STANDALONE_FILES=['index.html','app.js','app.css'] as const;
/** A build's own files, and its page files (chunk-<hash>.js). */
export type StandaloneFile=typeof STANDALONE_FILES[number]|`chunk-${string}.js`;
const BUILD_KEY=/^[A-Za-z0-9_-]{16,64}$/;

/**
 * The address of one file of a build. The browser opens this as a page: a navigation carries no
 * bearer token, so the address names the build by its content hash instead of a session.
 */
export const standaloneAssetPath=(appApi:string,buildKey:string,file:StandaloneFile):string=>
 '/api/apps/'+encodeURIComponent(appApi)+'/standalone/'+encodeURIComponent(buildKey)+'/'+file;

/** The app, the build key and the file an address names, or null for anything else. */
export function parseStandaloneAssetPath(path:string):
 {appApi:string;buildKey:string;file:StandaloneFile}|null{
 const match=/^\/api\/apps\/([A-Za-z][A-Za-z0-9_]{0,79})\/standalone\/([A-Za-z0-9_-]{16,64})\/(index\.html|app\.js|app\.css|chunk-[A-Za-z0-9_-]{4,64}\.js)$/
  .exec(path);
 if(!match)return null;
 return {appApi:match[1]!,buildKey:match[2]!,file:match[3] as StandaloneFile};
}

/**
 * One build by its content hash. Its key is not a secret: it names one immutable build, and its
 * files are code and styles, never a record.
 */
export async function standaloneByKey(db:SqlPersistence,appApi:string,buildKey:string):
 Promise<{version:number;hash:string;js:string;css:string;html:string;chunks:Record<string,string>}|null>{
 if(!SAFE.test(appApi)||!BUILD_KEY.test(buildKey))return null;
 const {rows}=await db.query<{version:number;hash:string;js:string;css:string;html:string;chunks:unknown}>(
  `SELECT version,hash,js,css,html,chunks FROM md_app_standalone WHERE app_api=$1 AND hash=$2
   ORDER BY version DESC LIMIT 1`,[appApi,buildKey]);
 const row=rows[0];
 if(!row){
  const start=(await db.query<{version:number;landing:unknown}>(`SELECT version,landing FROM md_app_standalone
   WHERE app_api=$1 AND landing->>'hash'=$2 ORDER BY version DESC LIMIT 1`,[appApi,buildKey])).rows[0];
  const landing=readLanding(start?.landing);
  return landing?{version:Number(start!.version),...landing,chunks:{}}:null;
 }
 return {version:Number(row.version),hash:String(row.hash),js:String(row.js),
  css:String(row.css),html:String(row.html),chunks:chunkMap(row.chunks)};
}
/** The stored page files of a build (none for a build made before pages were split). */
const chunkMap=(value:unknown):Record<string,string>=>value&&typeof value==='object'
 ?Object.fromEntries(Object.entries(value as Record<string,unknown>)
  .filter(([name,code])=>CHUNK.test(name)&&typeof code==='string') as [string,string][]):{};
/** One page file of a build, or null. */
export const standaloneChunk=(build:{chunks?:Record<string,string>}|null|undefined,file:string):string|null=>
 build&&CHUNK.test(file)?build.chunks?.[file]??null:null;

/** The newest build of the app, or null. */
export async function latestStandalone(db:SqlPersistence,tenantId:string,appApi:string):
 Promise<{version:number;hash:string;js:string;css:string;html:string;issues:string[];builtAt:string;
  server:ServerModules;chunks:Record<string,string>;landing:LandingBuild|null}|null>{
 const {rows}=await db.query<{version:number;hash:string;js:string;css:string;html:string;
  issues:string[];built_at:Date;server:unknown;chunks:unknown;landing:unknown}>(`SELECT version,hash,js,css,html,issues,built_at,server,chunks,landing
  FROM md_app_standalone WHERE tenant_id=$1 AND app_api=$2 ORDER BY version DESC LIMIT 1`,
  [tenantId,appApi]);
 const row=rows[0];
 if(!row)return null;
 return {version:Number(row.version),hash:String(row.hash),js:String(row.js),css:String(row.css),
  html:String(row.html),issues:Array.isArray(row.issues)?row.issues.map(String):[],
  server:row.server&&typeof row.server==='object'?row.server as ServerModules:{},
  chunks:chunkMap(row.chunks),landing:readLanding(row.landing),builtAt:new Date(row.built_at).toISOString()};
}

/** The newest file saved in the build's folder after the build: a developer edited the app. */
async function editedAfterBuild(folder:string,builtAt:string):Promise<boolean>{
 const since=Date.parse(builtAt);
 if(!Number.isFinite(since))return false;
 const walk=async(directory:string):Promise<boolean>=>{
  for(const entry of await readdir(directory,{withFileTypes:true})){
   if(entry.name==='build'||entry.name==='build-landing')continue;
   const where=join(directory,entry.name);
   if(entry.isDirectory()){if(await walk(where))return true;continue;}
   if(!/\.(?:tsx|ts|css|json)$/.test(entry.name))continue;
   const changed=await stat(where).then(file=>file.mtimeMs,()=>0);
   if(changed>since+1000)return true;
  }
  return false;
 };
 return walk(folder).catch(()=>false);
}

/**
 * Edit the app's files in its folder, then open the app: the folder is checked, the app is
 * bundled again and the row is updated, so the change is live without a publish. Returns true
 * when it rebuilt (the caller serves the new build).
 */
export async function refreshStandaloneFromFolder(db:SqlPersistence,input:{tenantId:string;appApi:string}):
 Promise<boolean>{
 const current=await latestStandalone(db,input.tenantId,input.appApi).catch(()=>null);
 if(!current)return false;
 const folder=standaloneFolder(input.tenantId,input.appApi,current.version);
 if(!folder)return false;
 const exists=await stat(join(folder,'main.tsx')).then(()=>true,()=>false);
 if(!exists||!await editedAfterBuild(folder,current.builtAt))return false;
 try{
  const bundled=await bundleApp(folder);
  const hash=hashOf(bundled.js,bundled.css);
  // A page.server.ts edited in the build's folder is read back too (its actions run on it).
  const server=await folderServerModules(folder);
  const landing=await landingBuild(db,input,folder);
  await db.query(`UPDATE md_app_standalone SET js=$4,css=$5,hash=$6,chunks=$7,built_at=now()`
   +(server?' , server=$8':'')
   +` WHERE tenant_id=$1 AND app_api=$2 AND version=$3`,
   server
    ?[input.tenantId,input.appApi,current.version,bundled.js,bundled.css,hash,JSON.stringify(bundled.chunks),JSON.stringify(server)]
    :[input.tenantId,input.appApi,current.version,bundled.js,bundled.css,hash,JSON.stringify(bundled.chunks)]);
  await db.query('UPDATE md_app_standalone SET landing=$4 WHERE tenant_id=$1 AND app_api=$2 AND version=$3',
   [input.tenantId,input.appApi,current.version,landing&&JSON.stringify(landing)]);
  return true;
 }catch(error){
  console.error('standalone rebuild from folder failed',input.appApi,error);
  return false;
 }
}

/**
 * esbuild's own failure, as one line: what is wrong, where, and how many more of the same.
 * A build used to say only "Transform failed with 3 errors:", which names neither the page nor
 * the line, so nobody could fix it from App Studio.
 */
function failureDetail(error:unknown):string{
 const failures=error&&typeof error==='object'
  ?(error as {errors?:ReadonlyArray<{text?:unknown;
   location?:{file?:unknown;line?:unknown}}>}).errors
  :undefined;
 const first=Array.isArray(failures)?failures[0]:undefined;
 if(!first)return '';
 const text=typeof first.text==='string'&&first.text.trim()
  ?first.text.trim().replace(/\s+/g,' '):'the build failed';
 const file=typeof first.location?.file==='string'?first.location.file:'';
 const line=Number(first.location?.line);
 const where=file&&file!=='<stdin>'?' ('+file+(Number.isFinite(line)?':'+line:'')+')'
  :Number.isFinite(line)?' (line '+line+')':'';
 const others=Array.isArray(failures)&&failures.length>1
  ?' (+'+(failures.length-1)+' more)':'';
 return text+where+others;
}

/** The build's own error, as one line App Studio can show: never empty, never a stack trace. */
export function standaloneFailure(error:unknown):string{
 const text=error instanceof Error?error.message:String(error??'');
 const line=failureDetail(error)||text.split('\n').map(part=>part.trim()).find(Boolean)||'';
 return line.length>300?line.slice(0,297)+'…':line||'unknown error';
}

export type StandaloneInput={tenantId:string;appApi:string;
 loadPage?:(pageApi:string,variant:'Desktop'|'Tablet'|'Mobile'|'Custom')=>Promise<unknown>};
/** The build itself; tests pass their own to watch the transaction and the stored row. */
export type StandaloneBuilder=(db:SqlPersistence,input:StandaloneInput)=>Promise<StandaloneBuild|null>;
/** What a rebuild did: the stored build, or the reason it failed (logged and returned, never thrown). */
export type StandaloneOutcome={build:StandaloneBuild|null;error:string|null};

/**
 * Publish the app's standalone build INSIDE ONE TRANSACTION, like the app package: a failure is
 * logged and returned (never blocks the publish), and the row it stores commits with the publish
 * it belongs to. The transaction is opened here, so every caller works — the publish transaction
 * (a savepoint there) and the plain pool-backed db the app link passes (a real transaction, where
 * SAVEPOINT is valid).
 */
export async function rebuildStandalone(client:SqlPersistence,input:StandaloneInput,
 build:StandaloneBuilder=buildStandalone):Promise<StandaloneOutcome>{
 if(!input.appApi)return {build:null,error:null};
 try{
  return {build:await client.transaction(()=>build(client,input)),error:null};
 }catch(error){
  console.error('standalone app build failed',input.appApi,error);
  return {build:null,error:standaloneFailure(error)};
 }
}

/** Copy a build's folder elsewhere (the download route and tests). */
export async function copyStandaloneFolder(tenantId:string,appApi:string,version:number,
 target:string):Promise<boolean>{
 const folder=standaloneFolder(tenantId,appApi,version);
 if(!folder)return false;
 const exists=await stat(folder).then(()=>true,()=>false);
 if(!exists)return false;
 await cp(folder,target,{recursive:true});
 return true;
}
