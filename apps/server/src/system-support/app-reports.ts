import type {Express} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {validAggregateTimeZone} from '../system-files/record-engine.js';
import {authenticated,wrap,api} from '../api/ApiAuthenticationGuard.js';
import {UserActionError} from './screen-pairing-service.js';
import {MAX_REPORTS_PER_APP,REPORT_NAME,ReportError,parseReportDefinition,reportInputs,
 type ReportBlock,type ReportDefinition} from './report-definition.js';
import {REPORT_EXPORT_ROWS,REPORT_SCREEN_ROWS,runReport,type ReportObjectMeta,type ReportReader} from './report-runner.js';
import {reportCsv,reportFileName,reportXlsx} from './report-export.js';
import {ACTOR_PRINCIPALS_SQL,CREATE_REPORTS_PERMISSION,MAX_REPORT_FOLDERS,MANAGE_REPORTS_PERMISSION,ReportAccessError,parseFolderName,
 parseShares,parseVisibility,reportAccess,shareKey,type ReportAccessFacts,type ReportAccessLevel,type ReportActorRights,
 type ReportShare,type ReportShareType,type ReportVisibility} from './report-access.js';

/**
 * Reports of an app (per tenant): saved with the Smart Report Builder, shown with it or with
 * any Table, Chart or Label of the app (@Reports.<app>.<Name>). Works the same for every app.
 *
 *  GET    /api/metadata/apps/:app/reports                    the reports this person can see
 *  GET    /api/metadata/apps/:app/reports/:name              one report's definition (read access)
 *  PUT    /api/metadata/apps/:app/reports/:name              save (edit access; a new one: report creators)
 *  DELETE /api/metadata/apps/:app/reports/:name              delete (edit access)
 *  POST   /api/metadata/apps/:app/reports/:name/run          up to 500 rows + totals of all rows (read access)
 *  POST   /api/metadata/apps/:app/reports/:name/export       every row as .xlsx or .csv (read access)
 *  PUT    /api/metadata/apps/:app/reports/:name/folder       move to a folder (edit access)
 *  GET    /api/metadata/apps/:app/reports/:name/access       visibility, owner and shares (edit access)
 *  PUT    /api/metadata/apps/:app/reports/:name/access       change visibility and shares (edit access)
 *  PUT    /api/metadata/apps/:app/reports/:name/owner        give the report to someone else (owner or report managers)
 *  GET    /api/metadata/apps/:app/report-folders             the app's report folders (App read)
 *  POST   /api/metadata/apps/:app/report-folders             new folder (report creators)
 *  DELETE /api/metadata/apps/:app/report-folders/:folder     delete a folder; its reports become unfiled (report managers)
 *  GET    /api/metadata/apps/:app/report-principals          users, roles and permission sets to share with (builders)
 *  POST   /api/metadata/apps/:app/report-preview             run a report not saved yet (builders)
 *  GET    /api/metadata/apps/:app/report-catalog             Objects and fields to build with (builders)
 *
 * Who may do what is in report-access.ts. Builders: report creators, or anyone who can edit
 * at least one report. Every run reads records as the signed-in person (their Object, field and
 * record access), so two people can see different numbers in the same report.
 */
export {MANAGE_REPORTS_PERMISSION,CREATE_REPORTS_PERMISSION};
type Actor={tenant_id:string;user_id:string};
type ReportRow={name:string;label:string;description:string;kind:string;date_preset:string;date_from:string;date_to:string;
 bucket:string;sort_by:string;sort_dir:string;show_as:string;version:number;updated_at:Date|string;
 owner_id:string|null;owner_name:string|null;folder:string;visibility:string;
 across_bucket:string;subtotals:boolean;show_totals:boolean};
export type ReportListItem={name:string;label:string;description:string;kind:string;showAs:string;inputs:string[];version:number;
 updatedAt:string;folder:string;visibility:ReportVisibility;ownerId:string;ownerName:string;isOwner:boolean;canEdit:boolean};
export type ReportPrincipals={users:Array<{id:string;name:string}>;roles:Array<{apiName:string;label:string}>;
 permissionSets:Array<{apiName:string;label:string}>};

