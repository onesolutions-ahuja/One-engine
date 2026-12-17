import {auditContext} from './audit-context.js';
import type {Express,NextFunction,Request,Response} from 'express';
import type {PoolClient} from 'pg';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {RecordEngine} from '../system-files/record-engine.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';

/**
 * Live changes: every open page keeps one stream (GET /api/live-changes, server-sent
 * events). The database tells this server the moment a record is saved (a trigger on
 * md_records NOTIFYs at commit, whatever wrote it: a page, a Flow, an import, the API),
 * and the server passes the Object and record Ids on to the screens of that tenant that
 * may read the Object, WITH the saved rows: each user's rows are read as that user
 * (record sharing and field permissions apply), so a screen draws the change at once
 * without asking again. Deletes send Ids only; very large saves send Ids for a re-read.
 * Paired screens also hear when the device they follow changes sale or layer.
 */
export const LIVE_CHANGES_DDL=`
CREATE OR REPLACE FUNCTION md_live_record_changes() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE item record;
BEGIN
 FOR item IN
  SELECT tenant_id,object_api,count(*) AS n,(array_agg(id ORDER BY id))[1:40] AS ids FROM changed_rows GROUP BY tenant_id,object_api
 LOOP
  -- 'c': the window that made the save (set_config('une.client_id') in its transaction), so a
  -- page can tell its own action's save from another screen's and not read it back.
  PERFORM pg_notify('md_live_changes',json_build_object('k','record','t',item.tenant_id,'o',item.object_api,
   'n',item.n,'ids',item.ids,'op',lower(TG_OP),'c',NULLIF(current_setting('une.client_id',true),''))::text);
 END LOOP;
 RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS md_live_record_insert ON md_records;
CREATE TRIGGER md_live_record_insert AFTER INSERT ON md_records REFERENCING NEW TABLE AS changed_rows
 FOR EACH STATEMENT EXECUTE FUNCTION md_live_record_changes();
DROP TRIGGER IF EXISTS md_live_record_update ON md_records;
CREATE TRIGGER md_live_record_update AFTER UPDATE ON md_records REFERENCING NEW TABLE AS changed_rows
 FOR EACH STATEMENT EXECUTE FUNCTION md_live_record_changes();
DROP TRIGGER IF EXISTS md_live_record_delete ON md_records;
CREATE TRIGGER md_live_record_delete AFTER DELETE ON md_records REFERENCING OLD TABLE AS changed_rows
 FOR EACH STATEMENT EXECUTE FUNCTION md_live_record_changes();
CREATE OR REPLACE FUNCTION md_live_screen_changes() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 PERFORM pg_notify('md_live_changes',json_build_object('k','screen','t',NEW.tenant_id,'d',NEW.device_key)::text);
 RETURN NULL;
END $fn$;
CREATE OR REPLACE FUNCTION md_live_page_changes() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 PERFORM pg_notify('md_live_changes',json_build_object('k','page','t',NEW.tenant_id,
  'a',(SELECT api_name FROM md_page_definitions WHERE tenant_id=NEW.tenant_id AND id=NEW.page_id),
  'v',NEW.variant,'d',NEW.draft_version,'p',NEW.published_version)::text);
 RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS md_live_page_layout ON md_page_layout_heads;
CREATE TRIGGER md_live_page_layout AFTER INSERT OR UPDATE OF draft_version,published_version ON md_page_layout_heads
 FOR EACH ROW EXECUTE FUNCTION md_live_page_changes();
ALTER TABLE md_screen_devices ADD COLUMN IF NOT EXISTS page_tabs jsonb;
-- Permissions changed (a role's rules, who has which role, profiles, groups): the tenant's open
-- screens reload their permissions at once. Postgres sends one notice per tenant per commit
-- (identical notices in one transaction are folded into one).
CREATE OR REPLACE FUNCTION md_live_rbac_changes() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 PERFORM pg_notify('md_live_changes',json_build_object('k','rbac','t',
  CASE WHEN TG_OP='DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END)::text);
 RETURN NULL;
END $fn$;
DO $rbac$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['md_permission_rules','md_permission_assignments','md_profile_permission_sets',
  'md_user_profiles','md_permission_group_sets','md_user_permission_groups','md_permission_group_mutes',
  'md_role_permission_sets','md_user_roles','md_rbac_revisions','md_custom_permission_definitions'] LOOP
  IF to_regclass(name) IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns
   WHERE table_schema=current_schema() AND table_name=name AND column_name='tenant_id') THEN
   EXECUTE format('DROP TRIGGER IF EXISTS md_live_rbac ON %I',name);
   EXECUTE format('CREATE TRIGGER md_live_rbac AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION md_live_rbac_changes()',name);
  END IF;
 END LOOP;
END $rbac$;
DROP TRIGGER IF EXISTS md_live_screen_device ON md_screen_devices;
ALTER TABLE md_screen_devices ADD COLUMN IF NOT EXISTS page_values jsonb;
ALTER TABLE md_screen_devices ADD COLUMN IF NOT EXISTS page_runs jsonb;
CREATE TRIGGER md_live_screen_device AFTER INSERT OR UPDATE OF session_key,page_tabs,page_values,page_runs ON md_screen_devices
 FOR EACH ROW EXECUTE FUNCTION md_live_screen_changes();
`;

