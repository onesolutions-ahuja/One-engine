/**
 * After a deploy, make again every converted app whose build came from an older converter.
 *
 * The app link does the same rebuild too, but only when an app is first opened: the person who
 * opens it waits for the compile and the bundle. Doing that work as the server starts means the
 * deploy carries it, so the app opens as fast as on any other day.
 */
import {SqlPersistence} from '../system-files/sql-persistence.js';
import {PageRuntime} from '../system-files/page-runtime.js';
import {madeByThisConverter,rebuildStandalone} from '../page-compiler/standalone/standaloneStore.js';

type Variant='Desktop'|'Tablet'|'Mobile'|'Custom';
type Log=(line:string)=>void;

/** The apps whose newest build came from another converter (its `html` holds the stamp). */
export function staleApps(rows:ReadonlyArray<{tenant_id:string;app_api:string;html:string}>):
 Array<{tenantId:string;appApi:string}>{
 return rows.filter(row=>!madeByThisConverter(String(row.html)))
  .map(row=>({tenantId:String(row.tenant_id),appApi:String(row.app_api)}));
}

/** The newest build of every app, made again when an older converter made it. */
export async function warmStaleStandalone(db:SqlPersistence,options:{log?:Log}={}):
 Promise<{rebuilt:string[];failed:string[]}>{
 const log=options.log??(()=>{});
 const pages=new PageRuntime(db);
 const {rows}=await db.query<{tenant_id:string;app_api:string;html:string}>(`
  SELECT DISTINCT ON (tenant_id,app_api) tenant_id,app_api,html FROM md_app_standalone
  ORDER BY tenant_id,app_api,version DESC`);
 const stale=staleApps(rows);
 const rebuilt:string[]=[];
 const failed:string[]=[];
 for(const {tenantId,appApi} of stale){
  const outcome=await rebuildStandalone(db,{tenantId,appApi,
   loadPage:(page,variant)=>pages.metadata(tenantId,page,variant as Variant)});
  if(outcome.error){
   failed.push(appApi);
   log('Standalone build of '+appApi+' failed: '+outcome.error);
  }else{
   rebuilt.push(appApi);
   log('Standalone build of '+appApi+' made again: v'+(outcome.build?.version??0));
  }
 }
 if(stale.length)log('Converted apps made again: '+rebuilt.length+', failed: '+failed.length);
 return {rebuilt,failed};
}

/** The same, with its own database connection: what the server runs as it starts. */
export async function warmStandaloneBuilds(env:NodeJS.ProcessEnv=process.env,
 log:Log=line=>console.info(line)):Promise<{rebuilt:string[];failed:string[]}>{
 const db=new SqlPersistence(env.DATABASE_URL??'');
 try{
  return await warmStaleStandalone(db,{log});
 }finally{await db.close();}
}
