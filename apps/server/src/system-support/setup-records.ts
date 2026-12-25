import {holdsReservedPermissionSet} from '../system-files/platform-tenant-service.js';
import {assertMetadataPackageEditable} from './metadata-package-service.js';
import {compileRecordFilters} from '../object-engine/QueryBuilder.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {RecordListOptions} from '../system-files/record-engine.js';
import {resetRecordReadScope} from './record-read-scope.js';
import {clearRequestRbacMemo} from './audit-context.js';

// Existing setup tables use composite primary keys. The record API needs a stable UUID.
const recordId=(key:string)=>`overlay(overlay(md5(${key}) placing '8' from 13 for 1) placing '8' from 17 for 1)::uuid`;
const customId=recordId("tenant_id::text||':permission:'||name");
const assignmentId=recordId("tenant_id::text||':assignment:'||user_id::text||permission_set_id::text");
const grantId=recordId("tenant_id::text||':grant:'||permission_set_id::text||resource");
const objectAccessId=recordId("s.tenant_id::text||':object-access:'||s.id::text||':'||o.api_name");
const fieldAccessId=recordId("s.tenant_id::text||':field-access:'||s.id::text||':'||f.object_api||'.'||f.api_name");
/** A role's right on a resource, as the evaluator decides it for that role alone: an allow
 * (exact or *) and no deny. The toggle grid shows what the role really gives. */
const right=(resource:string,action:string)=>`(EXISTS(SELECT 1 FROM md_permission_rules r WHERE r.tenant_id=s.tenant_id
  AND r.permission_set_id=s.id AND r.resource IN(${resource},'*') AND r.action IN('${action}','*') AND r.effect='allow')
 AND NOT EXISTS(SELECT 1 FROM md_permission_rules r WHERE r.tenant_id=s.tenant_id
  AND r.permission_set_id=s.id AND r.resource IN(${resource},'*') AND r.action IN('${action}','*') AND r.effect='deny'))`;
const names=`SELECT name FROM md_custom_permission_definitions WHERE tenant_id=$1
 UNION SELECT substr(resource,18) FROM md_permission_rules WHERE tenant_id=$1 AND resource LIKE 'CustomPermission:%'`;