type Actor={tenant_id:string;user_id:string};
export type LiveMessage={k:'record';t:string;o:string;n:number;ids:string[];op:string;c?:string|null}|{k:'screen';t:string;d:string}
 |{k:'page';t:string;a:string|null;v:string;d:number|null;p:number|null}|{k:'rbac';t:string};
/** `send` returns false (or throws) when the screen is gone: it is dropped at once. */
type Send=(event:string,data:unknown)=>boolean|void;
type Subscriber={userId:string;send:Send;readable:Map<string,{ok:boolean;at:number}>;closed:boolean;drop:()=>void};
type Row=Record<string,unknown>;
/** Reads saved rows as one user (the normal record API: sharing and field permissions). */
export type LiveRowReader=(tenant:string,user:string,object:string,ids:readonly string[])=>Promise<Row[]>;
export function recordRowReader(records:Pick<RecordEngine,'list'>):LiveRowReader{
 return async(tenant,user,object,ids)=>{
  const page=await records.list(tenant,user,object,ids.length,0,{filters:[{field:'Id',operator:'in',value:[...ids]}]}) as {records:Row[]};
  return page.records;
 };
}

const READ_CACHE_MS=60_000;
const HEARTBEAT_MS=15_000;
/** Shops share one login across tills, kiosks and screens: one stream per open window. */
export const MAX_STREAMS_PER_USER=300;
export const MAX_STREAMS_PER_TENANT=3000;
/** A screen that stopped reading (sleeping tablet, dead network) holds at most this much unsent. */
const MAX_UNSENT_BYTES=1_048_576;

export class LiveChangeHub{
 private readonly tenants=new Map<string,Set<Subscriber>>();
 private listener:PoolClient|null=null;
 private stopped=false;
 constructor(private readonly db:SqlPersistence,private readonly rbac:Pick<RbacEngine,'allowed'>,
  private readonly readRows?:LiveRowReader){}

