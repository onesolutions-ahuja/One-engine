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

/**
 * Reports of an app (per tenant): saved with the Smart Report Builder, shown with it or with
 * any Table, Chart or Label of the app (@Reports.<app>.<Name>).
 *
 *  GET    /api/metadata/apps/:app/reports                 the app's reports (App read)
 *  GET    /api/metadata/apps/:app/reports/:name           one report's definition (App read)
 *  PUT    /api/metadata/apps/:app/reports/:name           save (report managers)
 *  DELETE /api/metadata/apps/:app/reports/:name           delete (report managers)
 *  POST   /api/metadata/apps/:app/reports/:name/run       up to 500 rows + totals of all rows (App read)
 *  POST   /api/metadata/apps/:app/reports/:name/export    every row as .xlsx or .csv (App read)
 *  POST   /api/metadata/apps/:app/report-preview          run a report not saved yet (report managers)
 *  GET    /api/metadata/apps/:app/report-catalog          Objects and fields to build with (report managers)
 *
 * Report managers: people who manage the app, or anyone given the custom permission
 * ManageReports. Every run reads records as the signed-in person (their Object, field and
 * record access), so two people can see different numbers in the same report.
 */
export const MANAGE_REPORTS_PERMISSION='ManageReports';
type Actor={tenant_id:string;user_id:string};
type ReportRow={name:string;label:string;description:string;kind:string;date_preset:string;date_from:string;date_to:string;
 bucket:string;sort_by:string;sort_dir:string;show_as:string;version:number;updated_at:Date|string};
export type ReportListItem={name:string;label:string;description:string;kind:string;showAs:string;inputs:string[];version:number;updatedAt:string};

function fail(message:string):never{throw new UserActionError(message);}
/** Report problems a person can fix are shown to them as they are. */
async function friendly<T>(run:()=>Promise<T>):Promise<T>{
 try{return await run();}
 catch(error){
  if(error instanceof ReportError)fail(error.message);
  if(error instanceof Error&&/^(?:Permission|Field is not readable|Invalid list field|Unknown field|Totals |A date bucket|SUMIFS|AVERAGEIFS|MINIFS|MAXIFS|Object not)/.test(error.message))
   fail(error.message);
  throw error;
 }
}

