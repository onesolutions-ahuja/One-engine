import type {PoolClient} from 'pg';
import {writeNativeValues} from '../system-files/native-values.js';
import type {RecordStoredValue} from '../system-files/record-value-write.js';
import {loadNativeFields,nativeTableSql,nativeValueSql}
 from '../system-files/native-object-query.js';

export const ownerStaffReceipt=(tenantId:string)=>'owner-staff-v1:'+tenantId;
export const ownerStaffAdminReceipt=(tenantId:string)=>'owner-staff-admin-v2:'+tenantId;

const base={value_text:null,reference_record_id:null,is_unique:false,case_sensitive:false};
const text=(value:string):RecordStoredValue=>({...base,value_text:value});

async function hasReceipt(client:PoolClient,receipt:string):Promise<boolean>{
 return Boolean((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',
  [receipt])).rowCount);
}
async function addReceipt(client:PoolClient,receipt:string):Promise<void>{
 await client.query(`INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant')
  ON CONFLICT(version) DO NOTHING`,[receipt]);
}

/** Once per tenant, when it installs an app: if it has no staff yet, the installing user becomes
 * staff member "Owner" (Admin, active). A till's PIN sign-in lists staff to pick from, so a new
 * shop is never left with nobody to sign in as, and Owner can open Settings, which is
 * administrators only. No PIN is set: Owner creates one on first sign-in.
 * Deleting Owner later never brings it back (the receipt stays).
 * Tenants seeded before this fix got Owner as Manager: the v2 receipt upgrades that one seeded
 * record (the earliest staff named Owner still on Manager) to Admin, once. A role the tenant
 * changes after that is never touched again. */
export async function seedOwnerStaff(client:PoolClient,tenantId:string,userId:string):Promise<'seeded'|'done'|'waiting'>{
 if(await hasReceipt(client,ownerStaffAdminReceipt(tenantId)))return 'done';
 if(!(await client.query(`SELECT 1 FROM md_native_objects WHERE tenant_id=$1 AND object_api='StaffMember'`,[tenantId])).rowCount)
  return 'waiting';
 const user=await client.query('SELECT 1 FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',[tenantId,userId]);
 if(!user.rowCount)return 'waiting';
 if(await hasReceipt(client,ownerStaffReceipt(tenantId))){
  // Already seeded with the old Manager role: upgrade only the seeded Owner record.
  const meta=await loadNativeFields(client,tenantId,'StaffMember');
  if(!meta.fields.has('Name')||!meta.fields.has('Role'))return 'waiting';
  const {rows}=await client.query<{id:string}>(`SELECT r.id FROM md_records r
   JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
   WHERE r.tenant_id=$1 AND r.object_api='StaffMember' AND r.is_deleted=false
    AND ${nativeValueSql(meta,'Name','nr',true)}='Owner'
    AND ${nativeValueSql(meta,'Role','nr',true)}='Manager'
   ORDER BY r.created_at,r.id LIMIT 1`,[tenantId]);
  if(rows[0])await writeNativeValues(client,tenantId,'StaffMember',rows[0].id,
   new Map([['Role',text('Admin')]]));
  await addReceipt(client,ownerStaffAdminReceipt(tenantId));
  return 'seeded';
 }
 const staff=await client.query(`SELECT 1 FROM md_records WHERE tenant_id=$1 AND object_api='StaffMember' AND is_deleted=false LIMIT 1`,[tenantId]);
 if(!staff.rowCount){
  const values=new Map<string,RecordStoredValue>([
   ['Name',text('Owner')],
   ['Role',text('Admin')],
   ['Active',{...base,value_boolean:true}],
   ['PinSet',{...base,value_boolean:false}],
   // A User lookup keeps the user's id as text (Users are not records).
   ['User',text(userId)]
  ]);
  const {rows}=await client.query<{id:string}>(`INSERT INTO md_records
   (tenant_id,object_api,record_type_id,owner_id,owner_queue_id,is_clone) VALUES($1,'StaffMember',NULL,$2,NULL,false) RETURNING id`,
   [tenantId,userId]);
  await writeNativeValues(client,tenantId,'StaffMember',rows[0].id,values);
 }
 await addReceipt(client,ownerStaffReceipt(tenantId));
 await addReceipt(client,ownerStaffAdminReceipt(tenantId));
 return 'seeded';
}
