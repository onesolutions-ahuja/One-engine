/**
 * Many permission decisions in ONE set-based statement.
 *
 * md_rbac_decision() (and md_staff_allowed() while a Staff Member works on the sign-in) works out one
 * check at a time: the user's permission sets, their licences and rules are read again for every
 * check (~0.7 ms each, twice that with a staff PIN). A sign-in asks over a thousand, a list one per
 * field. Here those are read once and every check is looked up in them.
 *
 * It must decide exactly as those two functions: rbacDecisions.test.ts compares them on random
 * rules, users and checks. Nothing is remembered between statements, so a changed right counts at once.
 *
 * $1 tenant, $2 user, $3 resources, $4 actions[, $5 the staff member's permission set].
 */
export function rbacDecisionsSql(staff:boolean):string{
 // Starts with SELECT: SqlPersistence opens a transaction for a statement starting with WITH (it may write).
 return `SELECT ordinal,allow_granted,deny_granted FROM (WITH q AS MATERIALIZED (
  SELECT ordinal::integer AS ordinal,res,act,CASE WHEN res LIKE 'Flow:%' THEN 'Flow' ELSE res END AS general
  FROM unnest($3::text[],$4::text[]) WITH ORDINALITY AS u(res,act,ordinal)
 ), k AS MATERIALIZED (
  SELECT DISTINCT q.ordinal,r.resource,a.action
  FROM q CROSS JOIN LATERAL (VALUES(q.res),('*'),(q.general)) r(resource) CROSS JOIN LATERAL (VALUES(q.act),('*')) a(action)
 ), assigned AS MATERIALIZED (
  SELECT s.permission_set_id,s.group_id,md_permission_set_licensed($1,$2,s.permission_set_id) AS licensed FROM (
   SELECT permission_set_id,NULL::uuid AS group_id FROM md_permission_assignments WHERE tenant_id=$1 AND user_id=$2
   UNION SELECT rp.permission_set_id,NULL::uuid FROM md_user_roles ur
    JOIN md_role_permission_sets rp ON rp.tenant_id=ur.tenant_id AND rp.role_id=ur.role_id
    WHERE ur.tenant_id=$1 AND ur.user_id=$2
   UNION SELECT pp.permission_set_id,NULL::uuid FROM md_user_profiles up
    JOIN md_profile_permission_sets pp ON pp.tenant_id=up.tenant_id AND pp.profile_id=up.profile_id
    WHERE up.tenant_id=$1 AND up.user_id=$2
   UNION SELECT gs.permission_set_id,ug.group_id FROM md_user_permission_groups ug
    JOIN md_permission_group_sets gs ON gs.tenant_id=ug.tenant_id AND gs.group_id=ug.group_id
    WHERE ug.tenant_id=$1 AND ug.user_id=$2
  ) s
 ), rules AS MATERIALIZED (
  SELECT r.resource,r.action,r.effect,a.group_id FROM assigned a
  JOIN md_permission_rules r ON r.tenant_id=$1 AND r.permission_set_id=a.permission_set_id
  WHERE r.effect='deny' OR a.licensed
 ), navigation AS MATERIALIZED (
  SELECT a.group_id FROM assigned a JOIN md_permission_sets p ON p.tenant_id=$1 AND p.id=a.permission_set_id
  WHERE p.navigation_default_access='Allow' AND a.licensed
 ), muted AS MATERIALIZED (
  SELECT DISTINCT k.ordinal,gm.group_id FROM md_permission_group_mutes gm
  JOIN k ON k.resource=gm.resource AND k.action=gm.action
  WHERE gm.tenant_id=$1 AND gm.group_id IN(SELECT group_id FROM assigned WHERE group_id IS NOT NULL)
 ), matched AS (
  SELECT k.ordinal,r.effect,r.group_id FROM k JOIN rules r ON r.resource=k.resource AND r.action=k.action
  UNION ALL
  SELECT q.ordinal,'allow',n.group_id FROM q CROSS JOIN navigation n
  WHERE q.act='read' AND (q.res LIKE 'App:%' OR q.res LIKE 'Tab:%')
 ), decided AS MATERIALIZED (
  SELECT m.ordinal,bool_or(m.effect='allow' AND x.group_id IS NULL) AS allowed,bool_or(m.effect='deny') AS denied
  FROM matched m LEFT JOIN muted x ON x.ordinal=m.ordinal AND x.group_id=m.group_id GROUP BY m.ordinal
 ), licensed AS MATERIALIZED (
  SELECT DISTINCT k.ordinal FROM md_user_license_assignments a
  JOIN md_license_entitlements e ON e.tenant_id=a.tenant_id AND e.id=a.entitlement_id
  JOIN md_license_capabilities c ON c.tenant_id=e.tenant_id AND c.entitlement_id=e.id
  JOIN k ON k.resource=c.resource AND k.action=c.action
  WHERE a.tenant_id=$1 AND a.user_id=$2 AND e.kind='User' AND e.enabled AND (e.expires_at IS NULL OR e.expires_at>now())
 ), person AS MATERIALIZED (
  SELECT user_type FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled
 )${staff?`, staff_rules AS MATERIALIZED (
  SELECT CASE WHEN r.resource LIKE 'CustomPermission:%' THEN replace(r.resource,'.','_') ELSE r.resource END AS resource,r.action,r.effect
  FROM md_permission_rules r JOIN md_permission_sets p ON p.tenant_id=r.tenant_id AND p.id=r.permission_set_id
  WHERE r.tenant_id=$1 AND r.permission_set_id=$5::uuid
 ), staff_asked AS MATERIALIZED (
  SELECT ordinal,res,act,CASE WHEN res LIKE 'CustomPermission:%' THEN replace(res,'.','_') ELSE res END AS name,
   split_part(res,'.',1) AS object FROM q
 ), staff_matched AS MATERIALIZED (
  SELECT s.ordinal,bool_or(r.effect='allow') AS allowed,bool_or(r.effect='deny') AS denied
  FROM (SELECT DISTINCT s.ordinal,n.resource,a.action FROM staff_asked s
   CROSS JOIN LATERAL (VALUES(s.name),('*')) n(resource) CROSS JOIN LATERAL (VALUES(s.act),('*')) a(action)) s
  JOIN staff_rules r ON r.resource=s.resource AND r.action=s.action GROUP BY s.ordinal
 ), staff_objects AS MATERIALIZED (
  SELECT o.api_name,EXISTS(SELECT 1 FROM staff_rules r WHERE r.resource=o.api_name) AS on_object,
   EXISTS(SELECT 1 FROM staff_rules r WHERE starts_with(r.resource,o.api_name||'.')) AS on_fields
  FROM md_object_definitions o WHERE o.tenant_id=$1 AND o.deleted_at IS NULL
   AND o.api_name IN(SELECT object FROM staff_asked)
 ), staff_decided AS MATERIALIZED (
  SELECT s.ordinal,NOT COALESCE(m.denied,false) AND (COALESCE(m.allowed,false) OR NOT CASE
   WHEN s.res LIKE 'CustomPermission:%' OR s.res LIKE 'SystemPermission:%' OR s.res IN('Security','Tenant','Licence','PlatformOperations') THEN true
   WHEN s.act<>'read' AND s.res IN('ObjectDefinition','FieldDefinition','PageDefinition','FlowDefinition','ComponentDefinition') THEN true
   WHEN o.api_name IS NOT NULL THEN CASE WHEN s.res=s.object THEN o.on_object ELSE o.on_fields END
   ELSE s.act='manage' END) AS allowed
  FROM staff_asked s LEFT JOIN staff_matched m ON m.ordinal=s.ordinal LEFT JOIN staff_objects o ON o.api_name=s.object
 )`:''}
 SELECT q.ordinal,
  l.ordinal IS NOT NULL AND COALESCE(d.allowed,false) AND COALESCE((SELECT p.user_type='internal' OR (q.act='read' AND (
    EXISTS(SELECT 1 FROM md_object_definitions o WHERE o.tenant_id=$1 AND o.api_name=q.res)
    OR EXISTS(SELECT 1 FROM md_field_definitions f WHERE f.tenant_id=$1 AND f.object_api||'.'||f.api_name=q.res)
    OR q.res LIKE 'RecordType:%')) FROM person p),false)${staff?' AND s.allowed':''} AS allow_granted,
  COALESCE(d.denied,false) AS deny_granted
 FROM q LEFT JOIN decided d ON d.ordinal=q.ordinal LEFT JOIN licensed l ON l.ordinal=q.ordinal
 ${staff?'JOIN staff_decided s ON s.ordinal=q.ordinal':''}) decisions ORDER BY ordinal`;
}
