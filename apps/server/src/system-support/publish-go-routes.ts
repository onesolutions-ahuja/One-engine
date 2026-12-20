import type {Express} from 'express';
import {existsSync,readdirSync,readFileSync,rmSync,writeFileSync,lstatSync,readlinkSync} from 'node:fs';
import {dirname,isAbsolute,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {authenticated,wrap,api} from '../api/ApiAuthenticationGuard.js';
import {UserActionError} from './screen-pairing-service.js';
import {
 convertApp as realConvertApp,
 readBundle as realReadBundle,
 validateBundle as realValidateBundle,
 bundleToConvertArgs as realBundleToConvertArgs,
} from '../go-converter/index.mjs';

/**
 * Publish GO: convert one app (pages + schema + roles + assets, read from SQL
 * as one consistent snapshot) into a standalone versioned package folder:
 *
 *   POST /api/metadata/apps/:apiName/publish-go   body: {version?} only
 *
 * Tenant and user come from the session, never the client. Guards mirror the
 * app-code-modules write routes: PageDefinition manage + App:<apiName> manage.
 * The client sends only the app api name and optionally the published app
 * version to convert; everything else is resolved server-side from SQL.
 *
 * Every Publish GO is a NEW version folder (never a rewrite of the last one)
 * and the last 10 are kept. A blocked bundle or blocked conversion writes no
 * partial version. A failure here touches nothing else: normal publish and
 * the running app do not read these folders.
 *
 * Output root, zero setup: GO_PUBLISH_ROOT when set; else, when
 * UNE_PAGE_CODE_ROOT is set (the persistent disk prod already has), the
 * sibling folder <parent of UNE_PAGE_CODE_ROOT>/go-published — same disk,
 * kept across deploys, and outside the code folder so its scanner never
 * mistakes packages for a tenant. Only when neither is set does production
 * refuse to run: the dev default <server>/go-published sits in the deploy
 * tree and the next deploy would wipe every published package.
 *
 * Order: the builder records the new app version, converts THAT version
 * here (body.version), and only makes it live when this succeeds — a
 * blocked/failed conversion never advances the live version, and the
 * messages here say only what this stage did (no Go package), never
 * "nothing was published" about the app version.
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
 /** Overrides GO_PUBLISH_ROOT / the default folder (tests). */
 publishRoot?:string;
 /** Overrides process.env for the production root check (tests). */
 env?:NodeJS.ProcessEnv;
 /** Overrides the real go-converter (tests). */
 converter?:PublishGoConverter;
};
export const GO_KEEP_VERSIONS=10;
const SAFE_ID=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Persistent root derived from UNE_PAGE_CODE_ROOT: its sibling
 * go-published folder. Sibling, not inside: the page-code scanner reads
 * every folder under UNE_PAGE_CODE_ROOT as a tenant slug. Absolute only,
 * matching pageCodeRoot(); a relative value is not a known persistent disk.
 */
function derivedPublishRoot(env:NodeJS.ProcessEnv):string|null{
 const codeRoot=String(env.UNE_PAGE_CODE_ROOT??'').trim();
 if(!codeRoot||!isAbsolute(codeRoot))return null;
 return join(dirname(resolve(codeRoot)),'go-published');
}

export function goPublishRoot(env:NodeJS.ProcessEnv=process.env):string{
 const configured=String(env.GO_PUBLISH_ROOT??'').trim();
 if(configured)return isAbsolute(configured)?configured:resolve(configured);
 return derivedPublishRoot(env)
  ??fileURLToPath(new URL('../../go-published/',import.meta.url));
}

/** Setup blocker when production has no persistent publish root, else null. */
export function goPublishRootBlocker(env:NodeJS.ProcessEnv=process.env):string|null{
 if(env.NODE_ENV!=='production')return null;
 if(String(env.GO_PUBLISH_ROOT??'').trim()||derivedPublishRoot(env))return null;
 return 'PublishGO is not set up on this server: set GO_PUBLISH_ROOT (or '
  +'UNE_PAGE_CODE_ROOT) to a folder on a disk kept across deploys, then publish again. '
  +'No Go package was written.';
}

const versionsDirOf=(root:string,tenantId:string,appId:string)=>
 join(root,'tenants',tenantId,'apps',appId,'versions');

/**
 * The version folder for this publish. The bundle version is the published
 * app version, so re-publishing it must not rewrite its folder: take the
 * bundle version when that folder is still free and ahead of every existing
 * one, otherwise one past the newest existing folder.
 */
export function allocatePublishVersion(root:string,tenantId:string,appId:string,bundleVersion?:number):number{
 const dir=versionsDirOf(root,tenantId,appId);
 const existing=existsSync(dir)
  ?readdirSync(dir).map(Number).filter(n=>Number.isInteger(n)&&n>=1)
  :[];
 const next=existing.length?Math.max(...existing)+1:1;
 return Math.max(bundleVersion??1,next);
}

/** What the folders looked like before convertApp ran, to undo a blocked run. */
type FolderSnapshot={index:string|null;appDirExisted:boolean;tenantDirExisted:boolean};
function snapshotFolders(root:string,tenantId:string,appId:string):FolderSnapshot{
 const indexPath=join(root,'tenants','index.json');
 return {
  index:existsSync(indexPath)?readFileSync(indexPath,'utf8'):null,
  appDirExisted:existsSync(join(root,'tenants',tenantId,'apps',appId)),
  tenantDirExisted:existsSync(join(root,'tenants',tenantId)),
 };
}
/**
 * convertApp writes manifest/report (and touches tenants/index.json) even for
 * a blocked conversion. A blocked or failed Publish GO must leave no partial
 * version behind, so remove the new version folder and put the index back.
 * The allocated folder never existed before this run, and publishes are
 * serialised below, so nothing of an earlier publish is removed.
 */
