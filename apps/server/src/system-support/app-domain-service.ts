import {randomBytes} from 'node:crypto';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {checkDnsTxtProof,dnsProofFailureMessage,type DnsTxtProofResult} from './dns-txt-proof.js';
import {isAppApiName} from './app-sign-in-service.js';
import {cloudflareFromEnv,appDomainCnameTarget,CloudflareError,
 type CloudflareHostnames,type CloudflareHostname} from './cloudflare-custom-hostnames.js';

/**
 * Publish on domain: one published app also opens on the tenant's own domain
 * (abc.com or app.abc.com). Nothing is copied to the tenant's hosting: their DNS
 * points at this platform and this server stays in control. The row below is the
 * whole mapping (domain -> owner tenant + app + who may sign in there).
 *
 * This is separate from md_tenant_domains (a tenant's login domain for the whole
 * platform) and from md_mail_domains (email only), so an app domain never becomes
 * a platform login domain by accident. Ownership is proved with the same DNS TXT
 * proof the mail/tenant domains use. An unverified domain never resolves, never
 * passes CORS and never signs anyone in.
 */
export const APP_DOMAIN_DDL=`
CREATE TABLE IF NOT EXISTS md_app_domains(
 domain text PRIMARY KEY CHECK (domain=lower(domain)),
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 allow_all_tenants boolean NOT NULL DEFAULT false,
 verification_token text NOT NULL,
 verified_at timestamptz,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,app_api));
ALTER TABLE md_app_domains ADD COLUMN IF NOT EXISTS cloudflare_hostname_id text;
ALTER TABLE md_app_domains ADD COLUMN IF NOT EXISTS cloudflare_status text;
ALTER TABLE md_app_domains ADD COLUMN IF NOT EXISTS cloudflare_ssl_status text;
`;

export class AppDomainError extends Error{
 constructor(readonly status:number,message:string){super(message);}
}

export type AppDomainRow={domain:string;tenant_id:string;app_api:string;allow_all_tenants:boolean;
 verification_token:string;verified_at:Date|string|null;
 cloudflare_hostname_id?:string|null;cloudflare_status?:string|null;cloudflare_ssl_status?:string|null};
export type VerifiedAppDomain={domain:string;tenantId:string;app:string;allowAllTenants:boolean};

/** The TXT record the tenant adds to prove they own the domain. */
export const appDomainTxtName=(domain:string)=>'_une-app.'+domain;
export const appDomainTxtValue=(token:string)=>'une-app='+token;

/**
 * Clean what the tenant typed into a bare host name, or refuse it in plain words.
 * Accepts "abc.com", "app.abc.com", "https://abc.com/" and "www.abc.com" is kept
 * as typed (www is a different host and needs its own DNS records).
 */
