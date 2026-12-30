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
 * No staff signed in: the sign-in alone decides, as before.
 *
 * Who may sign in with a till PIN, and as whom (md_staff_signin): the platform login proves the
 * shop, the PIN proves the person. So a staff member's PIN works under ANY login of their own shop,
 * and they then always work as their own user (StaffMember.User), narrowed by their own set:
 *  - role Admin or Owner without a set: everything that user may do;
 *  - another role without a set: the seeded set of that role (Cashier = TillCashier), else nothing
 *    beyond what the set functions leave to the sign-in. Never that user's full rights;
 *  - no role and no set, no user, or switched off: no sign-in.
 */
export const STAFF_PERMISSIONS_DDL=String.raw`
ALTER TABLE md_custom_permission_definitions ADD COLUMN IF NOT EXISTS app_api text;
-- One Staff Member of the company: the user they work for, their set, and whether they may sign in
-- ('ok', 'inactive', 'no_parent', 'no_role'). No row: not a staff member of this company.
CREATE OR REPLACE FUNCTION md_staff_signin(t uuid,staff uuid)
RETURNS TABLE(name text,parent uuid,permission_set uuid,is_admin boolean,status text) LANGUAGE sql STABLE AS $$
 WITH person AS (
  SELECT md_record_field(t,staff,'Name') AS name,
   (SELECT u.id FROM md_users u WHERE u.tenant_id=t AND u.id::text=md_record_field(t,staff,'User') AND u.enabled
     AND (u.locked_until IS NULL OR u.locked_until<=now()) AND md_user_licensed(t,u.id)) AS parent,
   NULLIF(md_record_field(t,staff,'PermissionSet'),'')::uuid AS own_set,
   regexp_replace(lower(COALESCE(md_record_field(t,staff,'Role'),'')),'[^a-z0-9]','','g') AS role,
   COALESCE(md_record_field(t,staff,'Active'),'true')<>'false' AS active
  WHERE EXISTS(SELECT 1 FROM md_records r WHERE r.tenant_id=t AND r.id=staff AND r.object_api='StaffMember' AND NOT r.is_deleted)
 )
 SELECT p.name,p.parent,
  CASE WHEN p.own_set IS NOT NULL THEN p.own_set WHEN p.role IN('admin','owner','administrator') THEN NULL
   ELSE COALESCE((SELECT s.id FROM md_permission_sets s WHERE s.tenant_id=t AND p.role<>''
     AND lower(s.api_name)='till'||p.role LIMIT 1),'00000000-0000-0000-0000-000000000000'::uuid) END,
  p.role IN('admin','owner','administrator'),
  CASE WHEN NOT p.active THEN 'inactive' WHEN p.parent IS NULL THEN 'no_parent'
   WHEN p.role='' AND p.own_set IS NULL THEN 'no_role' ELSE 'ok' END
 FROM person p
$$;
-- The set of the Staff Member on a session. NULL = no extra limit (the role Admin or Owner). One who
-- was deleted, switched off or may not sign in any more gets the zero id (a set that allows nothing
-- extra), never the sign-in's full rights.
CREATE OR REPLACE FUNCTION md_staff_permission_set(t uuid,staff uuid)
RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN staff IS NULL THEN NULL
  WHEN NOT EXISTS(SELECT 1 FROM md_staff_signin(t,staff) w WHERE w.status='ok') THEN '00000000-0000-0000-0000-000000000000'::uuid
  ELSE (SELECT w.permission_set FROM md_staff_signin(t,staff) w) END
$$;
-- The user a session works as: the staff member's own user, whoever signed in to the platform.
CREATE OR REPLACE FUNCTION md_staff_user(t uuid,login uuid,staff uuid)
RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN staff IS NULL THEN login
  ELSE COALESCE((SELECT w.parent FROM md_staff_signin(t,staff) w WHERE w.status='ok'),login) END
$$;
-- Who may set, change or reset a Staff Member's PIN ('pin') or their user, role and set ('rights';
-- target NULL = a new one, new_user = the user asked for). The main server, the Go server and a till
-- ask the same question. on_app: an app's sign-in (a till), where the login under it proves the shop,
-- not a person. One's own PIN is changed with the PIN one has (CHANGEPIN), never here.
-- 'yes', 'no' (never), 'signin' (an Admin must enter their PIN first), or 'users': only with the
-- right to manage users.
CREATE OR REPLACE FUNCTION md_staff_change(t uuid,actor uuid,working uuid,target uuid,kind text,new_user text,on_app boolean)
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE
  WHEN kind='pin' AND working IS NOT NULL AND (COALESCE(me.status,'')<>'ok' OR NOT me.is_admin) THEN 'no'
  -- Nobody at work on a till. The shop's first person: while no active staff has a PIN, an Admin makes
  -- their own, on a login that may manage users.
  WHEN working IS NULL AND on_app AND (kind='pin' AND NOT COALESCE(them.is_admin AND them.status='ok',false)
   OR EXISTS(SELECT 1 FROM md_staff_pins p JOIN md_records r ON r.tenant_id=t AND r.id=p.staff_member_id AND NOT r.is_deleted
    WHERE p.tenant_id=t AND COALESCE(md_record_field(t,r.id,'Active'),'true')<>'false')) THEN 'signin'
  WHEN kind='pin' AND target=working THEN 'yes'
  WHEN kind='rights' AND target=working AND me.permission_set IS NOT NULL THEN 'no'
  WHEN COALESCE(me.status,'')<>'ok' OR NOT me.is_admin THEN 'users'
  WHEN kind='pin' AND NOT COALESCE(them.is_admin,false) THEN 'yes'
  -- An Admin with full rights, for the staff of their own user: never a way into another user.
  WHEN me.permission_set IS NULL AND (them.parent IS NULL OR them.parent=me.parent)
   AND COALESCE(NULLIF(new_user,''),me.parent::text)=me.parent::text THEN 'yes'
  ELSE 'users' END
 FROM (SELECT 1) one LEFT JOIN LATERAL md_staff_signin(t,working) me ON true LEFT JOIN LATERAL md_staff_signin(t,target) them ON true
$$;
-- A Go server or till from before asks without on_app.
CREATE OR REPLACE FUNCTION md_staff_change(t uuid,actor uuid,working uuid,target uuid,kind text,new_user text)
RETURNS text LANGUAGE sql STABLE AS $$ SELECT md_staff_change(t,actor,working,target,kind,new_user,false) $$;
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
