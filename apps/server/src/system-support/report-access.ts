/**
 * Who may see and change one saved report of an app (any app, per tenant).
 *
 *  - Owner: the person who made the report (or was given it). The owner can always edit it.
 *  - Report managers: people who manage the app, or have the custom permission ManageReports.
 *    They can edit every report of the app, move reports between folders and give a report
 *    to another owner.
 *  - Report creators: people with the custom permission CreateReports. They can make new
 *    reports, and edit the ones they own or were given edit access to.
 *  - Visibility: 'app' = everyone who can open the app can view it; 'private' = only the owner,
 *    report managers and the people it is shared with.
 *  - Shares: a user, a role or a permission set, each with read or edit access.
 *
 * Every run still reads records as the signed-in person (their Object, field and record access).
 */
export const REPORT_ACCESS_DDL=`
ALTER TABLE md_app_reports ADD COLUMN IF NOT EXISTS owner_id uuid;
ALTER TABLE md_app_reports ADD COLUMN IF NOT EXISTS folder text NOT NULL DEFAULT '';
ALTER TABLE md_app_reports ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'app';
DO $$BEGIN
 ALTER TABLE md_app_reports ADD CONSTRAINT md_app_reports_visibility CHECK (visibility IN ('app','private'));
EXCEPTION WHEN duplicate_object THEN NULL; END$$;
DO $$BEGIN
 ALTER TABLE md_app_reports ADD CONSTRAINT md_app_reports_folder CHECK (length(folder)<=80);
EXCEPTION WHEN duplicate_object THEN NULL; END$$;
UPDATE md_app_reports SET owner_id=updated_by WHERE owner_id IS NULL AND updated_by IS NOT NULL;
CREATE TABLE IF NOT EXISTS md_app_report_folders(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api,name));
CREATE UNIQUE INDEX IF NOT EXISTS md_app_report_folders_name ON md_app_report_folders(tenant_id,app_api,lower(name));
CREATE TABLE IF NOT EXISTS md_app_report_shares(
 tenant_id uuid NOT NULL, app_api text NOT NULL, report_name text NOT NULL,
 principal_type text NOT NULL CHECK (principal_type IN ('user','role','permission_set')),
 principal text NOT NULL CHECK (length(principal) BETWEEN 1 AND 120),
 access text NOT NULL CHECK (access IN ('read','edit')),
 PRIMARY KEY(tenant_id,app_api,report_name,principal_type,principal),
 FOREIGN KEY(tenant_id,app_api,report_name) REFERENCES md_app_reports(tenant_id,app_api,name) ON DELETE CASCADE ON UPDATE CASCADE);
`;

export const MANAGE_REPORTS_PERMISSION='ManageReports';
export const CREATE_REPORTS_PERMISSION='CreateReports';
export const MAX_REPORT_SHARES=50;
export const MAX_REPORT_FOLDERS=100;
export const REPORT_FOLDER_NAME=/^[^\u0000-\u001f<>]{1,80}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const API_NAME=/^[A-Za-z][A-Za-z0-9_]{0,119}$/;

export type ReportVisibility='app'|'private';
export type ReportShareType='user'|'role'|'permission_set';
export type ReportShare={type:ReportShareType;principal:string;access:'read'|'edit'};
export type ReportAccessLevel='none'|'read'|'edit';
/** What the signed-in person is: their user id, whether they manage reports, and who they are for shares. */
export type ReportActorRights={userId:string;manager:boolean;creator:boolean;principals:ReadonlySet<string>};
export type ReportAccessFacts={ownerId:string|null;visibility:ReportVisibility;shares:readonly ReportShare[]};

/** The key a share matches: user:<id>, role:<ApiName>, permission_set:<ApiName>. */
export const shareKey=(type:ReportShareType,principal:string)=>type+':'+(type==='user'?principal.toLowerCase():principal);

