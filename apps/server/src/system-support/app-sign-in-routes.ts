import type {Express,Request,Response,NextFunction} from 'express';
import type {AppSignInService,AppSession} from './app-sign-in-service.js';
import {AppSignInError,isAppApiName} from './app-sign-in-service.js';
import {AppDomainError} from './app-domain-service.js';

/**
 * Sign-in for apps that run on their own (/une/apps/<APP>). Public routes (no bearer token needed):
 *  POST /api/auth/app/sign-in   {app,email,password,tenantSlug?} -> app token (email + password screen of the app)
 *  POST /api/auth/app/session   {app}                            -> app token from the platform sign-in cookie
 *  POST /api/auth/app/refresh   {app,refresh_token?}             -> new app token (cookie used when no token is sent)
 *  POST /api/auth/app/sign-out  {app?,refresh_token?}            -> ends this app sign-in only (204)
 * Signed-in routes:
 *  GET  /api/auth/landing-app                                    -> the user's default landing app (Android app)
 *  GET|PUT /api/metadata/apps/:app/sign-in-settings              -> App Studio "Sign-in expires after"
 *  GET|PUT /api/metadata/apps/:app/update-settings               -> App Studio "Updates" {autoUpdate,at}
 * Answer of the first three: {access_token,refresh_token,expires_in,token_type,app,expires_after,
 *  session_expires_at,landingAppApi}. The refresh token is also kept in an HttpOnly cookie for the app.
 */
