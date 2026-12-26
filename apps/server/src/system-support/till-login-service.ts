import type {SqlExecutor,SqlPersistence} from '../system-files/sql-persistence.js';
import {loadNativeFields,readNativeValueRows} from '../system-files/native-object-query.js';
import {auditContext} from './audit-context.js';
import {recordSavedHooks} from './record-write-listeners.js';

/**
 * One live login per till.
 *
 * A till (Named Device of type POS Terminal) is held by ONE login, kept here on the server. The
 * device key only says which till a browser asks for; it can be copied, so it never proves
 * anything. The login (session family) does.
 *
 *  - Picking a till, or taking one over, saves its DeviceId: that login now holds the till. The
 *    device that had it before only loses the till (its key no longer matches the Named Device):
 *    nobody is signed out, not of the platform and not of any app.
 *  - A login that only brings the till's device key gets the till when nobody holds it, and
 *    nothing when another login is using it: it must pick the till again. A login that is only
 *    left behind (the window was closed days ago, never signed out) does not hold it: an open
 *    page says so every minute (tillStillOpen, from device presence), also when nobody touches
 *    it, so a login neither seen nor open for HOLDER_SEEN_MINUTES is gone.
 *  - Logins of one browser (the platform sign-in and the apps opened from it) are one group.
 *  - Any app and any type of Named Device (till, kiosk, display): the app sign-in that set the
 *    device up is remembered, so signing out of that app frees that Named Device only.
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
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,family_id));
CREATE TABLE IF NOT EXISTS md_device_app_logins(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 device_id uuid NOT NULL,
 app_api text NOT NULL,
 family_id uuid NOT NULL,
 linked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,device_id));
CREATE INDEX IF NOT EXISTS md_device_app_logins_family ON md_device_app_logins(tenant_id,family_id);
ALTER TABLE md_session_groups DROP COLUMN IF EXISTS pin_verified;
ALTER TABLE md_till_logins ADD COLUMN IF NOT EXISTS seen_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS md_session_groups_group ON md_session_groups(tenant_id,login_group);
-- The short-lived till limit is gone: whoever may create Named Devices adds as many tills as they want.
DROP TABLE IF EXISTS md_tenant_till_limits;
`;

const TILL_OBJECT='NamedDevice',TILL_TYPE='POS Terminal';

/** The sign-ins of one browser share a group: its first session family. */
export async function loginGroup(db:SqlExecutor,tenantId:string,family:string):Promise<string>{
 const {rows}=await db.query<{login_group:string}>(
  'SELECT login_group FROM md_session_groups WHERE tenant_id=$1 AND family_id=$2',[tenantId,family]);
 return rows[0]?.login_group??family;
}
/** A new session of the same browser (an app opened from the platform sign-in, a staff switch). */
export async function joinLoginGroup(db:SqlExecutor,tenantId:string,family:string,from:string):Promise<void>{
 await db.query(`INSERT INTO md_session_groups(tenant_id,family_id,login_group) VALUES($1,$2,$3)
  ON CONFLICT(tenant_id,family_id) DO UPDATE SET login_group=EXCLUDED.login_group`,
  [tenantId,family,await loginGroup(db,tenantId,from)]);
}
const FAMILIES=`(SELECT $2::uuid AS family_id UNION SELECT family_id FROM md_session_groups WHERE tenant_id=$1 AND login_group=$2::uuid)`;
/** Same as in the Go server (devicetill.go tillFree). */
export const HOLDER_SEEN_MINUTES=5;
const recent=(at:string)=>`(${at}>now()-interval '${HOLDER_SEEN_MINUTES} minutes'
  OR EXISTS(SELECT 1 FROM md_till_logins l WHERE l.tenant_id=$1 AND l.login_group=$2::uuid AND l.seen_at>now()-interval '${HOLDER_SEEN_MINUTES} minutes'))`;