export function reportAccess(actor:ReportActorRights,report:ReportAccessFacts):ReportAccessLevel{
 if(actor.manager)return 'edit';
 if(report.ownerId&&report.ownerId.toLowerCase()===actor.userId.toLowerCase())return 'edit';
 let level:ReportAccessLevel=report.visibility==='app'?'read':'none';
 for(const share of report.shares){
  if(!actor.principals.has(shareKey(share.type,share.principal)))continue;
  if(share.access==='edit')return 'edit';
  level='read';
 }
 return level;
}

export class ReportAccessError extends Error{}
function fail(message:string):never{throw new ReportAccessError(message);}

export function parseVisibility(value:unknown):ReportVisibility{
 if(value!=='app'&&value!=='private')fail('Visibility is app or private');
 return value;
}
export function parseFolderName(value:unknown,allowBlank:boolean):string{
 if(value===undefined||value===null)return '';
 if(typeof value!=='string')fail('A folder name must be text');
 const name=value.trim();
 if(!name){if(allowBlank)return '';fail('Give the folder a name');}
 if(!REPORT_FOLDER_NAME.test(name))fail('A folder name has 1 to 80 characters, without < or >');
 return name;
}
/** Check a share list sent by the Report Builder (their names are checked against the tenant later). */
export function parseShares(value:unknown):ReportShare[]{
 if(!Array.isArray(value))fail('Invalid shares');
 if(value.length>MAX_REPORT_SHARES)fail('A report can be shared with at most '+MAX_REPORT_SHARES+' people, roles or permission sets');
 const seen=new Set<string>();
 return value.map(raw=>{
  if(!raw||typeof raw!=='object')fail('Invalid share');
  const item=raw as Record<string,unknown>;
  const type=item.type;
  if(type!=='user'&&type!=='role'&&type!=='permission_set')fail('A share is with a user, a role or a permission set');
  const principal=typeof item.principal==='string'?item.principal.trim():'';
  if(type==='user'?!UUID.test(principal):!API_NAME.test(principal))fail('Invalid '+type.replace('_',' ')+': '+principal);
  const access=item.access===undefined?'read':item.access;
  if(access!=='read'&&access!=='edit')fail('Access is read or edit');
  const key=shareKey(type,principal);
  if(seen.has(key))fail('Shared twice with the same '+type.replace('_',' ')+': '+principal);
  seen.add(key);
  return {type,principal:type==='user'?principal.toLowerCase():principal,access};
 });
}

/** The actor's share keys: themselves, their own roles and every permission set they hold. */
export const ACTOR_PRINCIPALS_SQL=`
SELECT 'role:'||r.api_name AS key FROM md_user_roles ur
 JOIN md_roles r ON r.tenant_id=ur.tenant_id AND r.id=ur.role_id
 WHERE ur.tenant_id=$1 AND ur.user_id=$2
UNION
SELECT 'permission_set:'||p.api_name FROM md_permission_sets p WHERE p.tenant_id=$1 AND p.id IN(
 SELECT permission_set_id FROM md_permission_assignments WHERE tenant_id=$1 AND user_id=$2
 UNION SELECT rp.permission_set_id FROM md_user_roles ur
  JOIN md_role_permission_sets rp ON rp.tenant_id=ur.tenant_id AND rp.role_id=ur.role_id
  WHERE ur.tenant_id=$1 AND ur.user_id=$2
 UNION SELECT pp.permission_set_id FROM md_user_profiles up
  JOIN md_profile_permission_sets pp ON pp.tenant_id=up.tenant_id AND pp.profile_id=up.profile_id
  WHERE up.tenant_id=$1 AND up.user_id=$2
 UNION SELECT gs.permission_set_id FROM md_user_permission_groups ug
  JOIN md_permission_group_sets gs ON gs.tenant_id=ug.tenant_id AND gs.group_id=ug.group_id
  WHERE ug.tenant_id=$1 AND ug.user_id=$2)`;