const sources={
 PermissionSet:`SELECT id AS "Id",api_name AS "Name",COALESCE(label,api_name) AS "Label",description AS "Description"
  FROM md_permission_sets WHERE tenant_id=$1`,
 CustomPermission:`SELECT ${customId} AS "Id",name AS "Name",regexp_replace(replace(name,'_',' '),'([a-z])([A-Z])','\\1 \\2','g') AS "Label",app AS "App"
  FROM (SELECT $1::uuid AS tenant_id,n.name,(SELECT d.app_api FROM md_custom_permission_definitions d
   WHERE d.tenant_id=$1 AND d.name=n.name) AS app FROM (${names}) n) p`,
 UserPermissionSet:`SELECT ${assignmentId} AS "Id",user_id AS "User",permission_set_id AS "PermissionSet"
  FROM md_permission_assignments WHERE tenant_id=$1`,
 PermissionSetCustomPermission:`SELECT ${grantId} AS "Id",permission_set_id AS "PermissionSet",${customId} AS "CustomPermission"
  FROM (SELECT *,substr(resource,18) AS name FROM md_permission_rules WHERE tenant_id=$1 AND resource LIKE 'CustomPermission:%'
  AND action='read' AND effect='allow') r`,
 // One row per role and Object: Read / Create / Edit / Delete (toggle grids in any app).
 ObjectAccess:`SELECT ${objectAccessId} AS "Id",s.id AS "PermissionSet",o.api_name AS "Object",
  ${right('o.api_name','read')} AS "Read",${right('o.api_name','create')} AS "Create",
  ${right('o.api_name','edit')} AS "Edit",${right('o.api_name','delete')} AS "Delete"
  FROM md_permission_sets s JOIN md_object_definitions o ON o.tenant_id=s.tenant_id AND o.deleted_at IS NULL
  WHERE s.tenant_id=$1`,
 // One row per role and field: Read / Edit.
 FieldAccess:`SELECT ${fieldAccessId} AS "Id",s.id AS "PermissionSet",f.object_api AS "Object",f.api_name AS "Field",
  ${right("f.object_api||'.'||f.api_name",'read')} AS "Read",${right("f.object_api||'.'||f.api_name",'edit')} AS "Edit"
  FROM md_permission_sets s JOIN md_field_definitions f ON f.tenant_id=s.tenant_id AND f.deleted_at IS NULL
  WHERE s.tenant_id=$1`
};
/** Each setup Object's fields and kinds (filters compare with the right type). */
const shapes:Record<string,Record<string,'text'|'reference'|'boolean'>>={
 PermissionSet:{Id:'text',Name:'text',Label:'text',Description:'text'},
 CustomPermission:{Id:'text',Name:'text',Label:'text',App:'text'},
 UserPermissionSet:{Id:'text',User:'reference',PermissionSet:'reference'},
 PermissionSetCustomPermission:{Id:'text',PermissionSet:'reference',CustomPermission:'reference'},
 ObjectAccess:{Id:'text',PermissionSet:'reference',Object:'text',Read:'boolean',Create:'boolean',Edit:'boolean',Delete:'boolean'},
 FieldAccess:{Id:'text',PermissionSet:'reference',Object:'text',Field:'text',Read:'boolean',Edit:'boolean'}
};
/** The rights each access Object toggles, and the rule action each one writes. */
const ACCESS_RIGHTS:Record<'ObjectAccess'|'FieldAccess',Record<string,string>>={
 ObjectAccess:{Read:'read',Create:'create',Edit:'edit',Delete:'delete'},
 FieldAccess:{Read:'read',Edit:'edit'}
};
type ObjectName=keyof typeof sources;
export const setupObject=(name:string):name is ObjectName=>Object.hasOwn(sources,name);
export async function setupRecords(db:Pick<SqlPersistence,'query'>,rbac:RbacEngine,tenant:string,user:string,name:ObjectName,limit:number,offset:number,options:RecordListOptions={},id?:string){
 await rbac.require(tenant,user,name,'read');
 const fields=Object.keys(shapes[name]);
 const allowed=await rbac.allowedMany(tenant,user,fields.map(f=>({resource:name+'.'+f,action:'read'})));
 const readable=fields.filter((f,i)=>f==='Id'||allowed[i]);
 const column=(key:string)=>{if(!readable.includes(key))throw Error('Invalid setup record field');return '"'+key+'"';};
 const args:unknown[]=[tenant],conditions:string[]=[];
 const param=(value:unknown)=>{args.push(value);return '$'+args.length;};
 if(id)conditions.push('"Id"='+param(id));
 if(options.relatedField)conditions.push(column(options.relatedField)+'='+param(options.relatedId));
 if(options.filterField)conditions.push(column(options.filterField)+'::text='+param(options.filterValue));
 if(options.search){const search=param('%'+options.search+'%');conditions.push('('+readable.map(f=>column(f)+'::text ILIKE '+search).join(' OR ')+')');}
 if(options.filters?.length){
  const metadata=new Map(readable.map(f=>[f,{api_name:f,data_type:shapes[name][f],
   nativeValue:'r.'+column(f),nativeText:'r.'+column(f)+'::text'}]));
  const built=compileRecordFilters(options.filters,options.filterLogic,metadata,args.length+1);
  conditions.push(built.predicate.replace(/\br\.id\b/g,'r."Id"'));args.push(...built.parameters);
 }
 if(options.scope&&options.scope!=='all'||options.filterOperator&&options.filterOperator!=='Equals')
  throw Error('Unsupported setup record filter');
 const field=options.sortField??'Id',direction=options.sortDirection??'asc',sort=column(field);
 const comparison=direction==='desc'?'<':'>';
 const base='SELECT '+readable.map(column).join(',')+',count(*) over() AS total FROM ('+sources[name]+') r'+(conditions.length?' WHERE '+conditions.join(' AND '):'');
 let after='';
 if(options.cursor){
  const cursor=options.cursor;
  if((cursor.field??'Id')!==field||cursor.direction!==direction)throw Error('Invalid setup record cursor');
  const cursorId=param(cursor.id),value=param(cursor.value);
  after=' WHERE ('+sort+'::text '+comparison+' '+value+' OR ('+sort+'::text IS NOT DISTINCT FROM '+value+' AND "Id">'+cursorId+'::uuid))';
 }
 const sql='SELECT * FROM ('+base+') page'+after+' ORDER BY '+sort+' '+direction+',"Id" ASC LIMIT '+param(Math.min(100,Math.max(1,limit)))+' OFFSET '+param(options.cursor?0:Math.max(0,offset));
 const {rows}=await db.query(sql,args);
 const last=rows.at(-1);
 const nextCursor=last?Buffer.from(JSON.stringify({field:options.sortField??null,direction,value:last[field]==null?null:String(last[field]),id:last.Id})).toString('base64url'):undefined;
 return {nextCursor,records:rows.map(({total,...row})=>row),total:Number(rows[0]?.total??0)};
}
export async function changeSetupRecord(db:SqlPersistence,rbac:RbacEngine,tenant:string,user:string,name:ObjectName,values:Record<string,unknown>|null,id?:string){
 if(name==='CustomPermission'&&values)return createCustomPermission(db,rbac,tenant,user,values);
 if(name!=='UserPermissionSet'&&name!=='PermissionSetCustomPermission')throw Error('Read-only setup object');
 return db.transaction(async client=>{
  await client.query('SELECT id FROM md_tenants WHERE id=$1 FOR UPDATE',[tenant]);
  resetRecordReadScope();clearRequestRbacMemo();
  await rbac.require(tenant,user,'SystemPermission:ManageUsers','read');
  const key=name==='UserPermissionSet'?'User':'CustomPermission';
  if(values && (Object.keys(values).length!==2||typeof values.PermissionSet!=='string'||typeof values[key]!=='string'))throw Error('Invalid permission assignment');
  const link=values??(await client.query('SELECT * FROM ('+sources[name]+') links WHERE "Id"=$2',[tenant,id])).rows[0];
  if(!link)throw Error('Setup record not found');
  const set=(await client.query('SELECT api_name,navigation_default_access FROM md_permission_sets WHERE tenant_id=$1 AND id=$2',[tenant,link.PermissionSet])).rows[0];
  const policy=set?.api_name;
  if(!policy)throw Error('Unknown permission set');
  if((policy==='OneEngine'||policy==='PlatformDeveloper')&&!await holdsReservedPermissionSet(client,tenant,user,policy))throw Error('Reserved permission set');
  if(name==='UserPermissionSet'){
   if(link.User===user)throw Error('Cannot change own permission set assignment');
   const rules=await client.query('SELECT resource,action FROM md_permission_rules WHERE tenant_id=$1 AND permission_set_id=$2 AND effect=$3 AND resource NOT LIKE \'Offline:%\'',[tenant,link.PermissionSet,values?'allow':'deny']);
   const checks=rules.rows.map(r=>({resource:String(r.resource),action:String(r.action)}));
   if(values&&set.navigation_default_access==='Allow')checks.push({resource:'App:*',action:'read'},{resource:'Tab:*',action:'read'});
   // Broad grants can intersect a more specific deny or a muted group permission.
   for(const rule of [...checks]){
    if(!['*','Flow','App:*','Tab:*'].includes(rule.resource)&&rule.action!=='*')continue;
    const exceptions=await client.query<{resource:string;action:string}>(`SELECT DISTINCT resource,action FROM (
      SELECT resource,action FROM md_permission_rules WHERE tenant_id=$1 AND effect='deny' AND resource NOT LIKE 'Offline:%'
      UNION SELECT resource,action FROM md_permission_group_mutes WHERE tenant_id=$1
     ) exceptions WHERE ($2='*' OR resource IN('*',$2) OR ($2='Flow' AND resource LIKE 'Flow:%')
      OR ($2 IN('App:*','Tab:*') AND split_part(resource,':',1)=split_part($2,':',1)))
      AND ($3='*' OR action IN('*',$3))`,[tenant,rule.resource,rule.action]);
    for(const exception of exceptions.rows)checks.push({resource:exception.resource==='*'?rule.resource:exception.resource,action:exception.action==='*'?rule.action:exception.action});
   }
   if((await rbac.allowedMany(tenant,user,checks)).some(allowed=>!allowed))throw Error('Permission denied');
  }else{
   const permission=(await client.query('SELECT "Name" FROM ('+sources.CustomPermission+') permissions WHERE "Id"=$2',[tenant,link.CustomPermission])).rows[0];
   if(!permission)throw Error('Unknown custom permission');
   await rbac.require(tenant,user,'CustomPermission:'+permission.Name,'read');
  }
  let result;
  if(values){
   if(name==='UserPermissionSet')result=await client.query(`INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id)
    VALUES($1,$2,$3) RETURNING ${assignmentId} AS id`,[tenant,values.User,values.PermissionSet]);
   else result=await client.query(`INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect)
    SELECT $1,$3,'CustomPermission:'||"Name",'read','allow' FROM (${sources.CustomPermission}) c WHERE "Id"=$2
    RETURNING ${grantId} AS id`,[tenant,values.CustomPermission,values.PermissionSet]);
  }else if(name==='UserPermissionSet')result=await client.query(`DELETE FROM md_permission_assignments WHERE tenant_id=$1 AND ${assignmentId}=$2 RETURNING ${assignmentId} AS id`,[tenant,id]);
  else result=await client.query(`DELETE FROM md_permission_rules WHERE tenant_id=$1 AND resource LIKE 'CustomPermission:%'
   AND action='read' AND effect='allow' AND ${grantId}=$2 RETURNING ${grantId} AS id`,[tenant,id]);
  if(!result.rows.length)throw Error('Setup record not found');
  resetRecordReadScope();clearRequestRbacMemo();
  await client.query('INSERT INTO md_rbac_revisions(tenant_id,revision) VALUES($1,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=md_rbac_revisions.revision+1',[tenant]);
  await client.query("INSERT INTO md_security_events(tenant_id,actor_user_id,subject_user_id,action,details) VALUES($1,$2,$3,'rbac.policies.update',$4)",[tenant,user,link.User??null,JSON.stringify({object:name,operation:values?'assign':'revoke',permissionSetId:link.PermissionSet,customPermissionId:link.CustomPermission})]);
  return String(result.rows[0].id);
 });
}

