import type {Express} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {authenticated,wrap,api} from '../api/ApiAuthenticationGuard.js';
import {autoNumberDuplicateSubs,generalSubs} from '../expression-engine/VbCode.js';
import {UserActionError} from './screen-pairing-service.js';
import {mirrorModulesToFolder,setModuleFolderImporter} from '../page-compiler/source/pageCodeFolder.js';

/**
 * App Modules: an app's shared code, like a VB6 project's .bas files. Each module has a name and
 * holds only Subs and Functions; a Public one can be called from the code of every page of the
 * app (`OpenTill` or `Payments.OpenTill`), a Private one only from the same module.
 *
 * Plain SQL rows (no JSON): one row per module. A page keeps the action formula made from its
 * code at Save (the page code needs every step to plan its data), so the Code Editor converts the
 * app's pages again when a module is saved; Publish to code writes each module as
 * `modules/<Name>.ts` of the app's code.
 *
 *  GET    /api/metadata/apps/:app/code-modules          every module of the app (App read)
 *  PUT    /api/metadata/apps/:app/code-modules/:name    save one (Page Builder rights + App manage)
 *  DELETE /api/metadata/apps/:app/code-modules/:name    delete one; ?to=<new name> renames instead
 */
export const APP_CODE_MODULE_DDL=`
CREATE TABLE IF NOT EXISTS md_app_code_modules(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 name text NOT NULL CHECK (name ~ '^[A-Za-z][A-Za-z0-9_]{0,59}$'),
 code text NOT NULL DEFAULT '' CHECK (length(code)<=200000),
 version integer NOT NULL DEFAULT 1 CHECK (version>=1),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api,name));
CREATE UNIQUE INDEX IF NOT EXISTS md_app_code_modules_name ON md_app_code_modules(tenant_id,app_api,lower(name));
`;

export type AppCodeModule={name:string;code:string;version:number;updatedAt:string};
const MODULE_NAME=/^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const MAX_MODULES=100;
/** Names a module may not take: the roots code already uses. */
const RESERVED=/^(?:ThisPage|ThisTenant|Pages|Me|General|Page)$/i;
function fail(message:string):never{throw new UserActionError(message);}

export class AppCodeModuleService{
 constructor(private readonly db:SqlPersistence){}
 async list(tenantId:string,appApi:string):Promise<AppCodeModule[]>{
  const {rows}=await this.db.query<{name:string;code:string;version:number;updated_at:Date|string}>(
   'SELECT name,code,version,updated_at FROM md_app_code_modules WHERE tenant_id=$1 AND app_api=$2 ORDER BY lower(name)',[tenantId,appApi]);
  return rows.map(row=>({name:row.name,code:row.code,version:row.version,updatedAt:new Date(row.updated_at).toISOString()}));
 }
 /** Save one module. `expectedVersion` (when given) stops a save over someone else's newer one. */
 async save(tenantId:string,appApi:string,name:string,body:{code?:unknown;expectedVersion?:unknown},userId:string):Promise<AppCodeModule>{
  if(!MODULE_NAME.test(name))fail('A module name starts with a letter and has only letters, digits and _');
  if(RESERVED.test(name))fail(name+' is a word the code already uses: give the module another name');
  const raw=typeof body.code==='string'?body.code.replace(/\r\n?/g,'\n'):fail('Module code must be text');
  if(raw.length>200_000)fail('This module is too long: split it into two modules');
  // Duplicate Sub names are auto-numbered (MySub2), as in the Code Editor (which shows the
  // notice and renamed text first); this also covers saves that bypass the editor.
  const code=autoNumberDuplicateSubs(raw).code;
  // Every line belongs to a Sub or Function (as in a .bas file); problems are shown by Debug.
  const {subs}=generalSubs(code,name);
  if(subs.some(sub=>sub.name.toLowerCase()===name.toLowerCase()))fail('A Sub or Function cannot have the module\'s own name: '+name);
  const expected=body.expectedVersion;
  if(expected!==undefined&&expected!==null&&(!Number.isInteger(expected)||(expected as number)<0))fail('Invalid module version');
  return this.db.transaction(async()=>{
   const {rows:existing}=await this.db.query<{name:string;version:number}>(
    'SELECT name,version FROM md_app_code_modules WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3) FOR UPDATE',[tenantId,appApi,name]);
   const old=existing[0];
   if(typeof expected==='number'&&(old?.version??0)!==expected)
    fail('Module '+name+' was changed by someone else: open it again to see their change');
   if(!old){
    const {rows:count}=await this.db.query<{n:string}>('SELECT count(*) AS n FROM md_app_code_modules WHERE tenant_id=$1 AND app_api=$2',[tenantId,appApi]);
    if(Number(count[0]?.n??0)>=MAX_MODULES)fail('An app can have at most '+MAX_MODULES+' modules');
   }
   const {rows}=await this.db.query<{name:string;code:string;version:number;updated_at:Date|string}>(old
    ?`UPDATE md_app_code_modules SET name=$3,code=$4,version=version+1,updated_by=NULLIF($5,'')::uuid,updated_at=now()
      WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3) RETURNING name,code,version,updated_at`
    :`INSERT INTO md_app_code_modules(tenant_id,app_api,name,code,updated_by) VALUES($1,$2,$3,$4,NULLIF($5,'')::uuid)
      RETURNING name,code,version,updated_at`,[tenantId,appApi,name,code,userId]);
   const row=rows[0]!;
   return {name:row.name,code:row.code,version:row.version,updatedAt:new Date(row.updated_at).toISOString()};
  });
 }
 async rename(tenantId:string,appApi:string,name:string,to:string,userId:string):Promise<AppCodeModule>{
  if(!MODULE_NAME.test(to))fail('A module name starts with a letter and has only letters, digits and _');
  if(RESERVED.test(to))fail(to+' is a word the code already uses: give the module another name');
  return this.db.transaction(async()=>{
   const {rows:clash}=await this.db.query<{name:string}>(
    'SELECT name FROM md_app_code_modules WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3) AND lower(name)<>lower($4)',[tenantId,appApi,to,name]);
   if(clash[0])fail('There is already a module called '+clash[0].name);
   const {rows}=await this.db.query<{name:string;code:string;version:number;updated_at:Date|string}>(
    `UPDATE md_app_code_modules SET name=$4,version=version+1,updated_by=NULLIF($5,'')::uuid,updated_at=now()
     WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3) RETURNING name,code,version,updated_at`,[tenantId,appApi,name,to,userId]);
   const row=rows[0]??fail('Module '+name+' not found');
   return {name:row.name,code:row.code,version:row.version,updatedAt:new Date(row.updated_at).toISOString()};
  });
 }
 async remove(tenantId:string,appApi:string,name:string):Promise<void>{
  await this.db.query('DELETE FROM md_app_code_modules WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3)',[tenantId,appApi,name]);
 }
}

