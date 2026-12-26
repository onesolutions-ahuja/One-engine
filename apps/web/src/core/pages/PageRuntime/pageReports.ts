import {useTabGate} from './keptTabs';
import {useEffect,useMemo,useState} from 'react';
import type {ObjectMetadata} from '../../metadata/Definitions/metadata';
import type {PageNamedCollection} from './usePageCollectionFormula';
import {businessTimeZone} from '../PageCompiler/formulaText';

/**
 * Reports of an app on its pages:
 *  - reportApi: what the Smart Report Builder may do (the app's report routes, as the signed-in person).
 *  - useReportCollection: a Table, Chart, Card Grid... whose data source is =@Reports.<app>.<Name>
 *    shows that report's rows (at most 500, as on the server).
 */
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Row=Record<string,unknown>;
export type ReportColumn={key:string;label:string;type:string;block:number};
export type ReportResult={name:string;label:string;kind:string;showAs:string;columns:ReportColumn[];rows:Row[];
 totals:Row;total:number;cut:boolean;
 /** false: no totals row. levels: pivot row-group columns; subtotal rows carry _subtotal. */
 showTotals?:boolean;levels?:number};
export type ReportRunOptions={inputs?:Record<string,unknown>;timeZone?:string};
export type ReportVisibility='app'|'private';
export type ReportShare={type:'user'|'role'|'permission_set';principal:string;access:'read'|'edit'};
export type ReportSharing={visibility:ReportVisibility;ownerId:string;ownerName:string;shares:ReportShare[]};
export type ReportPrincipals={users:Array<{id:string;name:string}>;roles:Array<{apiName:string;label:string}>;
 permissionSets:Array<{apiName:string;label:string}>};
export type ReportListItem={name:string;label:string;description:string;inputs:string[];folder:string;
 visibility:ReportVisibility;ownerId:string;ownerName:string;isOwner:boolean;canEdit:boolean;updatedAt:string};

const byRequest=new WeakMap<Request,Map<string,ReturnType<typeof createReportApi>>>();
/** One api object per page request function and app, so components keep the same one. */
export function pageReportApi(request:Request,app:string){
 let byApp=byRequest.get(request);
 if(!byApp){byApp=new Map();byRequest.set(request,byApp);}
 let api=byApp.get(app);
 if(!api){api=createReportApi(request,app);byApp.set(app,api);}
 return api;
}
/** What a component gets for its reports: only the Smart Report Builder, and only inside an app.
 * Every way a page draws a component spreads this; one that leaves it out shows the sample report. */
export function reportApiProps(componentApiName:string,request:unknown,app:string|undefined){
 return componentApiName==='smart_report_builder'&&app?{reportApi:pageReportApi(request as Request,app)}:{};
}
function createReportApi(request:Request,app:string){
 const base='/metadata/apps/'+encodeURIComponent(app);
 const one=(name:string)=>base+'/reports/'+encodeURIComponent(name);
 const post=<T>(path:string,body:unknown)=>request<T>(path,{method:'POST',body:JSON.stringify(body)});
 return {
  app,
  list:()=>request<{reports:ReportListItem[];folders:string[];canManage:boolean;canCreate:boolean;canBuild:boolean}>(base+'/reports'),
  get:(name:string)=>request<{report:Row;inputs:string[];canEdit:boolean}>(one(name)),
  save:(name:string,report:Row)=>request<{report:Row}>(one(name),{method:'PUT',body:JSON.stringify(report)}),
  remove:(name:string)=>request<{deleted:boolean}>(one(name),{method:'DELETE'}),
  run:(name:string,options:ReportRunOptions)=>post<{result:ReportResult}>(one(name)+'/run',options),
  preview:(report:Row,options:ReportRunOptions)=>post<{result:ReportResult}>(base+'/report-preview',
   {report,name:report.name,...options}),
  catalog:()=>request<{objects:Array<Row>}>(base+'/report-catalog'),
  /* Folders, sharing and owner (report-access on the server decides who may). */
  folders:()=>request<{folders:string[]}>(base+'/report-folders'),
  createFolder:(name:string)=>post<{folder:string}>(base+'/report-folders',{name}),
  deleteFolder:(name:string)=>request<{deleted:boolean}>(base+'/report-folders/'+encodeURIComponent(name),{method:'DELETE'}),
  moveToFolder:(name:string,folder:string)=>request<{folder:string}>(one(name)+'/folder',{method:'PUT',body:JSON.stringify({folder})}),
  access:(name:string)=>request<ReportSharing>(one(name)+'/access'),
  setAccess:(name:string,sharing:{visibility:ReportVisibility;shares:ReportShare[]})=>
   request<ReportSharing>(one(name)+'/access',{method:'PUT',body:JSON.stringify(sharing)}),
  setOwner:(name:string,ownerId:string)=>request<ReportSharing>(one(name)+'/owner',{method:'PUT',body:JSON.stringify({ownerId})}),
  principals:()=>request<ReportPrincipals>(base+'/report-principals'),
  /** Every row as .xlsx or .csv, saved by the browser. */
  exportFile:async(name:string,options:ReportRunOptions&{format:'xlsx'|'csv'})=>{
   const answer=await post<{fileName:string;contentType:string;base64:string;rows:number;total:number;cut:boolean}>(one(name)+'/export',options);
   const bytes=Uint8Array.from(atob(answer.base64),ch=>ch.charCodeAt(0));
   const url=URL.createObjectURL(new Blob([bytes],{type:answer.contentType}));
   const link=document.createElement('a');
   link.href=url;link.download=answer.fileName;
   document.body.append(link);link.click();link.remove();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
   return {fileName:answer.fileName,rows:answer.rows,total:answer.total,cut:answer.cut};
  }
 };
}

