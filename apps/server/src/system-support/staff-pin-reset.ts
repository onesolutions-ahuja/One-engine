import {createHash,randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import type {Express} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {NamedCredentialService} from './named-credential-service.js';
import {sendActionCommunication} from './action-formula-communication-service.js';
import {StaffPinService} from './till-pin-service.js';
import {authenticated,wrap} from '../api/ApiAuthenticationGuard.js';

/**
 * Forgot PIN (OneTill): a Staff Member gets a one-time code sent to the email or phone of the
 * user account they belong to (their "parent" user), through one of the shop's Named Credentials.
 * The right code lets them choose a new PIN. Only a hash of the code is kept; it lasts 10 minutes,
 * allows 5 tries, and at most 4 codes are sent per staff member per hour.
 */
// Table md_staff_pin_resets: system-migrations.ts and schema.sql.

type Channel='EMAIL'|'SMS';
type Records={get(tenantId:string,userId:string,object:string,id:string):Promise<unknown>};
type Deps={db:SqlPersistence;rbac:RbacEngine;records:Records;namedCredentials:NamedCredentialService};

const idPattern=/^[0-9a-f-]{36}$/i;
const hashCode=(salt:string,code:string)=>createHash('sha256').update(salt+':'+code).digest('hex');
const mask=(to:string)=>to.includes('@')
  ?to.replace(/^(.)[^@]*(@.).*?(\.[^.]+)$/,(_all,a:string,b:string,c:string)=>a+'***'+b+'***'+c)
  :'***'+to.slice(-3);

export class StaffPinResetService {
 constructor(private readonly deps:Deps){}

 /** The staff member, when it belongs to this signed-in user (the same rule as staff sign-in). */
 private async staffOf(tenantId:string,userId:string,staffId:unknown):Promise<Record<string,unknown>>{
  if(typeof staffId!=='string'||!idPattern.test(staffId))throw Error('Pick your name first');
  let staff:Record<string,unknown>|null=null;
  try{staff=await this.deps.records.get(tenantId,userId,'StaffMember',staffId) as Record<string,unknown>;}catch{staff=null;}
  const owner=staff?String((staff.User as {id?:unknown}|undefined)?.id??staff.User??''):'';
  if(!staff||staff.Active===false||owner!==userId)throw Error('This person cannot reset a PIN on this till');
  return staff;
 }

 /** Where the code goes: the parent user's email, or their verified recovery phone. */
 private async destination(tenantId:string,userId:string,channel:Channel):Promise<string>{
  const {rows}=await this.deps.db.query<{email:string;phone_e164:string|null}>(`SELECT u.email,p.phone_e164 FROM md_users u
   LEFT JOIN md_user_recovery_phones p ON p.tenant_id=u.tenant_id AND p.user_id=u.id
   WHERE u.tenant_id=$1 AND u.id=$2 AND u.enabled=true`,[tenantId,userId]);
  const to=channel==='EMAIL'?rows[0]?.email:rows[0]?.phone_e164;
  if(!to)throw Error(channel==='EMAIL'?'No email on the account':'No phone number on the account. Use email instead');
  return to;
 }

 /** The first switched-on Named Credential set up to send this channel. */
 private async credential(tenantId:string,userId:string,channel:Channel):Promise<string>{
  const prefix='public_'+channel.toLowerCase();
  const found=(await this.deps.namedCredentials.list(tenantId,userId)).find(item=>item.enabled
   &&typeof item.configuration?.[prefix+'Path']==='string'&&typeof item.configuration?.[prefix+'Body']==='string');
  if(!found)throw Error(channel==='EMAIL'
   ?'No email connection is set up. Add one in Setup > Named Credentials'
   :'No SMS connection is set up. Add one in Setup > Named Credentials');
  return found.name;
 }

 async request(tenantId:string,userId:string,staffId:unknown,channelIn:unknown):Promise<{sentTo:string}>{
  const channel:Channel=channelIn==='SMS'?'SMS':'EMAIL';
  const staff=await this.staffOf(tenantId,userId,staffId);
  const to=await this.destination(tenantId,userId,channel);
  const credential=await this.credential(tenantId,userId,channel);
  const code=randomInt(0,1_000_000).toString().padStart(6,'0');
  const salt=randomBytes(16).toString('hex');
  const allowed=await this.deps.db.transaction(async client=>{
   const {rows}=await client.query<{sent_in_hour:number;hour_start:Date}>(
    'SELECT sent_in_hour,hour_start FROM md_staff_pin_resets WHERE tenant_id=$1 AND staff_member_id=$2 FOR UPDATE',[tenantId,staffId]);
   const old=rows[0];
   const sameHour=!!old&&Date.now()-new Date(old.hour_start).getTime()<3_600_000;
   if(sameHour&&old.sent_in_hour>=4)return false;
   await client.query(`INSERT INTO md_staff_pin_resets(tenant_id,staff_member_id,code_salt,code_hash,expires_at,tries,sent_in_hour,hour_start)
    VALUES($1,$2,$3,$4,now()+interval '10 minutes',0,$5,CASE WHEN $6 THEN $7::timestamptz ELSE now() END)
    ON CONFLICT(tenant_id,staff_member_id) DO UPDATE SET code_salt=EXCLUDED.code_salt,code_hash=EXCLUDED.code_hash,
     expires_at=EXCLUDED.expires_at,tries=0,sent_in_hour=EXCLUDED.sent_in_hour,hour_start=EXCLUDED.hour_start`,
    [tenantId,staffId,salt,hashCode(salt,code),sameHour?old.sent_in_hour+1:1,sameHour,sameHour?old.hour_start:null]);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,'StaffPinResetCodeSent',$3::jsonb)`,
    [tenantId,userId,JSON.stringify({staffMemberId:staffId,channel})]);
   return true;
  });
  if(!allowed)throw Error('Too many codes sent. Try again in an hour');
  const message=`Your code to reset the till PIN for ${String(staff.Name??'staff')} is ${code}. It lasts 10 minutes.`;
  const values=channel==='EMAIL'?[to,'Till PIN reset code',message]:[to,message];
  await sendActionCommunication(this.deps.db,this.deps.rbac,this.deps.namedCredentials,tenantId,userId,channel,credential,values,
   'staff-pin-'+salt.slice(0,24));
  return {sentTo:mask(to)};
 }

 /** The code is right: the new PIN is saved (the PIN lockout is cleared too). */
 async reset(tenantId:string,userId:string,staffId:unknown,code:unknown,pin:unknown):Promise<void>{
  await this.staffOf(tenantId,userId,staffId);
  if(typeof pin!=='string'||!/^\d{4,8}$/.test(pin))throw Error('PIN must contain 4 to 8 digits');
  const ok=await this.deps.db.transaction(async client=>{
   const {rows}=await client.query<{code_salt:string;code_hash:string;expires_at:Date;tries:number}>(
    'SELECT code_salt,code_hash,expires_at,tries FROM md_staff_pin_resets WHERE tenant_id=$1 AND staff_member_id=$2 FOR UPDATE',[tenantId,staffId]);
   const row=rows[0];
   if(!row||row.tries>=5||new Date(row.expires_at).getTime()<Date.now())return 'expired';
   const right=typeof code==='string'&&/^\d{6}$/.test(code)
    &&timingSafeEqual(Buffer.from(hashCode(row.code_salt,code),'hex'),Buffer.from(row.code_hash,'hex'));
   if(!right){
    await client.query('UPDATE md_staff_pin_resets SET tries=tries+1 WHERE tenant_id=$1 AND staff_member_id=$2',[tenantId,staffId]);
    return 'wrong';
   }
   // Used once: the code can't be typed again.
   await client.query(`UPDATE md_staff_pin_resets SET expires_at=now(),tries=5 WHERE tenant_id=$1 AND staff_member_id=$2`,[tenantId,staffId]);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,'StaffPinResetByCode',$3::jsonb)`,
    [tenantId,userId,JSON.stringify({staffMemberId:staffId})]);
   return 'ok';
  });
  if(ok==='expired')throw Error('The code has expired. Send a new one');
  if(ok==='wrong')throw Error('Wrong code');
  await new StaffPinService(this.deps.db).set(tenantId,staffId as string,pin);
 }
}

/** POST /api/me/staff-pin/forgot {staffId, channel: EMAIL|SMS} and /api/me/staff-pin/reset {staffId, code, pin}. */
export function registerStaffPinResetRoutes(app:Express,deps:Deps){
 const service=new StaffPinResetService(deps);
 app.post('/api/me/staff-pin/forgot',wrap(async(req,res)=>{
  const actor=authenticated(req);
  res.setHeader('Cache-Control','no-store');
  if(req.get('x-une-guest')==='1'){res.status(403).json({error:'Guest screens cannot reset PINs'});return;}
  res.json(await service.request(actor.tenant_id,actor.user_id,req.body?.staffId,req.body?.channel));
 }));
 app.post('/api/me/staff-pin/reset',wrap(async(req,res)=>{
  const actor=authenticated(req);
  res.setHeader('Cache-Control','no-store');
  if(req.get('x-une-guest')==='1'){res.status(403).json({error:'Guest screens cannot reset PINs'});return;}
  await service.reset(actor.tenant_id,actor.user_id,req.body?.staffId,req.body?.code,req.body?.pin);
  res.status(204).end();
 }));
}