async function groupIsLive(db:SqlExecutor,tenantId:string,group:string):Promise<boolean>{
 const {rows}=await db.query(`SELECT 1 FROM ${FAMILIES} f WHERE EXISTS(SELECT 1 FROM md_refresh_sessions r
   WHERE r.tenant_id=$1 AND r.family_id=f.family_id AND r.revoked_at IS NULL AND r.expires_at>now() AND r.absolute_expires_at>now()
    AND ${recent('r.last_seen_at')})
  OR EXISTS(SELECT 1 FROM md_sessions s WHERE s.tenant_id=$1 AND s.family_id=f.family_id AND s.revoked_at IS NULL AND s.expires_at>now()
    AND ${recent('s.last_seen_at')})
  LIMIT 1`,[tenantId,group]);
 return rows.length>0;
}
/** The app this login is a sign-in of; '' for the platform sign-in (or a key with no sign-in). */
async function appOfLogin(db:SqlExecutor,tenantId:string,family:string):Promise<string>{
 if(!family)return '';
 const {rows}=await db.query<{app_api:string|null}>(
  'SELECT app_api FROM md_refresh_sessions WHERE tenant_id=$1 AND family_id=$2 AND app_api IS NOT NULL LIMIT 1',[tenantId,family]);
 return rows[0]?.app_api??'';
}
/** Remember which app sign-in uses this Named Device (or that none does). */
async function linkDevice(db:SqlExecutor,tenantId:string,deviceId:string,family:string):Promise<void>{
 const app=await appOfLogin(db,tenantId,family);
 if(!app){await db.query('DELETE FROM md_device_app_logins WHERE tenant_id=$1 AND device_id=$2',[tenantId,deviceId]);return;}
 await db.query(`INSERT INTO md_device_app_logins(tenant_id,device_id,app_api,family_id) VALUES($1,$2,$3,$4)
  ON CONFLICT(tenant_id,device_id) DO UPDATE SET app_api=EXCLUDED.app_api,family_id=EXCLUDED.family_id,linked_at=now()`,
  [tenantId,deviceId,app,family]);
}
/** The Named Devices an app sign-in uses. */
export async function devicesOfAppLogin(db:SqlExecutor,tenantId:string,family:string):Promise<string[]>{
 const {rows}=await db.query<{device_id:string}>(
  'SELECT device_id FROM md_device_app_logins WHERE tenant_id=$1 AND family_id=$2',[tenantId,family]);
 return rows.map(row=>row.device_id);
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
  ON CONFLICT(tenant_id,till_id) DO UPDATE SET login_group=EXCLUDED.login_group,claimed_at=now(),seen_at=now()`,[tenantId,tillId,group]);
}
/** The app is open on this login's device (device presence, every minute): its till stays its own. */
export async function tillStillOpen(tenantId:string):Promise<void>{
 const family=auditContext()?.sessionFamily;
 if(!family||!store)return;
 await store.query('UPDATE md_till_logins SET seen_at=now() WHERE tenant_id=$1 AND login_group=$2',
  [tenantId,await loginGroup(store,tenantId,family)]);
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
  // The app signed in again on its device: the device is that new sign-in's now.
  await linkDevice(client,tenantId,tillId,family);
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

/** A Named Device was saved with a device ID: that login now uses the device, and holds the till.
 * The login before it stays signed in: it only no longer has the device. */
async function tillSaved(client:SqlExecutor,tenantId:string,id:string,values:Readonly<Record<string,unknown>>):Promise<void>{
 const family=auditContext()?.sessionFamily;
 if(!('DeviceId' in values)||family===undefined)return;
 const used=Boolean(String(values.DeviceId??'').trim());
 const saved=await tillIsActive(client,tenantId,id);
 await lockTill(client,tenantId,id);
 await linkDevice(client,tenantId,id,used?family:'');
 const group=family?await loginGroup(client,tenantId,family):null;
 if(saved&&group&&used)await hold(client,tenantId,id,group);
 else await client.query('DELETE FROM md_till_logins WHERE tenant_id=$1 AND till_id=$2',[tenantId,id]);
}

export function installTillLogins(db:SqlPersistence):void{
 store=db;
 recordSavedHooks.set(TILL_OBJECT,(client,tenantId,id,values)=>tillSaved(client as unknown as SqlExecutor,tenantId,id,values));
}