type Actor={tenant_id:string;user_id:string};
type Req=Request&{actor?:Actor};
export type AppSignInRouteDeps={
 service:AppSignInService;
 /** Tenant for an email sign-in: the same choice as the platform login (host, tenant slug, shared email).
  * On a verified app domain the domain decides (owner tenant only, or any tenant when allowed). */
 resolveSignInTenant:(req:Request,tenantSlug:unknown,email:string,password:string,app:string)=>Promise<string|undefined>;
 /** Publish on domain: refuse a session whose tenant may not use this host for this app. */
 assertDomainAllowed?:(req:Request,app:string,tenantId:string)=>Promise<void>;
 /** Name of the platform refresh cookie and the way it is read. */
 platformCookie:(req:Request)=>string|undefined;
 landingApps:(actor:Actor)=>Promise<{apiName:string;label:string}[]>;
 landingPreference:(tenantId:string,userId:string)=>Promise<string>;
 secureCookies:()=>boolean;
};
const route=(fn:(req:Req,res:Response)=>Promise<unknown>)=>(req:Request,res:Response,next:NextFunction)=>{
 void fn(req,res).catch(error=>{
  if(error instanceof AppSignInError){res.status(error.status).json({error:error.message});return;}
  next(error);
 });
};
const cookieName=(app:string)=>'md_app_'+app;
const readCookie=(req:Request,name:string)=>(req.get('cookie')??'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
const noStore=(res:Response)=>{res.setHeader('Cache-Control','no-store');};
/** Maximum life of the cookie: a "never" sign-in keeps its cookie for a year and is renewed at each refresh. */
const cookieSeconds=(session:AppSession)=>session.sessionExpiresAt===null?31536000
 :Math.max(1,session.sessionExpiresAt-Math.floor(Date.now()/1000));
export function registerAppSignInPublicRoutes(app:Express,deps:AppSignInRouteDeps){
 const {service}=deps;
 const secure=()=>deps.secureCookies()?'; Secure':'';
 const issueBody=async(req:Request,res:Response,session:AppSession)=>{
  // On an app domain the checkbox is checked before any token is handed out; a
  // refused session is ended at once so it cannot be reused elsewhere.
  try{await deps.assertDomainAllowed?.(req,session.app,session.tenantId);}
  catch(error){await service.signOut(session.accessToken,session.refreshToken);
   throw error instanceof AppDomainError?new AppSignInError(error.status,error.message):error;}
  noStore(res);
  res.setHeader('Set-Cookie',`${cookieName(session.app)}=${session.refreshToken}; HttpOnly; Path=/api/auth/app; Max-Age=${cookieSeconds(session)}; SameSite=Lax${secure()}`);
  res.json({access_token:session.accessToken,refresh_token:session.refreshToken,token_type:'Bearer',expires_in:session.expiresIn,
   app:session.app,continued:session.continued,expires_after:session.expiresAfter,session_expires_at:session.sessionExpiresAt,
   landingAppApi:await deps.landingPreference(session.tenantId,session.userId)});
 };
 const context=(req:Request)=>({ip:req.ip});
 const appOf=(req:Request)=>{
  const value=req.body?.app;
  if(!isAppApiName(value))throw new AppSignInError(400,'Invalid app');
  return value;
 };
 app.post('/api/auth/app/sign-in',route(async(req,res)=>{
  const {email,password,tenantSlug}=req.body??{};
  const appApi=appOf(req);
  if(typeof email!=='string'||typeof password!=='string'||!email.trim())throw new AppSignInError(400,'Email and password required');
  const tenantId=await deps.resolveSignInTenant(req,tenantSlug,email,password,appApi);
  if(!tenantId)throw new AppSignInError(401,'Invalid credentials or tenant domain');
  try{await issueBody(req,res,await service.signIn(tenantId,email,password,appApi,context(req)));}
  catch(error){
   // Wrong credentials and a refused sign-in look the same; an account that needs MFA signs in on the platform first.
   if(error instanceof Error&&!(error instanceof AppSignInError)){
    if(error.message==='MFA required')throw new AppSignInError(403,'This account needs a second step. Sign in on the platform first, then open the app.');
    if(error.message.startsWith('Invalid credentials')||error.message.startsWith('Password expired.'))throw new AppSignInError(401,error.message);
   }
   throw error;
  }
 }));
 app.post('/api/auth/app/session',route(async(req,res)=>{
  await issueBody(req,res,await service.fromPlatformSession(deps.platformCookie(req),appOf(req),context(req),
   readCookie(req,cookieName(appOf(req)))));
 }));
 app.post('/api/auth/app/refresh',route(async(req,res)=>{
  const appApi=appOf(req);
  const body=req.body?.refresh_token;
  const token=typeof body==='string'&&body?body:readCookie(req,cookieName(appApi));
  await issueBody(req,res,await service.refresh(token,appApi,context(req)));
 }));
 app.post('/api/auth/app/sign-out',route(async(req,res)=>{
  const appApi=isAppApiName(req.body?.app)?req.body.app as string:undefined;
  const bearer=/^Bearer ([a-zA-Z0-9_-]+)$/.exec(req.get('authorization')??'')?.[1];
  const body=req.body?.refresh_token;
  const refresh=typeof body==='string'&&body?body:appApi?readCookie(req,cookieName(appApi)):undefined;
  await service.signOut(bearer,refresh);
  if(appApi)res.setHeader('Set-Cookie',`${cookieName(appApi)}=; HttpOnly; Path=/api/auth/app; Max-Age=0; SameSite=Lax${secure()}`);
  res.status(204).end();
 }));
}
/** Registered after the bearer check: these need a signed-in user. */
export function registerAppSignInSignedInRoutes(app:Express,deps:AppSignInRouteDeps){
 const {service}=deps;
 app.get('/api/auth/landing-app',route(async(req,res)=>{
  const actor=req.actor!;
  noStore(res);
  res.json(await service.landing(actor.tenant_id,actor.user_id,await deps.landingApps(actor)));
 }));
 app.get('/api/metadata/apps/:app/sign-in-settings',route(async(req,res)=>{
  noStore(res);
  res.json(await service.readSettings(req.actor!,String(req.params.app)));
 }));
 app.put('/api/metadata/apps/:app/sign-in-settings',route(async(req,res)=>{
  noStore(res);
  res.json(await service.saveSettings(req.actor!,String(req.params.app),req.body?.expiresAfter));
 }));
 app.get('/api/metadata/apps/:app/update-settings',route(async(req,res)=>{
  noStore(res);
  res.json(await service.readUpdates(req.actor!,String(req.params.app)));
 }));
 app.put('/api/metadata/apps/:app/update-settings',route(async(req,res)=>{
  noStore(res);
  res.json(await service.saveUpdates(req.actor!,String(req.params.app),req.body));
 }));
}
