/** Clear carts that are done with, for good. A cart is only a sale still being rung up: open, or held.
 * Once paid, the sale is the Invoice; the cart and its lines are then only a second copy. The till's own
 * Delete keeps every record in the Recycle Bin (and logs it), so finished carts are removed here instead,
 * a few at a time, without the till waiting.
 *
 * Never removed: an Open cart that has items, a Held cart, a cart a table still shows, one part of a
 * split bill while another part is unpaid, a paid cart without its Invoice, and a cart with card money
 * on it that did not become a sale. */
import type {PoolClient} from 'pg';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {purgeRows} from '../system-files/object-schema-lifecycle.js';

type Fields=Map<string,string|null>;
type NativeObject={table:string;fields:Fields};
const BATCH=25,MAX_BATCHES=60;
/** The till's cart has these; another app's object that is only named Cart is left alone. */
const NEEDED={Cart:['Status','SessionKey','DeviceKey','Invoice'],CartLine:['Cart','Status','session_key__c']};

async function nativeObject(client:PoolClient,tenant:string,name:string):Promise<NativeObject|null>{
 const {rows}=await client.query<{table_name:string;field_api:string|null;column_name:string|null}>(
  `SELECT n.table_name,f.field_api,f.column_name FROM md_native_objects n
   LEFT JOIN md_native_fields f ON f.tenant_id=n.tenant_id AND f.object_api=n.object_api
   WHERE n.tenant_id=$1 AND n.object_api=$2`,[tenant,name]);
 if(!rows[0])return null;
 if(!/^md_object_[a-f0-9]{32}$/.test(rows[0].table_name))throw new Error('Invalid native table');
 return {table:'"'+rows[0].table_name+'"',fields:new Map(rows.filter(row=>row.field_api).map(row=>[row.field_api!,row.column_name]))};
}
/** A field as text, wherever it is kept; NULL when the app does not have it. */
const read=(object:NativeObject,alias:string,field:string)=>{
 if(!object.fields.has(field))return 'NULL::text';
 if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(field))throw new Error('Invalid field');
 const column=object.fields.get(field);
 return "NULLIF("+(column?alias+'."'+column+'"::text':alias+".extras->>'"+field+"'")+",'')";
};

/** A lookup, written exactly as its index is, so a long list of sales is never read through. */
const link=(object:NativeObject,alias:string,field:string)=>{
 if(!object.fields.has(field))return 'NULL::uuid';
 if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(field))throw new Error('Invalid field');
 const column=object.fields.get(field);
 return column?alias+'."'+column+'"':"(("+alias+".extras->>'"+field+"')::uuid)";
};

