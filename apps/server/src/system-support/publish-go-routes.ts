import type {Express} from 'express';
import {createHash} from 'node:crypto';
import {readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {authenticated,wrap} from '../api/ApiAuthenticationGuard.js';
import {appPackageObjects} from '../page-compiler/source/appPackage.js';
import {bundleApp} from '../page-compiler/standalone/standaloneStore.js';
import {UserActionError} from './screen-pairing-service.js';
import {readBundle as realReadBundle} from '../go-converter/index.mjs';
import {runBuildJob} from './build-process.js';
import {convertGoPackage,type GoConverted,type GoConvertSteps} from './go-publish-convert.js';
import {GoAppFolder,findGoApp,goApps,goPublishRoot} from './go-publish-folder.js';
import type {GoTsAppInput} from './go-ts-app.js';
import {answerWhenReady,EVERY_MS,START_MS} from './long-answer.js';

/**
 * Publish GO: one app as a folder of its own, run by the ONE Go server all tenants share.
 *
 *   POST /api/metadata/apps/:apiName/publish-go   body: {version?} only
 *   GET  /api/metadata/apps/:apiName/publish-go/report  (last report)
 *   GET  /api/metadata/apps/:apiName/go-package/latest
 *
 * The app's pages, schema, roles and pictures are read from SQL as one consistent snapshot. From
 * that snapshot come both halves: the package the Go server runs (rights, queries, actions) and
 * the same TS app the normal publish makes, bundled for the browser. Both are written to a new
 * version folder (go-publish-folder.ts); no app file is stored in the database. The newest 10
 * versions are kept.
 *
 * The normal publish is not touched by anything here: it has its own code path, folders and table.
 *
 * Tenant and user come from the session, never the client. Guards mirror the app-code-modules
 * write routes: PageDefinition manage + App:<apiName> manage (latest-package read: App read).
 *
 * The reply comes when the app is converted; the TS app is then built in the background and the
 * version goes live only when that worked. Until then, and after a failure, the version before it
 * stays live. Every attempt upserts the last report in md_go_publish_reports (status, blockers,
 * warnings), so it can be re-read; a failed report write is logged and never fails a publish.
 */
export {GO_KEEP_VERSIONS,goPublishRoot} from './go-publish-folder.js';
export type PublishGoConverter=GoConvertSteps&{readBundle:typeof realReadBundle};
export type PublishGoDeps={
 db:Pick<SqlPersistence,'pool'>;
 rbac:Pick<RbacEngine,'require'>;
 /** Overrides GO_PUBLISH_ROOT (tests). */
 publishRoot?:string;
 /** Overrides process.env (tests). */
 env?:NodeJS.ProcessEnv;
 /** Overrides the real go-converter (tests). */
 converter?:PublishGoConverter;
 /** Overrides the TS app build (tests). */
 buildApp?:typeof buildTsApp;
};
// App public names may contain hyphens (catalogue names); RBAC still gates.
const api=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;

// One publish is converted at a time in this process, and one app is built at a time.
let publishChain:Promise<unknown>=Promise.resolve();
function serialised<T>(run:()=>Promise<T>):Promise<T>{
 const result=publishChain.then(run,run);
 publishChain=result.catch(()=>undefined);
 return result;
}
let buildChain:Promise<unknown>=Promise.resolve();
function queueBuild(run:()=>Promise<void>):void{
 buildChain=buildChain.then(run,run).catch(error=>{console.error('PublishGO build failed',error);});
}

/** Role rules for things outside this app are left out of the package and
 * grant nothing; listing each one buried the warnings that matter. They
 * are folded into one line. */
export function summarizeWarnings(list:string[]):string[]{
 const unique=[...new Set(list)];
 const stripped=unique.filter(w=>/^role .+: .* stripped \(/.test(w));
 const rest=unique.filter(w=>!/^role .+: .* stripped \(/.test(w));
 return stripped.length
  ?[...rest,`${stripped.length} role permission rules for things outside this app were left out (they grant nothing in this app)`]
  :rest;
}

type PublishOutcome=
 |{status:'published';body:Record<string,unknown>}
 |{status:'blocked';body:Record<string,unknown>};

type PoolClient={
 query:(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;
 release:()=>void;
};

const zip=promisify(gzip);
const hashOf=(text:string)=>createHash('sha256').update(text).digest('hex').slice(0,16);
const escaped=(text:string)=>text.replace(/[&<>"]/g,letter=>'&#'+letter.charCodeAt(0)+';');

/** The page the browser opens. The Go server writes the app's address into <base>. */
const indexHtml=(title:string,script:string,style:string)=>`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <base href="/">
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escaped(title)}</title>
    <link rel="stylesheet" href="${style}" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="${script}"></script>
  </body>
</html>
`;

/** Make the TS app of one version: source/ (the plain app), web/ (bundled) and actions.json. */
export async function buildTsApp(folder:GoAppFolder,version:number,input:GoTsAppInput):Promise<{issues:string[];files:number}>{
 const app=await runBuildJob('goTsApp',input);
 for(const file of app.files)await folder.write(version,'source/'+file.path,file.content);
 // The app reads its own name from its address; on the Go server the address is /<app>_go/.
 const bundled=await bundleApp(folder.building(version,'source'),{entry:'go-main.tsx',
  define:{'location.pathname':JSON.stringify('/s/'+input.appApi)}});
 await rm(folder.building(version,'source','build'),{recursive:true,force:true});
 const script='app.'+hashOf(bundled.js)+'.js',style='app.'+hashOf(bundled.css)+'.css';
 for(const [name,text] of [[script,bundled.js],[style,bundled.css]] as const){
  await folder.write(version,'web/'+name,text);
  await folder.write(version,'web/'+name+'.gz',await zip(text,{level:9}));
 }
 await folder.write(version,'web/index.html',indexHtml(input.title,script,style));
 await folder.write(version,'web/build.json',JSON.stringify({version}));
 await folder.write(version,'actions.json',JSON.stringify(app.actions));
 return {issues:app.issues,files:app.files.length};
}

async function publishGo(deps:PublishGoDeps,actor:{tenant_id:string;user_id:string},
 apiName:string,requestedVersion:number|undefined):Promise<PublishOutcome>{
 const root=deps.publishRoot??goPublishRoot(deps.env??process.env);
 if(!root)throw new UserActionError('Publish GO has no folder to publish to: GO_PUBLISH_ROOT is not set on the server'
  +' (scripts/go-publish/install.sh sets it). No GO app was published.',422);
 // One dedicated connection: readBundle runs its own read-only transaction
 // (BEGIN ... COMMIT) on it, so the whole bundle is one SQL snapshot.
 const client=await deps.db.pool.connect() as unknown as PoolClient;
 let bundle:Record<string,unknown>;
 try{
  bundle=await (deps.converter?.readBundle??realReadBundle)(client,{
   tenantId:actor.tenant_id,appApi:apiName,
   ...(requestedVersion!==undefined?{version:requestedVersion}:{}),
   isolation:'repeatable-read',
  });
 }catch(error){
  throw new UserActionError((error as Error).message+'. No GO app was published.',422);
 }finally{client.release();}
 // Defence in depth: the bundle must be this session tenant's, whatever SQL said.
 if(String(bundle.tenantId??'')!==actor.tenant_id)
  throw new UserActionError('Bundle tenant does not match the signed-in tenant. No GO app was published.',422);
 const appId=String(bundle.appId??'');
 const appVersion=Number.isInteger(bundle.version)?bundle.version as number:undefined;
 let folder:GoAppFolder,version:number;
 try{
  folder=new GoAppFolder(root,actor.tenant_id,appId);
  version=await folder.reserve(appVersion);
 }catch(error){
  throw new UserActionError('The GO app folder cannot be written: '+(error as Error).message+'. No GO app was published.',500);
 }
 let kept=false;
 try{
  // Checked and converted in the build process, so no other company waits.
  // Tests that bring their own converter run it right here.
  const converted:GoConverted=deps.converter
   ?convertGoPackage(deps.converter,bundle,version):await runBuildJob('goPackage',{bundle,version});
  const {result,check,convertError}=converted;
  // Warnings of the SQL reader and the bundle check belong in the report too.
  const bundleWarnings=[...(((bundle.source as Record<string,unknown>|undefined)?.warnings as string[]|undefined)??[]),
   ...check.warnings];
  if(check.blocked.length||convertError||!result||result.status!=='ok')
   return blockedOutcome(converted,appId,appVersion,bundleWarnings);
  const warnings=summarizeWarnings([...bundleWarnings,...(result.report.warnings??[])]);
  for(const name of ['manifest','ui','data','functions','permissions'] as const)
   await folder.write(version,name+'.json',JSON.stringify(result.packages[name]));
  for(const asset of result.packages.assets)
   await folder.write(version,asset.path,Buffer.from(asset.contentBase64,'base64'));

  const app=(bundle.app??{}) as {label?:unknown};
  const bindings=(result.packages.functions as {bindings?:Record<string,{events?:Record<string,unknown>}>}).bindings??{};
  const input:GoTsAppInput={appApi:apiName,title:String(app.label??'')||apiName,
   pages:Object.values((bundle.pages??{}) as Record<string,GoTsAppInput['pages'][number]>),
   objects:await appPackageObjects(actor.tenant_id).catch(()=>[]),
   home:String((result.packages.ui as {homePageApiName?:unknown}).homePageApiName??''),
   events:Object.fromEntries(Object.entries(bindings).filter(([,item])=>item.events)
    .map(([key,item])=>[key,Object.keys(item.events!)]))};
  const body=(build:Record<string,unknown>,all=warnings):Record<string,unknown>=>({
   status:'published',version,appVersion:appVersion??null,tenantId:actor.tenant_id,appId,
   storage:'folder',path:folder.pathOf(root,version),
   counts:{
    pages:result.manifest.pageCount,
    pageVariants:result.manifest.variantCount,
    components:result.manifest.convertedCount,
    bindings:result.manifest.bindingCount,
    functions:result.manifest.functionsConverted,
    data:result.dataCounts,
    permissions:result.permissionCounts,
    assets:result.manifest.assetCount??0,
   },build,warnings:all});
  kept=true;
  queueBuild(async()=>{
   const started=Date.now();
   await recordPublishReport(deps,actor,apiName,'published',body({status:'building',version}));
   let report:Record<string,unknown>;
   try{
    const built=await (deps.buildApp??buildTsApp)(folder,version,input);
    const pruned=await folder.finish(version,{version,appApi:apiName,tenantId:actor.tenant_id,appId,
     appVersion:appVersion??null,builtAt:new Date().toISOString(),builtBy:actor.user_id});
    report=body({status:'built',version,files:built.files,pruned,totalMs:Date.now()-started},
     summarizeWarnings([...built.issues,...warnings]));
   }catch(error){
    await folder.discard(version).catch(()=>undefined);
    report=body({status:'build-failed',version,error:(error as Error).message});
   }
   await recordPublishReport(deps,actor,apiName,'published',report);
  });
  return {status:'published',body:body({status:'queued',version})};
 }finally{
  if(!kept)await folder.discard(version).catch(()=>undefined);
 }
}

/** Every reason at once, grouped with counts; nothing truncated. */
function blockedOutcome({result,check,convertError}:GoConverted,appId:string,appVersion:number|undefined,
 bundleWarnings:string[]):PublishOutcome{
 const grouped=[...(result?.report.unsupportedGrouped??[])];
 const converterBlocked=grouped.map(group=>{
  const kind=String(group.kind??'unsupported');
  const what=[group.type,group.property].filter(Boolean).join(' ');
  const reason=group.reason?': '+String(group.reason):'';
  return `${kind}${what?' '+what:''}${reason} (x${Number(group.count??1)})`;
 });
 if(convertError)converterBlocked.push('converter: '+convertError);
 const bundleGrouped=new Map<string,number>();
 for(const reason of check.blocked)bundleGrouped.set(reason,(bundleGrouped.get(reason)??0)+1);
 const blocked=[...[...bundleGrouped].map(([reason,count])=>count>1?`${reason} (x${count})`:reason),...converterBlocked];
 return {status:'blocked',body:{
  status:'blocked',appId:appId||null,appVersion:appVersion??null,
  blocked,blockedCount:blocked.length,
  unsupportedGrouped:grouped,unsupportedCount:result?.report.unsupported?.length??0,
  warnings:summarizeWarnings([...bundleWarnings,...(result?.report.warnings??[])]),
 }};
}

/** The live version for the session tenant + app: its manifest, or null when none was published. */
async function latestGoPackage(deps:PublishGoDeps,actor:{tenant_id:string},
 apiName:string):Promise<Record<string,unknown>|null>{
 const root=deps.publishRoot??goPublishRoot(deps.env??process.env);
 const found=root?await findGoApp(root,actor.tenant_id,apiName):null;
 if(!found)return null;
 const {folder,current}=found;
 const manifest=JSON.parse(await readFile(join(folder.versionDir(current.version),'manifest.json'),'utf8')) as Record<string,unknown>;
 return {status:'ok',tenantId:actor.tenant_id,appId:current.appId,appApi:current.appApi,
  version:current.version,appVersion:current.appVersion??null,versions:await folder.versions(),
  manifest,assets:Array.isArray(manifest.assets)?manifest.assets:[],
  createdBy:current.builtBy??null,createdAt:current.builtAt};
}

type PublishReportStatus='blocked'|'failed'|'published';

/**
 * Upsert the last PublishGO report for this tenant + app (the exact reply
 * body, so blocked/warnings/counts survive a reload). Best-effort only:
 * any failure here is logged and swallowed — it must never fail a publish
 * that already happened, nor mask the blocked/failed reply.
 */
async function recordPublishReport(deps:PublishGoDeps,
 actor:{tenant_id:string;user_id:string},apiName:string,
 status:PublishReportStatus,body:Record<string,unknown>):Promise<void>{
 try{
  const client=await deps.db.pool.connect() as unknown as PoolClient;
  try{
   await client.query(
    'INSERT INTO md_go_publish_reports'
    +' (tenant_id,app_api,app_id,status,version,app_version,report,reported_by)'
    +' VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)'
    +' ON CONFLICT(tenant_id,app_api) DO UPDATE SET'
    +' app_id=EXCLUDED.app_id,status=EXCLUDED.status,version=EXCLUDED.version,'
    +' app_version=EXCLUDED.app_version,report=EXCLUDED.report,'
    +' reported_by=EXCLUDED.reported_by,reported_at=now()',
    [actor.tenant_id,apiName,
     typeof body.appId==='string'&&body.appId?body.appId:null,status,
     Number.isInteger(body.version)?body.version:null,
     Number.isInteger(body.appVersion)?body.appVersion:null,
     JSON.stringify(body),actor.user_id]);
  }finally{
   client.release();
  }
 }catch(error){
  console.error('PublishGO report write failed',apiName,error);
 }
}

/** Last stored PublishGO report for the session tenant + app, or null. */
async function lastPublishReport(deps:PublishGoDeps,actor:{tenant_id:string},
 apiName:string):Promise<Record<string,unknown>|null>{
 const client=await deps.db.pool.connect() as unknown as PoolClient;
 try{
  const {rows}=await client.query(
   'SELECT app_api,app_id,status,version,app_version,report,reported_by,reported_at'
   +' FROM md_go_publish_reports WHERE tenant_id=$1 AND app_api=$2',
   [actor.tenant_id,apiName]);
  const row=rows[0];
  if(!row)return null;
  return {
   status:row.status,
   appApi:row.app_api,
   appId:row.app_id??null,
   version:row.version==null?null:Number(row.version),
   appVersion:row.app_version==null?null:Number(row.app_version),
   report:row.report,
   reportedBy:row.reported_by??null,
   reportedAt:row.reported_at instanceof Date
    ?row.reported_at.toISOString():row.reported_at??null,
  };
 }finally{
  client.release();
 }
}

export function registerPublishGoRoutes(app:Express,deps:PublishGoDeps){
 app.post('/api/metadata/apps/:apiName/publish-go',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const apiName=String(req.params.apiName??'');
  if(!api.test(apiName))throw new UserActionError('Invalid app');
  const body=(req.body??{}) as Record<string,unknown>;
  const requested=body.version;
  if(requested!==undefined&&requested!==null
   &&(!Number.isInteger(requested)||(requested as number)<1))
   throw new UserActionError('Invalid app version');
  // Guards first, outside the publish error wrapping: a denied user gets the
  // normal 403, and no SQL bundle is read for them.
  await deps.rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+apiName,'manage');
  // Record the last report inside the serialised publish, so a later
  // publish cannot overwrite it out of order. A thrown failure is recorded
  // as 'failed' (message only), then rethrown unchanged.
  res.setHeader('Cache-Control','private, no-store');
  // Blocked is 422; on a very long publish the 200 is already sent and the body says 'blocked'.
  await answerWhenReady(res,()=>serialised(async()=>{
   try{
    const result=await publishGo(deps,actor,apiName,
     typeof requested==='number'?requested:undefined);
    await recordPublishReport(deps,actor,apiName,result.status,result.body);
    return result.body;
   }catch(error){
    await recordPublishReport(deps,actor,apiName,'failed',{
     status:'failed',
     error:error instanceof Error?error.message:String(error),
     blocked:[],warnings:[],
     ...(typeof requested==='number'?{appVersion:requested}:{}),
    });
    throw error;
   }
  }),START_MS,EVERY_MS,body=>body.status==='published'?200:422);
 }));
 // Live GO apps of this tenant (built and switched on) for the Apps menu:
 // "<App> (GO)" opens /<app>_go/ beside the current app.
 app.get('/api/go-publish/apps',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const root=deps.publishRoot??goPublishRoot(deps.env??process.env);
  const apps:Array<{apiName:string;version:number;tenantId:string}>=[];
  for(const {current} of root?await goApps(root,actor.tenant_id):[]){
   if(!api.test(current.appApi))continue;
   try{
    await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+current.appApi,'read');
    apps.push({apiName:current.appApi,version:Number(current.version??0),tenantId:actor.tenant_id});
   }catch{/* no access: not listed */}
  }
  res.setHeader('Cache-Control','private, no-store');
  res.status(200).json({apps});
 }));
 app.get('/api/metadata/apps/:apiName/publish-go/report',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const apiName=String(req.params.apiName??'');
  if(!api.test(apiName))throw new UserActionError('Invalid app');
  // Same guards as the publish POST: the report names blockers/warnings.
  await deps.rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+apiName,'manage');
  const report=await lastPublishReport(deps,actor,apiName);
  res.setHeader('Cache-Control','private, no-store');
  if(!report){
   res.status(404).json({error:'No PublishGO report for this app'});
   return;
  }
  res.status(200).json(report);
 }));
 app.get('/api/metadata/apps/:apiName/go-package/latest',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const apiName=String(req.params.apiName??'');
  if(!api.test(apiName))throw new UserActionError('Invalid app');
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+apiName,'read');
  const latest=await latestGoPackage(deps,actor,apiName);
  res.setHeader('Cache-Control','private, no-store');
  if(!latest){
   res.status(404).json({error:'No GO app has been published for this app'});
   return;
  }
  res.status(200).json(latest);
 }));
}
