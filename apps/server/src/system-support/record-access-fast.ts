/**
 * Lists read thousands of records; md_record_access() costs ~2 ms per record because it
 * re-derives the user's object grants, reporting scope, sharing setting and policies for
 * EVERY row. md_object_access_fast() decides once per query whether those per-row parts
 * are constant for this user and Object. When it returns true, md_record_access(t,u,id,act)
 * equals, for every record of the Object:
 *   (NOT is_deleted OR act='delete') AND (record_type_id IS NULL OR RecordType read grant)
 * because all of the following hold (each mirrors a clause of md_record_access):
 *  - the user is enabled and internal, and the Object exists (not deleted);
 *  - the user has the Object permission for act (so no '*' deny for act either);
 *  - the tenant has no 'Record:<id>' permission rules (no per-record deny or allow);
 *  - the Object has no enabled restriction policies and no Master-Detail fields;
 *  - the user's reporting scope for the Object is unset or 'all';
 *  - a broad grant applies: scope 'all', modifyAll (Object or Record), viewAll (read),
 *    or a public sharing default for act.
 * Otherwise it returns false and callers use md_record_access() row by row, unchanged.
 */
export const RECORD_ACCESS_FAST_DDL=String.raw`
CREATE OR REPLACE FUNCTION md_object_access_fast(t uuid,u uuid,obj text,act text)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((
  SELECT EXISTS(SELECT 1 FROM md_object_definitions o WHERE o.tenant_id=t AND o.api_name=obj AND o.deleted_at IS NULL)
   AND md_rbac_allowed(t,u,obj,act)
   AND NOT EXISTS(SELECT 1 FROM md_permission_rules pr WHERE pr.tenant_id=t AND pr.resource LIKE 'Record:%')
   AND NOT EXISTS(SELECT 1 FROM md_record_policies rp WHERE rp.tenant_id=t AND rp.object_api=obj
    AND rp.kind='restriction' AND rp.enabled)
   AND NOT EXISTS(SELECT 1 FROM md_field_definitions master WHERE master.tenant_id=t AND master.object_api=obj
    AND master.relationship_type='Master-Detail' AND master.deleted_at IS NULL)
   AND (scope.value IS NULL OR scope.value='all')
   AND (scope.value='all'
    OR md_rbac_allowed(t,u,obj,'modifyAll') OR md_rbac_allowed(t,u,'Record','modifyAll')
    OR (act='read' AND (md_rbac_allowed(t,u,obj,'viewAll') OR md_rbac_allowed(t,u,'Record','viewAll')))
    OR (act='read' AND setting.default_access IN ('Public Read Only','Public Read/Write'))
    OR (act='edit' AND setting.default_access='Public Read/Write'))
  FROM md_users usr
  CROSS JOIN LATERAL (SELECT md_effective_reporting_scope(t,u,obj) AS value) scope
  LEFT JOIN md_sharing_settings setting ON setting.tenant_id=t AND setting.object_api=obj
  WHERE usr.tenant_id=t AND usr.id=u AND usr.enabled AND usr.user_type='internal'
 ),false)
$$;
`;
/**
 * The same predicate as fastRecordAccess(), for a caller that already asked
 * md_object_access_fast() once for this user and Object (a page action does: the answer is the
 * same for every record of the Object). `fastParam` is a boolean query parameter.
 */
export function decidedRecordAccess(tenant:string,user:string,act:'read'|'edit'|'delete',
 alias:string,fastParam:string){
 if(!/^\$\d+$/.test(tenant)||!/^\$\d+$/.test(user)||!/^\$\d+$/.test(fastParam)||!/^[a-z]+$/.test(alias))
  throw Error('Invalid access parameters');
 const fast=act==='delete'?'true':`NOT ${alias}.is_deleted`;
 const typeCheck=act==='read'
  ?` AND (${alias}.record_type_id IS NULL OR md_rbac_allowed(${tenant},${user},'RecordType:'||${alias}.object_api||'.'||${alias}.record_type_id,'read'))`
  :'';
 return `(CASE WHEN ${fastParam}::boolean THEN (${fast}${typeCheck})`
  +` ELSE md_record_access(${tenant},${user},${alias}.id,'${act}') END)`;
}

/** An Object name written into SQL as text (checked: letters, digits and _ only). */
const objectText=(object:string)=>{
 if(!/^[A-Za-z][A-Za-z0-9_]{0,199}$/.test(object))throw Error('Invalid access parameters');
 return "'"+object+"'";
};
/**
 * May this user read the row's record type? The answer is the same for every row of one record
 * type, but it was asked again for EVERY row (~0.7 ms a row: 0.5 s over 700 invoices, and more
 * with every sale). With `object` (SQL text of the Object the rows are of) each record type of the
 * Object is asked once per statement; a type the Object does not list is still asked row by row.
 */
function recordTypeRead(tenant:string,user:string,alias:string,object?:string){
 const each=`md_rbac_allowed(${tenant},${user},'RecordType:'||${alias}.object_api||'.'||${alias}.record_type_id,'read')`;
 if(!object)return `(${alias}.record_type_id IS NULL OR ${each})`;
 const types=(where:string)=>`(SELECT COALESCE(array_agg(rt.record_type_id::text),ARRAY[]::text[])
   FROM md_object_record_types rt WHERE rt.tenant_id=${tenant} AND rt.object_api=${object}${where})::text[]`;
 return `(CASE WHEN ${alias}.record_type_id IS NULL THEN true
  WHEN ${alias}.object_api=${object} AND ${alias}.record_type_id::text=ANY(${types('')})
   THEN ${alias}.record_type_id::text=ANY(${types(` AND md_rbac_allowed(${tenant},${user},'RecordType:'||rt.object_api||'.'||rt.record_type_id,'read')`)})
  ELSE ${each} END)`;
}
/** Row predicate for alias r when the query's CTE "access_fast" holds md_object_access_fast().
 * `object`: the query parameter ($n) holding the Object all rows are of (record types asked once). */
export function fastRecordAccess(tenant:string,user:string,act:'read'|'edit'|'delete',alias='r',object?:string){
 if(!/^\$\d+$/.test(tenant)||!/^\$\d+$/.test(user)||!/^[a-z]+$/.test(alias)||(object!==undefined&&!/^\$\d+$/.test(object)))
  throw Error('Invalid access parameters');
 return `(CASE WHEN (SELECT fast FROM access_fast) THEN (${act==='delete'?'true':`NOT ${alias}.is_deleted`}
  AND ${recordTypeRead(tenant,user,alias,object)})
  ELSE md_record_access(${tenant},${user},${alias}.id,'${act}') END)`;
}
/**
 * Read access to the record a lookup points at (a filter such as Invoice.InvoiceDate on invoice
 * lines), for alias `rel`. md_record_access() for every line's invoice took over 4 s on a few
 * thousand lines; when md_object_access_fast() says the Object's rows are all alike for this user
 * (asked once per statement) only the deleted mark and the record type are left to check.
 */
export function relatedRecordAccess(tenant:string,user:string,object:string,alias='rel'){
 if(!/^\$\d+$/.test(tenant)||!/^\$\d+$/.test(user)||!/^[a-z]+$/.test(alias))throw Error('Invalid access parameters');
 const name=objectText(object);
 return `(CASE WHEN ${alias}.object_api=${name} AND (SELECT md_object_access_fast(${tenant},${user},${name},'read'))
  THEN (NOT ${alias}.is_deleted AND ${recordTypeRead(tenant,user,alias,name)})
  ELSE md_record_access(${tenant},${user},${alias}.id,'read') END)`;
}
