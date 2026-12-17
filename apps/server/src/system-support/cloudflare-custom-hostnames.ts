/**
 * Cloudflare for SaaS (custom hostnames): the tenant points their domain at us
 * with a CNAME, Cloudflare makes and renews the SSL certificate for that domain
 * and sends the traffic to our fallback origin. This file is the only place
 * that talks to the Cloudflare API.
 *
 * Cost guard: Free/Pro/Business plans include the first 100 custom hostnames;
 * after that Cloudflare charges per hostname per month, and pending hostnames
 * count until deleted. The quota is soft, so AppDomainService refuses to
 * create past the cap (default 100) instead of trusting Cloudflare to stop.
 *
 * Config is env only, never in code or chat:
 *   CLOUDFLARE_API_TOKEN   token with "SSL and Certificates Write" on the zone
 *   CLOUDFLARE_ZONE_ID     the unesolutions.co.uk zone id
 *   APP_DOMAIN_CNAME_TARGET  what tenants CNAME to (default customers.unesolutions.co.uk)
 *   APP_DOMAIN_HOSTNAME_CAP  hard cap on custom hostnames (default 100)
 * If token/zone are missing the feature fails safe: domains save as pending
 * and never go live, and nothing else in the app is affected.
 */
export type CloudflareHostname={id:string;hostname:string;status:string;sslStatus:string};

export interface CloudflareHostnames{
 readonly cnameTarget:string;
 readonly cap:number;
 create(hostname:string):Promise<CloudflareHostname>;
 get(id:string):Promise<CloudflareHostname>;
 remove(id:string):Promise<void>;
 /** How many custom hostnames the zone has in total (pending ones included). */
 count():Promise<number>;
}

export class CloudflareError extends Error{
 constructor(message:string,readonly quota=false,readonly status?:number){super(message);}
}
/** True when Cloudflare says the hostname is gone (safe to create it again). */
export const cloudflareHostnameGone=(error:unknown)=>
 error instanceof CloudflareError&&(error.status===404||/not found|does not exist/i.test(error.message));

export const appDomainCnameTarget=(env:NodeJS.ProcessEnv=process.env)=>
 (env.APP_DOMAIN_CNAME_TARGET??'customers.unesolutions.co.uk').trim().toLowerCase();
export const appDomainHostnameCap=(env:NodeJS.ProcessEnv=process.env)=>{
 const cap=Number(env.APP_DOMAIN_HOSTNAME_CAP??100);
 return Number.isInteger(cap)&&cap>0?cap:100;
};
/** A hung Cloudflare call must never hang Save/Verify (or hold the cap lock). */
export const cloudflareTimeoutMs=(env:NodeJS.ProcessEnv=process.env)=>{
 const ms=Number(env.CLOUDFLARE_TIMEOUT_MS??10000);
 return Number.isFinite(ms)&&ms>=100&&ms<=60000?ms:10000;
};

type FetchFn=typeof fetch;

export class CloudflareCustomHostnames implements CloudflareHostnames{
 readonly cnameTarget:string;
 readonly cap:number;
 private readonly timeoutMs:number;
 constructor(private readonly token:string,private readonly zoneId:string,
  env:NodeJS.ProcessEnv=process.env,private readonly fetchFn:FetchFn=fetch){
  this.cnameTarget=appDomainCnameTarget(env);
  this.cap=appDomainHostnameCap(env);
  this.timeoutMs=cloudflareTimeoutMs(env);
 }
 private async call(method:string,path:string,body?:unknown):Promise<any>{
  let response:Response;
  try{
   response=await this.fetchFn('https://api.cloudflare.com/client/v4/zones/'+this.zoneId+path,{
    method,headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(this.timeoutMs),
    body:body===undefined?undefined:JSON.stringify(body)});
  }catch{throw new CloudflareError('Could not reach Cloudflare. Try Verify again in a few minutes.');}
  const data:any=await response.json().catch(()=>null);
  if(!response.ok||!data?.success){
   const errors:Array<{code?:number;message?:string}>=data?.errors??[];
   const text=errors.map(e=>e.message??'').join(' ');
   // Quota / billing-limit answers must read as "cap", never as a raw API error.
   const quota=/quota|limit|exceed|maximum|billing|payment/i.test(text)||response.status===402;
   throw new CloudflareError(text||('Cloudflare answered '+response.status),quota,response.status);
  }
  return data;
 }
 private shape(result:any):CloudflareHostname{
  return {id:String(result?.id??''),hostname:String(result?.hostname??''),
   status:String(result?.status??''),sslStatus:String(result?.ssl?.status??'')};
 }
 async create(hostname:string):Promise<CloudflareHostname>{
  try{
   const data=await this.call('POST','/custom_hostnames',
    {hostname,ssl:{method:'http',type:'dv',settings:{min_tls_version:'1.2'}}});
   return this.shape(data.result);
  }catch(error){
   // Already created (e.g. an earlier save half-finished): adopt it instead of failing.
   if(error instanceof CloudflareError&&/already exists/i.test(error.message)){
    const found=await this.call('GET','/custom_hostnames?hostname='+encodeURIComponent(hostname));
    const first=Array.isArray(found.result)?found.result[0]:undefined;
    if(first&&String(first.hostname??'').toLowerCase()===hostname.toLowerCase())return this.shape(first);
   }
   throw error;
  }
 }
 async get(id:string):Promise<CloudflareHostname>{
  const data=await this.call('GET','/custom_hostnames/'+encodeURIComponent(id));
  return this.shape(data.result);
 }
 async remove(id:string):Promise<void>{
  try{await this.call('DELETE','/custom_hostnames/'+encodeURIComponent(id));}
  catch(error){
   // Already gone is the goal state; anything else is reported to the caller.
   if(error instanceof CloudflareError&&/not found|does not exist/i.test(error.message))return;
   throw error;
  }
 }
 async count():Promise<number>{
  const data=await this.call('GET','/custom_hostnames?per_page=1');
  const total=Number(data?.result_info?.total_count);
  if(!Number.isFinite(total))throw new CloudflareError('Cloudflare did not say how many domains exist.');
  return total;
 }
}

/** The configured client, or null when env is missing (feature fails safe). */
export function cloudflareFromEnv(env:NodeJS.ProcessEnv=process.env):CloudflareHostnames|null{
 const token=(env.CLOUDFLARE_API_TOKEN??'').trim();
 const zoneId=(env.CLOUDFLARE_ZONE_ID??'').trim();
 if(!token||!zoneId)return null;
 return new CloudflareCustomHostnames(token,zoneId,env);
}
