import type {Express,Request,Response,NextFunction} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';

/**
 * Page runtime errors, kept on the server so nobody has to guess what broke on a till.
 * - Server: a page action that fails (executePageCodeAction ok:false).
 * - Browser: window.onerror, unhandled promise errors, a component that fails to draw,
 *   and the failures that used to be dropped silently (POST /api/page-errors).
 * Same error on the same page and component = one row with a count (no flood).
 * GET /api/page-errors?hours=24 lists them for page managers.
 */
export const PAGE_ERROR_DDL=`
CREATE TABLE IF NOT EXISTS md_page_runtime_errors (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('server','browser')),
 app_api text NOT NULL DEFAULT '',
 page_api text NOT NULL DEFAULT '',
 component text NOT NULL DEFAULT '',
 action_key text NOT NULL DEFAULT '',
 message text NOT NULL,
 detail text NOT NULL DEFAULT '',
 correlation_id text NOT NULL DEFAULT '',
 user_id uuid,
 device_key text NOT NULL DEFAULT '',
 count integer NOT NULL DEFAULT 1,
 first_at timestamptz NOT NULL DEFAULT now(),
 last_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS md_page_runtime_errors_same
 ON md_page_runtime_errors(tenant_id,source,app_api,page_api,component,action_key,md5(message));
CREATE INDEX IF NOT EXISTS md_page_runtime_errors_recent ON md_page_runtime_errors(tenant_id,last_at DESC);`;

export type PageErrorEntry={tenantId:string;source:'server'|'browser';app?:string;page?:string;component?:string;
 action?:string;message:string;detail?:string;correlationId?:string;userId?:string|null;deviceKey?:string};

const clip=(value:unknown,max:number)=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,' ').slice(0,max);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** At most 120 writes a minute per tenant (a broken page in a loop must not fill the table). */
const budget=new Map<string,{minute:number;used:number}>();
function allowed(tenantId:string){
 const minute=Math.floor(Date.now()/60000);
 const held=budget.get(tenantId);
 if(!held||held.minute!==minute){budget.set(tenantId,{minute,used:1});return true;}
 held.used++;
 return held.used<=120;
}

/** Never throws: logging must not break the page or the action. */
export async function logPageError(db:Pick<SqlPersistence,'query'>,entry:PageErrorEntry):Promise<void>{
 const message=clip(entry.message,1000).trim();
 if(!message||!uuid.test(entry.tenantId))return;
 console.error('[page-error]',entry.source,clip(entry.page,120),clip(entry.component,120),clip(entry.action,160),
  message,entry.correlationId?'correlation '+clip(entry.correlationId,80):'');
 if(!allowed(entry.tenantId))return;
 try{
  await db.query(`INSERT INTO md_page_runtime_errors
   (tenant_id,source,app_api,page_api,component,action_key,message,detail,correlation_id,user_id,device_key)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
   ON CONFLICT (tenant_id,source,app_api,page_api,component,action_key,md5(message))
   DO UPDATE SET count=md_page_runtime_errors.count+1,last_at=now(),detail=EXCLUDED.detail,
    correlation_id=EXCLUDED.correlation_id,user_id=EXCLUDED.user_id,device_key=EXCLUDED.device_key`,
   [entry.tenantId,entry.source,clip(entry.app,120),clip(entry.page,120),clip(entry.component,120),clip(entry.action,160),
    message,clip(entry.detail,4000),clip(entry.correlationId,80),entry.userId&&uuid.test(entry.userId)?entry.userId:null,
    clip(entry.deviceKey,80)]);
 }catch(error){console.error('[page-error] not stored',error instanceof Error?error.message:error);}
}

type Actor={tenant_id:string;user_id:string};
export function registerPageErrorRoutes(app:Express,db:SqlPersistence,rbac:Pick<RbacEngine,'require'>){
 const route=(fn:(req:Request,res:Response)=>Promise<void>)=>
  (req:Request,res:Response,next:NextFunction)=>{void fn(req,res).catch(next);};
 const actorOf=(req:Request)=>{
  const actor=(req as Request&{actor?:Actor}).actor;
  if(!actor)throw Object.assign(new Error('Sign in required'),{status:401});
  return actor;
 };
 // The browser reports here (any signed-in user; rate-limited per tenant).
 app.post('/api/page-errors',route(async(req,res)=>{
  const actor=actorOf(req);
  const body=(req.body&&typeof req.body==='object'?req.body:{}) as Record<string,unknown>;
  const items=(Array.isArray(body.errors)?body.errors:[body]).slice(0,20);
  for(const raw of items){
   const item=(raw&&typeof raw==='object'?raw:{}) as Record<string,unknown>;
   await logPageError(db,{tenantId:actor.tenant_id,userId:actor.user_id,source:'browser',app:clip(item.app,120),
    page:clip(item.page,120),component:clip(item.component,120),action:clip(item.action,160),message:clip(item.message,1000),
    detail:clip(item.detail,4000),deviceKey:clip(item.deviceKey,80),
    correlationId:clip(req.headers['x-correlation-id'],80)});
  }
  res.status(204).end();
 }));
 // Setup: page errors of the last hours (newest first).
 app.get('/api/page-errors',route(async(req,res)=>{
  const actor=actorOf(req);
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  const hours=Math.min(24*30,Math.max(1,Number(req.query.hours)||24));
  const {rows}=await db.query(`SELECT source,app_api AS "app",page_api AS "page",component,action_key AS "action",message,
    detail,correlation_id AS "correlationId",device_key AS "deviceKey",count,first_at AS "firstAt",last_at AS "lastAt"
   FROM md_page_runtime_errors WHERE tenant_id=$1 AND last_at>now()-make_interval(hours=>$2::int)
   ORDER BY last_at DESC LIMIT 500`,[actor.tenant_id,hours]);
  res.setHeader('Cache-Control','private, no-store');
  res.json({errors:rows});
 }));
}
