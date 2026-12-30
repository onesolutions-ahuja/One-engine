import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {RbacEngine} from '../system-files/rbac-engine.js';
import {DurableJobService} from './durable-job-service.js';
import {decodeMetadataValues,type MetadataValueRow} from '../system-files/component-runtime.js';
type Actor={tenant_id:string;user_id:string};
export type MonitorRequest={actor:Actor;correlationId:string;eventType:'api'|'metadata'|'login';path:string;method:string;ip:string|null};
const rule=z.object({id:z.string().uuid().optional(),label:z.string().trim().min(1).max(100),enabled:z.boolean(),event_type:z.enum(['api','metadata','login']),
 method:z.enum(['*','GET','POST','PUT','PATCH','DELETE']),path_prefix:z.string().regex(/^\/(api|services)(\/[A-Za-z0-9_:/.-]*)?$/).max(200),
 threshold:z.number().int().min(1).max(100000),window_seconds:z.number().int().min(1).max(86400),response:z.enum(['Block','RevokeSessions','Flow']),
 flow_api:z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).nullable().default(null),service_user_id:z.string().uuid().nullable().default(null)}).strict();
/** Requests per tenant and hour: the numbers of the last 24 hours on the Monitoring screen. */
export const MONITOR_HOURS_DDL=`
CREATE TABLE IF NOT EXISTS md_monitor_hours(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id) ON DELETE CASCADE,hour timestamptz NOT NULL,
 requests integer NOT NULL DEFAULT 0,errors integer NOT NULL DEFAULT 0,elapsed_ms bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant_id,hour));
-- Counters, not setup: they write no audit rows.
DROP TRIGGER IF EXISTS md_capture_setup_mutation ON md_monitor_hours;
-- The list of every request is no longer kept. The table stays for a release that is put back.
TRUNCATE md_monitor_events;`;
export class SecurityMonitorService{
 constructor(private readonly db:SqlPersistence,private readonly rbac:RbacEngine){}
 async enforce(input:MonitorRequest){
  const id=randomUUID();
  // Requests are not listed one by one (only counted per hour, see complete). Common case: the tenant
  // has no rule for this request, which is one read and no write.
  const quick=await this.db.query<{rule_count:number}>(`SELECT count(*)::integer AS rule_count FROM md_transaction_security_rules
    WHERE tenant_id=$1 AND enabled=true AND event_type=$2 AND (method='*' OR method=$3) AND starts_with($4,path_prefix)`,
   [input.actor.tenant_id,input.eventType,input.method,input.path]);
  if(Number(quick.rows[0]?.rule_count??0)===0)return {id,blocked:false};
  const blocked=await this.db.transaction(async c=>{
   const {rows}=await c.query<z.infer<typeof rule>>(`SELECT id,label,enabled,event_type,method,path_prefix,threshold,window_seconds,response,flow_api,service_user_id
    FROM md_transaction_security_rules WHERE tenant_id=$1 AND enabled=true AND event_type=$2 AND (method='*' OR method=$3)
    AND starts_with($4,path_prefix) ORDER BY id FOR SHARE`,[input.actor.tenant_id,input.eventType,input.method,input.path]);
   let deny=false;
   for(const r of rows){
    const counter=await c.query<{count:number;window_start:Date}>(`INSERT INTO md_security_rule_windows(tenant_id,rule_id,user_id,window_start,count)
     VALUES($1,$2,$3,now(),1) ON CONFLICT(tenant_id,rule_id,user_id) DO UPDATE SET
      count=CASE WHEN md_security_rule_windows.window_start<=now()-($4::integer*interval '1 second') THEN 1 ELSE md_security_rule_windows.count+1 END,
      window_start=CASE WHEN md_security_rule_windows.window_start<=now()-($4::integer*interval '1 second') THEN now() ELSE md_security_rule_windows.window_start END
     RETURNING count,window_start`,[input.actor.tenant_id,r.id,input.actor.user_id,r.window_seconds]);
    const window=counter.rows[0];if(!window||window.count<r.threshold)continue;
    if(r.response==='Block'||r.response==='RevokeSessions')deny=true;
    if(r.response==='RevokeSessions')for(const table of ['md_sessions','md_refresh_sessions'])await c.query('UPDATE '+table+' SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2',[input.actor.tenant_id,input.actor.user_id]);
    if(window.count===r.threshold){
     await c.query("INSERT INTO md_security_events(tenant_id,actor_user_id,action) VALUES($1,$2,'TransactionSecurityTriggered')",[input.actor.tenant_id,input.actor.user_id]);
     if(r.response==='Flow'&&r.flow_api&&r.service_user_id){
      const flow=await c.query<{id:string;version:number}>('SELECT id,version FROM md_flow_definitions WHERE tenant_id=$1 AND api_name=$2 AND active=true AND archived=false ORDER BY version DESC LIMIT 1',[input.actor.tenant_id,r.flow_api]);
      if(!flow.rows[0])throw Error('Transaction security Flow is unavailable');
      const properties=await c.query<MetadataValueRow>('SELECT property_path,value_kind,value_text FROM md_flow_editor_values WHERE tenant_id=$1 AND flow_id=$2',[input.actor.tenant_id,flow.rows[0].id]);
      const graph=decodeMetadataValues(properties.rows).builder as Record<string,unknown>|undefined;
      await new DurableJobService(this.db).enqueue(input.actor.tenant_id,'flow.execute',{actorUserId:r.service_user_id,resourceId:r.flow_api,resourceVersion:flow.rows[0].version,
       appApiName:typeof graph?.appApiName==='string'?graph.appApiName:undefined,idempotencyKey:`security:${r.id}:${input.actor.user_id}:${new Date(window.window_start).toISOString()}`},c);
     }
    }
   }return deny;
  });return {id,blocked};
 }
 // Only totals per tenant and hour are kept, written at most every 0.5 s. Nothing says who asked for what.
 private readonly completed=new Map<string,{requests:number;errors:number;elapsed:number}>();
 private waiting:Array<{done:()=>void;fail:(e:unknown)=>void}>=[];
 private completeTimer:ReturnType<typeof setTimeout>|null=null;
 async complete(tenant:string,_id:string,status:number,elapsed:number){
  return new Promise<void>((done,fail)=>{
   const total=this.completed.get(tenant)??{requests:0,errors:0,elapsed:0};
   total.requests+=1;total.errors+=status>=400?1:0;total.elapsed+=Math.max(0,Math.floor(elapsed));
   this.completed.set(tenant,total);this.waiting.push({done,fail});
   if(!this.completeTimer){
    this.completeTimer=setTimeout(()=>{void this.flushCompleted();},500);
    this.completeTimer.unref?.();
   }
  });
 }
 private async flushCompleted(){
  this.completeTimer=null;
  const batch=[...this.completed],waiting=this.waiting;
  this.completed.clear();this.waiting=[];
  if(!batch.length)return;
  // md_monitor_hours has no setup-audit trigger, so this needs no audit transaction.
  const direct=typeof this.db.queryUnaudited==='function'?this.db.queryUnaudited.bind(this.db):this.db.query.bind(this.db);
  try{
   // Two days are kept: the screen shows the last 24 hours.
   await direct(`WITH old AS (DELETE FROM md_monitor_hours WHERE tenant_id=ANY($1::uuid[]) AND hour<now()-interval '48 hours')
    INSERT INTO md_monitor_hours AS h(tenant_id,hour,requests,errors,elapsed_ms)
    SELECT v.tenant_id,date_trunc('hour',now()),v.requests,v.errors,v.elapsed_ms
    FROM unnest($1::uuid[],$2::integer[],$3::integer[],$4::bigint[]) AS v(tenant_id,requests,errors,elapsed_ms)
    WHERE NOT EXISTS(SELECT 1 FROM md_monitor_settings s WHERE s.tenant_id=v.tenant_id AND s.enabled=false)
    ORDER BY v.tenant_id
    ON CONFLICT(tenant_id,hour) DO UPDATE SET requests=h.requests+EXCLUDED.requests,
     errors=h.errors+EXCLUDED.errors,elapsed_ms=h.elapsed_ms+EXCLUDED.elapsed_ms`,
    [batch.map(item=>item[0]),batch.map(item=>item[1].requests),batch.map(item=>item[1].errors),batch.map(item=>item[1].elapsed)]);
   waiting.forEach(item=>item.done());
  }catch(error){waiting.forEach(item=>item.fail(error));}
 }
 async describe(tenant:string,user:string){
  await this.rbac.require(tenant,user,'SecurityMonitoring','read');
  const [rules,settings,totals]=await Promise.all([
   this.db.query('SELECT id,label,enabled,event_type,method,path_prefix,threshold,window_seconds,response,flow_api,service_user_id FROM md_transaction_security_rules WHERE tenant_id=$1 ORDER BY label',[tenant]),
   this.db.query('SELECT enabled,retention_days FROM md_monitor_settings WHERE tenant_id=$1',[tenant]),
   this.db.query(`SELECT COALESCE(sum(requests),0)::integer AS requests,COALESCE(sum(errors),0)::integer AS errors,
     COALESCE(sum(elapsed_ms)/NULLIF(sum(requests),0),0)::integer AS average_ms
    FROM md_monitor_hours WHERE tenant_id=$1 AND hour>date_trunc('hour',now())-interval '24 hours'`,[tenant])]);
  return {rules:rules.rows,settings:settings.rows[0]??{enabled:true,retention_days:365},summary:totals.rows[0]};
 }
 async saveRule(tenant:string,user:string,input:unknown){
  await this.rbac.require(tenant,user,'SecurityMonitoring','manage');
  const parsed=rule.safeParse(input);if(!parsed.success)throw Error('Invalid transaction security rule');const r=parsed.data;
  if(r.response==='Flow'){
   if(!r.flow_api||!r.service_user_id)throw Error('Invalid security Flow identity');
   await this.rbac.require(tenant,user,'FlowDefinition','system-context');
   await this.rbac.require(tenant,user,'Flow:'+r.flow_api,'execute');
   await this.rbac.require(tenant,r.service_user_id,'Flow:'+r.flow_api,'execute');
   const flow=await this.db.query("SELECT id FROM md_flow_definitions WHERE tenant_id=$1 AND api_name=$2 AND active=true AND archived=false AND flow_type='Autolaunched Flow'",[tenant,r.flow_api]);
   if(!flow.rows[0])throw Error('Invalid security Flow: publish an Autolaunched Flow first');
  }
  await this.db.transaction(async c=>{
  await c.query(`INSERT INTO md_transaction_security_rules(tenant_id,id,label,enabled,event_type,method,path_prefix,threshold,window_seconds,response,flow_api,service_user_id)
   VALUES($1,COALESCE($2::uuid,gen_random_uuid()),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
   ON CONFLICT(tenant_id,id) DO UPDATE SET label=$3,enabled=$4,event_type=$5,method=$6,path_prefix=$7,threshold=$8,window_seconds=$9,response=$10,flow_api=$11,service_user_id=$12`,
   [tenant,r.id??null,r.label,r.enabled,r.event_type,r.method,r.path_prefix,r.threshold,r.window_seconds,r.response,r.flow_api,r.service_user_id]);
  if(r.id){
   await c.query('DELETE FROM md_security_rule_windows WHERE tenant_id=$1 AND rule_id=$2',[tenant,r.id]);
   await c.query("UPDATE md_durable_jobs SET status='cancelled',updated_at=now() WHERE tenant_id=$1 AND job_type='flow.execute' AND status='queued' AND starts_with(idempotency_key,$2)",[tenant,'security:'+r.id+':']);
  }
  });return {saved:true};
 }
 async configure(tenant:string,user:string,input:unknown){
  await this.rbac.require(tenant,user,'SecurityMonitoring','manage');const p=z.object({enabled:z.boolean(),retention_days:z.number().int().min(90).max(3650)}).strict().safeParse(input);
  if(!p.success)throw Error('Invalid monitoring settings');
  await this.db.query('INSERT INTO md_monitor_settings VALUES($1,$2,$3) ON CONFLICT(tenant_id) DO UPDATE SET enabled=$2,retention_days=$3',[tenant,p.data.enabled,p.data.retention_days]);return {saved:true};
 }
}
