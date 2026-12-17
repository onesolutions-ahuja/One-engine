import type {SqlExecutor,SqlPersistence} from '../system-files/sql-persistence.js';
import {loadNativeFields,readNativeValueRows} from '../system-files/native-object-query.js';
import {auditContext} from './audit-context.js';
import {recordSavedHooks} from './record-write-listeners.js';
import {UserActionError} from './screen-pairing-service.js';

/**
 * One live login per till.
 *
 * A till (Named Device of type POS Terminal) is held by ONE login, kept here on the server. The
 * device key only says which till a browser asks for; it can be copied, so it never proves
 * anything. The login (session family) does.
 *
 *  - Picking a till, or taking one over, saves its DeviceId: that login now holds the till, and
 *    the login that held it before is signed out at once (browser or app, all its tokens).
 *  - A login that only brings the till's device key gets the till when nobody holds it, and
 *    nothing when another live login does: it must pick the till again.
 *  - Logins of one browser (the platform sign-in and the apps opened from it) are one group.
 *
 * Also the tills a tenant paid for: the platform owner sets the number, every save checks it.
 */
export const TILL_LOGIN_DDL=`
CREATE TABLE IF NOT EXISTS md_till_logins(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 till_id uuid NOT NULL,
 login_group uuid NOT NULL,
 claimed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,till_id),
 UNIQUE(tenant_id,login_group));
CREATE TABLE IF NOT EXISTS md_session_groups(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 family_id uuid NOT NULL,
 login_group uuid NOT NULL,
 pin_verified boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,family_id));
CREATE INDEX IF NOT EXISTS md_session_groups_group ON md_session_groups(tenant_id,login_group);
CREATE TABLE IF NOT EXISTS md_tenant_till_limits(
 tenant_id uuid PRIMARY KEY REFERENCES md_tenants(id),
 max_tills integer NOT NULL CHECK(max_tills BETWEEN 0 AND 10000),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now());
`;

const TILL_OBJECT='NamedDevice',TILL_TYPE='POS Terminal';

/** The sign-ins of one browser share a group: its first session family. */
export async function loginGroup(db:SqlExecutor,tenantId:string,family:string):Promise<string>{
 const {rows}=await db.query<{login_group:string}>(
  'SELECT login_group FROM md_session_groups WHERE tenant_id=$1 AND family_id=$2',[tenantId,family]);
 return rows[0]?.login_group??family;
}
/** A new session of the same browser (an app opened from the platform sign-in, a staff switch). */
export async function joinLoginGroup(db:SqlExecutor,tenantId:string,family:string,from:string,pinVerified=false):Promise<void>{
 await db.query(`INSERT INTO md_session_groups(tenant_id,family_id,login_group,pin_verified) VALUES($1,$2,$3,$4)
  ON CONFLICT(tenant_id,family_id) DO UPDATE SET login_group=EXCLUDED.login_group,
   pin_verified=md_session_groups.pin_verified OR EXCLUDED.pin_verified`,
  [tenantId,family,await loginGroup(db,tenantId,from),pinVerified]);
}
const FAMILIES=`(SELECT $2::uuid AS family_id UNION SELECT family_id FROM md_session_groups WHERE tenant_id=$1 AND login_group=$2::uuid)`;
async function groupIsLive(db:SqlExecutor,tenantId:string,group:string):Promise<boolean>{
 const {rows}=await db.query(`SELECT 1 FROM ${FAMILIES} f WHERE EXISTS(SELECT 1 FROM md_refresh_sessions r
   WHERE r.tenant_id=$1 AND r.family_id=f.family_id AND r.revoked_at IS NULL AND r.expires_at>now() AND r.absolute_expires_at>now())
  OR EXISTS(SELECT 1 FROM md_sessions s WHERE s.tenant_id=$1 AND s.family_id=f.family_id AND s.revoked_at IS NULL AND s.expires_at>now())
  LIMIT 1`,[tenantId,group]);
 return rows.length>0;
}
/** Sign out every session of a browser: its next request, whatever it is, is refused. */
async function signOutGroup(db:SqlExecutor,tenantId:string,group:string):Promise<void>{
 for(const table of ['md_sessions','md_refresh_sessions'])
  await db.query(`UPDATE ${table} SET revoked_at=now() WHERE tenant_id=$1 AND revoked_at IS NULL
   AND family_id IN (SELECT family_id FROM ${FAMILIES} f)`,[tenantId,group]);
}
/** One till changes hands at a time. */
const lockTill=(db:SqlExecutor,tenantId:string,tillId:string)=>
 db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[tenantId+':till-login:'+tillId]);
async function holderOf(db:SqlExecutor,tenantId:string,tillId:string):Promise<string|null>{
 const {rows}=await db.query<{login_group:string}>(
  'SELECT login_group FROM md_till_logins WHERE tenant_id=$1 AND till_id=$2',[tenantId,tillId]);
 return rows[0]?.login_group??null;
}
async function hold(db:SqlExecutor,tenantId:string,tillId:string,group:string):Promise<void>{
 // A login is one till.
 await db.query('DELETE FROM md_till_logins WHERE tenant_id=$1 AND login_group=$2 AND till_id<>$3',[tenantId,group,tillId]);
 await db.query(`INSERT INTO md_till_logins(tenant_id,till_id,login_group) VALUES($1,$2,$3)
  ON CONFLICT(tenant_id,till_id) DO UPDATE SET login_group=EXCLUDED.login_group,claimed_at=now()`,[tenantId,tillId,group]);
}

