import {randomBytes,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import type {PoolClient} from 'pg';
import {auditContext} from './audit-context.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
const scrypt=promisify(scryptCallback);
const validPin=(pin:unknown):pin is string=>typeof pin==='string'&&/^[0-9]{4,8}$/.test(pin);

/** Why a PIN does not (or does) work: PINSTATUS(id), CHANGEPIN(old, new) and the answer of SIGNIN. */
export type PinStatus={reason:'ok'|'wrong'|'locked'|'nopin'|'inactive'|'noparent'|'norole'|'nostaff'|'badpin'|'';triesLeft?:number;lockedMinutes?:number};
type PinRow={name:string;status:string|null;has_pin:boolean;failures:number|null;locked_seconds:number|null};
/** The words a till shows. Go says the same (pinstatus.go). */
export function pinMessage(status:PinStatus):string{
 const count=(n:number,word:string)=>n+' '+word+(n===1?'':'s');
 const forWord:Record<PinStatus['reason'],string>={ok:'','':'',
  wrong:'Wrong PIN. '+count(status.triesLeft??0,'try').replace('trys','tries')+' left',
  locked:'Locked for '+count(status.lockedMinutes??0,'minute')+'. An admin can set a new PIN to unlock it',
  nopin:'No PIN yet. Ask your admin to set it',nostaff:'Sign in with your PIN first',
  badpin:'The new PIN must have 4 to 8 digits',inactive:'This person is not active',
  noparent:'This person has no user to work under. Ask an admin to choose one',
  norole:'This person has no role. Ask an admin to choose one'};
 return forWord[status.reason];
}
/** PINSTATUS(id, "Reason" | "Message" | "TriesLeft" | "LockedMinutes"). */
export function pinStatusValue(status:PinStatus,what:unknown):string|number{
 switch(String(what??'').trim().toLowerCase()){
  case '':case 'reason':return status.reason;
  case 'message':return pinMessage(status);
  case 'triesleft':return status.triesLeft??0;
  case 'lockedminutes':return status.lockedMinutes??0;
  default:throw Error('PINSTATUS answers "Reason", "Message", "TriesLeft" or "LockedMinutes" (PINSTATUS also "CanSetPin")');
 }
}

type PinAsker={tenant_id:string;user_id:string};
const personId=/^[0-9a-f-]{36}$/i;
/** PINSTATUS for one asker: blank for a guest's screen and for people of other companies. */
export async function askPinStatus(db:Pick<SqlPersistence,'query'|'transaction'>,
 records:{maySetStaffPin(tenantId:string,userId:string,id:string):Promise<boolean>},actor:PinAsker,person:unknown,what?:unknown)
 :Promise<string|number|boolean>{
 const id=String(person??'').trim();
 const known=personId.test(id)&&!await isGuestSession(db,actor.tenant_id,auditContext()?.sessionFamily);
 const service=new StaffPinService(db);
 if(String(what??'').trim().toLowerCase()==='cansetpin')return known&&Boolean(await service.person(actor.tenant_id,id))
  &&records.maySetStaffPin(actor.tenant_id,actor.user_id,id);
 return pinStatusValue(known?await service.status(actor.tenant_id,id):{reason:''},what);
}
/** CHANGEPIN(OldPin, NewPin [, what]): the staff member at work changes their own PIN, nobody else's. */
export async function changeOwnPin(db:Pick<SqlPersistence,'query'|'transaction'>,actor:PinAsker,old:unknown,next:unknown,what?:unknown)
 :Promise<string|number>{
 pinStatusValue({reason:''},what); // a wrong third value is said before anything is changed
 const staff=auditContext()?.staffMember;
 const status=staff?await new StaffPinService(db).change(actor.tenant_id,staff,old,next,actor.user_id):{reason:'nostaff' as const};
 return status.reason==='ok'&&String(what??'').trim().toLowerCase()==='message'?'PIN changed':pinStatusValue(status,what);
}

/** A guest's screen (a QR link): asked of the server's own list, not of what the browser says. */
export async function isGuestSession(db:Pick<SqlPersistence,'query'>,tenantId:string,family:string|null|undefined):Promise<boolean>{
 return Boolean(family)&&Boolean((await db.query(
  'SELECT 1 FROM md_guest_links WHERE tenant_id=$1 AND $2::uuid=ANY(session_families) LIMIT 1',[tenantId,family])).rowCount);
}

/**
 * Staff Member PINs (staff share their email user's login and permissions). Set by saving
 * StaffMember.Pin (the record never keeps it); checked by SIGNIN(StaffMemberId, PIN).
 * Only the scrypt hash is kept; 5 wrong tries lock that staff member for 15 minutes.
 */
export class StaffPinService {
 constructor(private readonly db:Pick<SqlPersistence,'query'|'transaction'>){}
 /** One Staff Member of this company, whoever is signed in: the user they work for and whether
  * they may sign in (md_staff_signin). Null: not one of this company. */
 async person(tenantId:string,staffId:string){
  const {rows}=await this.db.query<{name:string|null;parent:string|null;permission_set:string|null;is_admin:boolean;
   status:'ok'|'inactive'|'no_parent'|'no_role'}>('SELECT * FROM md_staff_signin($1,$2::uuid)',[tenantId,staffId]);
  return rows[0]??null;
 }
 /** A full-rights (Admin) staff member under another person's login: when their own user is
  * protected by a two-step check, a PIN alone does not open it (as for SIGNIN with a user). */
 async needsTwoSteps(tenantId:string,family:string,parent:string):Promise<boolean>{
  return Boolean((await this.db.query(`SELECT 1 FROM md_tenant_mfa_policies m WHERE m.tenant_id=$1 AND m.mode<>'Off'
   AND (EXISTS(SELECT 1 FROM md_user_mfa_secrets x WHERE x.tenant_id=$1 AND x.user_id=$3)
    OR EXISTS(SELECT 1 FROM md_webauthn_credentials w WHERE w.tenant_id=$1 AND w.user_id=$3))
   AND NOT EXISTS(SELECT 1 FROM md_sessions s WHERE s.tenant_id=$1 AND s.family_id=$2 AND s.revoked_at IS NULL
    AND (s.user_id=$3 OR s.mfa_verified))`,[tenantId,family,parent])).rowCount);
 }
 /** The state of a Staff Member's or a user's PIN; reason '' = not a person of this company. */
 async status(tenantId:string,id:string):Promise<PinStatus>{
  const {rows}=await this.db.query<PinRow>(`SELECT s.status,p.pin_hash IS NOT NULL AS has_pin,p.failures,
    EXTRACT(EPOCH FROM p.locked_until-now())::float8 AS locked_seconds
    FROM md_staff_signin($1,$2::uuid) s LEFT JOIN md_staff_pins p ON p.tenant_id=$1 AND p.staff_member_id=$2::uuid
   UNION ALL SELECT 'ok',till_pin_hash IS NOT NULL,till_pin_failures,EXTRACT(EPOCH FROM till_pin_locked_until-now())::float8
    FROM md_users WHERE tenant_id=$1 AND id=$2::uuid AND enabled=true`,[tenantId,id]);
  const row=rows[0];
  if(!row)return {reason:''};
  if(row.status!=='ok')return {reason:row.status!.replace('_','') as PinStatus['reason']};
  if(!row.has_pin)return {reason:'nopin'};
  const seconds=Number(row.locked_seconds??0),failures=Number(row.failures??0);
  if(seconds>0)return {reason:'locked',triesLeft:0,lockedMinutes:Math.ceil(seconds/60)};
  // After a lock one more wrong try locks again: the counter is only cleared by the right PIN.
  return {reason:failures?'wrong':'ok',triesLeft:Math.max(1,5-failures),lockedMinutes:0};
 }
 /** VERIFYPIN(StaffMemberId, PIN) and SIGNIN: any login of the shop, never a guest's screen. */
 async check(tenantId:string,staffId:string,pin:unknown,actorUserId:string)
  :Promise<'ok'|'wrong'|'locked'|'inactive'|'no_parent'|'no_role'|'unknown'>{
  const person=await this.person(tenantId,staffId);
  if(!person)return 'unknown';
  return person.status==='ok'?this.verify(tenantId,staffId,pin,actorUserId):person.status;
 }
 /** The person's own change: the PIN they have, checked and counted like any try, then the new one. */
 async change(tenantId:string,staffId:string,old:unknown,next:unknown,actorUserId:string):Promise<PinStatus>{
  const now=await this.status(tenantId,staffId);
  if(!['ok','wrong'].includes(now.reason))return now;
  if(!validPin(next))return {...now,reason:'badpin'};
  return this.db.transaction(async client=>{
   if(await this.verify(tenantId,staffId,old,actorUserId)!=='ok')return this.status(tenantId,staffId);
   await this.set(tenantId,staffId,next,client);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,'StaffPinChanged',$3::jsonb)`,
    [tenantId,actorUserId,JSON.stringify({staffMemberId:staffId})]);
   return {reason:'ok',triesLeft:5,lockedMinutes:0};
  });
 }
 /** Reset: the old PIN no longer works; the person makes a new one at their next sign-in. */
 async clear(tenantId:string,staffId:string,client:Pick<PoolClient,'query'>|Pick<SqlPersistence,'query'>=this.db){
  await (client as Pick<PoolClient,'query'>).query('DELETE FROM md_staff_pins WHERE tenant_id=$1 AND staff_member_id=$2',[tenantId,staffId]);
 }
 async set(tenantId:string,staffId:string,pin:unknown,client:Pick<PoolClient,'query'>|Pick<SqlPersistence,'query'>=this.db){
  if(!validPin(pin))throw Error('PIN must contain 4 to 8 digits');
  const salt=randomBytes(16).toString('hex');
  const digest=await scrypt(pin,salt,64) as Buffer;
  await (client as Pick<PoolClient,'query'>).query(`INSERT INTO md_staff_pins(tenant_id,staff_member_id,pin_hash,failures,locked_until)
   VALUES($1,$2,$3,0,NULL) ON CONFLICT(tenant_id,staff_member_id) DO UPDATE SET pin_hash=EXCLUDED.pin_hash,failures=0,locked_until=NULL`,
   [tenantId,staffId,`scrypt:${salt}:${digest.toString('hex')}`]);
 }
 /** 'ok' | 'wrong' | 'locked' */
 async verify(tenantId:string,staffId:string,pin:unknown,actorUserId:string):Promise<'ok'|'wrong'|'locked'>{
  return this.db.transaction(async client=>{
   const {rows}=await client.query<{pin_hash:string;failures:number;locked_until:Date|null}>(
    'SELECT pin_hash,failures,locked_until FROM md_staff_pins WHERE tenant_id=$1 AND staff_member_id=$2 FOR UPDATE',[tenantId,staffId]);
   const row=rows[0];
   if(!row)return 'wrong';
   if(row.locked_until&&new Date(row.locked_until).getTime()>Date.now())return 'locked';
   const match=/^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(row.pin_hash);
   let verified=false;
   if(match&&validPin(pin))verified=timingSafeEqual(await scrypt(pin,match[1],64) as Buffer,Buffer.from(match[2],'hex'));
   const failed=verified?0:(row.failures??0)+1;
   await client.query(`UPDATE md_staff_pins SET failures=$3,locked_until=CASE WHEN $3>=5 THEN now()+interval '15 minutes' ELSE NULL END
    WHERE tenant_id=$1 AND staff_member_id=$2`,[tenantId,staffId,failed]);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,$3,$4::jsonb)`,
    [tenantId,actorUserId,verified?'StaffPinVerified':'StaffPinRejected',JSON.stringify({staffMemberId:staffId})]);
   return verified?'ok':failed>=5?'locked':'wrong';
  });
 }
}