export function normalizeAppDomain(raw:unknown,platformHost:string):string{
 if(typeof raw!=='string'||!raw.trim())throw new AppDomainError(400,'Type your domain, for example abc.com or app.abc.com');
 let value=raw.trim().toLowerCase();
 value=value.replace(/^https?:\/\//,'').replace(/\/.*$/,'').replace(/\.$/,'');
 if(value.includes('@')||value.includes(':')||value.includes('*')||value.includes(' '))
  throw new AppDomainError(400,'Type only the domain, for example abc.com or app.abc.com (no https://, no port, no page path)');
 const labels=value.split('.');
 const labelOk=(label:string)=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
 if(value.length>253||labels.length<2||!labels.every(labelOk)||!/^[a-z]{2,}$/.test(labels[labels.length-1]))
  throw new AppDomainError(400,'That does not look like a domain. Type it like abc.com or app.abc.com');
 if(value===platformHost||value.endsWith('.'+platformHost))
  throw new AppDomainError(400,'That is the platform domain. Type your own domain, for example abc.com');
 return value;
}

/** Host name from a Host/Origin/Referer value, lower case, no port. */
export function hostNameOf(value:string|undefined):string|undefined{
 if(!value)return undefined;
 try{
  const host=value.includes('://')?new URL(value).hostname:value.split(':')[0];
  const clean=host.trim().toLowerCase().replace(/\.$/,'');
  return clean||undefined;
 }catch{return undefined;}
}

type Actor={tenant_id:string;user_id:string};

export class AppDomainService{
 constructor(private readonly db:SqlPersistence,private readonly rbac:RbacEngine,
  /** True when the app is installed for the tenant (same check as app sign-in). */
  private readonly appInstalled:(tenantId:string,app:string)=>Promise<boolean>,
  private readonly platformHost:()=>string,
  /** Injectable for tests; production asks real DNS. */
  private readonly dnsProof:(name:string,expected:string)=>Promise<DnsTxtProofResult>=checkDnsTxtProof,
  /** Called after any change so host caches (CORS) forget stale answers at once. */
  private readonly onChange:()=>void=()=>{},
  /** Cloudflare for SaaS client; undefined = from env, null = not set up (fail safe). */
  private readonly cloudflare:CloudflareHostnames|null|undefined=undefined){}

 private checkApp(app:string){if(!isAppApiName(app))throw new AppDomainError(400,'Invalid app');}
 /** Only a user who can manage this app may see or change its domain (the token is shown). */
 private async requireManage(actor:Actor,app:string){
  this.checkApp(app);
  await this.rbac.require(actor.tenant_id,actor.user_id,'App:'+app,'manage');
  if(!await this.appInstalled(actor.tenant_id,app))throw new AppDomainError(404,'App not found');
 }
 private cf():CloudflareHostnames|null{
  return this.cloudflare===undefined?cloudflareFromEnv():this.cloudflare;
 }
 private async rowFor(tenantId:string,app:string):Promise<AppDomainRow|null>{
  const {rows}=await this.db.query<AppDomainRow>(
   'SELECT domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at,cloudflare_hostname_id,cloudflare_status,cloudflare_ssl_status FROM md_app_domains WHERE tenant_id=$1 AND app_api=$2',
   [tenantId,app]);
  return rows[0]??null;
 }
 private async storeCloudflare(tenantId:string,app:string,host:CloudflareHostname|null){
  await this.db.query('UPDATE md_app_domains SET cloudflare_hostname_id=$3,cloudflare_status=$4,cloudflare_ssl_status=$5,updated_at=now() WHERE tenant_id=$1 AND app_api=$2',
   [tenantId,app,host?.id||null,host?.status||null,host?.sslStatus||null]);
 }
 /**
  * Make sure Cloudflare knows this domain (it makes the SSL certificate).
  * Returns a plain-words problem, or '' when Cloudflare has the hostname.
  * Hard cap: never create past the included hostnames, so there is no bill.
  */
 private async ensureCloudflare(tenantId:string,app:string,row:AppDomainRow):Promise<string>{
  const cf=this.cf();
  if(!cf)return 'Saved, but not live yet: domain publishing is not finished on our side. '
   +'Your DNS records below are still correct to add; press Verify again later.';
  if(row.cloudflare_hostname_id){
   try{await this.storeCloudflare(tenantId,app,await cf.get(row.cloudflare_hostname_id));return '';}
   catch{/* gone or unreachable: fall through and create it again below */}
  }
  try{
   const {rows}=await this.db.query<{n:number|string}>(
    'SELECT count(*) AS n FROM md_app_domains WHERE cloudflare_hostname_id IS NOT NULL');
   const ours=Number(rows[0]?.n??0);
   const total=Math.max(ours,await cf.count().catch(()=>ours));
   if(total>=cf.cap)return 'Saved, but not live: the free domain limit ('+cf.cap+') is full, '
    +'so no new domain was created and nothing was charged. Remove an old domain first.';
   await this.storeCloudflare(tenantId,app,await cf.create(row.domain));
   return '';
  }catch(error){
   if(error instanceof CloudflareError&&error.quota)
    return 'Saved, but not live: the free domain limit is full, so nothing was created and nothing was charged.';
   return 'Saved, but not live yet: we could not set the domain up with Cloudflare just now. Press Verify again in a few minutes.';
  }
 }
 /** Delete the Cloudflare hostname so a removed/changed domain can never bill. Best effort. */
 private async dropCloudflare(row:AppDomainRow|null){
  const cf=this.cf();
  if(!cf||!row?.cloudflare_hostname_id)return;
  try{await cf.remove(row.cloudflare_hostname_id);}catch{/* DB row goes anyway; see docs cleanup note */}
 }
 private shape(app:string,row:AppDomainRow|null,message=''){
  const platformHost=this.platformHost();
  const cnameTarget=this.cf()?.cnameTarget??appDomainCnameTarget();
  if(!row)return {app,domain:'',allowAllTenants:false,status:'none' as const,verified:false,
   liveStatus:'none' as const,message,txtRecordName:'',txtRecordValue:'',cnameTarget,platformHost};
  const verified=Boolean(row.verified_at);
  const liveStatus=verified?'live' as const
   :!this.cf()||!row.cloudflare_hostname_id?'not-set-up' as const
   :row.cloudflare_status==='active'?'making-ssl' as const:'waiting-dns' as const;
  return {app,domain:row.domain,allowAllTenants:row.allow_all_tenants,
   status:verified?'verified' as const:'pending' as const,verified,liveStatus,
   message:message||(verified?'Live on '+row.domain+'.'
    :liveStatus==='making-ssl'?'DNS found. Making your SSL certificate — press Verify again in a few minutes.'
    :liveStatus==='waiting-dns'?'Waiting for DNS. Add the records below, then press Verify.'
    :'Saved, but not live yet. Add the DNS records below, then press Verify.'),
   txtRecordName:appDomainTxtName(row.domain),txtRecordValue:appDomainTxtValue(row.verification_token),
   cnameTarget,platformHost};
 }

 async read(actor:Actor,app:string){
  await this.requireManage(actor,app);
  let row=await this.rowFor(actor.tenant_id,app);
  // Refresh Cloudflare status so the popup shows waiting/making-SSL/live honestly.
  const cf=this.cf();
  if(row&&!row.verified_at&&row.cloudflare_hostname_id&&cf){
   try{await this.storeCloudflare(actor.tenant_id,app,await cf.get(row.cloudflare_hostname_id));
    row=await this.rowFor(actor.tenant_id,app);}catch{/* keep last known status */}
  }
  return this.shape(app,row);
 }

 /**
  * Save the domain + who may sign in there. One domain serves one app, worldwide:
  * a domain another tenant (or another app) already uses is refused in plain words.
  * Changing the domain starts verification again with a fresh TXT value.
  */
 async save(actor:Actor,app:string,body:unknown){
  await this.requireManage(actor,app);
  const input=(body&&typeof body==='object'&&!Array.isArray(body))?body as Record<string,unknown>:{};
  const domain=normalizeAppDomain(input.domain,this.platformHost());
  const allowAllTenants=input.allowAllTenants===true;
  const existing=await this.rowFor(actor.tenant_id,app);
  if(existing&&existing.domain===domain){
   await this.db.query('UPDATE md_app_domains SET allow_all_tenants=$3,updated_at=now() WHERE tenant_id=$1 AND app_api=$2',
    [actor.tenant_id,app,allowAllTenants]);
   const problem=existing.verified_at?'':await this.ensureCloudflare(actor.tenant_id,app,existing);
   this.onChange();
   return this.shape(app,await this.rowFor(actor.tenant_id,app),problem);
  }
  const taken=await this.db.query<{tenant_id:string;app_api:string}>(
   'SELECT tenant_id,app_api FROM md_app_domains WHERE domain=$1',[domain]);
  if(taken.rows[0])throw new AppDomainError(409,taken.rows[0].tenant_id===actor.tenant_id
   ?'That domain is already used by your app '+taken.rows[0].app_api+'. Remove it there first, or use a different domain.'
   :'That domain is already in use on this platform. If it is yours, remove it from the other account first, or use a different domain.');
  const tenantDomain=await this.db.query<{tenant_id:string}>(
   'SELECT tenant_id FROM md_tenant_domains WHERE domain=$1',[domain]);
  const ownedTenantDomain=tenantDomain.rows[0]?.tenant_id===actor.tenant_id;
  if(tenantDomain.rows[0]&&!ownedTenantDomain)
   throw new AppDomainError(409,'That domain is already in use on this platform. If it is yours, remove it from the other account first, or use a different domain.');
  const token=randomBytes(24).toString('base64url');
  // Domain changed: delete the old Cloudflare hostname so it can never bill.
  if(existing)await this.dropCloudflare(existing);
  try{
   await this.db.query(`INSERT INTO md_app_domains(domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at,created_by,cloudflare_hostname_id,cloudflare_status,cloudflare_ssl_status)
    VALUES($1,$2,$3,$4,$5,NULL,$6,NULL,NULL,NULL)
    ON CONFLICT(tenant_id,app_api) DO UPDATE SET domain=$1,allow_all_tenants=$4,verification_token=$5,
     verified_at=NULL,cloudflare_hostname_id=NULL,cloudflare_status=NULL,cloudflare_ssl_status=NULL,updated_at=now()`,
    [domain,actor.tenant_id,app,allowAllTenants,token,actor.user_id]);
  }catch(error){
   // Two saves raced for the same domain: the primary key is the final word.
   if((error as {code?:string}).code==='23505')
    throw new AppDomainError(409,'That domain is already in use on this platform. Use a different domain.');
   throw error;
  }
  const row=await this.rowFor(actor.tenant_id,app);
  const problem=row?await this.ensureCloudflare(actor.tenant_id,app,row):'';
  this.onChange();
  return this.shape(app,await this.rowFor(actor.tenant_id,app),problem);
 }

 /** Live only when our TXT proof passes AND Cloudflare hostname + SSL are both active. */
 async verify(actor:Actor,app:string){
  await this.requireManage(actor,app);
  const row=await this.rowFor(actor.tenant_id,app);
  if(!row)throw new AppDomainError(404,'Save a domain first, then add the DNS records and press Verify.');
  if(row.verified_at)return this.shape(app,row);
  // Ownership: our TXT record, or a tenant login domain this tenant already proved.
  const tenantDomain=await this.db.query<{tenant_id:string}>(
   'SELECT tenant_id FROM md_tenant_domains WHERE domain=$1',[row.domain]);
  if(tenantDomain.rows[0]?.tenant_id!==actor.tenant_id){
   const name=appDomainTxtName(row.domain);
   const proof=await this.dnsProof(name,appDomainTxtValue(row.verification_token));
   if(proof.status!=='match')throw new AppDomainError(422,dnsProofFailureMessage(proof,name,row.domain));
  }
  const problem=await this.ensureCloudflare(actor.tenant_id,app,row);
  const fresh=await this.rowFor(actor.tenant_id,app);
  const cf=this.cf();
  if(!problem&&fresh?.cloudflare_hostname_id&&cf){
   try{await this.storeCloudflare(actor.tenant_id,app,await cf.get(fresh.cloudflare_hostname_id));}
   catch{/* status stays as last known; popup says press Verify again */}
  }
  const now=await this.rowFor(actor.tenant_id,app);
  if(now&&now.cloudflare_status==='active'&&now.cloudflare_ssl_status==='active'){
   await this.db.query('UPDATE md_app_domains SET verified_at=now(),updated_at=now() WHERE tenant_id=$1 AND app_api=$2',
    [actor.tenant_id,app]);
   this.onChange();
   return this.shape(app,await this.rowFor(actor.tenant_id,app),
    'Verified. Your app now opens on your domain automatically. Nothing else to upload.');
  }
  this.onChange();
  return this.shape(app,now,problem);
 }

 async remove(actor:Actor,app:string){
  await this.requireManage(actor,app);
  // Delete the Cloudflare hostname first so a removed domain can never bill.
  await this.dropCloudflare(await this.rowFor(actor.tenant_id,app));
  await this.db.query('DELETE FROM md_app_domains WHERE tenant_id=$1 AND app_api=$2',[actor.tenant_id,app]);
  this.onChange();
  return this.shape(app,null);
 }

 /** The verified app domain for a host, or null. Unverified domains never resolve. */
 async verifiedForHost(host:string|undefined):Promise<VerifiedAppDomain|null>{
  const clean=hostNameOf(host);
  if(!clean||clean===this.platformHost())return null;
  let rows:{domain:string;tenant_id:string;app_api:string;allow_all_tenants:boolean}[];
  try{({rows}=await this.db.query(
   'SELECT domain,tenant_id,app_api,allow_all_tenants FROM md_app_domains WHERE domain=$1 AND verified_at IS NOT NULL',
   [clean]));}
  catch(error){if((error as {code?:string}).code==='42P01')return null;throw error;}
  const row=rows[0];
  return row?{domain:row.domain,tenantId:row.tenant_id,app:row.app_api,allowAllTenants:row.allow_all_tenants}:null;
 }

 /**
  * The checkbox, enforced on the server: on this domain only its app opens, and
  * unless "allow all tenants" is on, only the owner tenant's users may sign in.
  */
 assertAllowed(domain:VerifiedAppDomain,app:string,tenantId:string){
  if(domain.app!==app)
   throw new AppDomainError(403,'This domain opens a different app. Open '+domain.domain+' to use it.');
  if(!domain.allowAllTenants&&domain.tenantId!==tenantId)
   throw new AppDomainError(403,'This app domain is for its owner company only. Sign in on the platform address instead.');
 }
}
