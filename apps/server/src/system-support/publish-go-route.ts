import type {Express,NextFunction,Request,Response} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {AppRuntime} from '../system-files/app-runtime.js';
import {appInputExport,type PublishedPageLoader} from './app-code-export.js';
import {runGo} from '../go/index.js';
import {readGoInput} from '../go/steps/1-read-file.js';
import {loadSnapshot,resolveData} from '../go/steps/3-resolve-data.js';
import {saveGoApp} from '../go/steps/9-save-go-app.js';

/**
 * PublishGO (Page Builder, app mode).
 *
 *   POST /api/metadata/apps/:apiName/publish-go
 *
 * The builder runs the normal Publish first; this then converts the app's published
 * version (its page designs as saved) with the Go converter and saves it as its own app "<APP_API>_GO", which keeps its
 * own versions (newest 10). The original app is not changed.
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
const appName=(req:Request):string=>{
 const name=String(req.params.apiName??'');
 if(!apiName.test(name))throw new Error('Invalid App API name');
 return name;
};

export function registerPublishGoRoute(app:Express,db:SqlPersistence,rbac:RbacEngine,loadPage:PublishedPageLoader){
 const apps=new AppRuntime(db);
 app.post('/api/metadata/apps/:apiName/publish-go',route(async(req,res)=>{
  const name=appName(req);
  const actor=actorOf(req);
  // The same rights as publishing an app version.
  await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
  await rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  res.setHeader('Cache-Control','private, no-store');
  const upload=await appInputExport(db,actor.tenant_id,name,loadPage);
  if(!upload){res.status(400).json({error:'Publish the app first'});return;}
  const input=readGoInput(upload);
  const issues=[...input.issues];
  const plan=resolveData(input,issues);
  const snapshot=await loadSnapshot(db,actor.tenant_id,actor.user_id,plan,issues);
  const title=input.app.label||input.pages[0]?.label||name;
  const run=runGo(upload,{appApi:name,title,snapshot});
  const saved=await saveGoApp({db,apps},run.files,{appApi:name,title,tenantId:actor.tenant_id,userId:actor.user_id});
  res.json({
   appApi:saved.appApi,
   label:saved.label,
   version:saved.version,
   url:'/s/'+encodeURIComponent(saved.appApi),
   issues:[...run.issues,...saved.issues],
   files:run.files.length
  });
 }));
}
