/**
 * Staff permission layer. A Staff Member (PIN) works on an email user's sign-in. Their Permission
 * Set (the same sets users have) narrows that sign-in: BOTH must allow. It can never add a right.
 *
 * What the staff set decides (md_staff_allowed):
 *  - a deny rule in the set always refuses;
 *  - custom permissions, Setup / manage rights and app building: only what the set allows;
 *  - Objects and fields: once the set has rules for an Object (or for its fields), only what
 *    they allow; an Object the set says nothing about follows the sign-in;
 *  - apps, tabs, pages and flows follow the sign-in (a till must always be able to open).
 * No staff signed in, or no Permission Set on them: the sign-in alone decides, as before.
 */
export const STAFF_PERMISSIONS_DDL=String.raw`
ALTER TABLE md_custom_permission_definitions ADD COLUMN IF NOT EXISTS app_api text;
-- The set of the Staff Member on a session. NULL = no extra limit. A staff member who was deleted
-- or switched off while signed in gets the zero id (a set that allows nothing extra), never the
-- sign-in's full rights.
CREATE OR REPLACE FUNCTION md_staff_permission_set(t uuid,staff uuid)
RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN staff IS NULL THEN NULL
  WHEN NOT EXISTS(SELECT 1 FROM md_records r WHERE r.tenant_id=t AND r.id=staff AND r.object_api='StaffMember' AND NOT r.is_deleted)
   OR md_record_field(t,staff,'Active')='false' THEN '00000000-0000-0000-0000-000000000000'::uuid
  ELSE md_record_field(t,staff,'PermissionSet')::uuid END
$$;
CREATE OR REPLACE FUNCTION md_staff_allowed(t uuid,s uuid,res text,act text)
RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH rules AS (
  SELECT CASE WHEN r.resource LIKE 'CustomPermission:%' THEN replace(r.resource,'.','_') ELSE r.resource END AS resource,
   r.action,r.effect
  FROM md_permission_rules r JOIN md_permission_sets p ON p.tenant_id=r.tenant_id AND p.id=r.permission_set_id
  WHERE r.tenant_id=t AND r.permission_set_id=s
 ), asked AS (
  SELECT CASE WHEN res LIKE 'CustomPermission:%' THEN replace(res,'.','_') ELSE res END AS name,
   split_part(res,'.',1) AS object
 )
 SELECT NOT EXISTS(SELECT 1 FROM rules WHERE effect='deny' AND resource IN(asked.name,'*') AND action IN(act,'*'))
  AND (EXISTS(SELECT 1 FROM rules WHERE effect='allow' AND resource IN(asked.name,'*') AND action IN(act,'*'))
   OR NOT CASE
    WHEN res LIKE 'CustomPermission:%' OR res LIKE 'SystemPermission:%' OR res IN('Security','Tenant','Licence','PlatformOperations')
     THEN true
    WHEN act<>'read' AND res IN('ObjectDefinition','FieldDefinition','PageDefinition','FlowDefinition','ComponentDefinition')
     THEN true
    WHEN EXISTS(SELECT 1 FROM md_object_definitions o WHERE o.tenant_id=t AND o.api_name=asked.object AND o.deleted_at IS NULL)
     THEN CASE WHEN res=asked.object
      THEN EXISTS(SELECT 1 FROM rules WHERE resource=asked.object)
      ELSE EXISTS(SELECT 1 FROM rules WHERE starts_with(resource,asked.object||'.')) END
    ELSE act='manage' END)
 FROM asked
$$;
`;
