import {createHash,randomBytes} from 'node:crypto';
import type {SqlPersistence,SqlExecutor} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {checkDnsTxtProof,dnsProofFailureMessage,type DnsTxtProofResult} from './dns-txt-proof.js';
import {isAppApiName} from './app-sign-in-service.js';
import {cloudflareFromEnv,appDomainCnameTarget,CloudflareError,cloudflareHostnameGone,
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

/** What this server answers for a saved domain at /api/auth/app-domain/check. */
export const appDomainCheckValue=(domain:string,token:string)=>
 createHash('sha256').update(domain+'\n'+token).digest('hex');
/**
 * The domain already comes to this server over https (its own Cloudflare zone or a direct
 * record): then no custom hostname is needed. Asked only after the TXT proof passed; the
 * certificate must be valid, no redirect is followed and the answer is only compared.
 */
export async function appDomainReachesUs(domain:string,expected:string,fetchFn:typeof fetch=fetch):Promise<boolean>{
 try{
  const response=await fetchFn('https://'+domain+'/api/auth/app-domain/check',
   {redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});
  if(!response.ok)return false;
  return ((await response.json()) as {check?:unknown}).check===expected;
 }catch{return false;}
}

export class AppDomainError extends Error{
 constructor(readonly status:number,message:string){super(message);}
}

export type AppDomainRow={domain:string;tenant_id:string;app_api:string;allow_all_tenants:boolean;
 verification_token:string;verified_at:Date|string|null;created_at?:Date|string|null;
 cloudflare_hostname_id?:string|null;cloudflare_status?:string|null;cloudflare_ssl_status?:string|null};
/** Unverified claims are squatting + Cloudflare hostnames, so they are bounded:
 * at most this many fresh pending domains per tenant, and a pending claim
 * older than the expiry may be taken over by whoever verifies ownership. */
export const APP_DOMAIN_PENDING_LIMIT=5;
export const APP_DOMAIN_PENDING_EXPIRY_DAYS=30;
const pendingExpired=(row:{verified_at:unknown;created_at?:Date|string|null})=>{
 if(row.verified_at||!row.created_at)return false;
 const at=new Date(row.created_at).getTime();
 return Number.isFinite(at)&&at<=Date.now()-APP_DOMAIN_PENDING_EXPIRY_DAYS*86400000;
};
type Executor=SqlExecutor;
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
  private readonly cloudflare:CloudflareHostnames|null|undefined=undefined,
  /** Injectable for tests; production opens the domain over https. */
  private readonly reachesUs:(domain:string,expected:string)=>Promise<boolean>=appDomainReachesUs){}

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
 private async rowFor(tenantId:string,app:string,exec:Executor=this.db):Promise<AppDomainRow|null>{
  const {rows}=await exec.query<AppDomainRow>(
   'SELECT domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at,created_at,cloudflare_hostname_id,cloudflare_status,cloudflare_ssl_status FROM md_app_domains WHERE tenant_id=$1 AND app_api=$2',
   [tenantId,app]);
  return rows[0]??null;
 }
 /** Guarded by domain: a slow save/verify for the old domain must never write
  * its Cloudflare state (or anything else) onto a row that now holds a
  * different domain. Returns false when the row moved on. */
 private async storeCloudflare(tenantId:string,app:string,domain:string,
  host:CloudflareHostname|null,exec:Executor=this.db):Promise<boolean>{
  const {rows}=await exec.query<{domain:string}>(
   'UPDATE md_app_domains SET cloudflare_hostname_id=$3,cloudflare_status=$4,cloudflare_ssl_status=$5,updated_at=now() WHERE tenant_id=$1 AND app_api=$2 AND domain=$6 RETURNING domain',
   [tenantId,app,host?.id||null,host?.status||null,host?.sslStatus||null,domain]);
  return rows.length>0;
 }
 /**
  * Make sure Cloudflare knows this domain (it makes the SSL certificate).
  * Returns a plain-words problem, or '' when Cloudflare has the hostname.
  * Hard cap: never create past the included hostnames, so there is no bill.
  * The count + create run under one advisory lock in one transaction, so two
  * saves at once cannot both see "one space left" and both create; if the
  * count cannot be checked, nothing is created (never a DB-only guess).
  */
 private async ensureCloudflare(tenantId:string,app:string,row:AppDomainRow):Promise<string>{
  const cf=this.cf();
  if(!cf)return 'Saved, but not live yet: domain publishing is not finished on our side. '
   +'Your DNS records below are still correct to add; press Verify again later.';
  if(row.cloudflare_hostname_id){
   try{
    const host=await cf.get(row.cloudflare_hostname_id);
    if(host.hostname.toLowerCase()!==row.domain)
     throw new CloudflareError('hostname not found for this domain',false,404);
    return await this.storeCloudflare(tenantId,app,row.domain,host)?''
     :'Saved, but the domain changed while we checked. Press Verify again.';
   }catch(error){
    if(!cloudflareHostnameGone(error))
     return 'Saved, but not live yet: we could not check the domain with Cloudflare just now. Press Verify again in a few minutes.';
    // Hostname is gone (deleted outside, or an old save half-finished):
    // forget the dead id (only if the row still holds it) and create again.
    await this.db.query(
     'UPDATE md_app_domains SET cloudflare_hostname_id=NULL,cloudflare_status=NULL,cloudflare_ssl_status=NULL,verified_at=NULL,updated_at=now() WHERE tenant_id=$1 AND app_api=$2 AND domain=$3 AND cloudflare_hostname_id=$4',
     [tenantId,app,row.domain,row.cloudflare_hostname_id]);
   }
  }
  try{
   return await this.db.transaction(async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
     ['md_app_domains:cloudflare-cap']);
    const fresh=await this.rowFor(tenantId,app,client as unknown as Executor);
    if(!fresh||fresh.domain!==row.domain)
     return 'Saved, but the domain changed while we checked. Press Verify again.';
    if(fresh.cloudflare_hostname_id)return ''; // another save created it first
    const {rows}=await client.query<{n:number|string}>(
     'SELECT count(*) AS n FROM md_app_domains WHERE cloudflare_hostname_id IS NOT NULL');
    const ours=Number(rows[0]?.n??0);
    let total:number;
    try{total=Math.max(ours,await cf.count());}
    catch{return 'Saved, but not live yet: we could not check the free domain limit, '
     +'so no new domain was created and nothing was charged. Press Verify again in a few minutes.';}
    if(total>=cf.cap)return 'Saved, but not live: the free domain limit ('+cf.cap+') is full, '
     +'so no new domain was created and nothing was charged. Remove an old domain first.';
    const host=await cf.create(row.domain);
    if(!await this.storeCloudflare(tenantId,app,row.domain,host,client as unknown as Executor)){
     // Row moved to another domain while creating: remove the orphan so it
     // can never count against the cap or bill.
     try{await cf.remove(host.id);}catch{/* cap count still sees it; docs cleanup */}
     return 'Saved, but the domain changed while we checked. Press Verify again.';
    }
    return '';
   });
  }catch(error){
   if(error instanceof CloudflareError&&error.quota)
    return 'Saved, but not live: the free domain limit is full, so nothing was created and nothing was charged.';
   return 'Saved, but not live yet: we could not set the domain up with Cloudflare just now. Press Verify again in a few minutes.';
  }
 }
 /**
  * A verified row whose Cloudflare hostname is gone (or was never stored) is
  * not live, whatever verified_at says. On save/verify, drop it back to
  * pending so it is created and verified again instead of claiming live.
  * A transient Cloudflare error changes nothing.
  */
 private async healVerified(tenantId:string,app:string,row:AppDomainRow):Promise<AppDomainRow>{
  const cf=this.cf();
  // 'direct': verified without a custom hostname, so there is none to look for.
  if(!cf||!row.verified_at||row.cloudflare_status==='direct')return row;
  if(row.cloudflare_hostname_id){
   try{const host=await cf.get(row.cloudflare_hostname_id);
    if(host.hostname.toLowerCase()===row.domain)return row;}
   catch(error){if(!cloudflareHostnameGone(error))return row;}
  }
  await this.db.query(
   'UPDATE md_app_domains SET verified_at=NULL,cloudflare_hostname_id=NULL,cloudflare_status=NULL,cloudflare_ssl_status=NULL,updated_at=now() WHERE tenant_id=$1 AND app_api=$2 AND domain=$3',
   [tenantId,app,row.domain]);
  return await this.rowFor(tenantId,app)??row;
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
   try{await this.storeCloudflare(actor.tenant_id,app,row.domain,await cf.get(row.cloudflare_hostname_id));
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
   await this.db.query('UPDATE md_app_domains SET allow_all_tenants=$3,updated_at=now() WHERE tenant_id=$1 AND app_api=$2 AND domain=$4',
    [actor.tenant_id,app,allowAllTenants,domain]);
   const healed=await this.healVerified(actor.tenant_id,app,existing);
   const problem=healed.verified_at?'':await this.ensureCloudflare(actor.tenant_id,app,healed);
   this.onChange();
   return this.shape(app,await this.rowFor(actor.tenant_id,app),problem);
  }
  // Pending claims hold a domain (and a Cloudflare hostname) without proof,
  // so one tenant may only hold a few fresh ones at a time.
  const pending=await this.db.query<{n:number|string}>(
   `SELECT count(*) AS n FROM md_app_domains WHERE tenant_id=$1 AND app_api<>$2
    AND verified_at IS NULL AND created_at>now()-($3||' days')::interval`,
   [actor.tenant_id,app,String(APP_DOMAIN_PENDING_EXPIRY_DAYS)]);
  if(Number(pending.rows[0]?.n??0)>=APP_DOMAIN_PENDING_LIMIT)
   throw new AppDomainError(409,'You already have '+APP_DOMAIN_PENDING_LIMIT
    +' domains waiting for verification. Verify or remove one first, then save this domain.');
  const taken=await this.db.query<AppDomainRow>(
   'SELECT domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at,created_at,cloudflare_hostname_id,cloudflare_status,cloudflare_ssl_status FROM md_app_domains WHERE domain=$1',[domain]);
  if(taken.rows[0]&&pendingExpired(taken.rows[0])){
   // Stale unverified claim: it never proved ownership, so it frees the
   // domain. Guarded delete: if it verified in the meantime, it stays.
   const freed=await this.db.query<{domain:string}>(
    'DELETE FROM md_app_domains WHERE domain=$1 AND verified_at IS NULL RETURNING domain',[domain]);
   if(freed.rows[0])await this.dropCloudflare(taken.rows[0]);
   else throw new AppDomainError(409,'That domain is already in use on this platform. If it is yours, remove it from the other account first, or use a different domain.');
  }else if(taken.rows[0])throw new AppDomainError(409,taken.rows[0].tenant_id===actor.tenant_id
   ?'That domain is already used by your app '+taken.rows[0].app_api+'. Remove it there first, or use a different domain.'
   :'That domain is already in use on this platform. If it is yours, remove it from the other account first, or use a different domain.');
  const tenantDomain=await this.db.query<{tenant_id:string}>(
   'SELECT tenant_id FROM md_tenant_domains WHERE domain=$1',[domain]);
  const ownedTenantDomain=tenantDomain.rows[0]?.tenant_id===actor.tenant_id;
  if(tenantDomain.rows[0]&&!ownedTenantDomain)
   throw new AppDomainError(409,'That domain is already in use on this platform. If it is yours, remove it from the other account first, or use a different domain.');
  const token=randomBytes(24).toString('base64url');
  try{
   await this.db.query(`INSERT INTO md_app_domains(domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at,created_by,cloudflare_hostname_id,cloudflare_status,cloudflare_ssl_status)
    VALUES($1,$2,$3,$4,$5,NULL,$6,NULL,NULL,NULL)
    ON CONFLICT(tenant_id,app_api) DO UPDATE SET domain=$1,allow_all_tenants=$4,verification_token=$5,
     verified_at=NULL,created_at=now(),cloudflare_hostname_id=NULL,cloudflare_status=NULL,cloudflare_ssl_status=NULL,updated_at=now()`,
    [domain,actor.tenant_id,app,allowAllTenants,token,actor.user_id]);
  }catch(error){
   // Two saves raced for the same domain: the primary key is the final word.
   if((error as {code?:string}).code==='23505')
    throw new AppDomainError(409,'That domain is already in use on this platform. Use a different domain.');
   throw error;
  }
  // Domain changed and the new claim is saved: only now delete the old
  // Cloudflare hostname, so a refused save never breaks the old domain.
  if(existing&&existing.domain!==domain)await this.dropCloudflare(existing);
  const row=await this.rowFor(actor.tenant_id,app);
  const problem=row&&row.domain===domain?await this.ensureCloudflare(actor.tenant_id,app,row):'';
  this.onChange();
  return this.shape(app,await this.rowFor(actor.tenant_id,app),problem);
 }

 /** Live only when our TXT proof passes AND Cloudflare hostname + SSL are both active. */
 async verify(actor:Actor,app:string){
  await this.requireManage(actor,app);
  const found=await this.rowFor(actor.tenant_id,app);
  if(!found)throw new AppDomainError(404,'Save a domain first, then add the DNS records and press Verify.');
  const row=await this.healVerified(actor.tenant_id,app,found);
  if(row.verified_at)return this.shape(app,row);
  // Ownership: our TXT record, or a tenant login domain this tenant already proved.
  const tenantDomain=await this.db.query<{tenant_id:string}>(
   'SELECT tenant_id FROM md_tenant_domains WHERE domain=$1',[row.domain]);
  if(tenantDomain.rows[0]?.tenant_id!==actor.tenant_id){
   const name=appDomainTxtName(row.domain);
   const proof=await this.dnsProof(name,appDomainTxtValue(row.verification_token));
   if(proof.status!=='match')throw new AppDomainError(422,dnsProofFailureMessage(proof,name,row.domain));
  }
  if(!this.cf()&&await this.reachesUs(row.domain,appDomainCheckValue(row.domain,row.verification_token))){
   // Guarded by domain and token: a domain saved during the check is never marked verified.
   const {rows}=await this.db.query<{domain:string}>(
    `UPDATE md_app_domains SET verified_at=now(),cloudflare_status='direct',updated_at=now()
     WHERE tenant_id=$1 AND app_api=$2 AND domain=$3 AND verification_token=$4 RETURNING domain`,
    [actor.tenant_id,app,row.domain,row.verification_token]);
   this.onChange();
   return this.shape(app,await this.rowFor(actor.tenant_id,app),
    rows[0]?'Verified. Your app now opens on your domain automatically. Nothing else to upload.'
     :'Saved, but the domain changed while we checked. Press Verify again.');
  }
  const problem=await this.ensureCloudflare(actor.tenant_id,app,row);
  const fresh=await this.rowFor(actor.tenant_id,app);
  const cf=this.cf();
  if(!problem&&fresh&&fresh.domain===row.domain&&fresh.cloudflare_hostname_id&&cf){
   try{await this.storeCloudflare(actor.tenant_id,app,row.domain,await cf.get(fresh.cloudflare_hostname_id));}
   catch{/* status stays as last known; popup says press Verify again */}
  }
  const now=await this.rowFor(actor.tenant_id,app);
  if(now&&now.domain===row.domain&&now.cloudflare_status==='active'&&now.cloudflare_ssl_status==='active'){
   // Guarded by domain + active statuses: if the domain changed (or the
   // hostname went away) during the checks, this update touches nothing
   // and the new domain is never marked verified on the old one's proof.
   const {rows}=await this.db.query<{domain:string}>(
    `UPDATE md_app_domains SET verified_at=now(),updated_at=now()
     WHERE tenant_id=$1 AND app_api=$2 AND domain=$3
       AND cloudflare_status='active' AND cloudflare_ssl_status='active'
     RETURNING domain`,
    [actor.tenant_id,app,row.domain]);
   this.onChange();
   if(rows[0])return this.shape(app,await this.rowFor(actor.tenant_id,app),
    'Verified. Your app now opens on your domain automatically. Nothing else to upload.');
   return this.shape(app,await this.rowFor(actor.tenant_id,app),
    'Saved, but the domain changed while we checked. Press Verify again.');
  }
  this.onChange();
  return this.shape(app,now,problem);
 }

 async remove(actor:Actor,app:string){
  await this.requireManage(actor,app);
  const row=await this.rowFor(actor.tenant_id,app);
  if(!row)return this.shape(app,null);
  // Delete the Cloudflare hostname first so a removed domain can never bill.
  await this.dropCloudflare(row);
  // Guarded by domain: a domain saved after this read is not deleted here.
  const {rows}=await this.db.query<{domain:string}>(
   'DELETE FROM md_app_domains WHERE tenant_id=$1 AND app_api=$2 AND domain=$3 RETURNING domain',
   [actor.tenant_id,app,row.domain]);
  this.onChange();
  return this.shape(app,rows[0]?null:await this.rowFor(actor.tenant_id,app));
 }

 /** The check value of a saved domain (verified or not), or null. Says nothing about whose it is. */
 async checkForHost(host:string|undefined):Promise<string|null>{
  const clean=hostNameOf(host);
  if(!clean||clean===this.platformHost())return null;
  const {rows}=await this.db.query<{domain:string;verification_token:string}>(
   'SELECT domain,verification_token FROM md_app_domains WHERE domain=$1',[clean]);
  return rows[0]?appDomainCheckValue(rows[0].domain,rows[0].verification_token):null;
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
