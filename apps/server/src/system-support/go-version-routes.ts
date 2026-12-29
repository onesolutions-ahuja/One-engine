import type {Express} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {authenticated,wrap} from '../api/ApiAuthenticationGuard.js';
import {UserActionError} from './screen-pairing-service.js';
import {findGoApp,goPublishRoot,isGoPublishing,markGoPublishing} from './go-publish-folder.js';

/**
 * The GO versions of one app, for the GO tab of App versions:
 *
 *   GET  /api/metadata/apps/:apiName/go-versions                    the newest 7, and the running one if older
 *   POST /api/metadata/apps/:apiName/go-versions/:version/restore   run that converted version again
 *
 * Restore only switches current.json: nothing is converted and no page changes. To edit one, the builder
 * restores the saved version it was made from (appVersion); that is offered only when canEdit says the
 * pages it had are all still there. Tenant and user come from the session, never the client.
 */
export type GoVersionRow={version:number;running:boolean;builtAt:string;builtBy:string;
 /** The saved version it was made from; null when that is not known. */
 appVersion:number|null;canEdit:boolean;pageList:{apiName:string;menu:boolean}[];homePage:string};
export type GoVersionDeps={db:Pick<SqlPersistence,'query'>;rbac:Pick<RbacEngine,'require'>;
 /** Overrides GO_PUBLISH_ROOT (tests). */
 publishRoot?:string};
const api=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export async function listGoVersions(db:GoVersionDeps['db'],root:string|null,tenant:string,app:string):Promise<GoVersionRow[]>{
 const found=root?await findGoApp(root,tenant,app):null;
 if(!found)return [];
 const {folder,current}=found;
 const versions=await Promise.all((await folder.listed(current)).map(async version=>({version,
  source:await folder.source(version,current),at:await folder.finishedAt(version)})));
 const saved=versions.map(item=>item.source?.appVersion).filter((item):item is number=>Number.isInteger(item));
 const apps=saved.length?(await db.query<{version:number;home_page:string}>(
  'SELECT version,home_page FROM md_app_versions WHERE tenant_id=$1 AND app_api=$2 AND version=ANY($3::integer[])',[tenant,app,saved])).rows:[];
 const pages=saved.length?(await db.query<{version:number;page_api:string;layout_variant:string;page_version:number;menu_position:number|null;gone:boolean}>(`
  SELECT a.version,a.page_api,a.layout_variant,a.page_version,a.menu_position,v.version IS NULL AS gone FROM md_app_version_pages a
  LEFT JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND p.api_name=a.page_api
  LEFT JOIN md_page_layout_versions v ON v.tenant_id=p.tenant_id AND v.page_id=p.id AND v.variant=a.layout_variant AND v.version=a.page_version
  WHERE a.tenant_id=$1 AND a.app_api=$2 AND a.version=ANY($3::integer[]) ORDER BY a.menu_position NULLS LAST,a.page_api`,[tenant,app,saved])).rows:[];
 const people=[...new Set(versions.map(item=>item.source?.builtBy).filter((id):id is string=>Boolean(id)))];
 const names=new Map(people.length?(await db.query<{id:string;email:string}>(
  'SELECT id::text AS id,email FROM md_users WHERE tenant_id=$1 AND id::text=ANY($2::text[])',[tenant,people])).rows.map(row=>[row.id,row.email]):[]);
 return versions.map(({version,source,at})=>{
  const from=apps.find(item=>item.version===source?.appVersion),own=from?pages.filter(row=>row.version===from.version):[];
  const kept=new Map(own.map(row=>[row.page_api.toLowerCase()+'.'+row.layout_variant,row.page_version]));
  // What the app prints is made from templates outside the saved version; Edit leaves those as they are.
  const same=(source?.pages??[]).every(item=>(kept.get(item.page.toLowerCase()+'.'+item.layout)??item.version)===item.version);
  const list=own.length?own.map(row=>({apiName:row.page_api,menu:row.menu_position!==null}))
   :(source?.pages??[]).map(item=>({apiName:item.page,menu:true}));
  return {version,running:version===current.version,builtAt:(at??new Date(current.builtAt)).toISOString(),
   builtBy:names.get(source?.builtBy??'')??'',appVersion:source?.appVersion??null,
   canEdit:own.length>0&&same&&!own.some(row=>row.gone),
   pageList:list.filter((item,index)=>list.findIndex(other=>other.apiName===item.apiName)===index),homePage:from?.home_page??''};
 });
}

export function registerGoVersionRoutes(app:Express,deps:GoVersionDeps){
 const root=()=>deps.publishRoot??goPublishRoot();
 const named=(value:unknown)=>{
  const name=String(value??'');
  if(!api.test(name))throw new UserActionError('Invalid app');
  return name;
 };
 app.get('/api/metadata/apps/:apiName/go-versions',wrap(async(req,res)=>{
  const actor=authenticated(req),name=named(req.params.apiName);
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'read');
  res.setHeader('Cache-Control','private, no-store');
  res.json({versions:await listGoVersions(deps.db,root(),actor.tenant_id,name)});
 }));
 app.post('/api/metadata/apps/:apiName/go-versions/:version/restore',wrap(async(req,res)=>{
  const actor=authenticated(req),name=named(req.params.apiName),version=Number(req.params.version);
  if(!Number.isSafeInteger(version)||version<1)throw new UserActionError('Invalid GO version');
  // The same rights as Publish GO: this too decides what everybody runs.
  await deps.rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  if(isGoPublishing(actor.tenant_id,name))
   throw new UserActionError('This app is being published as GO right now. Try again when that is done.',409);
  // No saved version is cleared away while the running one changes.
  const done=markGoPublishing(actor.tenant_id,name);
  try{
   const found=root()?await findGoApp(root()!,actor.tenant_id,name):null;
   if(!found)throw new UserActionError('No GO app has been published for this app',404);
   await found.folder.restore(version,actor.user_id).catch(error=>{throw new UserActionError((error as Error).message,422);});
  }finally{done();}
  res.setHeader('Cache-Control','private, no-store');
  res.json({versions:await listGoVersions(deps.db,root(),actor.tenant_id,name)});
 }));
}