function undoPartialPublish(root:string,tenantId:string,appId:string,version:number,before:FolderSnapshot){
 rmSync(join(versionsDirOf(root,tenantId,appId),String(version)),{recursive:true,force:true});
 const indexPath=join(root,'tenants','index.json');
 if(before.index===null)rmSync(indexPath,{force:true});
 else writeFileSync(indexPath,before.index);
 if(!before.appDirExisted)
  rmSync(join(root,'tenants',tenantId,'apps',appId),{recursive:true,force:true});
 if(!before.tenantDirExisted){
  rmSync(join(root,'tenants',tenantId),{recursive:true,force:true});
  // Drop a readable alias the blocked run created for this tenant.
  const byName=join(root,'tenants','by-name');
  if(existsSync(byName))for(const name of readdirSync(byName)){
   const link=join(byName,name);
   try{
    if(lstatSync(link).isSymbolicLink()&&readlinkSync(link)===join('..',tenantId))
     rmSync(link,{force:true});
   }catch{/* not a link we own */}
  }
 }
}

// Publishes write a shared tenants/index.json and allocate version folders by
// scanning the disk, so run one at a time in this process.
let publishChain:Promise<unknown>=Promise.resolve();
function serialised<T>(run:()=>Promise<T>):Promise<T>{
 const result=publishChain.then(run,run);
 publishChain=result.catch(()=>undefined);
 return result;
}

type PublishOutcome=
 |{status:'published';body:Record<string,unknown>}
 |{status:'blocked';body:Record<string,unknown>};

async function publishGo(deps:PublishGoDeps,actor:{tenant_id:string;user_id:string},
 apiName:string,requestedVersion:number|undefined):Promise<PublishOutcome>{
 const converter=deps.converter??{
  convertApp:realConvertApp,readBundle:realReadBundle,
  validateBundle:realValidateBundle,bundleToConvertArgs:realBundleToConvertArgs,
 };
 // Production without a persistent root: block before reading SQL or
 // writing anything into the deploy tree the next deploy wipes.
 if(!deps.publishRoot){
  const blocker=goPublishRootBlocker(deps.env??process.env);
  if(blocker)return {status:'blocked',body:{status:'blocked',blocked:[blocker],warnings:[]}};
 }
 const root=deps.publishRoot??goPublishRoot(deps.env??process.env);
 // One dedicated connection: readBundle runs its own read-only transaction
 // (BEGIN ... COMMIT) on it, so the whole bundle is one SQL snapshot.
 const client=await deps.db.pool.connect();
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
 }finally{
  client.release();
 }
 // Defence in depth: the bundle must be this session tenant's, whatever SQL said.
 if(String(bundle.tenantId??'')!==actor.tenant_id)
  throw new UserActionError('Bundle tenant does not match the signed-in tenant. No Go package was published.',422);
 const check=converter.validateBundle(bundle,{real:true});
 if(!check.ok)
  return {status:'blocked',body:{status:'blocked',blocked:check.blocked,warnings:check.warnings}};
 const tenantId=String(bundle.tenantId);
 const appId=String(bundle.appId??'');
 if(!SAFE_ID.test(tenantId)||!SAFE_ID.test(appId))
  return {status:'blocked',body:{status:'blocked',
   blocked:['tenant/app id is not a safe folder id'],warnings:check.warnings}};
 const bundleVersion=Number.isInteger(bundle.version)?bundle.version as number:undefined;
 const version=allocatePublishVersion(root,tenantId,appId,bundleVersion);
 const {input,options}=converter.bundleToConvertArgs(bundle);
 const before=snapshotFolders(root,tenantId,appId);
 let result:ReturnType<typeof realConvertApp>;
 try{
  result=converter.convertApp(input,{
   ...options,outDir:root,version,keepVersions:GO_KEEP_VERSIONS,
  });
 }catch(error){
  undoPartialPublish(root,tenantId,appId,version,before);
  throw new UserActionError((error as Error).message
   +'. No Go package was published.',500);
 }
 if(result.status!=='ok'){
  undoPartialPublish(root,tenantId,appId,version,before);
  const grouped=result.report.unsupportedGrouped??[];
  return {status:'blocked',body:{
   status:'blocked',
   blocked:grouped.map(group=>{
    const kind=String(group.kind??'unsupported');
    const what=[group.type,group.property].filter(Boolean).join(' ');
    const reason=group.reason?': '+String(group.reason):'';
    return `${kind}${what?' '+what:''}${reason} (x${Number(group.count??1)})`;
   }),
   unsupportedGrouped:grouped,
   unsupportedCount:result.report.unsupported?.length??0,
   warnings:result.report.warnings??[],
  }};
 }
 return {status:'published',body:{
  status:'published',
  version:result.version,
  appVersion:bundleVersion??null,
  tenantId:result.tenantId,
  appId:result.appId,
  path:relative(root,result.versionDir),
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
  pruned:result.pruned,
  warnings:result.report.warnings??[],
 }};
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
  const outcome=await serialised(()=>publishGo(deps,actor,apiName,
   typeof requested==='number'?requested:undefined));
  res.setHeader('Cache-Control','private, no-store');
  res.status(outcome.status==='published'?200:422).json(outcome.body);
 }));
}
