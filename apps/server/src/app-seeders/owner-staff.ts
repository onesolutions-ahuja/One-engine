import type {PoolClient} from 'pg';
import {loadNativeFields,readNativeValueRows} from '../system-files/native-object-query.js';
import {writeNativeValues} from '../system-files/native-values.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RecordStoredValue} from '../system-files/record-value-write.js';

export const ownerStaffReceipt=(tenantId:string)=>'owner-staff-v1:'+tenantId;
const ownerRoleReceipt=(tenantId:string)=>'owner-staff-role-v2:'+tenantId;
const base={value_text:null,reference_record_id:null,is_unique:false,case_sensitive:false};

/** Once per tenant: the first staff member was made with the role Manager, then Owner. The till's
 * full role is Admin (Settings, the drawer, voids ask for it); "Owner" opens nothing. */
async function correctOwnerRole(client:PoolClient,tenantId:string):Promise<void>{
 const receipt=ownerRoleReceipt(tenantId);
 if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount)return;
 const native=await loadNativeFields(client,tenantId,'StaffMember');
 // The one named Owner, or renamed since but still with the role only this seeder gave.
 const {rows}=await client.query<{id:string}>(`SELECT r.id FROM md_records r ${readNativeValueRows(native,'r')}
  WHERE r.tenant_id=$1 AND r.object_api='StaffMember' AND r.is_deleted=false GROUP BY r.id
  HAVING bool_or(v.field_api='Role' AND v.value_text='Owner')
   OR bool_or(v.field_api='Name' AND v.value_text='Owner') AND bool_or(v.field_api='Role' AND v.value_text='Manager')`,[tenantId]);
 for(const row of rows)await writeNativeValues(client,tenantId,'StaffMember',row.id,new Map([['Role',{...base,value_text:'Admin'}]]));
 await client.query(`INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant') ON CONFLICT(version) DO NOTHING`,[receipt]);
}

/** Once per tenant, when it installs an app: if it has no staff yet, the installing user becomes
 * staff member "Owner" (role Admin, active). A till's PIN sign-in lists staff to pick from, so a new
 * shop is never left with nobody to sign in as. No PIN is set: Owner creates one on first sign-in.
 * Deleting Owner later never brings it back (the receipt stays). */
export async function seedOwnerStaff(client:PoolClient,tenantId:string,userId:string):Promise<'seeded'|'done'|'waiting'>{
 const receipt=ownerStaffReceipt(tenantId);
 if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount){
  await correctOwnerRole(client,tenantId);
  return 'done';
 }
 if(!(await client.query(`SELECT 1 FROM md_native_objects WHERE tenant_id=$1 AND object_api='StaffMember'`,[tenantId])).rowCount)
  return 'waiting';
 const user=await client.query('SELECT 1 FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',[tenantId,userId]);
 if(!user.rowCount)return 'waiting';
 const staff=await client.query(`SELECT 1 FROM md_records WHERE tenant_id=$1 AND object_api='StaffMember' AND is_deleted=false LIMIT 1`,[tenantId]);
 if(!staff.rowCount){
  const values=new Map<string,RecordStoredValue>([
   ['Name',{...base,value_text:'Owner'}],
   ['Role',{...base,value_text:'Admin'}],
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
 await client.query(`INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant'),($2,'tenant') ON CONFLICT(version) DO NOTHING`,
  [receipt,ownerRoleReceipt(tenantId)]);
 return 'seeded';
}

/** At the server's start: shops made before get the right role too, without installing again. */
export async function correctOwnerRoles(db:Pick<SqlPersistence,'query'|'transaction'>):Promise<number>{
 const {rows}=await db.query<{id:string}>(`SELECT t.id FROM md_tenants t
  WHERE EXISTS(SELECT 1 FROM md_system_migrations WHERE version='owner-staff-v1:'||t.id)
   AND NOT EXISTS(SELECT 1 FROM md_system_migrations WHERE version='owner-staff-role-v2:'||t.id)
   AND EXISTS(SELECT 1 FROM md_native_objects n WHERE n.tenant_id=t.id AND n.object_api='StaffMember')`);
 for(const {id} of rows)await db.transaction(client=>correctOwnerRole(client,id));
 return rows.length;
}
