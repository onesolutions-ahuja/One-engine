import type {PoolClient} from 'pg';
import {loadNativeFields,nativeTableSql,nativeTypedValueSql,nativeValueSql} from '../native-object-query.js';

/** Generic transactional Flow record-interval guard; configured entirely through Flow metadata.
 * It is not an app-specific appointment engine. Source writes still go through RecordEngine.
 */
export async function enforceRecordOverlap(client:PoolClient,tenantId:string,objectApi:string,
 raw:unknown,record:Record<string,unknown>):Promise<void>{
 if(raw===undefined||raw===null)return;
 if(!raw||typeof raw!=='object'||Array.isArray(raw))
  throw Error('Invalid Flow overlap guard');
 const config=raw as Record<string,unknown>;
 const api=/^[A-Za-z][A-Za-z0-9_]*$/;
 const startField=config.startField,endField=config.endField;
 const groupFields=config.groupFields,statusField=config.statusField;
 const excludedStatuses=config.excludedStatuses??['Cancelled'];
 if(typeof startField!=='string'||!api.test(startField)
  ||typeof endField!=='string'||!api.test(endField)
  ||!Array.isArray(groupFields)||!groupFields.length||groupFields.length>5
  ||groupFields.some(x=>typeof x!=='string'||!api.test(x))
  ||typeof statusField!=='string'||!api.test(statusField)
  ||!Array.isArray(excludedStatuses)||excludedStatuses.length>20
  ||excludedStatuses.some(x=>typeof x!=='string'||x.length>60))
  throw Error('Invalid Flow overlap guard fields');
 const start=record[startField],end=record[endField];
 if(typeof start!=='string'||typeof end!=='string'
  ||!/Z$|[+-][0-9]{2}:[0-9]{2}$/.test(start)
  ||!/Z$|[+-][0-9]{2}:[0-9]{2}$/.test(end)
  ||!Number.isFinite(Date.parse(start))||!Number.isFinite(Date.parse(end))
  ||Date.parse(start)>=Date.parse(end))
  throw Error('Booking overlap guard needs ordered timezone-qualified start/end');
 if(excludedStatuses.includes(record[statusField]))return;
 const groups=[...new Set(groupFields
  .map(field=>record[field])
  .filter((value):value is string=>typeof value==='string'&&!!value.trim())
  .map(value=>value.trim()))].sort();
 if(!groups.length)
  throw Error('Booking requires an assigned staff member or resource');
 // Lock every occupied staff/resource key, always in stable order to avoid deadlocks.
 // Checking only the first key would allow double-booking a room with another staff member.
 for(const group of groups)
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
   [tenantId+':flow-overlap:'+objectApi+':'+group]);
 const id=typeof record.Id==='string'?record.Id:null;
 const meta=await loadNativeFields(client,tenantId,objectApi);
 const value=(field:string)=>nativeValueSql(meta,field,'nr',true);
 for(const group of groups){
  const {rowCount}=await client.query(`
  SELECT 1 FROM md_records r JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
  WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false
   AND ${nativeTypedValueSql(meta,startField,'timestamptz')} < $5::timestamptz
   AND ${nativeTypedValueSql(meta,endField,'timestamptz')} > $4::timestamptz
   AND $3 IN (${(groupFields as string[]).map(value).join(',')})
   AND (${value(statusField)} IS NULL OR ${value(statusField)} <> ALL($6::text[]))
   AND ($7::uuid IS NULL OR r.id<>$7::uuid)
  LIMIT 1
 `,[tenantId,objectApi,group,start,end,excludedStatuses,id]);
  if(rowCount)throw Error('This staff member or resource is already booked for the selected time');
 }
}

/** Idempotent provider-input identity. Tenant-scoped transaction lock plus the
 * same shared Record persistence; enabled only by explicit Flow metadata.
 */
export async function enforceUniqueRecordInput(client:PoolClient,tenantId:string,
 objectApi:string,raw:unknown,record:Record<string,unknown>):Promise<void>{
 if(raw===null||raw===undefined)return;
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid unique input guard');
 const key=(raw as Record<string,unknown>).field;
 if(typeof key!=='string'||!/^[A-Za-z][A-Za-z0-9_]*$/.test(key))
  throw Error('Invalid unique input Field');
 const value=record[key];
 if(typeof value!=='string'||value.length<1||value.length>255)
  throw Error('External input idempotency reference required');
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
  [tenantId+':flow-unique:'+objectApi+':'+key+':'+value]);
 const meta=await loadNativeFields(client,tenantId,objectApi);
 const {rowCount}=await client.query(`
  SELECT 1 FROM md_records r JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
  WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false
   AND ${nativeValueSql(meta,key,'nr',true)}=$3 LIMIT 1`,[tenantId,objectApi,value]);
 if(rowCount)throw Error('External request was already processed');
}