 /** Listen to the database; reconnects by itself if the connection drops. */
 async start():Promise<void>{
  if(this.stopped||this.listener)return;
  try{
   const client=await this.db.pool.connect();
   this.listener=client;
   client.on('notification',message=>{
    if(message.channel!=='md_live_changes'||!message.payload)return;
    try{this.dispatch(JSON.parse(message.payload) as LiveMessage);}catch{/* a malformed notice is dropped */}
   });
   const retry=()=>{
    if(this.listener!==client)return;
    this.listener=null;
    try{client.release(true);}catch{/* already gone */}
    // Screens resync (reload what they show) when they reconnect after this.
    for(const subscribers of this.tenants.values())for(const subscriber of [...subscribers])this.deliver(subscriber,'resync',{});
    if(!this.stopped)setTimeout(()=>void this.start(),2000);
   };
   client.on('error',()=>retry());
   client.on('end',retry);
   await client.query('LISTEN md_live_changes');
  }catch(error){
   console.error('Live changes: database listen failed',error);
   this.listener=null;
   if(!this.stopped)setTimeout(()=>void this.start(),5000);
  }
 }
 async stop():Promise<void>{
  this.stopped=true;
  const client=this.listener;this.listener=null;
  if(client){try{await client.query('UNLISTEN *');}catch{/* closing */}client.release(true);}
 }
 subscribe(actor:Actor,send:Send):()=>void{
  const subscribers=this.tenants.get(actor.tenant_id)??new Set<Subscriber>();
  if(subscribers.size>=MAX_STREAMS_PER_TENANT)
   throw Object.assign(Error('Too many live connections for this tenant'),{status:429});
  let mine=0;
  for(const item of subscribers)if(item.userId===actor.user_id)mine++;
  if(mine>=MAX_STREAMS_PER_USER)throw Object.assign(Error('Too many live connections for this user'),{status:429});
  const subscriber:Subscriber={userId:actor.user_id,send,readable:new Map(),closed:false,drop:()=>{
   if(subscriber.closed)return;
   subscriber.closed=true;
   subscribers.delete(subscriber);
   if(!subscribers.size&&this.tenants.get(actor.tenant_id)===subscribers)this.tenants.delete(actor.tenant_id);
  }};
  // The database is listened to from the first screen that connects.
  void this.start();
  subscribers.add(subscriber);this.tenants.set(actor.tenant_id,subscribers);
  return subscriber.drop;
 }
 /** Send to one screen; a screen whose connection is gone is dropped at once. */
 private deliver(subscriber:Subscriber,event:string,data:unknown):void{
  if(subscriber.closed)return;
  let ok:boolean|void;
  try{ok=subscriber.send(event,data);}catch{ok=false;}
  if(ok===false)subscriber.drop();
 }
 /** Page Builder co-editing: pass a designer's live edits (or presence) to the tenant's
  * other designers who may read pages. Not stored: Save stores. */
 async pageEdit(actor:Actor,edit:Record<string,unknown>):Promise<number>{
  const subscribers=this.tenants.get(actor.tenant_id);
  if(!subscribers?.size)return 0;
  let sent=0;
  await Promise.all([...subscribers].map(async subscriber=>{
   if(!subscriber.closed&&await this.canRead(actor.tenant_id,subscriber,'PageDefinition')){this.deliver(subscriber,'page-edit',edit);sent++;}
  }));
  return sent;
 }
 /**
  * Instant taps on other screens: a page's predicted change ('preview', sent with its save)
  * and then the save's answer ('settled': the saved rows, or ok false) go at once to the SAME
  * login's other open screens (shops share one login across tills, kiosks and displays), only
  * for Objects that login may read. Screens of other logins get the saved rows as before
  * (database notice). Nothing is stored. Returns how many screens it was sent to.
  */
 async relay(actor:Actor,event:'preview'|'settled',data:LiveRelay):Promise<number>{
  const subscribers=this.tenants.get(actor.tenant_id);
  if(!subscribers?.size)return 0;
  const mine=[...subscribers].filter(subscriber=>!subscriber.closed&&subscriber.userId===actor.user_id);
  if(!mine.length)return 0;
  const objects=[...new Set(data.changes.map(change=>change.objectApiName))];
  const readable=new Set<string>();
  await Promise.all(objects.map(async object=>{if(await this.canRead(actor.tenant_id,mine[0],object))readable.add(object);}));
  const changes=data.changes.filter(change=>readable.has(change.objectApiName));
  // A preview of nothing readable is not worth sending; a settled answer always goes
  // (screens drop the batch's predicted rows on it).
  if(event==='preview'&&!changes.length)return 0;
  const payload={...data,changes};
  for(const subscriber of mine)this.deliver(subscriber,event,payload);
  return mine.length;
 }
 /** How many screens are connected now (diagnostics and tests). */
 count(tenant?:string):number{
  return tenant?this.tenants.get(tenant)?.size??0:[...this.tenants.values()].reduce((total,set)=>total+set.size,0);
 }
 /** Pass one database notice on to the tenant's screens that may read it. */
 dispatch(message:LiveMessage):void{
  const subscribers=this.tenants.get(message.t);
  if(!subscribers?.size)return;
  if(message.k==='screen'){
   for(const subscriber of [...subscribers])this.deliver(subscriber,'screen',{device:message.d});
   return;
  }
  if(message.k==='rbac'){
   // Permissions changed: forget what each screen may read, and tell every screen of the
   // tenant to reload its own permissions (each reloads as its own user; nothing is sent here).
   for(const subscriber of [...subscribers]){subscriber.readable.clear();this.deliver(subscriber,'permissions',{});}
   return;
  }
  if(message.k==='page'){
   // A page layout was saved or published: Page Builders (co-design) and open pages hear it.
   if(!message.a)return;
   const page={page:message.a,variant:message.v,draft:message.d,published:message.p};
   for(const subscriber of subscribers)void this.canRead(message.t,subscriber,'PageDefinition')
    .then(ok=>{if(ok)this.deliver(subscriber,'page',page);}).catch(()=>undefined);
   return;
  }
  const change={object:message.o,ids:message.ids??[],count:message.n,operation:message.op,
   ...(message.c?{client:message.c}:{})};
  // Rows go with the change when every saved row is named (not a bulk save) and it is not a delete.
  const withRows=Boolean(this.readRows)&&change.operation!=='delete'&&change.ids.length>0&&change.count<=change.ids.length;
  const byUser=new Map<string,Subscriber[]>();
  for(const subscriber of subscribers)byUser.set(subscriber.userId,[...byUser.get(subscriber.userId)??[],subscriber]);
  for(const [user,list] of byUser)void this.sendTo(message.t,user,list,change,withRows).catch(()=>undefined);
 }
 /** One read per user (not per screen): the user's own view of the saved rows. */
 private async sendTo(tenant:string,user:string,list:Subscriber[],change:{object:string;ids:string[];count:number;operation:string;client?:string},withRows:boolean){
  if(!await this.canRead(tenant,list[0],change.object))return;
  let rows:Row[]|undefined;
  if(withRows){
   try{rows=await this.readRows!(tenant,user,change.object,change.ids);}catch{rows=undefined;}
  }
  const data=rows?{...change,rows}:change;
  for(const subscriber of list)this.deliver(subscriber,'change',data);
 }
 private async canRead(tenant:string,subscriber:Subscriber,object:string):Promise<boolean>{
  const cached=subscriber.readable.get(object);
  if(cached&&Date.now()-cached.at<READ_CACHE_MS)return cached.ok;
  const ok=await this.rbac.allowed(tenant,subscriber.userId,object,'read').catch(()=>false);
  subscriber.readable.set(object,{ok,at:Date.now()});
  return ok;
 }
}

