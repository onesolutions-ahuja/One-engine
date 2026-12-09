import {createHash,randomBytes} from 'node:crypto';
import type {Express,NextFunction,Request,RequestHandler,Response} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
type Actor={tenant_id:string;user_id:string};
type Req=Request&{actor?:Actor};
const route=(f:(req:Req,res:Response)=>Promise<unknown>)=>(req:Request,res:Response,next:NextFunction)=>{void f(req,res).catch(next);};
export const ACCESS_KEY_PREFIX='une_pat_';
/** A new key: "une_pat_" and 40 url-safe random characters (240 bits). */
export const newAccessKey=()=>ACCESS_KEY_PREFIX+randomBytes(30).toString('base64url');
/** Only a script key is recognised; a session token never looks like this. */
export const isAccessKey=(token:unknown):token is string=>
 typeof token==='string'&&token.startsWith(ACCESS_KEY_PREFIX)&&
 /^[A-Za-z0-9_-]{40}$/.test(token.slice(ACCESS_KEY_PREFIX.length));
/** Only the hash is stored, so a leaked database gives nobody a working key. */
export const hashAccessKey=(key:string)=>createHash('sha256').update(key).digest('hex');
/** The tenant/user a live key belongs to (and it is marked used). Null when unknown or revoked. */
export async function personalAccessKeyActor(db:SqlPersistence,key:string):Promise<Actor|null>{
 const {rows}=await db.query<Actor>(`UPDATE md_personal_access_tokens p SET last_used_at=now()
  FROM md_users u JOIN md_tenants t ON t.id=u.tenant_id AND t.status='ACTIVE'
  WHERE p.token_hash=$1 AND p.revoked_at IS NULL
   AND u.tenant_id=p.tenant_id AND u.id=p.user_id AND u.enabled
  RETURNING p.tenant_id,p.user_id`,[hashAccessKey(key)]);
 return rows[0]??null;
}
/** A signed-in user's own keys only: the list, a new key (shown once) and revoking one. */
export function registerAccessKeyRoutes(app:Express,db:SqlPersistence,authorize:RequestHandler){
 app.get('/api/me/access-keys',authorize,route(async(req,res)=>{
  const a=req.actor!;
  const {rows}=await db.query(`SELECT id,label,last4,created_at,last_used_at FROM md_personal_access_tokens
   WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL ORDER BY created_at DESC`,[a.tenant_id,a.user_id]);
  res.setHeader('Cache-Control','no-store');
  res.json(rows);
 }));
 app.post('/api/me/access-keys',authorize,route(async(req,res)=>{
  const a=req.actor!;
  const label=typeof req.body?.label==='string'?req.body.label.trim():'';
  if(!label||label.length>100){res.status(400).json({error:'A label of 1 to 100 characters is required'});return;}
  const key=newAccessKey();
  const {rows}=await db.query<{id:string;label:string}>(`INSERT INTO md_personal_access_tokens
   (tenant_id,user_id,label,token_hash,last4) VALUES($1,$2,$3,$4,$5) RETURNING id,label`,
   [a.tenant_id,a.user_id,label,hashAccessKey(key),key.slice(-4)]);
  res.setHeader('Cache-Control','no-store');
  res.status(201).json({id:rows[0].id,label:rows[0].label,key});
 }));
 app.delete('/api/me/access-keys/:id',authorize,route(async(req,res)=>{
  const a=req.actor!;
  if(!/^[0-9a-f-]{36}$/i.test(req.params.id)){res.status(404).json({error:'Access key not found'});return;}
  const {rowCount}=await db.query(`UPDATE md_personal_access_tokens SET revoked_at=now()
   WHERE tenant_id=$1 AND user_id=$2 AND id=$3 AND revoked_at IS NULL`,[a.tenant_id,a.user_id,req.params.id]);
  if(!rowCount){res.status(404).json({error:'Access key not found'});return;}
  res.status(204).end();
 }));
}