/** Generic authenticated-user till PIN capability. No plaintext PIN is returned or stored. */
export class TillPinService {
 constructor(private readonly db:SqlPersistence){}
 async set(tenantId:string,userId:string,pin:unknown){
  if(!validPin(pin))throw Error('PIN must contain 4 to 8 digits');
  const salt=randomBytes(16).toString('hex');
  const digest=await scrypt(pin,salt,64) as Buffer;
  await this.db.query(`UPDATE md_users SET till_pin_hash=$3,till_pin_failures=0,till_pin_locked_until=NULL
    WHERE tenant_id=$1 AND id=$2 AND enabled=true`,[tenantId,userId,`scrypt:${salt}:${digest.toString('hex')}`]);
 }
 /** True when the user has set a till PIN (the PIN itself is never read back). */
 async has(tenantId:string,userId:string):Promise<boolean>{
  const {rows}=await this.db.query<{has:boolean}>(
   'SELECT till_pin_hash IS NOT NULL AS has FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',[tenantId,userId]);
  return rows[0]?.has===true;
 }
 /** Verifies a user's PIN against its scrypt hash; the hash is never decrypted or returned.
  * actorUserId is who asked (e.g. a cashier requesting a manager override). */
 async verify(tenantId:string,userId:string,pin:unknown,actorUserId:string=userId):Promise<boolean>{
  // All checks and counters are serialized per user; lockout survives reloads.
  return this.db.transaction(async client=>{
   const {rows}=await client.query<{till_pin_hash:string|null;till_pin_failures:number;till_pin_locked_until:Date|null}>(
    'SELECT till_pin_hash,till_pin_failures,till_pin_locked_until FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true FOR UPDATE',
    [tenantId,userId]);
   const user=rows[0];
   if(!user||user.till_pin_locked_until&&new Date(user.till_pin_locked_until).getTime()>Date.now())return false;
   let verified=false;
   const match=/^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(user.till_pin_hash??'');
   if(match&&validPin(pin)){
    const hash=await scrypt(pin,match[1],64) as Buffer;
    verified=timingSafeEqual(hash,Buffer.from(match[2],'hex'));
   }
   const failed=verified?0:(user.till_pin_failures??0)+1;
   await client.query(`UPDATE md_users SET till_pin_failures=$3,
    till_pin_locked_until=CASE WHEN $3>=5 THEN now()+interval '15 minutes' ELSE NULL END
    WHERE tenant_id=$1 AND id=$2`,[tenantId,userId,failed]);
   await client.query(`INSERT INTO md_security_events(tenant_id,actor_user_id,subject_user_id,action) VALUES($1,$2,$3,$4)`,
    [tenantId,actorUserId,userId,verified?'TillPinVerified':'TillPinRejected']);
   return verified;
  });
 }
}