/** Remove one batch; returns how many records went. */
async function clearBatch(client:PoolClient,tenant:string):Promise<number>{
 await client.query("SET LOCAL lock_timeout='2s'");
 const cart=await nativeObject(client,tenant,'Cart'),line=await nativeObject(client,tenant,'CartLine');
 if(!cart||!line||NEEDED.Cart.some(name=>!cart.fields.has(name))||NEEDED.CartLine.some(name=>!line.fields.has(name)))return 0;
 const card=await nativeObject(client,tenant,'CardPayment'),point=await nativeObject(client,tenant,'ServicePoint');
 const status=read(cart,'c','Status'),invoice=link(cart,'c','Invoice');
 const kept:string[]=[];
 // Card money (or a card machine still busy) on a cart that is not a finished sale.
 if(card?.fields.has('Cart'))kept.push(`NOT EXISTS(SELECT 1 FROM ${card.table} p WHERE p.tenant_id=c.tenant_id AND NOT p.is_deleted
   AND ${link(card,'p','Cart')}=c.id AND COALESCE(${read(card,'p','Status')},'') NOT IN('Failed','Reset')
   AND NOT(${status} IN('Paid','Closed') AND ${invoice} IS NOT NULL))`);
 if(point?.fields.has('CurrentCart'))kept.push(`NOT EXISTS(SELECT 1 FROM ${point.table} s WHERE s.tenant_id=c.tenant_id AND NOT s.is_deleted
   AND ${link(point,'s','CurrentCart')}=c.id)`);
 if(cart.fields.has('ParentCart'))kept.push(`NOT EXISTS(SELECT 1 FROM ${cart.table} o WHERE o.tenant_id=c.tenant_id AND NOT o.is_deleted
   AND o.id<>c.id AND ${read(cart,'o','Status')} IN('Open','Held')
   AND COALESCE(${link(cart,'o','ParentCart')},o.id)=COALESCE(${link(cart,'c','ParentCart')},c.id))`);
 const noLines=`NOT EXISTS(SELECT 1 FROM ${line.table} l WHERE l.tenant_id=c.tenant_id AND NOT l.is_deleted AND ${link(line,'l','Cart')}=c.id)`;
 // The last paid cart of a till stays for the customer screen and "print last receipt"
 // until the next sale closes it (or a day passes).
 const picked=(await client.query<{id:string}>(`SELECT r.id FROM md_records r JOIN ${cart.table} c ON c.tenant_id=r.tenant_id AND c.id=r.id
   WHERE r.tenant_id=$1 AND r.object_api='Cart' AND (
    (r.is_deleted AND r.deleted_at<now()-interval '1 day')
    OR (NOT r.is_deleted AND (
      (${status}='Closed' AND r.updated_at<now()-interval '10 minutes' AND (${invoice} IS NOT NULL OR COALESCE(${read(cart,'c','Total')}::numeric,0)=0))
      OR (${status}='Paid' AND r.updated_at<now()-interval '1 day' AND ${invoice} IS NOT NULL)
      OR (${status}='Voided' AND r.updated_at<now()-interval '10 minutes')
      OR (${status}='Refund' AND r.updated_at<now()-interval '1 day')
      OR (${status} IN('Open','Merged') AND r.updated_at<now()-interval '1 day' AND ${noLines})
    )${kept.map(rule=>' AND '+rule).join('')}))
   ORDER BY r.updated_at LIMIT ${BATCH} FOR UPDATE OF r SKIP LOCKED`,[tenant])).rows.map(row=>row.id);
 // Every line of those carts, and lines deleted while ringing up.
 const lines=(await client.query<{id:string}>(`SELECT r.id FROM md_records r JOIN ${line.table} l ON l.tenant_id=r.tenant_id AND l.id=r.id
   WHERE r.tenant_id=$1 AND r.object_api='CartLine' AND (${link(line,'l','Cart')}=ANY($2::uuid[])
    OR (r.is_deleted AND r.deleted_at<now()-interval '1 day' AND r.id IN(SELECT id FROM md_records
     WHERE tenant_id=$1 AND object_api='CartLine' AND is_deleted ORDER BY deleted_at LIMIT ${BATCH*8})))
   FOR UPDATE OF r`,[tenant,picked])).rows.map(row=>row.id);
 const gone=[...picked,...lines];
 if(!gone.length)return 0;
 await keepSalesStaff(client,tenant,cart,line,picked);
 await clearLinks(client,tenant,gone);
 await purgeRows(client,'md_records','tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,gone]);
 return gone.length;
}

/** Commission and tips look on the cart for who sold a line: put it on the sale's own line first. */
async function keepSalesStaff(client:PoolClient,tenant:string,cart:NativeObject,line:NativeObject,carts:string[]){
 const sold=await nativeObject(client,tenant,'InvoiceLine');
 if(!carts.length||!sold?.fields.has('SalesStaff')||!line.fields.has('SalesStaff')||!sold.fields.has('Invoice'))return;
 const column=sold.fields.get('SalesStaff'),staff=link(line,'l','SalesStaff');
 const same=(field:string)=>`COALESCE(${read(sold,'i',field)}::numeric,0)=COALESCE(${read(line,'l',field)}::numeric,0)`;
 await client.query(`UPDATE ${sold.table} i SET ${column?`"${column}"=${staff}`:`extras=i.extras||jsonb_build_object('SalesStaff',${staff})`},
   present_fields=array_append(array_remove(i.present_fields,'SalesStaff'),'SalesStaff')
  FROM ${line.table} l JOIN ${cart.table} c ON c.tenant_id=l.tenant_id AND c.id=${link(line,'l','Cart')}
  WHERE i.tenant_id=$1 AND l.tenant_id=$1 AND c.id=ANY($2::uuid[]) AND NOT l.is_deleted AND NOT i.is_deleted
   AND ${link(sold,'i','SalesStaff')} IS NULL AND ${staff} IS NOT NULL AND ${read(cart,'c','Status')} IN('Paid','Closed')
   AND ${link(sold,'i','Invoice')}=${link(cart,'c','Invoice')} AND ${read(sold,'i','Name')}=${read(line,'l','Name')}
   AND ${same('LineTotal')} AND ${same('Quantity')}`,[tenant,carts]);
}

/** Lookups that still point at a removed cart or line are emptied, as the platform's Delete does. */
async function clearLinks(client:PoolClient,tenant:string,gone:string[]){
 const {rows}=await client.query<{object_api:string;field_api:string}>(`SELECT object_api,api_name AS field_api FROM md_field_definitions
   WHERE tenant_id=$1 AND data_type='reference' AND related_object IN('Cart','CartLine') AND deleted_at IS NULL ORDER BY 1,2`,[tenant]);
 for(const {object_api,field_api} of rows){
  const object=await nativeObject(client,tenant,object_api);
  if(!object?.fields.has(field_api))continue;
  const column=object.fields.get(field_api);
  await client.query(`UPDATE ${object.table} x SET ${column?'"'+column+'"=NULL':"extras=x.extras-$3::text"},
    present_fields=array_remove(x.present_fields,$3::text)
   WHERE x.tenant_id=$1 AND NOT x.is_deleted AND ${link(object,'x',field_api)}=ANY($2::uuid[]) AND NOT x.id=ANY($2::uuid[])`,[tenant,gone,field_api]);
 }
}

let running=false;
/** Every tenant, one after another. One server at a time; a busy till is never waited for. */
export async function clearFinishedCarts(db:SqlPersistence):Promise<number>{
 if(running)return 0;
 running=true;
 let total=0;
 try{
  const {rows}=await db.query<{tenant_id:string}>("SELECT tenant_id FROM md_native_objects WHERE object_api='Cart' ORDER BY tenant_id");
  for(const {tenant_id} of rows){
   try{
    for(let batch=0;batch<MAX_BATCHES;batch++){
     const removed=await db.transaction(async client=>{
      const {rows:[lock]}=await client.query<{ok:boolean}>("SELECT pg_try_advisory_xact_lock(hashtextextended('md-finished-carts:'||$1,0)) AS ok",[tenant_id]);
      return lock?.ok?clearBatch(client,tenant_id):0;
     });
     total+=removed;
     if(!removed)break;
    }
   }catch(error){console.error('Finished carts not cleared for tenant '+tenant_id+':',error instanceof Error?error.message:error);}
  }
 }finally{running=false;}
 return total;
}