/**
 * `@Reports.<app>.<Name>` (or `@Reports.<Name>` for this app), with or without `=`.
 * Members (.Total, .Count) are values, not lists: null for those.
 */
export function reportReference(text:unknown,currentApp:string):{app:string;name:string}|null{
 if(typeof text!=='string')return null;
 const match=/^\s*=?\s*@?Reports\.([A-Za-z][A-Za-z0-9_]*)(?:\.([A-Za-z][A-Za-z0-9_]*))?\s*$/.exec(text);
 if(!match)return null;
 if(match[2]){
  if(/^(?:Total|Count|Rows)$/i.test(match[2]))return currentApp?{app:currentApp,name:match[1]}:null;
  return {app:match[1],name:match[2]};
 }
 return currentApp?{app:currentApp,name:match[1]}:null;
}

/** A column label as a field name: "Sum of Line total" -> SumOfLineTotal (unique per report). */
export function reportFieldNames(columns:readonly ReportColumn[]):string[]{
 const used=new Set<string>(['Id','Name','Value']);
 return columns.map(column=>{
  const words=column.label.replace(/[^A-Za-z0-9 ]+/g,' ').trim().split(/\s+/).filter(Boolean);
  let name=words.map(word=>word[0].toUpperCase()+word.slice(1)).join('')||'Column';
  if(!/^[A-Za-z]/.test(name))name='C'+name;
  name=name.slice(0,60);
  let unique=name;
  for(let n=2;used.has(unique);n++)unique=name+n;
  used.add(unique);
  return unique;
 });
}

/** The report's rows as a collection: each column by its field name; Name = the group or
 * first text column and Value = the first number, so charts work with no setup. */
export function reportCollection(result:ReportResult):{collection:PageNamedCollection;object:ObjectMetadata}{
 const names=reportFieldNames(result.columns);
 const label=result.columns.findIndex(column=>column.key==='group'||column.type!=='number');
 const value=result.columns.findIndex((column,index)=>column.type==='number'&&index!==label);
 const objectApiName='Report_'+result.name;
 // Subtotal rows of a pivot are for reading, not records of a list.
 const items=result.rows.filter(row=>!row._subtotal).map((row,index)=>{
  const record:Row={Id:String(row._id??row._key??index)};
  result.columns.forEach((column,at)=>{record[names[at]]=row[column.key]??null;});
  record.Name=label>=0?row[result.columns[label].key]??'':'';
  record.Value=value>=0?row[result.columns[value].key]??0:0;
  return {label:String(record.Name??''),value:record.Id,record};
 });
 const object={apiName:objectApiName,label:result.label||result.name,pluralLabel:result.label||result.name,
  fields:result.columns.map((column,at)=>({apiName:names[at],label:column.label,
   dataType:column.type==='number'?'Number':column.type==='date'?'Date':column.type==='datetime'?'Date/Time':'Text'}))
 } as unknown as ObjectMetadata;
 return {object,collection:{name:result.label||result.name,key:'report:'+result.name,items,columns:names,objectApiName}};
}

/** Rows of the report a list component shows; read again every minute and when the page is shown again. */
export function useReportCollection(formula:unknown,currentApp:string,request:Request|null,revision:unknown){
 const reference=useMemo(()=>reportReference(formula,currentApp),[formula,currentApp]);
 const key=reference?reference.app+'.'+reference.name:'';
 const gate=useTabGate();
 const [state,setState]=useState<{key:string;result:ReportResult|null;error:string}>({key:'',result:null,error:''});
 const [tick,setTick]=useState(0);
 useEffect(()=>{
  if(!key)return;
  const again=()=>{if(!gate?.paused)setTick(n=>n+1);};
  const timer=setInterval(again,60_000);
  const visible=()=>{if(document.visibilityState==='visible')again();};
  document.addEventListener('visibilitychange',visible);
  const stopGate=gate?.subscribe(again); // its tab opened again
  return ()=>{clearInterval(timer);stopGate?.();document.removeEventListener('visibilitychange',visible);};
 },[key,gate]);
 useEffect(()=>{
  if(!reference||!request)return;
  let live=true;
  pageReportApi(request,reference.app).run(reference.name,{timeZone:businessTimeZone()})
   .then(answer=>{if(live)setState({key,result:answer.result,error:''});})
   .catch(error=>{if(live)setState({key,result:null,error:error instanceof Error?error.message:'The report could not be read'});});
  return ()=>{live=false;};
 },[key,request,tick,revision]);
 return useMemo(()=>{
  if(!reference)return null;
  if(state.key!==key||!state.result)return {collection:null,object:null,error:state.key===key?state.error:''};
  return {...reportCollection(state.result),error:''};
 },[reference,state,key]);
}
