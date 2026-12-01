import type {PoolClient} from 'pg';
import {writeNativeValues} from '../system-files/native-values.js';
import type {RecordStoredValue} from '../system-files/record-value-write.js';

export const ownerStaffReceipt=(tenantId:string)=>'owner-staff-v1:'+tenantId;

/** Once per tenant, when it installs an app: if it has no staff yet, the installing user becomes
 * staff member "Owner" (Manager, active). A till's PIN sign-in lists staff to pick from, so a new
 * shop is never left with nobody to sign in as. No PIN is set: Owner creates one on first sign-in.
 * Deleting Owner later never brings it back (the receipt stays). */
export async function seedOwnerStaff(client:PoolClient,tenantId:string,userId:string):Promise<'seeded'|'done'|'waiting'>{
 const receipt=ownerStaffReceipt(tenantId);
 if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount)return 'done';
 if(!(await client.query(`SELECT 1 FROM md_native_objects WHERE tenant_id=$1 AND object_api='StaffMember'`,[tenantId])).rowCount)
  return 'waiting';
 const user=await client.query('SELECT 1 FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',[tenantId,userId]);
 if(!user.rowCount)return 'waiting';
 const staff=await client.query(`SELECT 1 FROM md_records WHERE tenant_id=$1 AND object_api='StaffMember' AND is_deleted=false LIMIT 1`,[tenantId]);
 if(!staff.rowCount){
  const base={value_text:null,reference_record_id:null,is_unique:false,case_sensitive:false};
  const values=new Map<string,RecordStoredValue>([
   ['Name',{...base,value_text:'Owner'}],
   ['Role',{...base,value_text:'Manager'}],
   ['Active',{...base,value_boolean:true}],
   ['PinSet',{...base,value_boolean:false}],
   // A User lookup keeps the user's id as text (Users are not records).
   ['User',{...base,value_text:userId}]
  ]);
  const {rows}=await client.query<{id:string}>(`INSERT INTO md_records
   (tenant_id,object_api,record_type_id,owner_id,owner_queue_id,is_clone) VALUES($1,'StaffMember',NULL,$2,NULL,false) RETURNING id`,
   [tenantId,userId]);
  await writeNativeValues(client,tenantId,'StaffMember',rows[0].id,values);
 }
 await client.query(`INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant') ON CONFLICT(version) DO NOTHING`,[receipt]);
 return 'seeded';
}