function fail(message:string,status=400):never{throw new UserActionError(message,status);}
/** Report problems a person can fix are shown to them as they are. */
async function friendly<T>(run:()=>Promise<T>):Promise<T>{
 try{return await run();}
 catch(error){
  if(error instanceof ReportError||error instanceof ReportAccessError)fail(error.message);
  if(error instanceof Error&&/^(?:Permission|Field is not readable|Invalid list field|Unknown field|Totals |A date bucket|SUMIFS|AVERAGEIFS|MINIFS|MAXIFS|Object not)/.test(error.message))
   fail(error.message);
  throw error;
 }
}
const notFound=(name:string):never=>fail('Report '+name+' not found in this app',404);
const REPORT_COLUMNS=`r.name,r.label,r.description,r.kind,r.date_preset,r.date_from,r.date_to,r.bucket,r.sort_by,r.sort_dir,
 r.show_as,r.version,r.updated_at,r.owner_id,NULLIF(COALESCE(NULLIF(u.display_name,''),u.email),'') AS owner_name,r.folder,r.visibility,
 r.across_bucket,r.subtotals,r.show_totals`;
const REPORT_FROM=`FROM md_app_reports r LEFT JOIN md_users u ON u.tenant_id=r.tenant_id AND u.id=r.owner_id`;

