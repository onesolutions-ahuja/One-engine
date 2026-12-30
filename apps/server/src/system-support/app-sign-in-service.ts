import type {SqlPersistence,SqlExecutor} from '../system-files/sql-persistence.js';
import type {AuthenticationService} from '../system-files/authentication.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {LoginContext} from './session-policy-service.js';
import {devicesOfAppLogin,joinLoginGroup} from './till-login-service.js';
import {withAuditContext} from './audit-context.js';

/**
 * App sign-in. Every app runs on the one domain (/une/apps/<APP>). An app opened while nobody is
 * signed in shows its own email + password screen, and that issues an APP token: a normal session
 * (same RBAC, same revoke) that is tagged with the app and ends when the app's own setting says
 * ("Sign-in expires after": 5 minutes, 1 day, 1 week, never). The platform session is not changed.
 * A user already signed in on the platform opens an app with no second login: the app asks for
 * a token with the platform cookie.
 */
export const APP_SIGN_IN_DDL=`
ALTER TABLE md_sessions ADD COLUMN IF NOT EXISTS app_api text;
ALTER TABLE md_refresh_sessions ADD COLUMN IF NOT EXISTS app_api text;
ALTER TABLE md_refresh_sessions ADD COLUMN IF NOT EXISTS app_signed_in_at timestamptz;
CREATE INDEX IF NOT EXISTS md_refresh_sessions_app ON md_refresh_sessions(tenant_id,user_id) WHERE app_api IS NOT NULL;
CREATE TABLE IF NOT EXISTS md_app_sign_in_settings(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 expires_after text NOT NULL DEFAULT '1d' CHECK (expires_after IN ('5m','1d','1w','never')),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api));
-- App Studio "Updates": does a till take a newly published version by itself, and at what
-- time of day (the till's own clock). Off: it keeps the version it has.
CREATE TABLE IF NOT EXISTS md_app_update_settings(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 auto_update boolean NOT NULL DEFAULT true,
 update_at text NOT NULL DEFAULT '03:00' CHECK (update_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api));
`;
export type AppUpdateSettings={app:string;autoUpdate:boolean;at:string};
const UPDATE_TIME=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export const APP_SIGN_IN_CHOICES=['5m','1d','1w','never'] as const;
export type AppSignInExpiry=typeof APP_SIGN_IN_CHOICES[number];
/** Used when the app has no setting yet. */
export const DEFAULT_APP_SIGN_IN_EXPIRY:AppSignInExpiry='1d';
const SECONDS:Record<AppSignInExpiry,number>={'5m':300,'1d':86400,'1w':604800,never:10*365*86400};
export const appSignInSeconds=(value:AppSignInExpiry)=>SECONDS[value];
export const isAppSignInExpiry=(value:unknown):value is AppSignInExpiry=>
 typeof value==='string'&&(APP_SIGN_IN_CHOICES as readonly string[]).includes(value);
const APP_API=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
export const isAppApiName=(value:unknown):value is string=>typeof value==='string'&&APP_API.test(value);

export class AppSignInError extends Error{
 constructor(readonly status:number,message:string){super(message);}
}
export type AppSession={accessToken:string;refreshToken:string;expiresIn:number;tenantId:string;userId:string;
 app:string;expiresAfter:AppSignInExpiry;sessionExpiresAt:number|null;
 /** It goes on with the sign-in this browser had (false: that one ended). */
 continued:boolean};

export class AppSignInService{
 constructor(private readonly db:SqlPersistence,private readonly auth:AuthenticationService,private readonly rbac:RbacEngine,
  /** True when the app is installed and licensed for the tenant (the same list the app switcher uses). */
  private readonly appInstalled:(tenantId:string,app:string)=>Promise<boolean>){}

