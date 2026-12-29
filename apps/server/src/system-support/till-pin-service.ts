import {randomBytes,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import type {PoolClient} from 'pg';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
const scrypt=promisify(scryptCallback);
const validPin=(pin:unknown):pin is string=>typeof pin==='string'&&/^[0-9]{4,8}$/.test(pin);

/**
 * Staff Member PINs (staff share their email user's login and permissions). Set by saving
 * StaffMember.Pin (the record never keeps it); checked by SIGNIN(StaffMemberId, PIN).
 * Only the scrypt hash is kept; 5 wrong tries lock that staff member for 15 minutes.
 */
export class StaffPinService {
 constructor(private readonly db:Pick<SqlPersistence,'query'|'transaction'>){}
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