/** The till this login holds (its record Id), or null. */
export async function heldTill(db:SqlExecutor,tenantId:string,family:string):Promise<string|null>{
 const {rows}=await db.query<{till_id:string}>('SELECT till_id FROM md_till_logins WHERE tenant_id=$1 AND login_group=$2',
  [tenantId,await loginGroup(db,tenantId,family)]);
 return rows[0]?.till_id??null;
}

let store:SqlPersistence|null=null;
/**
 * May this request act as the till its device key names? Yes when its login holds the till, or
 * nobody alive does (it then holds it). Server work with no sign-in (a job, a webhook) is not asked.
 */
export async function mayUseTill(tenantId:string,tillId:string):Promise<boolean>{
 const family=auditContext()?.sessionFamily;
 if(family===undefined||!store)return true;
 if(!family)return false;
 const group=await loginGroup(store,tenantId,family);
 const holder=await holderOf(store,tenantId,tillId);
 if(holder===group)return true;
 if(holder&&await groupIsLive(store,tenantId,holder))return false;
 return store.transaction(async client=>{
  await lockTill(client,tenantId,tillId);
  const now=await holderOf(client,tenantId,tillId);
  if(now!==group&&now&&await groupIsLive(client,tenantId,now))return false;
  await hold(client,tenantId,tillId,group);
  return true;
 });
}

type Till={id:string;type:string;active:boolean};
async function activeTills(db:SqlExecutor,tenantId:string,ids?:string[]):Promise<Till[]>{
 const meta=await loadNativeFields(db,tenantId,TILL_OBJECT);
 const {rows}=await db.query<{id:string;type:string|null;active:string|null}>(`
  SELECT r.id::text AS id,max(v.value_text) FILTER(WHERE v.field_api='DeviceType') AS type,
   max(v.value_text) FILTER(WHERE v.field_api='Active') AS active
  FROM md_records r ${readNativeValueRows(meta,'r')}
  WHERE r.tenant_id=$1 AND r.object_api='${TILL_OBJECT}' AND r.is_deleted=false AND ($2::uuid[] IS NULL OR r.id=ANY($2::uuid[]))
  GROUP BY r.id`,[tenantId,ids??null]);
 return rows.map(row=>({id:row.id,type:row.type??'',active:row.active==='true'||row.active==='t'}))
  .filter(till=>till.type===TILL_TYPE&&till.active);
}
/** The till exists, is a POS Terminal and is switched on. */
export const tillIsActive=async(db:SqlExecutor,tenantId:string,tillId:string):Promise<boolean>=>
 (await activeTills(db,tenantId,[tillId])).length>0;

/** A Named Device was saved: the paid number of tills, then who holds this till. */
async function tillSaved(client:SqlExecutor,tenantId:string,id:string,values:Readonly<Record<string,unknown>>):Promise<void>{
 const limits=(await client.query<{max_tills:number}>(
  'SELECT max_tills FROM md_tenant_till_limits WHERE tenant_id=$1 FOR UPDATE',[tenantId])).rows[0];
 // Only a save that can add a till is counted: a tenant already over its number can still edit its tills.
 const adds='DeviceType' in values||'Active' in values;
 const family=auditContext()?.sessionFamily;
 if(!(limits&&adds)&&!('DeviceId' in values))return;
 const tills=await activeTills(client,tenantId);
 const saved=tills.find(till=>till.id===id);
 if(limits&&adds&&saved&&tills.length>Number(limits.max_tills))
  throw new UserActionError('Your plan has '+limits.max_tills+' till'+(Number(limits.max_tills)===1?'':'s')+'. Contact us to add another one.');
 if(!('DeviceId' in values)||family===undefined)return;
 await lockTill(client,tenantId,id);
 const holder=await holderOf(client,tenantId,id);
 const group=family?await loginGroup(client,tenantId,family):null;
 if(holder&&holder!==group)await signOutGroup(client,tenantId,holder);
 if(saved&&group&&String(values.DeviceId??'').trim())await hold(client,tenantId,id,group);
 else await client.query('DELETE FROM md_till_logins WHERE tenant_id=$1 AND till_id=$2',[tenantId,id]);
}

export function installTillLogins(db:SqlPersistence):void{
 store=db;
 recordSavedHooks.set(TILL_OBJECT,(client,tenantId,id,values)=>tillSaved(client as unknown as SqlExecutor,tenantId,id,values));
}

/** Platform owner: how many tills a tenant paid for (null = no limit). */
export async function readTillLimit(db:SqlExecutor,tenantId:string):Promise<{maxTills:number|null;activeTills:number}>{
 const {rows}=await db.query<{max_tills:number}>('SELECT max_tills FROM md_tenant_till_limits WHERE tenant_id=$1',[tenantId]);
 const used=await activeTills(db,tenantId).catch(()=>[] as Till[]);
 return {maxTills:rows[0]?Number(rows[0].max_tills):null,activeTills:used.length};
}
export async function saveTillLimit(db:SqlExecutor,tenantId:string,userId:string,value:unknown):Promise<void>{
 if(value===null){await db.query('DELETE FROM md_tenant_till_limits WHERE tenant_id=$1',[tenantId]);return;}
 if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>10000)
  throw new UserActionError('Tills must be a whole number from 0 to 10000, or blank for no limit');
 await db.query(`INSERT INTO md_tenant_till_limits(tenant_id,max_tills,updated_by) VALUES($1,$2,$3)
  ON CONFLICT(tenant_id) DO UPDATE SET max_tills=EXCLUDED.max_tills,updated_by=EXCLUDED.updated_by,updated_at=now()`,[tenantId,value,userId]);
}