const permissionName=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** The app a custom permission belongs to: a real app of this tenant, or blank = every app. */
async function permissionApp(client:Pick<SqlPersistence,'query'>,tenant:string,value:unknown):Promise<string|null>{
 if(value===undefined||value===null||value==='')return null;
 const found=typeof value==='string'?(await client.query<{api_name:string}>(`SELECT api_name FROM (
   SELECT COALESCE(m.api_name,a.api_name) AS api_name FROM md_apps a JOIN md_app_installations i ON i.app_id=a.id AND i.tenant_id=$1
    LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
   UNION SELECT api_name FROM md_tenant_app_metadata WHERE tenant_id=$1) apps
  WHERE lower(api_name)=lower($2) LIMIT 1`,[tenant,value])).rows[0]:undefined;
 if(!found)throw Error('App must be the API name of an app you have, or blank for every app');
 return found.api_name;
}
/** Move a custom permission to an app: UPDATERECORD(CustomPermission, id, App, "MyApp"). Its name
 * stays: pages and roles use it. */
export async function updateCustomPermission(db:SqlPersistence,rbac:RbacEngine,tenant:string,user:string,id:string,values:Record<string,unknown>){
 if(Object.keys(values).length!==1||!Object.hasOwn(values,'App'))throw Error('Only the App of a custom permission can be changed');
 return db.transaction(async client=>{
  resetRecordReadScope();clearRequestRbacMemo();
  await rbac.require(tenant,user,'Security','manage');
  const row=(await client.query(`SELECT "Name" FROM (${sources.CustomPermission}) c WHERE "Id"=$2`,[tenant,id])).rows[0];
  if(!row)throw Error('Setup record not found');
  const app=await permissionApp(client as never,tenant,values.App);
  await client.query(`INSERT INTO md_custom_permission_definitions(tenant_id,name,app_api) VALUES($1,$2,$3)
   ON CONFLICT(tenant_id,name) DO UPDATE SET app_api=EXCLUDED.app_api`,[tenant,row.Name,app]);
  await client.query("INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,'rbac.custom-permission.update',$3)",
   [tenant,user,JSON.stringify({name:row.Name,app})]);
 });
}
/** A new Custom Permission (Till_Refund...), optionally of one app: pages check it with
 * @ThisTenant.Permission.<Name>; roles get it through PermissionSetCustomPermission. */