/** A page's predicted or saved record changes, passed to the same login's other screens. */
export type LiveRelay={batch:string;ok?:boolean;
 /** The tapping screen's device and page session (its sale): a screen that follows that
  * device moves to the sale at once, before drawing the tap. */
 device?:string;session?:string;
 changes:Array<{objectApiName:string;operation:'create'|'update'|'delete';record:Row}>};
const objectName=/^[A-Za-z][A-Za-z0-9_]{0,79}$/,batchPattern=/^[0-9a-f]{8}$/;
/** Largest relayed change (one tap's rows); a bigger one is not relayed (the saved rows still go). */
export const MAX_RELAY_BYTES=65_536;
/** Reads the `live` part of a page action save: the tap's batch and, on the first send, its
 * predicted changes. Anything malformed or too large gives no relay (the save is unaffected). */
export function readLiveRelay(body:unknown):{batch:string;changes:LiveRelay['changes']|null}|null{
 const raw=(body&&typeof body==='object'&&!Array.isArray(body)?body:null) as Record<string,unknown>|null;
 if(!raw||typeof raw.batch!=='string'||!batchPattern.test(raw.batch))return null;
 if(raw.changes===undefined)return {batch:raw.batch,changes:null};
 return {batch:raw.batch,changes:relayChanges(raw.changes)};
}
/** Record changes checked: at most 100, each an Object, an operation and a flat row with an Id. */
export function relayChanges(value:unknown):LiveRelay['changes']|null{
 if(!Array.isArray(value)||value.length>100)return null;
 const out:LiveRelay['changes']=[];
 for(const item of value){
  if(!item||typeof item!=='object'||Array.isArray(item))return null;
  const {objectApiName,operation,record}=item as Record<string,unknown>;
  if(typeof objectApiName!=='string'||!objectName.test(objectApiName))return null;
  if(operation!=='create'&&operation!=='update'&&operation!=='delete')return null;
  if(!record||typeof record!=='object'||Array.isArray(record)||typeof (record as Row).Id!=='string')return null;
  out.push({objectApiName,operation,record:record as Row});
 }
 try{if(JSON.stringify(out).length>MAX_RELAY_BYTES)return null;}catch{return null;}
 return out;
}

