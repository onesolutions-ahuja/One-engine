/**
 * Page values kept on the SERVER, per sign-in (session family) and page.
 *
 * The till used to send every page value with each tap (a hidden MgrApproved field, a STATE key,
 * a label an action filled), and the server trusted it: one change in the browser's devtools and
 * an IF that asks for a manager PIN took the other branch. Now a value that page CODE writes is
 * kept here when the action that wrote it runs on the server, and the server reads its own copy:
 * the browser's copy of it is only for showing it.
 *
 *  - `v:<component>`  a component's Value (@ThisPage.MgrApproved.Value = …, PAGEVALUE(…)).
 *  - `s:<key>`        a page state key (STATE(sk, …)).
 *
 * scope: the page session that wrote it (one open page), or '*' for PAGEVALUE from another page
 * (that page does not know which session of this page will read it). A read takes the newer one.
 * Rows go when the sign-in ends (signOutRefresh) or after a day without a write.
 */
import type {SqlPersistence} from '../system-files/sql-persistence.js';

export const PAGE_SESSION_VALUES_DDL=`CREATE TABLE IF NOT EXISTS md_page_session_values(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id), family_id uuid NOT NULL, page text NOT NULL, scope text NOT NULL,
 page_values jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(page_values)='object'),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,family_id,page,scope));
CREATE INDEX IF NOT EXISTS md_page_session_values_updated ON md_page_session_values(updated_at);`;

export type HeldEntry={v:unknown;at:number};
export type HeldValues=Map<string,HeldEntry>;
export type HeldWrite={page:string;scope:string;values:Record<string,HeldEntry>};
type Db=Pick<SqlPersistence,'query'>;

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pageName=/^[A-Za-z][A-Za-z0-9_]{0,199}$/;
/** Page session ids are made by the device: short, plain text only. */
const scopeName=(session:string)=>/^[A-Za-z0-9_\-:.]{1,80}$/.test(session)?session:'*';
const MAX_VALUES=400;

/** A value the store keeps: text, a number, TRUE/FALSE or blank (anything else is blank). */
const plain=(value:unknown)=>value===null||value===undefined?'':
 ['string','number','boolean'].includes(typeof value)?(typeof value==='string'?value.slice(0,4000):value):'';

export const heldName={value:(component:string)=>'v:'+component.toLowerCase(),state:(key:string)=>'s:'+key};

export function canHold(tenantId:string,family:string|undefined,page:string):family is string{
 return uuid.test(tenantId)&&typeof family==='string'&&uuid.test(family)&&pageName.test(page);
}

/** This page's kept values for this sign-in: its own session's and those other pages sent it. */
export async function loadHeldValues(db:Db,tenantId:string,family:string,page:string,session:string):Promise<HeldValues>{
 const held:HeldValues=new Map();
 const {rows}=await db.query<{page_values:Record<string,HeldEntry>}>(
  `SELECT page_values FROM md_page_session_values
    WHERE tenant_id=$1 AND family_id=$2 AND page=$3 AND scope=ANY($4::text[]) AND updated_at>now()-interval '1 day'`,
  [tenantId,family,page,[scopeName(session),'*']]);
 for(const row of rows)for(const [name,entry] of Object.entries(row.page_values??{})){
  if(!entry||typeof entry!=='object'||typeof entry.at!=='number')continue;
  const known=held.get(name);
  if(!known||entry.at>=known.at)held.set(name,{v:plain(entry.v),at:entry.at});
 }
 return held;
}

/** What one server action wrote: its own page's values and PAGEVALUE of other pages. */
export function heldWrites(page:string,session:string,state:Record<string,unknown>,
 effects:ReadonlyArray<{name:string;args:unknown[]}>,componentValues:string,componentProperties:string,at=Date.now()):HeldWrite[]{
 const own:Record<string,HeldEntry>={};
 for(const [key,value] of Object.entries(state)){
  if(key===componentProperties)continue;
  if(key===componentValues){
   for(const [component,set] of Object.entries((value??{}) as Record<string,unknown>))
    own[heldName.value(component)]={v:plain(set),at};
   continue;
  }
  own[heldName.state(key)]={v:plain(value),at};
 }
 const writes:HeldWrite[]=[];
 if(Object.keys(own).length)writes.push({page,scope:scopeName(session),values:own});
 for(const effect of effects){
  if(effect.name!=='PAGEVALUE')continue;
  const [target,component,property,value]=effect.args;
  if(typeof target!=='string'||!pageName.test(target)||typeof component!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(component))continue;
  if(String(property).toLowerCase()!=='value')continue;
  let write=writes.find(item=>item.page===target&&item.scope==='*');
  if(!write)writes.push(write={page:target,scope:'*',values:{}});
  write.values[heldName.value(component)]={v:plain(value),at};
 }
 return writes;
}

/** Saved in the action's own transaction: a rolled back action keeps nothing. */
export async function saveHeldValues(db:Db,tenantId:string,family:string,writes:readonly HeldWrite[]):Promise<void>{
 for(const write of writes){
  const values=Object.fromEntries(Object.entries(write.values).slice(0,MAX_VALUES));
  await db.query(`INSERT INTO md_page_session_values(tenant_id,family_id,page,scope,page_values) VALUES($1,$2,$3,$4,$5::jsonb)
    ON CONFLICT(tenant_id,family_id,page,scope) DO UPDATE
    SET page_values=md_page_session_values.page_values||EXCLUDED.page_values,updated_at=now()`,
   [tenantId,family,write.page,write.scope,JSON.stringify(values)]);
 }
 // Old sign-ins: now and then, not on every tap.
 if(writes.length&&Math.random()<0.01)
  await db.query(`DELETE FROM md_page_session_values WHERE updated_at<now()-interval '1 day'`);
}