async function createCustomPermission(db:SqlPersistence,rbac:RbacEngine,tenant:string,user:string,values:Record<string,unknown>){
 const keys=Object.keys(values).filter(key=>key!=='Label'&&key!=='App');
 if(keys.length!==1||keys[0]!=='Name'||typeof values.Name!=='string'||!permissionName.test(values.Name))
  throw Error('A custom permission needs a Name: letters, digits and _ (e.g. Till_Refund)');
 return db.transaction(async client=>{
  resetRecordReadScope();clearRequestRbacMemo();
  await rbac.require(tenant,user,'Security','manage');
  const app=await permissionApp(client as never,tenant,values.App);
  const added=await client.query(`INSERT INTO md_custom_permission_definitions(tenant_id,name,app_api) VALUES($1,$2,$3)
   ON CONFLICT DO NOTHING RETURNING name`,[tenant,values.Name,app]);
  if(!added.rowCount)throw Error('That custom permission already exists');
  await client.query("INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,'rbac.custom-permission.create',$3)",
   [tenant,user,JSON.stringify({name:values.Name,app})]);
  const {rows}=await client.query(`SELECT "Id" FROM (${sources.CustomPermission}) c WHERE "Name"=$2`,[tenant,values.Name]);
  return String(rows[0].Id);
 });
}

