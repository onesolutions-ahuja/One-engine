import type {Express,Request,Response,NextFunction} from 'express';
import {AppDomainError,hostNameOf,type AppDomainService} from './app-domain-service.js';

/**
 * Publish on domain routes.
 *  Public:    GET    /api/auth/app-domain                  -> which app this host opens (verified domains only)
 *  Signed in: GET    /api/metadata/apps/:app/domain        -> App Settings popup reads its settings
 *             PUT    /api/metadata/apps/:app/domain        -> save domain + allow-all-tenants checkbox
 *             POST   /api/metadata/apps/:app/domain/verify -> check the DNS TXT record
 *             DELETE /api/metadata/apps/:app/domain        -> remove the domain from this app
 * Changing settings needs App:<APP> manage (checked in the service).
 */
type Actor={tenant_id:string;user_id:string};
type Req=Request&{actor?:Actor};
const route=(fn:(req:Req,res:Response)=>Promise<unknown>)=>(req:Request,res:Response,next:NextFunction)=>{
 void fn(req,res).catch(error=>{
  if(error instanceof AppDomainError){res.status(error.status).json({error:error.message});return;}
  next(error);
 });
};
const noStore=(res:Response)=>{res.setHeader('Cache-Control','no-store');};

/** The browser host a request came from: Origin first, then Referer, then Host. */
export function requestHost(req:Request):string|undefined{
 const origin=req.get('origin');
 if(origin)return hostNameOf(origin);
 const referer=req.get('referer');
 if(referer)return hostNameOf(referer);
 return hostNameOf(req.get('host'));
}

export function registerAppDomainPublicRoutes(app:Express,service:AppDomainService){
 // Verify opens this on the domain itself: the right answer means the domain comes to this server.
 app.get('/api/auth/app-domain/check',route(async(req,res)=>{
  noStore(res);
  const check=await service.checkForHost(req.get('host'));
  if(!check){res.status(404).json({error:'No app is published on this domain'});return;}
  res.json({check});
 }));
 app.get('/api/auth/app-domain',route(async(req,res)=>{
  noStore(res);
  const found=await service.verifiedForHost(requestHost(req));
  if(!found){res.status(404).json({error:'No app is published on this domain'});return;}
  res.json({domain:found.domain,app:found.app,allowAllTenants:found.allowAllTenants});
 }));
}

/** Registered after the bearer check: these need a signed-in user. */
export function registerAppDomainSignedInRoutes(app:Express,service:AppDomainService){
 app.get('/api/metadata/apps/:app/domain',route(async(req,res)=>{
  noStore(res);
  res.json(await service.read(req.actor!,String(req.params.app)));
 }));
 app.put('/api/metadata/apps/:app/domain',route(async(req,res)=>{
  noStore(res);
  res.json(await service.save(req.actor!,String(req.params.app),req.body));
 }));
 app.post('/api/metadata/apps/:app/domain/verify',route(async(req,res)=>{
  noStore(res);
  res.json(await service.verify(req.actor!,String(req.params.app)));
 }));
 app.delete('/api/metadata/apps/:app/domain',route(async(req,res)=>{
  noStore(res);
  res.json(await service.remove(req.actor!,String(req.params.app)));
 }));
}