export class AppReportService{
 constructor(private readonly db:SqlPersistence){}
 private async rows(tenantId:string,appApi:string,name?:string):Promise<ReportRow[]>{
  const {rows}=await this.db.query<ReportRow>(
   `SELECT ${REPORT_COLUMNS} ${REPORT_FROM} WHERE r.tenant_id=$1 AND r.app_api=$2 AND ($3::text IS NULL OR lower(r.name)=lower($3))
    ORDER BY lower(r.label),lower(r.name)`,[tenantId,appApi,name??null]);
  return rows;
 }
 private async shareRows(tenantId:string,appApi:string,name?:string):Promise<Map<string,ReportShare[]>>{
  const {rows}=await this.db.query<{report_name:string;principal_type:ReportShareType;principal:string;access:'read'|'edit'}>(
   `SELECT report_name,principal_type,principal,access FROM md_app_report_shares
    WHERE tenant_id=$1 AND app_api=$2 AND ($3::text IS NULL OR lower(report_name)=lower($3))
    ORDER BY principal_type,principal`,[tenantId,appApi,name??null]);
  const byReport=new Map<string,ReportShare[]>();
  for(const row of rows){
   const key=row.report_name.toLowerCase();
   byReport.set(key,[...(byReport.get(key)??[]),{type:row.principal_type,principal:row.principal,access:row.access}]);
  }
  return byReport;
 }
 private facts(row:ReportRow,shares:Map<string,ReportShare[]>):ReportAccessFacts{
  return {ownerId:row.owner_id,visibility:row.visibility==='private'?'private':'app',shares:shares.get(row.name.toLowerCase())??[]};
 }
 /** The reports this person can see, each with whether they may change it. */
 async list(tenantId:string,appApi:string,rights:ReportActorRights):Promise<ReportListItem[]>{
  const rows=await this.rows(tenantId,appApi);
  if(!rows.length)return [];
  const [shares,inputs]=await Promise.all([this.shareRows(tenantId,appApi),
   this.db.query<{report_name:string;input_name:string}>(
    `SELECT DISTINCT report_name,input_name FROM md_app_report_filters WHERE tenant_id=$1 AND app_api=$2 AND input_name<>''`,[tenantId,appApi])]);
  const byReport=new Map<string,string[]>();
  for(const row of inputs.rows){
   const key=row.report_name.toLowerCase();
   byReport.set(key,[...(byReport.get(key)??[]),row.input_name]);
  }
  return rows.flatMap(row=>{
   const level=reportAccess(rights,this.facts(row,shares));
   if(level==='none')return [];
   return [{name:row.name,label:row.label,description:row.description,kind:row.kind,showAs:row.show_as,
    inputs:['DatePreset','From','To',...(byReport.get(row.name.toLowerCase())??[]).sort()],
    version:row.version,updatedAt:new Date(row.updated_at).toISOString(),folder:row.folder,
    visibility:row.visibility==='private'?'private' as const:'app' as const,ownerId:row.owner_id??'',ownerName:row.owner_name??'',
    isOwner:Boolean(row.owner_id)&&row.owner_id!.toLowerCase()===rights.userId.toLowerCase(),canEdit:level==='edit'}];
  });
 }
 /** This person's access to one report (null when there is no such report). */
 async access(tenantId:string,appApi:string,name:string,rights:ReportActorRights):Promise<{level:ReportAccessLevel;row:ReportRow}|null>{
  const [row]=await this.rows(tenantId,appApi,name);
  if(!row)return null;
  return {level:reportAccess(rights,this.facts(row,await this.shareRows(tenantId,appApi,name))),row};
 }
 /** Read access, or the same "not found" a missing report gives (a hidden report is not shown to exist). */
 async requireRead(tenantId:string,appApi:string,name:string,rights:ReportActorRights){
  const found=await this.access(tenantId,appApi,name,rights);
  if(!found||found.level==='none')return notFound(name);
  return found;
 }
 async requireEdit(tenantId:string,appApi:string,name:string,rights:ReportActorRights){
  const found=await this.requireRead(tenantId,appApi,name,rights);
  if(found.level!=='edit')fail('You can view report '+name+' but not change it',403);
  return found;
 }
 /** Whether this person can edit at least one report of the app. */
 async editsAny(tenantId:string,appApi:string,rights:ReportActorRights):Promise<boolean>{
  if(rights.manager)return true;
  return (await this.list(tenantId,appApi,rights)).some(report=>report.canEdit);
 }
 async get(tenantId:string,appApi:string,name:string):Promise<ReportDefinition>{
  const [row]=await this.rows(tenantId,appApi,name);
  if(!row)notFound(name);
  const [blocks,columns,filters]=await Promise.all([
   this.db.query<{block_no:number;object_api:string;label:string;date_field:string;group_by:string;group_by_2:string;group_by_3:string;across:string}>(
    `SELECT block_no,object_api,label,date_field,group_by,group_by_2,group_by_3,across FROM md_app_report_blocks
     WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3 ORDER BY block_no`,[tenantId,appApi,row.name]),
   this.db.query<{block_no:number;field_path:string;summary:string;label:string}>(
    `SELECT block_no,field_path,summary,label FROM md_app_report_columns
     WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3 ORDER BY block_no,position`,[tenantId,appApi,row.name]),
   this.db.query<{block_no:number;field_path:string;operator:string;value:string;input_name:string}>(
    `SELECT block_no,field_path,operator,value,input_name FROM md_app_report_filters
     WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3 ORDER BY block_no,position`,[tenantId,appApi,row.name])]);
  return {
   name:row.name,label:row.label,description:row.description,kind:row.kind as ReportDefinition['kind'],
   datePreset:row.date_preset as ReportDefinition['datePreset'],dateFrom:row.date_from,dateTo:row.date_to,
   bucket:row.bucket as ReportDefinition['bucket'],sortBy:row.sort_by,sortDir:row.sort_dir as 'asc'|'desc',
   showAs:row.show_as as ReportDefinition['showAs'],version:row.version,updatedAt:new Date(row.updated_at).toISOString(),
   acrossBucket:row.across_bucket as ReportDefinition['bucket'],subtotals:row.subtotals!==false,showTotals:row.show_totals!==false,
   folder:row.folder,visibility:row.visibility==='private'?'private':'app',ownerId:row.owner_id??'',ownerName:row.owner_name??'',
   blocks:blocks.rows.map(block=>({object:block.object_api,label:block.label,dateField:block.date_field,groupBy:block.group_by,
    groupBy2:block.group_by_2,groupBy3:block.group_by_3,across:block.across,
    columns:columns.rows.filter(column=>column.block_no===block.block_no)
     .map(column=>({field:column.field_path,summary:column.summary as ReportBlock['columns'][number]['summary'],label:column.label})),
    filters:filters.rows.filter(filter=>filter.block_no===block.block_no)
     .map(filter=>({field:filter.field_path,operator:filter.operator as ReportBlock['filters'][number]['operator'],
      value:filter.value,input:filter.input_name}))}))
  };
 }
 /**
  * Save one report. `expectedVersion` (when given) stops a save over someone else's newer one.
  * A new report belongs to the person who saves it and goes in `folder` (blank = unfiled).
  */
 async save(tenantId:string,appApi:string,name:string,body:unknown,userId:string):Promise<ReportDefinition>{
  const definition=parseReportDefinition(body,name);
  const expected=(body as {expectedVersion?:unknown}).expectedVersion;
  if(expected!==undefined&&expected!==null&&(!Number.isInteger(expected)||(expected as number)<0))fail('Invalid report version');
  const folder=parseFolderName((body as {folder?:unknown}).folder,true);
  await this.db.transaction(async()=>{
   const {rows:existing}=await this.db.query<{name:string;version:number}>(
    'SELECT name,version FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3) FOR UPDATE',[tenantId,appApi,name]);
   const old=existing[0];
   if(typeof expected==='number'&&(old?.version??0)!==expected)
    fail('Report '+name+' was changed by someone else: open it again to see their change');
   if(!old){
    const {rows:count}=await this.db.query<{n:string}>('SELECT count(*) AS n FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2',[tenantId,appApi]);
    if(Number(count[0]?.n??0)>=MAX_REPORTS_PER_APP)fail('An app can have at most '+MAX_REPORTS_PER_APP+' reports');
   }
   const stored=old?.name??definition.name;
   const values=[tenantId,appApi,stored,definition.label,definition.description,definition.kind,definition.datePreset,
    definition.dateFrom,definition.dateTo,definition.bucket,definition.sortBy,definition.sortDir,definition.showAs,userId,
    definition.acrossBucket??'',definition.subtotals!==false,definition.showTotals!==false];
   if(old)await this.db.query(`UPDATE md_app_reports SET label=$4,description=$5,kind=$6,date_preset=$7,date_from=$8,date_to=$9,
     bucket=$10,sort_by=$11,sort_dir=$12,show_as=$13,version=version+1,updated_by=NULLIF($14,'')::uuid,updated_at=now(),
     across_bucket=$15,subtotals=$16,show_totals=$17
     WHERE tenant_id=$1 AND app_api=$2 AND name=$3`,values);
   else{
    const stored=folder?await this.folderName(tenantId,appApi,folder):'';
    await this.db.query(`INSERT INTO md_app_reports(tenant_id,app_api,name,label,description,kind,date_preset,date_from,date_to,
     bucket,sort_by,sort_dir,show_as,updated_by,across_bucket,subtotals,show_totals,owner_id,folder)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULLIF($14,'')::uuid,$15,$16,$17,NULLIF($14,'')::uuid,$18)`,[...values,stored]);
   }
   // Blocks, columns and filters are written again as a whole (columns and filters cascade).
   await this.db.query('DELETE FROM md_app_report_blocks WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3',[tenantId,appApi,stored]);
   for(const [blockNo,block] of definition.blocks.entries()){
    await this.db.query(`INSERT INTO md_app_report_blocks(tenant_id,app_api,report_name,block_no,object_api,label,date_field,group_by,
     group_by_2,group_by_3,across) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[tenantId,appApi,stored,blockNo,block.object,block.label,
     block.dateField,block.groupBy,block.groupBy2??'',block.groupBy3??'',block.across??'']);
    for(const [position,column] of block.columns.entries())
     await this.db.query(`INSERT INTO md_app_report_columns(tenant_id,app_api,report_name,block_no,position,field_path,summary,label)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[tenantId,appApi,stored,blockNo,position,column.field,column.summary,column.label]);
    for(const [position,filter] of block.filters.entries())
     await this.db.query(`INSERT INTO md_app_report_filters(tenant_id,app_api,report_name,block_no,position,field_path,operator,value,input_name)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[tenantId,appApi,stored,blockNo,position,filter.field,filter.operator,filter.value,filter.input]);
   }
  });
  return this.get(tenantId,appApi,name);
 }
 async remove(tenantId:string,appApi:string,name:string):Promise<void>{
  await this.db.query('DELETE FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3)',[tenantId,appApi,name]);
 }

 /* ---- folders ---- */
 async folders(tenantId:string,appApi:string):Promise<string[]>{
  const {rows}=await this.db.query<{name:string}>(
   'SELECT name FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2 ORDER BY lower(name)',[tenantId,appApi]);
  return rows.map(row=>row.name);
 }
 /** A folder's stored name (letter case as created), or an error when there is no such folder. */
 private async folderName(tenantId:string,appApi:string,name:string):Promise<string>{
  const {rows}=await this.db.query<{name:string}>(
   'SELECT name FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3)',[tenantId,appApi,name]);
  return rows[0]?.name??fail('Folder '+name+' not found in this app',404);
 }
 async createFolder(tenantId:string,appApi:string,raw:unknown,userId:string):Promise<string>{
  const name=parseFolderName(raw,false);
  return this.db.transaction(async()=>{
   const {rows}=await this.db.query<{n:string;same:string}>(
    `SELECT count(*) AS n,count(*) FILTER (WHERE lower(name)=lower($3)) AS same FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2`,
    [tenantId,appApi,name]);
   if(Number(rows[0]?.same??0))fail('There is already a folder called '+name);
   if(Number(rows[0]?.n??0)>=MAX_REPORT_FOLDERS)fail('An app can have at most '+MAX_REPORT_FOLDERS+' report folders');
   await this.db.query(`INSERT INTO md_app_report_folders(tenant_id,app_api,name,created_by) VALUES($1,$2,$3,NULLIF($4,'')::uuid)`,
    [tenantId,appApi,name,userId]);
   return name;
  });
 }
 /** Delete a folder: its reports stay, unfiled. */
 async deleteFolder(tenantId:string,appApi:string,raw:unknown):Promise<void>{
  const name=await this.folderName(tenantId,appApi,parseFolderName(raw,false));
  await this.db.transaction(async()=>{
   await this.db.query(`UPDATE md_app_reports SET folder='' WHERE tenant_id=$1 AND app_api=$2 AND lower(folder)=lower($3)`,[tenantId,appApi,name]);
   await this.db.query('DELETE FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2 AND name=$3',[tenantId,appApi,name]);
  });
 }
 async moveToFolder(tenantId:string,appApi:string,report:string,raw:unknown):Promise<string>{
  const requested=parseFolderName(raw,true);
  const folder=requested?await this.folderName(tenantId,appApi,requested):'';
  await this.db.query('UPDATE md_app_reports SET folder=$4 WHERE tenant_id=$1 AND app_api=$2 AND name=$3',[tenantId,appApi,report,folder]);
  return folder;
 }

 /* ---- sharing and owner ---- */
 async sharing(tenantId:string,appApi:string,report:string):Promise<{visibility:ReportVisibility;ownerId:string;ownerName:string;shares:ReportShare[]}>{
  const [row]=await this.rows(tenantId,appApi,report);
  if(!row)notFound(report);
  return {visibility:row.visibility==='private'?'private':'app',ownerId:row.owner_id??'',ownerName:row.owner_name??'',
   shares:(await this.shareRows(tenantId,appApi,report)).get(row.name.toLowerCase())??[]};
 }
 /** Change who can see a report. Every user, role and permission set named must exist in the tenant. */
 async setSharing(tenantId:string,appApi:string,report:string,body:unknown){
  const input=(body??{}) as Record<string,unknown>;
  const visibility=parseVisibility(input.visibility);
  const shares=parseShares(input.shares??[]);
  await this.checkPrincipals(tenantId,shares);
  await this.db.transaction(async()=>{
   await this.db.query('UPDATE md_app_reports SET visibility=$4 WHERE tenant_id=$1 AND app_api=$2 AND name=$3',[tenantId,appApi,report,visibility]);
   await this.db.query('DELETE FROM md_app_report_shares WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3',[tenantId,appApi,report]);
   for(const share of shares)
    await this.db.query(`INSERT INTO md_app_report_shares(tenant_id,app_api,report_name,principal_type,principal,access)
     VALUES($1,$2,$3,$4,$5,$6)`,[tenantId,appApi,report,share.type,share.principal,share.access]);
  });
  return this.sharing(tenantId,appApi,report);
 }
 private async checkPrincipals(tenantId:string,shares:ReportShare[]){
  const of=(type:ReportShareType)=>shares.filter(share=>share.type===type).map(share=>share.principal);
  const [users,roles,sets]=[of('user'),of('role'),of('permission_set')];
  const found=await this.db.query<{kind:string;key:string}>(
   `SELECT 'user' AS kind,id::text AS key FROM md_users WHERE tenant_id=$1 AND enabled AND id::text=ANY($2::text[])
    UNION ALL SELECT 'role',api_name FROM md_roles WHERE tenant_id=$1 AND api_name=ANY($3::text[])
    UNION ALL SELECT 'permission_set',api_name FROM md_permission_sets WHERE tenant_id=$1 AND api_name=ANY($4::text[])`,
   [tenantId,users,roles,sets]);
  const known=new Set(found.rows.map(row=>shareKey(row.kind as ReportShareType,row.key)));
  const missing=shares.find(share=>!known.has(shareKey(share.type,share.principal)));
  if(missing)fail('No '+missing.type.replace('_',' ')+' '+missing.principal+' in this tenant');
 }
 async setOwner(tenantId:string,appApi:string,report:string,raw:unknown){
  const userId=typeof raw==='string'?raw.trim().toLowerCase():'';
  if(!/^[0-9a-f-]{36}$/.test(userId))fail('Pick the new owner');
  const {rows}=await this.db.query<{id:string}>('SELECT id FROM md_users WHERE tenant_id=$1 AND enabled AND id::text=$2',[tenantId,userId]);
  if(!rows[0])fail('That user is not in this tenant');
  await this.db.query('UPDATE md_app_reports SET owner_id=$4::uuid WHERE tenant_id=$1 AND app_api=$2 AND name=$3',[tenantId,appApi,report,userId]);
  return this.sharing(tenantId,appApi,report);
 }
 /** Users, roles and permission sets a report can be shared with. */
 async principals(tenantId:string):Promise<ReportPrincipals>{
  const [users,roles,sets]=await Promise.all([
   this.db.query<{id:string;name:string}>(`SELECT id::text AS id,COALESCE(NULLIF(display_name,''),email) AS name FROM md_users
    WHERE tenant_id=$1 AND enabled AND user_type='internal' ORDER BY lower(COALESCE(NULLIF(display_name,''),email)) LIMIT 1000`,[tenantId]),
   this.db.query<{apiName:string;label:string}>(`SELECT api_name AS "apiName",label FROM md_roles WHERE tenant_id=$1 ORDER BY lower(label)`,[tenantId]),
   this.db.query<{apiName:string;label:string}>(`SELECT api_name AS "apiName",COALESCE(NULLIF(label,''),api_name) AS label
    FROM md_permission_sets WHERE tenant_id=$1 ORDER BY lower(COALESCE(NULLIF(label,''),api_name))`,[tenantId])]);
  return {users:users.rows,roles:roles.rows,permissionSets:sets.rows};
 }
 /** The signed-in person's share keys (themselves, their roles and their permission sets). */
 async principalKeys(tenantId:string,userId:string):Promise<Set<string>>{
  const {rows}=await this.db.query<{key:string}>(ACTOR_PRINCIPALS_SQL,[tenantId,userId]);
  return new Set([shareKey('user',userId),...rows.map(row=>row.key)]);
 }
}

type ObjectList={list(tenantId:string):Promise<Array<{apiName:string;label:string;fields:Array<{apiName:string;label:string;
 dataType:string;relationship?:{targetObject?:string}|null}>}>>};
export type AppReportDeps={db:SqlPersistence;rbac:RbacEngine;records:ReportReader;definitions:ObjectList};

export function registerAppReportRoutes(app:Express,deps:AppReportDeps){
 const reports=new AppReportService(deps.db);
 const appOf=(value:unknown)=>{const appApi=String(value??'');if(!api.test(appApi))fail('Invalid app');return appApi;};
 const nameOf=(value:unknown)=>{const name=String(value??'');if(!REPORT_NAME.test(name))fail('Invalid report name');return name;};
 /** App read is needed for everything; then what this person is for reports of this app. */
 const rightsOf=async(actor:Actor,appApi:string):Promise<ReportActorRights>=>{
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+appApi,'read');
  const [[manage,managePermission,createPermission],principals]=await Promise.all([
   deps.rbac.allowedMany(actor.tenant_id,actor.user_id,[{resource:'App:'+appApi,action:'manage'},
    {resource:'CustomPermission:'+MANAGE_REPORTS_PERMISSION,action:'read'},
    {resource:'CustomPermission:'+CREATE_REPORTS_PERMISSION,action:'read'}]),
   reports.principalKeys(actor.tenant_id,actor.user_id)]);
  const manager=manage||managePermission;
  return {userId:actor.user_id,manager,creator:manager||createPermission,principals};
 };
 /** Builders: people who can make reports, or edit at least one. */
 const requireBuilder=async(actor:Actor,appApi:string)=>{
  const rights=await rightsOf(actor,appApi);
  if(!rights.creator&&!await reports.editsAny(actor.tenant_id,appApi,rights))
   fail('Only people who can create or edit reports of this app can do this',403);
  return rights;
 };
 const objects=async(tenantId:string):Promise<ReportObjectMeta[]>=>(await deps.definitions.list(tenantId))
  .map(object=>({apiName:object.apiName,label:object.label,fields:object.fields.map(field=>({apiName:field.apiName,
   label:field.label,dataType:field.dataType,relationship:field.relationship??null}))}));
 const runDeps={records:deps.records,objects};
 const timeZoneOf=(value:unknown)=>{
  if(value===undefined||value===null||value==='')return 'UTC';
  if(!validAggregateTimeZone(value))fail('Invalid time zone');
  return value;
 };
 const noStore=(res:{setHeader(name:string,value:string):unknown})=>res.setHeader('Cache-Control','private, no-store');
 const bodyOf=(req:{body?:unknown})=>(req.body??{}) as Record<string,unknown>;

 app.get('/api/metadata/apps/:app/reports',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const rights=await rightsOf(actor,appApi);
  noStore(res);
  const [list,folders]=await Promise.all([reports.list(actor.tenant_id,appApi,rights),reports.folders(actor.tenant_id,appApi)]);
  res.json({reports:list,folders,canManage:rights.manager,canCreate:rights.creator,canBuild:rights.creator||list.some(report=>report.canEdit)});
 }));
 app.get('/api/metadata/apps/:app/reports/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const name=nameOf(req.params.name);
  const {level}=await reports.requireRead(actor.tenant_id,appApi,name,await rightsOf(actor,appApi));
  noStore(res);
  const report=await reports.get(actor.tenant_id,appApi,name);
  res.json({report,inputs:reportInputs(report),canEdit:level==='edit'});
 }));
 app.put('/api/metadata/apps/:app/reports/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const name=nameOf(req.params.name);
  const rights=await rightsOf(actor,appApi);
  const found=await reports.access(actor.tenant_id,appApi,name,rights);
  if(found)await reports.requireEdit(actor.tenant_id,appApi,name,rights);
  else if(!rights.creator)fail('Only people who manage this app, or have the ManageReports or CreateReports permission, can make reports',403);
  noStore(res);
  // Field paths are checked against the Objects now, so a typo is found at Save.
  const report=await friendly(async()=>{
   const definition=parseReportDefinition(req.body,name);
   await runReport(runDeps,actor,definition,{limit:1});
   return reports.save(actor.tenant_id,appApi,name,req.body,actor.user_id);
  });
  res.json({report,inputs:reportInputs(report),canEdit:true});
 }));
 app.delete('/api/metadata/apps/:app/reports/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const name=nameOf(req.params.name);
  const {row}=await reports.requireEdit(actor.tenant_id,appApi,name,await rightsOf(actor,appApi));
  noStore(res);
  await reports.remove(actor.tenant_id,appApi,row.name);
  res.json({deleted:true});
 }));
 app.post('/api/metadata/apps/:app/reports/:name/run',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const name=nameOf(req.params.name);
  await reports.requireRead(actor.tenant_id,appApi,name,await rightsOf(actor,appApi));
  noStore(res);
  const body=bodyOf(req);
  const definition=await reports.get(actor.tenant_id,appApi,name);
  res.json({result:await friendly(()=>runReport(runDeps,actor,definition,
   {inputs:body.inputs as Record<string,unknown>|undefined,timeZone:timeZoneOf(body.timeZone),limit:REPORT_SCREEN_ROWS}))});
 }));
 app.post('/api/metadata/apps/:app/report-preview',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await requireBuilder(actor,appApi);
  noStore(res);
  const body=bodyOf(req);
  const name=typeof body.name==='string'&&REPORT_NAME.test(body.name)?body.name:'Preview';
  res.json({result:await friendly(async()=>runReport(runDeps,actor,parseReportDefinition(body.report,name),
   {inputs:body.inputs as Record<string,unknown>|undefined,timeZone:timeZoneOf(body.timeZone),limit:REPORT_SCREEN_ROWS}))});
 }));
 app.post('/api/metadata/apps/:app/reports/:name/export',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const name=nameOf(req.params.name);
  await reports.requireRead(actor.tenant_id,appApi,name,await rightsOf(actor,appApi));
  noStore(res);
  const body=bodyOf(req);
  const format=body.format==='csv'?'csv':'xlsx';
  const definition=await reports.get(actor.tenant_id,appApi,name);
  const result=await friendly(()=>runReport(runDeps,actor,definition,
   {inputs:body.inputs as Record<string,unknown>|undefined,timeZone:timeZoneOf(body.timeZone),limit:REPORT_EXPORT_ROWS}));
  const bytes=format==='csv'?Buffer.from(reportCsv(result),'utf8'):reportXlsx(result);
  res.json({fileName:reportFileName(result,format),
   contentType:format==='csv'?'text/csv;charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
   base64:bytes.toString('base64'),rows:result.rows.length,total:result.total,cut:result.cut});
 }));
 app.put('/api/metadata/apps/:app/reports/:name/folder',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const {row}=await reports.requireEdit(actor.tenant_id,appApi,nameOf(req.params.name),await rightsOf(actor,appApi));
  noStore(res);
  res.json({folder:await friendly(()=>reports.moveToFolder(actor.tenant_id,appApi,row.name,bodyOf(req).folder))});
 }));
 app.get('/api/metadata/apps/:app/reports/:name/access',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const {row}=await reports.requireEdit(actor.tenant_id,appApi,nameOf(req.params.name),await rightsOf(actor,appApi));
  noStore(res);
  res.json(await reports.sharing(actor.tenant_id,appApi,row.name));
 }));
 app.put('/api/metadata/apps/:app/reports/:name/access',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const {row}=await reports.requireEdit(actor.tenant_id,appApi,nameOf(req.params.name),await rightsOf(actor,appApi));
  noStore(res);
  res.json(await friendly(()=>reports.setSharing(actor.tenant_id,appApi,row.name,req.body)));
 }));
 app.put('/api/metadata/apps/:app/reports/:name/owner',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  const rights=await rightsOf(actor,appApi);
  const {row}=await reports.requireRead(actor.tenant_id,appApi,nameOf(req.params.name),rights);
  if(!rights.manager&&(row.owner_id??'').toLowerCase()!==actor.user_id.toLowerCase())
   fail('Only the owner or people who manage reports can give this report to someone else',403);
  noStore(res);
  res.json(await friendly(()=>reports.setOwner(actor.tenant_id,appApi,row.name,bodyOf(req).ownerId)));
 }));
 app.get('/api/metadata/apps/:app/report-folders',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+appApi,'read');
  noStore(res);
  res.json({folders:await reports.folders(actor.tenant_id,appApi)});
 }));
 app.post('/api/metadata/apps/:app/report-folders',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  if(!(await rightsOf(actor,appApi)).creator)fail('Only people who can create reports can add folders',403);
  noStore(res);
  res.json({folder:await friendly(()=>reports.createFolder(actor.tenant_id,appApi,bodyOf(req).name,actor.user_id))});
 }));
 app.delete('/api/metadata/apps/:app/report-folders/:folder',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  if(!(await rightsOf(actor,appApi)).manager)fail('Only people who manage reports can delete folders',403);
  noStore(res);
  await friendly(()=>reports.deleteFolder(actor.tenant_id,appApi,req.params.folder));
  res.json({deleted:true});
 }));
 app.get('/api/metadata/apps/:app/report-principals',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await requireBuilder(actor,appApi);
  noStore(res);
  res.json(await reports.principals(actor.tenant_id));
 }));
 app.get('/api/metadata/apps/:app/report-catalog',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await requireBuilder(actor,appApi);
  noStore(res);
  const all=await objects(actor.tenant_id);
  const readable=await deps.rbac.allowedMany(actor.tenant_id,actor.user_id,all.map(object=>({resource:object.apiName,action:'read'})));
  const visible=all.filter((_,index)=>readable[index]);
  const fieldChecks=visible.flatMap(object=>object.fields.map(field=>({resource:object.apiName+'.'+field.apiName,action:'read'})));
  const fieldAllowed=await deps.rbac.allowedMany(actor.tenant_id,actor.user_id,fieldChecks);
  let at=0;
  res.json({objects:visible.map(object=>({apiName:object.apiName,label:object.label,
   fields:[
    ...object.fields.filter(()=>fieldAllowed[at++]).map(field=>({apiName:field.apiName,label:field.label,dataType:field.dataType,
     ...(field.relationship?.targetObject?{lookup:field.relationship.targetObject}:{})})),
    {apiName:'CreatedDate',label:'Created date',dataType:'Date/Time'},
    {apiName:'LastModifiedDate',label:'Last modified date',dataType:'Date/Time'}]}))});
 }));
}