/** The setup Objects whose rows can be edited (toggled) with UPDATERECORD. */
export const editableSetupObject=(name:string):name is 'ObjectAccess'|'FieldAccess'=>name==='ObjectAccess'||name==='FieldAccess';
/**
 * Toggle a role's rights: UPDATERECORD(ObjectAccess, id, Read, TRUE, Edit, FALSE) or
 * UPDATERECORD(FieldAccess, id, Read, FALSE). On = an allow rule (a deny on it is removed);
 * off = its allow rule is removed, and a deny is added when a wider rule (*) would still allow it.
 * Only users with Manage Users may do it, never on their own reserved roles, and nobody can
 * give a right they do not have themselves.
 */
export async function updateSetupAccess(db:SqlPersistence,rbac:RbacEngine,tenant:string,user:string,
 name:'ObjectAccess'|'FieldAccess',id:string,values:Record<string,unknown>){
 const rights=ACCESS_RIGHTS[name];
 const changes=Object.entries(values);
 if(!changes.length||changes.some(([key,value])=>!Object.hasOwn(rights,key)||typeof value!=='boolean'))
  throw Error(name+' changes only '+Object.keys(rights).join(', ')+' (TRUE or FALSE)');
 return db.transaction(async client=>{
  await client.query('SELECT id FROM md_tenants WHERE id=$1 FOR UPDATE',[tenant]);
  resetRecordReadScope();clearRequestRbacMemo();
  await rbac.require(tenant,user,'SystemPermission:ManageUsers','read');
  const row=(await client.query('SELECT * FROM ('+sources[name]+') access WHERE "Id"=$2',[tenant,id])).rows[0];
  if(!row)throw Error('Setup record not found');
  const set=(await client.query('SELECT api_name FROM md_permission_sets WHERE tenant_id=$1 AND id=$2',[tenant,row.PermissionSet])).rows[0];
  if(!set)throw Error('Unknown permission set');
  if((set.api_name==='OneEngine'||set.api_name==='PlatformDeveloper')&&!await holdsReservedPermissionSet(client,tenant,user,set.api_name))
   throw Error('Reserved permission set');
  await assertMetadataPackageEditable(db,tenant,'permission-set',String(set.api_name));
  const resource=name==='ObjectAccess'?String(row.Object):String(row.Object)+'.'+String(row.Field);
  for(const [key,on] of changes){
   const action=rights[key];
   // Nobody gives a right they do not have themselves.
   if(on)await rbac.require(tenant,user,resource,action);
   await client.query(`DELETE FROM md_permission_rules WHERE tenant_id=$1 AND permission_set_id=$2 AND resource=$3 AND action=$4`,
    [tenant,row.PermissionSet,resource,action]);
   if(on)await client.query(`INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,'allow')`,
    [tenant,row.PermissionSet,resource,action]);
   else{
    const wider=await client.query(`SELECT 1 FROM md_permission_rules WHERE tenant_id=$1 AND permission_set_id=$2
     AND resource IN($3,'*') AND action IN($4,'*') AND effect='allow' LIMIT 1`,[tenant,row.PermissionSet,resource,action]);
    if(wider.rowCount)await client.query(`INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,'deny')`,
     [tenant,row.PermissionSet,resource,action]);
   }
  }
  resetRecordReadScope();clearRequestRbacMemo();
  await client.query('INSERT INTO md_rbac_revisions(tenant_id,revision) VALUES($1,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=md_rbac_revisions.revision+1',[tenant]);
  await client.query("INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,'rbac.policies.update',$3)",
   [tenant,user,JSON.stringify({object:name,operation:'toggle',permissionSetId:row.PermissionSet,resource,changes:values})]);
 });
}
