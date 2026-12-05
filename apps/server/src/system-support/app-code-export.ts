import type {Express,NextFunction,Request,Response} from 'express';
import {deflateRawSync} from 'node:zlib';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {appPackageObjects,appPackagePageApis,latestAppPackage,resolveAppId,type StoredScreen} from '../page-compiler/source/appPackage.js';
import type {CompilerObject,CompilerPage} from '../page-compiler/compilePage.js';

/**
 * App Studio's code download, read only:
 *
 *  GET  /api/metadata/apps/:apiName/code-export       the app's page code rows, plus the
 *                                                     published code of every Print Template
 *                                                     the app PRINTs (same tenant, any app)
 *  POST /api/metadata/apps/:apiName/code-export/zip   the same rows run through the plain
 *                                                     converter, as a .zip of a React + TS app
 *
 * Same permission as publishing an app version (PageDefinition manage + App:<api> manage).
 * A template that has no published code in the tenant is listed in missingPrintTemplates,
 * never silently dropped.
 */
type Actor={tenant_id:string;user_id:string};
type Handler=(req:Request&{actor?:Actor},res:Response)=>Promise<void>;
const route=(handler:Handler)=>(req:Request,res:Response,next:NextFunction)=>{
 Promise.resolve(handler(req as Request&{actor?:Actor},res)).catch(next);
};
const actorOf=(req:Request&{actor?:Actor}):Actor=>{
 if(!req.actor?.tenant_id||!req.actor.user_id)throw new Error('Authenticated tenant required');
 return req.actor;
};
const apiName=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const appName=(req:Request)=>{
 const name=String(req.params.apiName??'');
 if(!apiName.test(name))throw new Error('Invalid App API name');
 return name;
};

/** One code file of one layout of one page: the row shape App Studio's download writes. */
export type AppCodeRow={page_api:string;layout_variant:string;version:number;path:string;content:string};
export type AppCodeExport={appApi:string;rows:AppCodeRow[];
 /** Templates the app prints, in name order (whether or not their code was found). */
 printTemplates:string[];
 /** Templates with no published code in this tenant. */
 missingPrintTemplates:string[]};

/** PRINT(name, …) in a page design. A formula that prints a variable is not a name: skipped. */
const PRINT_NAME=/\bPRINT\(\s*(?:\\?["'])?([A-Za-z][A-Za-z0-9_]{0,79})/g;

export function printTemplateNames(pages:readonly unknown[]):string[]{
 const names=new Set<string>();
 for(const page of pages){
  const text=JSON.stringify((page as {components?:unknown} | null)?.components??[]);
  for(const match of text.matchAll(PRINT_NAME))names.add(match[1]!);
 }
 return [...names].sort();
}

/** The newest code version of every layout of one page (any app it belongs to). */
async function newestPageRows(db:SqlPersistence,tenantId:string,pageApi:string):Promise<AppCodeRow[]>{
 const versions=await db.query<{layout_variant:string;version:number}>(
  `SELECT DISTINCT ON (layout_variant) layout_variant,version FROM md_page_code_versions
   WHERE tenant_id=$1 AND page_api=$2 ORDER BY layout_variant,version DESC`,[tenantId,pageApi]);
 const rows:AppCodeRow[]=[];
 for(const row of versions.rows){
  const files=await db.query<{path:string;content:string}>(
   `SELECT path,content FROM md_page_code_version_files
    WHERE tenant_id=$1 AND page_api=$2 AND layout_variant=$3 AND version=$4
    ORDER BY path`,[tenantId,pageApi,row.layout_variant,row.version]);
  for(const file of files.rows)
   rows.push({page_api:pageApi,layout_variant:String(row.layout_variant),version:Number(row.version),
    path:String(file.path),content:String(file.content)});
 }
 return rows;
}

/** The app's own pages: the newest stored package when there is one, else the newest code. */
async function appPageRows(db:SqlPersistence,tenantId:string,appApi:string):
 Promise<{rows:AppCodeRow[];designs:unknown[]}>{
 const stored=await latestAppPackage(db,tenantId,appApi).catch(()=>null);
 if(stored&&Object.keys(stored.pages).length){
  const rows:AppCodeRow[]=[],designs:unknown[]=[];
  for(const screen of Object.values(stored.pages) as StoredScreen[]){
   designs.push(screen.page);
   for(const [path,content] of Object.entries(screen.files))
    rows.push({page_api:String(screen.pageApi),layout_variant:String(screen.variant),
     version:Number(screen.version),path:String(path),content:String(content)});
  }
  return {rows,designs};
 }
 const appId=await resolveAppId(db,tenantId,appApi);
 const pageApis=appId?await appPackagePageApis(db,tenantId,appId,appApi):[];
 const rows:AppCodeRow[]=[];
 for(const pageApi of pageApis)rows.push(...await newestPageRows(db,tenantId,pageApi));
 return {rows,designs:[]};
}

export async function appCodeExport(db:SqlPersistence,tenantId:string,appApi:string):Promise<AppCodeExport>{
 const {rows,designs}=await appPageRows(db,tenantId,appApi);
 const printTemplates=printTemplateNames(designs);
 const missingPrintTemplates:string[]=[];
 for(const template of printTemplates){
  if(template===appApi)continue;
  const templateRows=await newestPageRows(db,tenantId,template);
  if(!templateRows.length){missingPrintTemplates.push(template);continue;}
  // A shared template is copied into every app that prints it, so its rows travel with the app.
  rows.push(...templateRows);
 }
 return {appApi,rows,printTemplates,missingPrintTemplates};
}

/* ---------------- the zip (no dependency: deflate + a small local writer) ---------------- */

const CRC_TABLE=(()=>{
 const table=new Uint32Array(256);
 for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}
 return table;
})();
function crc32(bytes:Buffer):number{
 let crc=0xffffffff;
 for(const byte of bytes)crc=CRC_TABLE[(crc^byte)&0xff]!^(crc>>>8);
 return (crc^0xffffffff)>>>0;
}

/** A .zip of text files (each entry deflated), written by hand: no dependency. */
export function zipFiles(files:ReadonlyArray<{path:string;content:string}>):Buffer{
 const chunks:Buffer[]=[],central:Buffer[]=[];
 let offset=0;
 for(const file of files){
  const name=Buffer.from(file.path,'utf8');
  const data=Buffer.from(file.content,'utf8');
  const body=deflateRawSync(data);
  const crc=crc32(data);
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);
  local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(data.length,22);
  local.writeUInt16LE(name.length,26);
  chunks.push(local,name,body);
  const entry=Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);
  entry.writeUInt16LE(0x0800,8);entry.writeUInt16LE(8,10);
  entry.writeUInt32LE(crc,16);entry.writeUInt32LE(body.length,20);entry.writeUInt32LE(data.length,24);
  entry.writeUInt16LE(name.length,28);entry.writeUInt32LE(offset,42);
  central.push(entry,name);
  offset+=30+name.length+body.length;
 }
 const directory=Buffer.concat(central);
 const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
 end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...chunks,directory,end]);
}