const pageName=/^[A-Za-z][A-Za-z0-9_]{0,79}$/,clientPattern=/^[A-Za-z0-9-]{8,64}$/;
/** A designer's live edit, checked: page, layout, client, at most 200 components and 500 removals. */
export function readPageEdit(body:unknown):Record<string,unknown>{
 const raw=(body&&typeof body==='object'&&!Array.isArray(body)?body:{}) as Record<string,unknown>;
 if(typeof raw.page!=='string'||!pageName.test(raw.page))throw Error('Choose the page');
 if(!['Mobile','Desktop','Tablet','Custom'].includes(String(raw.variant)))throw Error('Choose the layout');
 if(typeof raw.clientId!=='string'||!clientPattern.test(raw.clientId))throw Error('Invalid editor');
 const ops=(raw.ops&&typeof raw.ops==='object'&&!Array.isArray(raw.ops)?raw.ops:{}) as Record<string,unknown>;
 const upsert=Array.isArray(ops.upsert)?ops.upsert:[];
 const remove=Array.isArray(ops.remove)?ops.remove:[];
 if(upsert.length>200||remove.length>500||upsert.some(item=>!item||typeof item!=='object'||typeof (item as {id?:unknown}).id!=='string')
  ||remove.some(id=>typeof id!=='string'))throw Error('Invalid page edit');
 const selection=Array.isArray(raw.selection)?raw.selection.filter((id):id is string=>typeof id==='string').slice(0,50):[];
 return {page:raw.page,variant:raw.variant,clientId:raw.clientId,ops:{upsert,remove},selection};
}

export function registerLiveChangeRoutes(app:Express,hub:LiveChangeHub,rbac?:Pick<RbacEngine,'require'>,
 nameOf?:(actor:Actor)=>Promise<string>,
 /** False once this login was signed out (another device took its till): its stream ends. */
 stillSignedIn?:(tenantId:string,family:string)=>Promise<boolean>){
 // Page Builder co-editing: live edits and presence between designers (not saved).
 app.post('/api/page-edits',(req:Request,res:Response,next:NextFunction)=>{
  const actor=(req as Request&{actor?:Actor}).actor;
  void (async()=>{
   if(!actor?.tenant_id||!actor.user_id)throw Object.assign(Error('Authenticated tenant required'),{status:401});
   await rbac?.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
   const edit=readPageEdit(req.body);
   const name=nameOf?await nameOf(actor).catch(()=>''):'';
   res.json({sent:await hub.pageEdit(actor,{...edit,user:actor.user_id,name})});
  })().catch(next);
 });
 app.get('/api/live-changes',(req:Request,res:Response,next:NextFunction)=>{
  const actor=(req as Request&{actor?:Actor}).actor;
  if(!actor?.tenant_id||!actor.user_id){next(Object.assign(Error('Authenticated tenant required'),{status:401}));return;}
  let unsubscribe:()=>void=()=>undefined;
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  let done=false;
  // Closed by the screen, the network or a proxy: the screen is dropped at once (not at the
  // next heartbeat), so its place is free for the window that reconnects.
  const close=()=>{
   if(done)return;
   done=true;
   if(heartbeat)clearInterval(heartbeat);
   unsubscribe();
   if(!res.writableEnded)try{res.end();}catch{/* gone */}
  };
  const write=(text:string):boolean=>{
   if(done||res.destroyed||res.writableEnded||req.socket?.destroyed){close();return false;}
   // A screen that stopped reading (asleep, dead network) is let go; it resyncs when it comes back.
   if(res.writableLength>MAX_UNSENT_BYTES){close();res.destroy();return false;}
   try{res.write(text);return true;}catch{close();return false;}
  };
  try{
   unsubscribe=hub.subscribe(actor,(event,data)=>write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n'));
  }catch(error){next(error);return;}
  res.once('close',close);res.once('error',close);req.socket?.once('close',close);
  res.status(200);
  res.setHeader('Content-Type','text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control','no-cache, no-transform, private');
  res.setHeader('Connection','keep-alive');
  // Proxies (Nginx, load balancers) must pass each event on at once, not hold it.
  res.setHeader('X-Accel-Buffering','no');
  res.flushHeaders();
  if(!write('event: ready\ndata: {}\n\n'))return;
  const family=auditContext()?.sessionFamily;
  heartbeat=setInterval(()=>{
   write(': keepalive\n\n');
   if(family&&stillSignedIn)void stillSignedIn(actor.tenant_id,family).then(live=>{if(!live)close();},()=>undefined);
  },HEARTBEAT_MS);
  heartbeat.unref?.();
 });
}
