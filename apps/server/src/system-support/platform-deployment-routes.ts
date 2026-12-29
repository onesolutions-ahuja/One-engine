import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {Express,Request,Response,NextFunction} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import {hasPlatformOneEngine} from '../system-files/platform-tenant-service.js';
import {brokerOperation} from './mcp-tools.js';

/**
 * Platform-wide production deployment control. Never exposes GitHub credentials
 * to the browser and never executes shell commands from a web request.
 * OCI's fixed, root-owned deployment helper fetches a pinned main revision,
 * validates/builds it, and reuses full-stack backup/deploy/rollback and locks.
 * GitHub provides ONLY a read-only source SHA comparison, never dispatch/status.
 */
const repository='onesolutions-ahuja/One-engine';
const shaPattern=/^[a-f0-9]{40}$/;
type OciRelease={
 state:'idle'|'running'|'succeeded'|'failed';
 sha:string|null;
 stage:string|null;
 updatedAt:string|null;
 error:string|null;
 trail:string[];
 buildLog:string[];
 journal:string[];
 logCollector:'ready'|'missing'|'outdated';
 buildLogState:'available'|'empty'|'missing'|'unreadable'|'unknown';
};
type OciTelemetry={
 configured:boolean; active:boolean; oci:OciRelease|null;
 checkedAt:string; error?:string;
};
type DeploymentStatus={
 configured:boolean; latestCommit:string|null; deployedCommit:string|null;
 active:boolean; oci:OciRelease|null; error?:string;
};
export class DeploymentControlError extends Error {
 constructor(message:string,readonly statusCode:number){super(message);}
}
const brokerConfigured=()=>process.env.METADRIVE_MCP_OPERATIONS==='enabled'
 && Boolean(process.env.METADRIVE_MCP_BROKER_SOCKET);