/** The rows run through the plain converter, plus issues.json. */
export async function buildStandaloneAppZip(db:SqlPersistence,tenantId:string,appApi:string):
 Promise<{zip:Buffer;files:number;issues:string[]}>{
 const {rows,missingPrintTemplates}=await appCodeExport(db,tenantId,appApi);
 const [{readPageSource},{compilePage},{buildPageCode},{generateStandaloneApp}]=await Promise.all([
  import('../page-compiler/source/readPageSource.js'),
  import('../page-compiler/compilePage.js'),
  import('../page-compiler/code/pageCode.js'),
  import('../page-compiler/standalone/standaloneApp.js')
 ]);
 const objects=await appPackageObjects(tenantId).catch(()=>[]);
 const groups=new Map<string,Record<string,string>>();
 for(const row of rows){
  const key=row.page_api+'|'+row.layout_variant;
  const files=groups.get(key)??{};
  files[row.path]=row.content;
  groups.set(key,files);
 }
 const pages=[];
 for(const [key,files] of groups){
  const [pageApi,variant]=key.split('|') as [string,string];
  const read=readPageSource(files,pageApi);
  pages.push({apiName:pageApi,variant,page:read.page,
   pageCode:buildPageCode(compilePage(read.page as unknown as CompilerPage,objects as readonly CompilerObject[])),
   issues:read.issues});
 }
 if(!pages.length)throw new Error('This app has no code yet: publish it (or rebuild the app) first.');
 const app=generateStandaloneApp({appApi,title:appApi,pages,objects});
 // One line per missing template: the download knows why it is missing, so its message wins.
 const issues=app.issues.filter(issue=>!missingPrintTemplates.some(template=>
  issue.startsWith('PRINT '+template+': no page of that name')));
 for(const template of missingPrintTemplates)
  issues.push('PRINT '+template+': no published code in this company, so it cannot print');
 const files=[...app.files,{path:'issues.json',content:JSON.stringify({appApi,issues,notes:app.notes},null,2)+'\n'}];
 return {zip:zipFiles(files),files:files.length,issues};
}

export function registerAppCodeExport(app:Express,db:SqlPersistence,rbac:RbacEngine){
 // The permission publishing an app version needs: reading the app's code is the same right.
 const allowed=async(req:Request&{actor?:Actor},name:string)=>{
  const actor=actorOf(req);
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  return actor;
 };
 app.get('/api/metadata/apps/:apiName/code-export',route(async(req,res)=>{
  const name=appName(req);
  const actor=await allowed(req,name);
  const exported=await appCodeExport(db,actor.tenant_id,name);
  res.setHeader('Cache-Control','private, no-store');
  res.json(exported);
 }));
 app.post('/api/metadata/apps/:apiName/code-export/zip',route(async(req,res)=>{
  const name=appName(req);
  const actor=await allowed(req,name);
  const built=await buildStandaloneAppZip(db,actor.tenant_id,name);
  const fileName=name.replace(/[^A-Za-z0-9_.-]+/g,'_')+'_app.zip';
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-App-Issues',String(built.issues.length));
  // The browser app reads JSON (it carries its token in a header); curl and links get the zip.
  if(String(req.query.format??'')==='base64'){
   res.json({fileName,base64:built.zip.toString('base64'),files:built.files,issues:built.issues});
   return;
  }
  res.setHeader('Content-Type','application/zip');
  res.setHeader('Content-Disposition','attachment; filename="'+fileName+'"');
  res.end(built.zip);
 }));
}
