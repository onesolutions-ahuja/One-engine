import type {Express} from 'express';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {cp,mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {authenticated,wrap} from '../api/ApiAuthenticationGuard.js';
import {UserActionError} from './screen-pairing-service.js';
import {
 convertApp as realConvertApp,
 readBundle as realReadBundle,
 validateBundle as realValidateBundle,
 bundleToConvertArgs as realBundleToConvertArgs,
} from '../go-converter/index.mjs';
import {generate as realGenerate} from '../go-codegen/index.mjs';
import {buildGenerated as realBuildGenerated} from '../go-codegen/build.mjs';
import {runBuildJob} from './build-process.js';
import {convertGoPackage,type GoConverted} from './go-publish-convert.js';
import {answerWhenReady,EVERY_MS,START_MS} from './long-answer.js';

/**
 * Publish GO: convert one app (pages + schema + roles + assets, read from SQL
 * as one consistent snapshot) into a standalone versioned package, stored
 * IN SQL (md_go_published_packages + md_go_package_assets, go-package-ddl.ts):
 *
 *   POST /api/metadata/apps/:apiName/publish-go   body: {version?} only
 *   GET  /api/metadata/apps/:apiName/publish-go/report  (last report)
 *   GET  /api/metadata/apps/:apiName/go-package/latest
 *
 * No filesystem and no publish-root setup: production works with no env set,
 * and a deploy can never wipe a published package. GO_PUBLISH_ROOT is an
 * optional extra only: when explicitly set, the same package is ALSO
 * exported to that folder (old tenants/<id>/apps/<id>/versions/<n> layout);
 * an export failure is a warning, never a blocked publish — SQL is the store.
 *
 * Tenant and user come from the session, never the client. Guards mirror the
 * app-code-modules write routes: PageDefinition manage + App:<apiName> manage
 * (the report read uses the same guards as the publish; latest-package read:
 * App:<apiName> read). The client sends only the app
 * api name and optionally the published app version to convert; everything
 * else is resolved server-side from SQL.
 *
 * Convert first, store second: the bundle is validated and converted in
 * memory, and only an ok conversion is inserted — package row, asset rows
 * and the keep-last-10 prune in ONE transaction. A blocked bundle or blocked
 * conversion writes no row. Every Publish GO is a NEW version (never a
 * rewrite of the last one): the bundle (published app) version when it is
 * ahead of every stored one, otherwise one past the newest stored version.
 * A failure here touches nothing else: normal publish and the running app
 * do not read these rows.
 *
 * Order: the builder records the new app version, converts THAT version
 * here (body.version), and never makes it live in the normal app — a
 * blocked/failed conversion never advances the live version, and the
 * messages here say only what this stage did (no Go package), never
 * "nothing was published" about the app version.
 *
 * Every attempt (blocked / failed / published) upserts the last report in
 * md_go_publish_reports, so the full grouped blockers + warnings outlive
 * the reply and can be re-read. Recording is best-effort: a report-write
 * failure is logged and never fails (or un-publishes) the publish itself.
 */
export type PublishGoConverter={
 convertApp:typeof realConvertApp;
 readBundle:typeof realReadBundle;
 validateBundle:typeof realValidateBundle;
 bundleToConvertArgs:typeof realBundleToConvertArgs;
};
export type PublishGoDeps={
 db:Pick<SqlPersistence,'pool'>;
 rbac:Pick<RbacEngine,'require'>;
 /** Overrides GO_PUBLISH_ROOT, the optional folder export (tests). */
 publishRoot?:string;
 /** Overrides process.env for the folder-export check (tests). */
 env?:NodeJS.ProcessEnv;
 /** Overrides the real go-converter (tests). */
 converter?:PublishGoConverter;
 /** Overrides codegen generate/build (tests). */
 codegen?:{
  generate:typeof realGenerate;
  buildGenerated:typeof realBuildGenerated;
 };
};
export const GO_KEEP_VERSIONS=10;
const SAFE_ID=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;
// App public names may contain hyphens (catalogue names); RBAC still gates.
const api=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Optional folder-export root: GO_PUBLISH_ROOT only when explicitly set.
 * Null (the normal case, incl. production) means SQL only — nothing is
 * derived from UNE_PAGE_CODE_ROOT and no folder is written.
 */
export function goPublishRoot(env:NodeJS.ProcessEnv=process.env):string|null{
 const configured=String(env.GO_PUBLISH_ROOT??'').trim();
 if(!configured)return null;
 return isAbsolute(configured)?configured:resolve(configured);
}

/**
 * The version for this publish. The bundle version is the published app
 * version, so re-publishing it must not rewrite its package: take the
 * bundle version when it is ahead of every stored version, otherwise one
 * past the newest stored version.
 */
export function allocatePublishVersion(maxStoredVersion:number,bundleVersion?:number):number{
 return Math.max(bundleVersion??1,maxStoredVersion+1);
}

// Publishes allocate a version from the stored max, then convert, then
// insert; run one at a time in this process so two publishes of one app
// cannot pick the same version. (Another process racing us hits the
// primary key instead; publishGo retries that once with a fresh version.)
let publishChain:Promise<unknown>=Promise.resolve();
function serialised<T>(run:()=>Promise<T>):Promise<T>{
 const result=publishChain.then(run,run);
 publishChain=result.catch(()=>undefined);
 return result;
}

// Builds run one at a time, queued, low priority (build.mjs nice/ionice)
// so live traffic wins. Status lands in the publish report.
let buildChain:Promise<unknown>=Promise.resolve();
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

// The heavy build waits a little so the publish reply and App Studio's
// make-live call finish first (they timed out at 60s with the build racing).
const BUILD_START_DELAY_MS=Number(process.env.GO_PUBLISH_BUILD_DELAY_MS??0);
function queueBuild(run:()=>Promise<void>):void{
 const delayed=()=>new Promise<void>(r=>setTimeout(r,BUILD_START_DELAY_MS)).then(run);
 const result=buildChain.then(delayed,delayed);
 buildChain=result.catch(()=>undefined);
}

type PublishOutcome=
 |{status:'published';body:Record<string,unknown>}
 |{status:'blocked';body:Record<string,unknown>};

type PoolClient={
 query:(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;
 release:()=>void;
};

/** Newest stored package version for this tenant + app (0 = none yet). */
async function maxStoredVersion(client:PoolClient,tenantId:string,appId:string):Promise<number>{
 const {rows}=await client.query(
  'SELECT COALESCE(MAX(version),0)::int AS max_version FROM md_go_published_packages'
  +' WHERE tenant_id=$1 AND app_id=$2',[tenantId,appId]);
 return Number(rows[0]?.max_version??0);
}

/**
 * Store one converted package: package row + asset rows + keep-last-10
 * prune (assets of pruned versions cascade) in ONE transaction. Any
 * failure rolls the whole publish back — no partial package row.
 * Returns the pruned version numbers.
 */
async function storePackage(client:PoolClient,actor:{tenant_id:string;user_id:string},
 apiName:string,appId:string,bundleVersion:number|undefined,
 result:ReturnType<typeof realConvertApp>,
 files:Map<string,string>):Promise<number[]>{
 const packages=result.packages;
 await client.query('BEGIN');
 try{
  await client.query(
   'INSERT INTO md_go_published_packages'
   +' (tenant_id,app_id,app_api,version,app_version,manifest,ui,data,functions,permissions,report,created_by)'
   +' VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12)',
   [actor.tenant_id,appId,apiName,result.version,bundleVersion??null,
    JSON.stringify(packages.manifest),JSON.stringify(packages.ui),
    JSON.stringify(packages.data),JSON.stringify(packages.functions),
    JSON.stringify(packages.permissions),JSON.stringify(packages.report),
    actor.user_id]);
  for(const asset of packages.assets){
   const content=Buffer.from(asset.contentBase64,'base64');
   await client.query(
    'INSERT INTO md_go_package_assets'
    +' (tenant_id,app_id,version,asset_id,path,name,content_type,checksum,byte_size,content)'
    +' VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [actor.tenant_id,appId,result.version,asset.id,asset.path,asset.name,
     asset.contentType,asset.checksum,content.length,content]);
  }
  for(const [path,content] of files){
   await client.query(
    'INSERT INTO md_go_published_files'
    +' (tenant_id,app_id,version,path,content) VALUES ($1,$2,$3,$4,$5)',
    [actor.tenant_id,appId,result.version,path,content]);
  }
  const {rows}=await client.query(
   'DELETE FROM md_go_published_packages WHERE tenant_id=$1 AND app_id=$2'
   +' AND version NOT IN (SELECT version FROM md_go_published_packages'
   +'  WHERE tenant_id=$1 AND app_id=$2 ORDER BY version DESC LIMIT $3)'
   +' RETURNING version',
   [actor.tenant_id,appId,GO_KEEP_VERSIONS]);
  await client.query('COMMIT');
  return rows.map(row=>Number(row.version)).sort((a,b)=>a-b);
 }catch(error){
  await client.query('ROLLBACK').catch(()=>undefined);
  throw error;
 }
}

async function publishGo(deps:PublishGoDeps,actor:{tenant_id:string;user_id:string},
 apiName:string,requestedVersion:number|undefined):Promise<PublishOutcome>{
 const converter=deps.converter??{
  convertApp:realConvertApp,readBundle:realReadBundle,
  validateBundle:realValidateBundle,bundleToConvertArgs:realBundleToConvertArgs,
 };
 const exportRoot=deps.publishRoot??goPublishRoot(deps.env??process.env);
 // One dedicated connection: readBundle runs its own read-only transaction
 // (BEGIN ... COMMIT) on it, so the whole bundle is one SQL snapshot; the
 // same client then stores the package.
 const client=await deps.db.pool.connect() as unknown as PoolClient;
 try{
  let bundle:Record<string,unknown>;
  try{
   bundle=await converter.readBundle(client,{
    tenantId:actor.tenant_id,appApi:apiName,
    ...(requestedVersion!==undefined?{version:requestedVersion}:{}),
    isolation:'repeatable-read',
   });
  }catch(error){
   throw new UserActionError((error as Error).message
    +'. No Go package was published.',422);
  }
  // Defence in depth: the bundle must be this session tenant's, whatever SQL said.
  if(String(bundle.tenantId??'')!==actor.tenant_id)
   throw new UserActionError('Bundle tenant does not match the signed-in tenant. No Go package was published.',422);
  const tenantId=String(bundle.tenantId);
  const appId=String(bundle.appId??'');
  const safeIds=SAFE_ID.test(tenantId)&&SAFE_ID.test(appId);
  const bundleVersion=Number.isInteger(bundle.version)?bundle.version as number:undefined;
  // Checked, converted and generated in the build process, so no other company waits.
  // Tests that bring their own converter or codegen run it right here.
  const convert=(version:number)=>deps.converter||deps.codegen
   ?convertGoPackage({...converter,generate:deps.codegen?.generate??realGenerate},bundle,version)
   :runBuildJob('goPackage',{bundle,version});
  // Convert in memory first; only an ok conversion is stored. The version
  // is baked into the packages, so allocate it from the stored max before
  // converting. A primary-key clash means another process published in
  // between: re-allocate and convert again (bounded, then give up).
  let result:GoConverted['result']=null;
  let convertError:string|null=null;
  let codegenBlocked:string|null=null;
  let generatedFiles=new Map<string,string>();
  let pruned:number[]=[];
  // Collect EVERY blocker in one pass: bundle validation failing must not
  // hide converter blockers behind it (one live click = full list, not
  // one new surprise per deploy). Only storing requires both to be ok.
  let bundleBlocked:string[]=[];
  let bundleWarnings:string[]=[];
  for(let attempt=0;attempt<3;attempt++){
   const version=allocatePublishVersion(
    await maxStoredVersion(client,tenantId,appId),bundleVersion);
   const converted=await convert(version);
   ({result,convertError,codegenBlocked,files:generatedFiles}=converted);
   bundleBlocked=[...converted.check.blocked];
   // Strip warnings from the SQL reader + bundle validation (system/
   // unused role rules etc.) belong in the stored report and the reply,
   // not silently dropped on success.
   bundleWarnings=[...new Set([
    ...(((bundle.source as Record<string,unknown>|undefined)?.warnings as string[]|undefined)??[]),
    ...converted.check.warnings])];
   if(!safeIds)bundleWarnings.push('tenant/app id is not a folder-safe id; SQL package only, no folder export');
   if(convertError||codegenBlocked||!result||result.status!=='ok'||bundleBlocked.length)break;
   result.report.warnings=summarizeWarnings([...bundleWarnings,...(result.report.warnings??[])]);
   try{
    pruned=await storePackage(client,actor,apiName,appId,bundleVersion,result,generatedFiles);
    break;
   }catch(error){
    if((error as {code?:string}).code==='23505'&&attempt<2)continue;
    throw new UserActionError('Storing the Go package failed: '
     +(error as Error).message+'. No Go package was published.',500);
   }
  }
  if(bundleBlocked.length||convertError||codegenBlocked||!result||result.status!=='ok'){
   const grouped=[...(result?.report.unsupportedGrouped??[]),
    ...(codegenBlocked?[{kind:'codegen-blocked',reason:codegenBlocked,count:1}]:[])];
   const converterBlocked=grouped.map(group=>{
    const kind=String(group.kind??'unsupported');
    const what=[group.type,group.property].filter(Boolean).join(' ');
    const reason=group.reason?': '+String(group.reason):'';
    return `${kind}${what?' '+what:''}${reason} (x${Number(group.count??1)})`;
   });
   if(convertError)converterBlocked.push('converter: '+convertError);
   if(codegenBlocked)converterBlocked.push('codegen-blocked: '+codegenBlocked);
   // Group identical bundle reasons (e.g. many missing assets) with counts;
   // every distinct reason is listed, nothing truncated.
   const bundleGrouped=new Map<string,number>();
   for(const reason of bundleBlocked)
    bundleGrouped.set(reason,(bundleGrouped.get(reason)??0)+1);
   const blocked=[...[...bundleGrouped].map(([reason,count])=>
     count>1?`${reason} (x${count})`:reason),...converterBlocked];
   return {status:'blocked',body:{
    status:'blocked',
    appId:appId||null,
    appVersion:bundleVersion??null,
    blocked,
    blockedCount:blocked.length,
    unsupportedGrouped:grouped,
    unsupportedCount:result?.report.unsupported?.length??0,
    warnings:summarizeWarnings([...bundleWarnings,...(result?.report.warnings??[])]),
   }};
  }
  // Folder + build, only when GO_PUBLISH_ROOT is explicitly set.
  // Unset = SQL publish exactly as before, folder/build skipped.
  // Set = write the version folder, queue the build (one at a time,
  // low priority); current.json flips only after build success, so a
  // failed build leaves the previous version live. Build status is
  // written into the publish report for polling.
  const warnings=[...(result.report.warnings??[])];
  let exportedPath:string|null=null;
  let build:Record<string,unknown>={status:'skipped',
   reason:'GO_PUBLISH_ROOT unset: SQL publish only, folder/build skipped'};
  if(!exportRoot)warnings.push(String(build.reason));
  if(exportRoot&&safeIds){
   const appDir=join(exportRoot,'tenants',tenantId,'apps',appId);
   const versionDir=join(appDir,'versions',String(result.version));
   try{
    const write=async(path:string,content:string|Buffer)=>{
     await mkdir(dirname(path),{recursive:true});
     await writeFile(path,content);
    };
    for(const name of ['manifest','ui','data','functions','permissions'] as const)
     await write(join(versionDir,name+'.json'),
      JSON.stringify(result.packages[name],null,1));
    // Generated go.mod replace is repo-relative (./apps/go-runtime),
    // which does not resolve inside the tenant folder. Rewrite it at
    // publish time to the real relative path from this version folder
    // to the server's apps/go-runtime (repo root from this file:
    // apps/server/src/system-support -> ../../../..). SQL-stored
    // files keep the repo-relative form.
    const repoRoot=resolve(dirname(fileURLToPath(import.meta.url)),
     '../../../..');
    let runtimeReplace=relative(versionDir,
     join(repoRoot,'apps','go-runtime'));
    if(!runtimeReplace.startsWith('.'))runtimeReplace='./'+runtimeReplace;
    for(const [path,content] of generatedFiles){
     // The codegen ships a placeholder smart_widgets package for its own
     // tests; the real app must use the real widgets (copied below).
     if(path.startsWith('web/smart_widgets/'))continue;
     await write(join(versionDir,path),path==='go.mod'
      ?content.replace(/=> \.\/apps\/go-runtime\s*$/m,
        '=> '+runtimeReplace)
      :content);
    }
    // go.sum: the generated module only adds go-runtime (replaced), so the
    // runtime's own go.sum holds every checksum the build needs.
    const runtimeSum=join(repoRoot,'apps','go-runtime','go.sum');
    if(existsSync(runtimeSum)&&generatedFiles.has('go.mod'))await write(join(versionDir,'go.sum'),await readFile(runtimeSum));
    // Real smart_widgets into the version folder (the release folder is
    // read-only for the API), plus its generated PayPal image.
    const widgetsSource=join(repoRoot,'apps','flutter','smart_widgets');
    const widgetsTarget=join(versionDir,'web','smart_widgets');
    await cp(widgetsSource,widgetsTarget,{recursive:true,force:true,
     filter:source=>!/[\\/](test|build|\.dart_tool)([\\/]|$)/.test(
      source.slice(widgetsSource.length))});
    await write(join(widgetsTarget,'assets','paypal.png'),
     await readFile(join(repoRoot,'apps','web','public','smart-icons','paypal.png')));
    for(const asset of result.packages.assets)
     await write(join(versionDir,asset.path),
      Buffer.from(asset.contentBase64,'base64'));
    exportedPath=relative(exportRoot,versionDir);
    build={status:'queued',version:result.version};
    const publishedResult=result;
    const buildBody=():Record<string,unknown>=>({
     status:'published',version:publishedResult.version,
     appVersion:bundleVersion??null,appId,build,warnings});
    queueBuild(async()=>{
     build={status:'building',version:publishedResult.version};
     await recordPublishReport(deps,actor,apiName,'published',buildBody());
     try{
      const built=await (deps.codegen?.buildGenerated??realBuildGenerated)(versionDir);
      // Atomic pointer flip: write temp, rename over current.json.
      const pointer=join(appDir,'current.json');
      await writeFile(pointer+'.tmp',JSON.stringify({
       version:publishedResult.version,appApi:apiName,
       tenantId,appId,builtAt:new Date().toISOString()}));
      await rename(pointer+'.tmp',pointer);
      build={status:'built',version:publishedResult.version,
       steps:built.steps,totalMs:built.totalMs};
     }catch(error){
      build={status:'build-failed',version:publishedResult.version,
       error:(error as Error).message,
       steps:(error as {steps?:unknown}).steps??[]};
     }
     await recordPublishReport(deps,actor,apiName,'published',buildBody());
    });
   }catch(error){
    warnings.push('Go package stored in SQL, but the folder write to '
     +exportRoot+' failed: '+(error as Error).message);
    build={status:'folder-failed',error:(error as Error).message};
   }
  }
  return {status:'published',body:{
   status:'published',
   version:result.version,
   appVersion:bundleVersion??null,
   tenantId:result.tenantId,
   appId:result.appId,
   storage:'sql',
   path:exportedPath,
   ...(exportedPath?{exportedPath}:{}),
   counts:{
    pages:result.manifest.pageCount,
    pageVariants:result.manifest.variantCount,
    components:result.manifest.convertedCount,
    bindings:result.manifest.bindingCount,
    functions:result.manifest.functionsConverted,
    data:result.dataCounts,
    permissions:result.permissionCounts,
    assets:result.manifest.assetCount??0,
   },
   pruned,
   generatedFiles:generatedFiles.size,
   build,
   warnings,
  }};
 }finally{
  client.release();
 }
}

/** Latest stored package for the session tenant + app: manifest + asset
 *  list only (not the full packages), or null when none was published. */
async function latestGoPackage(deps:PublishGoDeps,actor:{tenant_id:string},
 apiName:string):Promise<Record<string,unknown>|null>{
 const client=await deps.db.pool.connect() as unknown as PoolClient;
 try{
  const {rows}=await client.query(
   'SELECT app_id,app_api,version,app_version,manifest,created_by,created_at'
   +' FROM md_go_published_packages WHERE tenant_id=$1 AND app_api=$2'
   +' ORDER BY version DESC LIMIT 1',[actor.tenant_id,apiName]);
  const row=rows[0];
  if(!row)return null;
  const assets=await client.query(
   'SELECT asset_id,path,name,content_type,checksum,byte_size'
   +' FROM md_go_package_assets WHERE tenant_id=$1 AND app_id=$2 AND version=$3'
   +' ORDER BY path',[actor.tenant_id,row.app_id,row.version]);
  return {
   status:'ok',
   tenantId:actor.tenant_id,
   appId:row.app_id,
   appApi:row.app_api,
   version:Number(row.version),
   appVersion:row.app_version==null?null:Number(row.app_version),
   manifest:row.manifest,
   assets:assets.rows.map(asset=>({
    id:asset.asset_id,path:asset.path,name:asset.name,
    contentType:asset.content_type,checksum:asset.checksum,
    byteSize:asset.byte_size==null?null:Number(asset.byte_size),
   })),
   createdBy:row.created_by??null,
   createdAt:row.created_at instanceof Date
    ?row.created_at.toISOString():row.created_at??null,
  };
 }finally{
  client.release();
 }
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
  const root=goPublishRoot();
  const apps:Array<{apiName:string;version:number;tenantId:string}>=[];
  const tenantApps=root?join(root,'tenants',actor.tenant_id,'apps'):null;
  if(tenantApps&&existsSync(tenantApps)){
   for(const appId of readdirSync(tenantApps)){
    const pointer=join(tenantApps,appId,'current.json');
    if(!existsSync(pointer))continue;
    try{
     const current=JSON.parse(readFileSync(pointer,'utf8')) as {appApi?:string;version?:number};
     if(!current.appApi||!api.test(current.appApi))continue;
     await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+current.appApi,'read');
     apps.push({apiName:current.appApi,version:Number(current.version??0),tenantId:actor.tenant_id});
    }catch{/* unreadable pointer or no access: not listed */}
   }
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
   res.status(404).json({error:'No Go package has been published for this app'});
   return;
  }
  res.status(200).json(latest);
 }));
}