type OciOperation=typeof brokerOperation;
function parseOciStatus(text:string):OciRelease {
 const lines=text.split('\n');
 const data=new Map<string,string>();
 const trail:string[]=[];
 const buildLog:string[]=[];
 const journal:string[]=[];
 let mode:'kv'|'trail'|'buildLog'|'journal'='kv';
 for(const line of lines){
  if(line==='trail_begin'){mode='trail';continue;}
  if(line==='trail_end'){mode='kv';continue;}
  if(line==='build_log_begin'){mode='buildLog';continue;}
  if(line==='build_log_end'){mode='kv';continue;}
  if(line==='journal_begin'){mode='journal';continue;}
  if(line==='journal_end'){mode='kv';continue;}
  if(mode==='trail'){
   if(line.trim())trail.push(line.slice(0,300));
   continue;
  }
  if(mode==='journal'){
   if(line.trim())journal.push(line.slice(0,400));
   continue;
  }
  if(mode==='buildLog'){
   // The broker prefixes each log line, preventing framing injection.
   if(line.startsWith('| ')){
    const clean=line.slice(2).replace(/\x1b\[[0-9;]*[A-Za-z]/g,'')
     .replace(/[\x00-\x08\x0B-\x1F\x7F]/g,'').slice(0,500);
    if(clean.trim())buildLog.push(clean);
   }
   continue;
  }
  const eq=line.indexOf('=');
  if(eq>0)data.set(line.slice(0,eq),line.slice(eq+1));
 }
 const state=data.get('state');
 if(!state||!['idle','running','succeeded','failed'].includes(state))
  throw new DeploymentControlError('Invalid OCI deployment status.',502);
 const sha=data.get('sha')??null,updatedAt=data.get('updated_at')??null;
 if(sha&&!shaPattern.test(sha))throw new DeploymentControlError('Invalid OCI release identifier.',502);
 const errorRaw=data.get('error')??null;
 return {
  state:state as OciRelease['state'],
  sha,
  stage:data.get('stage')??null,
  updatedAt:updatedAt&&Number.isFinite(Date.parse(updatedAt))?updatedAt:null,
  error:errorRaw?errorRaw.slice(0,500):null,
  trail:trail.slice(-40),
  buildLog:buildLog.slice(-100),
  journal:journal.slice(-40),
  logCollector:data.get('log_collector')==='v2'?'ready':data.has('log_collector')?'missing':'outdated',
  buildLogState:(
    ['available','empty','missing','unreadable'].includes(data.get('build_log_state')??'')
      ?data.get('build_log_state'):'unknown'
  ) as OciRelease['buildLogState']
 };
}
// GitHub serves public main branch metadata anonymously. OCI performs builds
// through its existing root-owned operations broker; no GitHub dispatch token.
function productionCommit(){
 const value=process.env.METADRIVE_RELEASE_SHA??'';
 return shaPattern.test(value)?value:null;
}
const execFileAsync=promisify(execFile);

/** GitHub's anonymous REST API can return 403 when its shared-IP rate limit
 * is exhausted. The same public repository is available through git's
 * read-only ref advertisement; never use a browser-supplied ref or URL. */
async function latestMainCommit():Promise<string>{
 try{
  const commit=await github('/commits/main');
  if(typeof commit?.sha==='string'&&shaPattern.test(commit.sha))return commit.sha;
 }catch { /* Fall back to a fixed, read-only Git remote lookup. */ }
 try{
  const {stdout}=await execFileAsync('git',[
   '-c','credential.helper=','ls-remote','--exit-code',
   'https://github.com/onesolutions-ahuja/One-engine.git','refs/heads/main'
  ],{timeout:12000,maxBuffer:4096,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
  const match=/^([a-f0-9]{40})\s+refs\/heads\/main\s*$/m.exec(stdout);
  if(match)return match[1];
 }catch { /* Report unavailability rather than authorising an unverified SHA. */ }
 throw new DeploymentControlError('Latest main revision cannot be verified through GitHub REST or git.',502);
}
async function github(path:string):Promise<any>{
 // Fixed repository and allowlisted paths only. Never proxy arbitrary URLs.
 const response=await fetch('https://api.github.com/repos/'+repository+path,{
  method:'GET',
  headers:{'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
  signal:AbortSignal.timeout(12000)
 });
 if(!response.ok)throw new DeploymentControlError(
  'Public release information is unavailable ('+response.status+').',502);
 return response.json();
}
export async function readOciDeploymentTelemetry(operate:OciOperation=brokerOperation):Promise<OciTelemetry>{
 const checkedAt=new Date().toISOString();
 if(!brokerConfigured())return {configured:false,active:false,oci:null,checkedAt,
  error:'OCI deployment helper is not configured on the API host.'};
 try {
  const oci=parseOciStatus((await operate({action:'deploy_status',service:'api'})).output);
  return {configured:true,active:oci.state==='running',oci,checkedAt};
 } catch {
  return {configured:false,active:false,oci:null,checkedAt,
   error:'OCI deployment helper is unreachable. Check the operations socket and installed helper on OCI.'};
 }
}
export async function readProductionDeployment(operate:OciOperation=brokerOperation):Promise<DeploymentStatus>{
 const deployedCommit=productionCommit();
 const telemetry=await readOciDeploymentTelemetry(operate);
 let error=telemetry.error;
 // Source control is read only; failure to reach it must not hide OCI's own status.
 let latestCommit:string|null=null;
 try {
  latestCommit=await latestMainCommit();
 }catch(cause){
  const description=cause instanceof DeploymentControlError?cause.message:'Source revision lookup is unavailable.';
  error=[error,description+' Cannot dispatch until the latest revision can be verified.'].filter(Boolean).join(' ');
 }
 return {...telemetry,latestCommit,deployedCommit,...(error?{error}:{})};
}
async function audit(db:SqlPersistence,tenant:string,user:string,action:string,details:object){
 await db.query('INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,$3,$4::jsonb)',
  [tenant,user,action,JSON.stringify(details)]);
}
export async function requestProductionDeployment(
 db:SqlPersistence,tenant:string,user:string,expectedCommit:unknown,
 operate:OciOperation=brokerOperation
):Promise<{accepted:true;targetCommit:string}>{
 if(typeof expectedCommit!=='string'||!shaPattern.test(expectedCommit))
  throw new DeploymentControlError('A valid expected main-branch commit is required.',400);
 if(!brokerConfigured())throw new DeploymentControlError('OCI operations broker is not configured.',503);
 await audit(db,tenant,user,'platform.production-deploy.requested',{commit:expectedCommit});
 try{
  await db.transaction(async client=>{
   // Cross-request serialization, including multiple API instances. Hold the lock
   // until OCI accepts/rejects the dispatch and the acceptance audit commits.
   await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['metadrive:oracle-production:dispatch']);
   const {rows:recent}=await client.query<{exists:boolean}>(`
    SELECT EXISTS(SELECT 1 FROM md_security_events
     WHERE action='platform.production-deploy.accepted'
       AND created_at>now()-interval '45 seconds'
       AND details->>'commit'=$1) AS exists`,[expectedCommit]);
   if(recent[0]?.exists)throw new DeploymentControlError('A deployment was just requested. Check its status before retrying.',409);
   const status=await readProductionDeployment(operate);
   if(!status.configured)
    throw new DeploymentControlError('OCI deployment helper is unavailable.',503);
   if(status.latestCommit!==expectedCommit)
    throw new DeploymentControlError('Main has changed. Refresh the deployment status before confirming.',409);
   if(status.active)
    throw new DeploymentControlError('A production deployment is already queued or running.',409);
   // A broker or systemd scheduler failure is not a PostgreSQL outage.
   // Turn the fixed-operation broker's rejection into a bounded deployment
   // error so the UI never reports a misleading "SQL service unavailable".
   let result:{output:string};
   try{
    result=await operate({action:'deploy_latest',service:'api',release:expectedCommit});
   }catch{
    throw new DeploymentControlError(
     'OCI deployment scheduler unavailable. Refresh status and check the OCI operations service.',503);
   }
   if(!result.output.includes('QUEUED '+expectedCommit))
    throw new DeploymentControlError('OCI broker did not confirm the deployment request.',502);
   await client.query('INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,$3,$4::jsonb)',
    [tenant,user,'platform.production-deploy.accepted',JSON.stringify({commit:expectedCommit,engine:'oci'})]);
  });
 }catch(error){
  await audit(db,tenant,user,'platform.production-deploy.failed',{
   commit:expectedCommit,reason:error instanceof DeploymentControlError?error.message:'Deployment dispatch failed'
  });
  throw error;
 }
 return {accepted:true,targetCommit:expectedCommit};
}
function handleError(error:unknown,res:Response,next:NextFunction){
 if(error instanceof DeploymentControlError){res.status(error.statusCode).json({error:error.message});return;}
 next(error);
}
/**
 * Read-only status is available to authenticated workspace users. The repository
 * and release SHA are already public; no secret or privileged action is exposed.
 * Deployment requires OneEngine held by an enabled internal user of any active tenant
 * (hasPlatformOneEngine: the same system-wide authority as tenant administration)
 * AND effective PlatformOperations:manage, so an explicit deny, or a till staff member's
 * narrower Permission Set, still blocks it. TenantDeveloper alone can never deploy.
 */
export function registerPlatformDeploymentRoutes(
 app:Express,db:SqlPersistence,rbac:RbacEngine
){
 type Actor={tenant_id:string;user_id:string};
 function actorOf(req:Request):Actor {
  const actor=(req as Request & {actor?:Actor}).actor;
  if(!actor?.tenant_id||!actor.user_id)
   throw new DeploymentControlError('Authentication required.',401);
  return actor;
 }
 async function deploymentPermission(actor:Actor){
  const [hasOneEngine,hasOperationsManage]=await Promise.all([
   hasPlatformOneEngine(db,actor.tenant_id,actor.user_id),
   rbac.allowed(actor.tenant_id,actor.user_id,'PlatformOperations','manage')]);
  return {hasOneEngine,hasOperationsManage,canDeploy:hasOneEngine&&hasOperationsManage};
 }
 // Lightweight status/console polls never wait for public GitHub revision checks.
 app.get('/api/platform/production-deployment/live',async(req,res,next)=>{
  try {
   actorOf(req);
   res.set('Cache-Control','private, no-store');
   res.json(await readOciDeploymentTelemetry());
  }catch(error){handleError(error,res,next);}
 });
 app.get('/api/platform/production-deployment',async(req,res,next)=>{
  try {
   const actor=actorOf(req);
   const {canDeploy,...permission}=await deploymentPermission(actor);
   res.set('Cache-Control','private, no-store');
   try {
    const status=await readProductionDeployment();
    res.json({...status,canDeploy,permission});
   } catch(error) {
    // Fail closed while retaining permission diagnostics for this signed-in user.
    res.json({configured:false,canDeploy,permission,latestCommit:null,
     deployedCommit:productionCommit(),active:false,oci:null,
     error:error instanceof DeploymentControlError?error.message:'OCI deployment status unavailable.'});
   }
  }catch(error){handleError(error,res,next);}
 });
 app.post('/api/platform/production-deployment',async(req,res,next)=>{
  try{
   const actor=actorOf(req);
   if(!(await deploymentPermission(actor)).canDeploy)
    throw new DeploymentControlError('OCI deployment requires the OneEngine permission set and PlatformOperations manage permission.',403);
   res.set('Cache-Control','private, no-store');
   const expected=(req.body as {expectedCommit?:unknown}|null)?.expectedCommit;
   res.status(202).json(await requestProductionDeployment(db,actor.tenant_id,actor.user_id,expected));
  }catch(error){handleError(error,res,next);}
 });
}
