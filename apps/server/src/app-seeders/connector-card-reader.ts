import type {PoolClient} from 'pg';
import {writeNativeValues} from '../system-files/native-values.js';
import {loadNativeFields,nativeTableSql,nativeValueSql} from '../system-files/native-object-query.js';
import type {RecordStoredValue} from '../system-files/record-value-write.js';

const text=(value:string):RecordStoredValue=>({value_text:value,reference_record_id:null,is_unique:false,case_sensitive:false});
const flag=(value:boolean):RecordStoredValue=>({value_text:null,value_boolean:value,reference_record_id:null,is_unique:false,case_sensitive:false});
const NEEDED=['Name','DeviceType','Connection','Connector','Active','IsDefault'];

/** Installing a card terminal connector adds its Named Device (Card Reader, Cloud API); the shop
 * then only pastes its key and pairs. An existing device of the connector is never changed.
 * The new one is active and default only when the shop has no active card reader yet, so
 * installing a second provider cannot stop the one the till already uses. */
export async function seedCardReaderDevice(client:PoolClient,tenantId:string,connector:string,label:string):Promise<'created'|'exists'|'waiting'>{
 const native=await client.query(`SELECT 1 FROM md_native_objects WHERE tenant_id=$1 AND object_api='NamedDevice'`,[tenantId]);
 if(!native.rowCount)return 'waiting';
 const meta=await loadNativeFields(client,tenantId,'NamedDevice');
 if(NEEDED.some(field=>!meta.fields.has(field)))return 'waiting';
 // One installer at a time per tenant: two connectors must not both become the default.
 await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['metadrive:card-reader:'+tenantId]);
 const value=(field:string)=>nativeValueSql(meta,field,'nr',true);
 const {rows}=await client.query<{own:boolean;active:boolean}>(`
  SELECT ${value('Connector')}::text=$2 AS own,COALESCE(${value('Active')}::text IN ('true','t'),false) AS active
  FROM md_records r JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
  WHERE r.tenant_id=$1 AND r.object_api='NamedDevice' AND r.is_deleted=false
   AND ${value('DeviceType')}::text='Card Reader'`,[tenantId,connector]);
 if(rows.some(row=>row.own))return 'exists';
 const first=!rows.some(row=>row.active);
 const created=await client.query<{id:string}>(`INSERT INTO md_records
  (tenant_id,object_api,record_type_id,owner_id,owner_queue_id,is_clone) VALUES($1,'NamedDevice',NULL,NULL,NULL,false) RETURNING id`,
  [tenantId]);
 await writeNativeValues(client,tenantId,'NamedDevice',created.rows[0].id,new Map<string,RecordStoredValue>([
  ['Name',text(label.replace(/ Connector$/,'')+' card reader')],['DeviceType',text('Card Reader')],
  ['Connection',text('Cloud API')],['Connector',text(connector)],['Active',flag(first)],['IsDefault',flag(first)]]));
 return 'created';
}
