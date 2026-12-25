import type {SqlExecutor} from '../system-files/sql-persistence.js';
import {OFFLINE_ACTION,OFFLINE_PREFIX} from './rbac-contract.js';

/**
 * What a person may not use without internet: every Object and field whose Offline tick is off in one
 * of their permission sets (own, role, profile or group), or in the set of the Staff Member signed in
 * on this device. Everything else may be used. Name -> the label a popup shows.
 */
export async function offlineBlocked(db:SqlExecutor,tenantId:string,userId:string,staffId?:string|null):Promise<Record<string,string>>{
 const {rows}=await db.query<{name:string;label:string}>(`
  WITH sets AS (
   SELECT permission_set_id AS id FROM md_permission_assignments WHERE tenant_id=$1 AND user_id=$2
   UNION SELECT rp.permission_set_id FROM md_user_roles ur
    JOIN md_role_permission_sets rp ON rp.tenant_id=ur.tenant_id AND rp.role_id=ur.role_id WHERE ur.tenant_id=$1 AND ur.user_id=$2
   UNION SELECT pp.permission_set_id FROM md_user_profiles up
    JOIN md_profile_permission_sets pp ON pp.tenant_id=up.tenant_id AND pp.profile_id=up.profile_id WHERE up.tenant_id=$1 AND up.user_id=$2
   UNION SELECT gs.permission_set_id FROM md_user_permission_groups ug
    JOIN md_permission_group_sets gs ON gs.tenant_id=ug.tenant_id AND gs.group_id=ug.group_id WHERE ug.tenant_id=$1 AND ug.user_id=$2
   UNION SELECT md_staff_permission_set($1,$3::uuid)
  ), blocked AS (
   SELECT DISTINCT substr(r.resource,length($4)+1) AS name FROM md_permission_rules r JOIN sets s ON s.id=r.permission_set_id
   WHERE r.tenant_id=$1 AND r.effect='deny' AND r.action=$5 AND starts_with(r.resource,$4)
  )
  SELECT b.name,COALESCE(NULLIF(f.label,''),NULLIF(o.label,''),b.name) AS label FROM blocked b
   LEFT JOIN md_object_definitions o ON o.tenant_id=$1 AND o.api_name=b.name
   LEFT JOIN md_field_definitions f ON f.tenant_id=$1 AND f.object_api||'.'||f.api_name=b.name
  ORDER BY b.name`,[tenantId,userId,staffId||null,OFFLINE_PREFIX,OFFLINE_ACTION]);
 return Object.fromEntries(rows.map(row=>[row.name,row.label]));
}