 async expiry(tenantId:string,app:string,db:SqlExecutor=this.db):Promise<AppSignInExpiry>{
  const {rows}=await db.query<{expires_after:string}>(
   'SELECT expires_after FROM md_app_sign_in_settings WHERE tenant_id=$1 AND app_api=$2',[tenantId,app]);
  return isAppSignInExpiry(rows[0]?.expires_after)?rows[0]!.expires_after as AppSignInExpiry:DEFAULT_APP_SIGN_IN_EXPIRY;
 }
 /** App Studio setting: anyone who may open the app can read it; changing it needs App manage. */
 async readSettings(actor:{tenant_id:string;user_id:string},app:string){
  this.checkApp(app);
  await this.rbac.require(actor.tenant_id,actor.user_id,'App:'+app,'read');
  return {app,expiresAfter:await this.expiry(actor.tenant_id,app),choices:[...APP_SIGN_IN_CHOICES]};
 }
 async saveSettings(actor:{tenant_id:string;user_id:string},app:string,value:unknown){
  this.checkApp(app);
  if(!isAppSignInExpiry(value))throw new AppSignInError(400,'Choose 5 minutes, 1 day, 1 week or never');
  await this.rbac.require(actor.tenant_id,actor.user_id,'App:'+app,'manage');
  if(!await this.appInstalled(actor.tenant_id,app))throw new AppSignInError(404,'App not found');
  await this.db.transaction(async client=>{
   await client.query(`INSERT INTO md_app_sign_in_settings(tenant_id,app_api,expires_after,updated_by) VALUES($1,$2,$3,$4)
    ON CONFLICT(tenant_id,app_api) DO UPDATE SET expires_after=$3,updated_by=$4,updated_at=now()`,[actor.tenant_id,app,value,actor.user_id]);
   await client.query("INSERT INTO md_security_events(tenant_id,actor_user_id,subject_user_id,action) VALUES($1,$2,$2,'AppSignInExpiryChanged')",
    [actor.tenant_id,actor.user_id]);
  });
  return {app,expiresAfter:value,choices:[...APP_SIGN_IN_CHOICES]};
 }
 /** App Studio "Updates" (any app): read like the sign-in setting; changing it needs App manage. */
 async readUpdates(actor:{tenant_id:string;user_id:string},app:string):Promise<AppUpdateSettings>{
  this.checkApp(app);
  await this.rbac.require(actor.tenant_id,actor.user_id,'App:'+app,'read');
  const {rows}=await this.db.query<{auto_update:boolean;update_at:string}>(
   'SELECT auto_update,update_at FROM md_app_update_settings WHERE tenant_id=$1 AND app_api=$2',[actor.tenant_id,app]);
  return {app,autoUpdate:rows[0]?.auto_update??true,at:rows[0]?.update_at??'03:00'};
 }
 async saveUpdates(actor:{tenant_id:string;user_id:string},app:string,body:unknown):Promise<AppUpdateSettings>{
  this.checkApp(app);
  const {autoUpdate,at}=(body??{}) as {autoUpdate?:unknown;at?:unknown};
  if(typeof autoUpdate!=='boolean'||typeof at!=='string'||!UPDATE_TIME.test(at))throw new AppSignInError(400,'Choose on or off and a time such as 03:00');
  await this.rbac.require(actor.tenant_id,actor.user_id,'App:'+app,'manage');
  if(!await this.appInstalled(actor.tenant_id,app))throw new AppSignInError(404,'App not found');
  await this.db.query(`INSERT INTO md_app_update_settings(tenant_id,app_api,auto_update,update_at,updated_by) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(tenant_id,app_api) DO UPDATE SET auto_update=$3,update_at=$4,updated_by=$5,updated_at=now()`,[actor.tenant_id,app,autoUpdate,at,actor.user_id]);
  return {app,autoUpdate,at};
 }
 private checkApp(app:string){if(!isAppApiName(app))throw new AppSignInError(400,'Invalid app');}
 /** RBAC stays on the server: the user needs read on App:<APP>, and the app must be installed for the tenant. */
 private async mayOpen(tenantId:string,userId:string,app:string){
  if(!await this.appInstalled(tenantId,app)||!await this.rbac.allowed(tenantId,userId,'App:'+app,'read'))
   throw new AppSignInError(403,'You do not have access to this app');
 }
 private async shape(tokens:{accessToken:string;refreshToken:string;expiresIn:number},tenantId:string,userId:string,app:string,
  expiresAfter:AppSignInExpiry,secondsLeft:number,continued=false):Promise<AppSession>{
  return {accessToken:tokens.accessToken,refreshToken:tokens.refreshToken,expiresIn:tokens.expiresIn,continued,tenantId,userId,app,expiresAfter,sessionExpiresAt:expiresAfter==='never'?null:Math.floor(Date.now()/1000)+secondsLeft};
 }
 /** Email + password (the tenant is already chosen by the route). */
 async signIn(tenantId:string,email:string,password:string,app:string,context:LoginContext={}):Promise<AppSession>{
  this.checkApp(app);
  const userId=await this.auth.verifyIdentity(tenantId,email,password,context.ip);
  await this.mayOpen(tenantId,userId,app);
  const expiresAfter=await this.expiry(tenantId,app),seconds=appSignInSeconds(expiresAfter);
  const tokens=await this.auth.issuePasswordSession(tenantId,userId,context,{app,seconds});
  return this.shape(tokens,tenantId,userId,app,expiresAfter,seconds);
 }
 /** "Check existing platform session": the platform refresh cookie is checked (not used up); when it is valid
  * the user gets an app token with no second login. */
 async fromPlatformSession(platformRefreshToken:string|undefined,app:string,context:LoginContext={},
  appRefreshToken?:string):Promise<AppSession>{
  this.checkApp(app);
  if(!platformRefreshToken)throw new AppSignInError(401,'Not signed in');
  let who:{tenant_id:string;user_id:string;mfa_verified:boolean;family_id:string};
  try{who=await this.auth.verifyPlatformSession(platformRefreshToken,context);}
  catch{throw new AppSignInError(401,'Not signed in');}
  // Somebody works in this browser's app with a staff PIN: the platform login under it stays theirs.
  const working=await this.auth.workingStaffLogin(appRefreshToken,app,who.tenant_id);
  if(working)who={...who,user_id:working.user_id,mfa_verified:working.mfa_verified};
  await this.mayOpen(who.tenant_id,who.user_id,app);
  const expiresAfter=await this.expiry(who.tenant_id,app),seconds=appSignInSeconds(expiresAfter);
  // The same person in the same browser goes on with the app sign-in it has: its till stays.
  const going=working?.family_id??await this.auth.continuingAppFamily(appRefreshToken,app,who.tenant_id,who.user_id);
  const tokens=await this.auth.issueAppSession(who.tenant_id,who.user_id,who.mfa_verified,{app,seconds,...(going?{family:going}:{})},context);
  if(!going)await joinLoginGroup(this.db,who.tenant_id,tokens.familyId,who.family_id);
  return this.shape(tokens,who.tenant_id,who.user_id,app,expiresAfter,seconds,Boolean(going));
 }
 async refresh(refreshToken:string|undefined,app:string,context:LoginContext={}):Promise<AppSession>{
  this.checkApp(app);
  if(!refreshToken)throw new AppSignInError(401,'Sign in again');
  let session;
  try{session=await this.auth.refreshApp(refreshToken,app,(tenant,client)=>this.expiry(tenant,app,client).then(appSignInSeconds),context);}
  catch{throw new AppSignInError(401,'Sign in again');}
  try{await this.mayOpen(session.tenant_id,session.user_id,app);}
  catch(error){await this.auth.signOut(session.accessToken);throw error;}
  const expiresAfter=await this.expiry(session.tenant_id,app);
  return this.shape(session,session.tenant_id,session.user_id,app,expiresAfter,session.sessionSecondsLeft,true);
 }
 /** Frees a Named Device (clears its DeviceId) as the user who signs out; set once at start-up. */
 private freeDevice:((tenantId:string,userId:string,deviceId:string)=>Promise<unknown>)|null=null;
 setDeviceRelease(run:(tenantId:string,userId:string,deviceId:string)=>Promise<unknown>){this.freeDevice=run;}
 /** The Named Devices (till, kiosk, display) this app sign-in uses are free again. */
 private async freeDevices(accessToken:string|undefined,refreshToken:string|undefined){
  if(!this.freeDevice)return;
  const login=await this.auth.appLogin(accessToken,refreshToken);
  if(!login)return;
  for(const id of await devicesOfAppLogin(this.db,login.tenant_id,login.family_id))
   await withAuditContext({actorTenant:login.tenant_id,actorUser:login.user_id,sessionFamily:login.family_id},
    ()=>this.freeDevice!(login.tenant_id,login.user_id,id));
 }
 /** Ends this app sign-in only (the platform session and other apps are untouched) and frees the
  * Named Device it used. A device that cannot be freed never stops the sign-out. */
 async signOut(accessToken:string|undefined,refreshToken:string|undefined){
  try{await this.freeDevices(accessToken,refreshToken);}
  catch(error){console.error('app sign-out: its device was not freed',error);}
  if(accessToken)await this.auth.signOut(accessToken);
  if(refreshToken)await this.auth.signOutRefresh(refreshToken);
 }
 /** The user's default landing app (set on the platform, in the user's settings) and what the user may open. */
 async landing(tenantId:string,userId:string,apps:{apiName:string;label:string}[]){
  const {rows}=await this.db.query<{landing_app_api:string}>(
   'SELECT landing_app_api FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',[tenantId,userId]);
  const preference=rows[0]?.landing_app_api??'Setup';
  const own=apps.find(item=>item.apiName===preference);
  // The default may be Setup or an app the user can no longer open: then the first app the user can open.
  const chosen=own??apps[0]??null;
  return {landingAppApi:preference,app:chosen?{apiName:chosen.apiName,label:chosen.label}:null,fallback:Boolean(chosen&&!own),
   apps:apps.map(item=>({apiName:item.apiName,label:item.label}))};
 }
}