export function registerAppCodeModuleRoutes(app:Express,deps:{db:SqlPersistence;rbac:RbacEngine}){
 const modules=new AppCodeModuleService(deps.db);
 // The server's code folder (Publish to code) gets modules/<Name>.ts after each change; a module
 // edited there is saved back (same checks as a save from the Code Editor).
 const mirror=(tenantId:string,appApi:string)=>{
  void modules.list(tenantId,appApi).then(list=>mirrorModulesToFolder(deps.db,tenantId,appApi,list))
   .catch(error=>console.error('code folder module write failed',appApi,error));
 };
 setModuleFolderImporter(async(tenantId,appApi,name,code)=>{
  const current=(await modules.list(tenantId,appApi)).find(module=>module.name.toLowerCase()===name.toLowerCase());
  if(current?.code===code)return;
  await modules.save(tenantId,appApi,current?.name??name,{code},'');
 });
 const appOf=(value:unknown)=>{const appApi=String(value??'');if(!api.test(appApi))fail('Invalid app');return appApi;};
 // Reading: anyone who builds pages and can open the app (the Code Editor lists the Subs).
 app.get('/api/metadata/apps/:app/code-modules',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await deps.rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+appApi,'read');
  res.setHeader('Cache-Control','private, no-store');
  res.json({modules:await modules.list(actor.tenant_id,appApi)});
 }));
 const canWrite=async(actor:{tenant_id:string;user_id:string},appApi:string)=>{
  await deps.rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+appApi,'manage');
 };
 app.put('/api/metadata/apps/:app/code-modules/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canWrite(actor,appApi);
  res.setHeader('Cache-Control','private, no-store');
  const body=(req.body??{}) as Record<string,unknown>;
  const name=String(req.params.name??'');
  const to=typeof body.renameTo==='string'?body.renameTo:'';
  res.json({module:to&&to!==name?await modules.rename(actor.tenant_id,appApi,name,to,actor.user_id)
   :await modules.save(actor.tenant_id,appApi,name,body,actor.user_id)});
  mirror(actor.tenant_id,appApi);
 }));
 app.delete('/api/metadata/apps/:app/code-modules/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canWrite(actor,appApi);
  await modules.remove(actor.tenant_id,appApi,String(req.params.name??''));
  res.status(204).end();
  mirror(actor.tenant_id,appApi);
 }));
}