export class AppReportService{
 constructor(private readonly db:SqlPersistence){}
 async list(tenantId:string,appApi:string):Promise<ReportListItem[]>{
  const {rows}=await this.db.query<ReportRow>(
   `SELECT name,label,description,kind,date_preset,date_from,date_to,bucket,sort_by,sort_dir,show_as,version,updated_at
    FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2 ORDER BY lower(label),lower(name)`,[tenantId,appApi]);
  if(!rows.length)return [];
  const inputs=await this.db.query<{report_name:string;input_name:string}>(
   `SELECT DISTINCT report_name,input_name FROM md_app_report_filters WHERE tenant_id=$1 AND app_api=$2 AND input_name<>''`,[tenantId,appApi]);
  const byReport=new Map<string,string[]>();
  for(const row of inputs.rows){
   const key=row.report_name.toLowerCase();
   byReport.set(key,[...(byReport.get(key)??[]),row.input_name]);
  }
  return rows.map(row=>({name:row.name,label:row.label,description:row.description,kind:row.kind,showAs:row.show_as,
   inputs:['DatePreset','From','To',...(byReport.get(row.name.toLowerCase())??[]).sort()],
   version:row.version,updatedAt:new Date(row.updated_at).toISOString()}));
 }
 async get(tenantId:string,appApi:string,name:string):Promise<ReportDefinition>{
  const {rows}=await this.db.query<ReportRow>(
   `SELECT name,label,description,kind,date_preset,date_from,date_to,bucket,sort_by,sort_dir,show_as,version,updated_at
    FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3)`,[tenantId,appApi,name]);
  const row=rows[0]??fail('Report '+name+' not found in this app');
  const [blocks,columns,filters]=await Promise.all([
   this.db.query<{block_no:number;object_api:string;label:string;date_field:string;group_by:string}>(
    `SELECT block_no,object_api,label,date_field,group_by FROM md_app_report_blocks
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
   blocks:blocks.rows.map(block=>({object:block.object_api,label:block.label,dateField:block.date_field,groupBy:block.group_by,
    columns:columns.rows.filter(column=>column.block_no===block.block_no)
     .map(column=>({field:column.field_path,summary:column.summary as ReportBlock['columns'][number]['summary'],label:column.label})),
    filters:filters.rows.filter(filter=>filter.block_no===block.block_no)
     .map(filter=>({field:filter.field_path,operator:filter.operator as ReportBlock['filters'][number]['operator'],
      value:filter.value,input:filter.input_name}))}))
  };
 }
 /** Save one report. `expectedVersion` (when given) stops a save over someone else's newer one. */
 async save(tenantId:string,appApi:string,name:string,body:unknown,userId:string):Promise<ReportDefinition>{
  const definition=parseReportDefinition(body,name);
  const expected=(body as {expectedVersion?:unknown}).expectedVersion;
  if(expected!==undefined&&expected!==null&&(!Number.isInteger(expected)||(expected as number)<0))fail('Invalid report version');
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
    definition.dateFrom,definition.dateTo,definition.bucket,definition.sortBy,definition.sortDir,definition.showAs,userId];
   if(old)await this.db.query(`UPDATE md_app_reports SET label=$4,description=$5,kind=$6,date_preset=$7,date_from=$8,date_to=$9,
     bucket=$10,sort_by=$11,sort_dir=$12,show_as=$13,version=version+1,updated_by=NULLIF($14,'')::uuid,updated_at=now()
     WHERE tenant_id=$1 AND app_api=$2 AND name=$3`,values);
   else await this.db.query(`INSERT INTO md_app_reports(tenant_id,app_api,name,label,description,kind,date_preset,date_from,date_to,
     bucket,sort_by,sort_dir,show_as,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULLIF($14,'')::uuid)`,values);
   // Blocks, columns and filters are written again as a whole (columns and filters cascade).
   await this.db.query('DELETE FROM md_app_report_blocks WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3',[tenantId,appApi,stored]);
   for(const [blockNo,block] of definition.blocks.entries()){
    await this.db.query(`INSERT INTO md_app_report_blocks(tenant_id,app_api,report_name,block_no,object_api,label,date_field,group_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[tenantId,appApi,stored,blockNo,block.object,block.label,block.dateField,block.groupBy]);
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
}

type ObjectList={list(tenantId:string):Promise<Array<{apiName:string;label:string;fields:Array<{apiName:string;label:string;
 dataType:string;relationship?:{targetObject?:string}|null}>}>>};
export type AppReportDeps={db:SqlPersistence;rbac:RbacEngine;records:ReportReader;definitions:ObjectList};

export function registerAppReportRoutes(app:Express,deps:AppReportDeps){
 const reports=new AppReportService(deps.db);
 const appOf=(value:unknown)=>{const appApi=String(value??'');if(!api.test(appApi))fail('Invalid app');return appApi;};
 const nameOf=(value:unknown)=>{const name=String(value??'');if(!REPORT_NAME.test(name))fail('Invalid report name');return name;};
 const canRead=async(actor:Actor,appApi:string)=>deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+appApi,'read');
 const managerOf=async(actor:Actor,appApi:string)=>{
  const [manage,permission]=await deps.rbac.allowedMany(actor.tenant_id,actor.user_id,
   [{resource:'App:'+appApi,action:'manage'},{resource:'CustomPermission:'+MANAGE_REPORTS_PERMISSION,action:'read'}]);
  return manage||permission;
 };
 const canManage=async(actor:Actor,appApi:string)=>{
  await canRead(actor,appApi);
  if(!await managerOf(actor,appApi))fail('Only people who manage this app (or have the ManageReports permission) can change reports');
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

 app.get('/api/metadata/apps/:app/reports',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canRead(actor,appApi);
  noStore(res);
  res.json({reports:await reports.list(actor.tenant_id,appApi),canManage:await managerOf(actor,appApi)});
 }));
 app.get('/api/metadata/apps/:app/reports/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canRead(actor,appApi);
  noStore(res);
  const report=await reports.get(actor.tenant_id,appApi,nameOf(req.params.name));
  res.json({report,inputs:reportInputs(report)});
 }));
 app.put('/api/metadata/apps/:app/reports/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canManage(actor,appApi);
  noStore(res);
  const name=nameOf(req.params.name);
  // Field paths are checked against the Objects now, so a typo is found at Save.
  const report=await friendly(async()=>{
   const definition=parseReportDefinition(req.body,name);
   await runReport(runDeps,actor,definition,{limit:1});
   return reports.save(actor.tenant_id,appApi,name,req.body,actor.user_id);
  });
  res.json({report,inputs:reportInputs(report)});
 }));
 app.delete('/api/metadata/apps/:app/reports/:name',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canManage(actor,appApi);
  noStore(res);
  await reports.remove(actor.tenant_id,appApi,nameOf(req.params.name));
  res.json({deleted:true});
 }));
 app.post('/api/metadata/apps/:app/reports/:name/run',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canRead(actor,appApi);
  noStore(res);
  const body=(req.body??{}) as Record<string,unknown>;
  const definition=await reports.get(actor.tenant_id,appApi,nameOf(req.params.name));
  res.json({result:await friendly(()=>runReport(runDeps,actor,definition,
   {inputs:body.inputs as Record<string,unknown>|undefined,timeZone:timeZoneOf(body.timeZone),limit:REPORT_SCREEN_ROWS}))});
 }));
 app.post('/api/metadata/apps/:app/report-preview',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canManage(actor,appApi);
  noStore(res);
  const body=(req.body??{}) as Record<string,unknown>;
  const name=typeof body.name==='string'&&REPORT_NAME.test(body.name)?body.name:'Preview';
  res.json({result:await friendly(async()=>runReport(runDeps,actor,parseReportDefinition(body.report,name),
   {inputs:body.inputs as Record<string,unknown>|undefined,timeZone:timeZoneOf(body.timeZone),limit:REPORT_SCREEN_ROWS}))});
 }));
 app.post('/api/metadata/apps/:app/reports/:name/export',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canRead(actor,appApi);
  noStore(res);
  const body=(req.body??{}) as Record<string,unknown>;
  const format=body.format==='csv'?'csv':'xlsx';
  const definition=await reports.get(actor.tenant_id,appApi,nameOf(req.params.name));
  const result=await friendly(()=>runReport(runDeps,actor,definition,
   {inputs:body.inputs as Record<string,unknown>|undefined,timeZone:timeZoneOf(body.timeZone),limit:REPORT_EXPORT_ROWS}));
  const bytes=format==='csv'?Buffer.from(reportCsv(result),'utf8'):reportXlsx(result);
  res.json({fileName:reportFileName(result,format),
   contentType:format==='csv'?'text/csv;charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
   base64:bytes.toString('base64'),rows:result.rows.length,total:result.total,cut:result.cut});
 }));
 app.get('/api/metadata/apps/:app/report-catalog',wrap(async(req,res)=>{
  const actor=authenticated(req);
  const appApi=appOf(req.params.app);
  await canManage(actor,appApi);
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
