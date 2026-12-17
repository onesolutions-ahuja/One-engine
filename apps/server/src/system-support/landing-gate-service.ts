import type {Express,NextFunction,Request,Response} from 'express';
import type {SqlExecutor,SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {RecordEngine} from '../system-files/record-engine.js';
import {auditContext} from './audit-context.js';
import {recordWriteGuards} from './record-write-listeners.js';
import {heldTill,tillIsActive} from './till-login-service.js';
import {UserActionError} from './screen-pairing-service.js';

/**
 * "Must pass the landing page first", for any app (App Manager).
 *
 * The app says what its landing page must have done: this device holds a till, a person signed in
 * with a PIN, a record exists (an open drawer for this till). The server looks at those facts
 * itself, for the login that asks, every time: nothing the browser says counts, and closing the
 * drawer closes the app again by itself.
 *
 * Until they are all true that login gets only the landing page (and the pages the app names as
 * open before it), no other page's data action runs, and the Objects the app protects cannot be
 * saved by it on any path: page, record API, Flow or access key.
 */
export const LANDING_GATE_DDL=`
CREATE TABLE IF NOT EXISTS md_app_landing_gates(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 settings jsonb NOT NULL DEFAULT '{}',
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api));
`;
export type GateCondition={field:string;value:string};
export type LandingGateSettings={enabled:boolean;needTill:boolean;needStaff:boolean;
 /** A record that must exist ('' = none): every condition must match. {Till.Id}, {Staff.Id} and {User.Id} are this login's. */
 recordObject:string;recordConditions:GateCondition[];
 /** Pages that open before the landing page is passed (the landing page itself always does). */
 openPages:string[];
 /** Objects nobody can save before passing. */
 protectedObjects:string[]};
type Actor={tenant_id:string;user_id:string};
export const LANDING_REQUIRED='LANDING_REQUIRED';
export class LandingRequiredError extends UserActionError{
 readonly code=LANDING_REQUIRED;
 constructor(){super('Finish the start page first',403);this.name='LandingRequiredError';}
}
const NAME=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const TOKENS=/^\{(Till|Staff|User)\.Id\}$/;
const OFF:LandingGateSettings={enabled:false,needTill:false,needStaff:false,recordObject:'',recordConditions:[],openPages:[],protectedObjects:[]};

export function readGateSettings(raw:unknown):LandingGateSettings{
 const bad=(message:string):never=>{throw new UserActionError(message);};
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return bad('Invalid landing page settings');
 const given=raw as Record<string,unknown>;
 const names=(value:unknown,what:string):string[]=>{
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>100||!value.every(item=>typeof item==='string'&&NAME.test(item)))return bad('Invalid '+what);
  return [...new Set(value as string[])];
 };
 const recordObject=typeof given.recordObject==='string'?given.recordObject.trim():'';
 if(recordObject&&!NAME.test(recordObject))bad('Invalid record Object');
 const list=Array.isArray(given.recordConditions)?given.recordConditions:[];
 if(list.length>10)bad('Use at most 10 conditions');
 const recordConditions=recordObject?list.map(item=>{
  const field=String((item as GateCondition)?.field??'').trim(),value=String((item as GateCondition)?.value??'').trim();
  if(!NAME.test(field)||!value||value.length>200)bad('Every condition needs a field and a value');
  if(value.startsWith('{')&&!TOKENS.test(value))bad('Use {Till.Id}, {Staff.Id} or {User.Id}');
  return {field,value};
 }):[];
 if(recordObject&&!recordConditions.length)bad('Add at least one condition for the record');
 const settings={enabled:given.enabled===true,needTill:given.needTill===true,needStaff:given.needStaff===true,
  recordObject,recordConditions,openPages:names(given.openPages,'open pages'),protectedObjects:names(given.protectedObjects,'protected Objects')};
 if(settings.enabled&&!settings.needTill&&!settings.needStaff&&!settings.recordObject)
  bad('Choose at least one thing the landing page must do');
 // The steps of the landing page itself would be refused: nobody could ever pass.
 const blocked=[...(settings.recordObject?[settings.recordObject]:[]),'NamedDevice','StaffMember','TimeEntry']
  .find(name=>settings.protectedObjects.includes(name));
 if(blocked)bad(blocked+' is saved by the landing page itself, so it cannot be protected');
 return settings;
}

type Gates=Map<string,LandingGateSettings>;
export class LandingGateService{
 private readonly kept=new Map<string,{at:number;value:Promise<Gates>}>();
 constructor(private readonly db:SqlPersistence,private readonly rbac:Pick<RbacEngine,'require'>,
  private readonly records:Pick<RecordEngine,'list'>){}
 /** Every save of a protected Object asks first. Server work with no sign-in is not asked. */
 install():void{
  recordWriteGuards.add(async(_client,tenantId,objectApi)=>this.requireSave(tenantId,objectApi));
 }
 /** The switched-on gates of a tenant, kept 5 seconds (a save here forgets them at once). */
 private gates(tenantId:string):Promise<Gates>{
  const held=this.kept.get(tenantId);
  if(held&&Date.now()-held.at<5000)return held.value;
  const value=this.db.query<{app_api:string;settings:LandingGateSettings}>(
   'SELECT app_api,settings FROM md_app_landing_gates WHERE tenant_id=$1 AND enabled=true',[tenantId])
   .then(({rows})=>new Map(rows.map(row=>[row.app_api,{...OFF,...row.settings,enabled:true}])));
  if(this.kept.size>500)this.kept.clear();
  this.kept.set(tenantId,{at:Date.now(),value});
  value.catch(()=>this.kept.delete(tenantId));
  return value;
 }
 async settings(tenantId:string,app:string):Promise<LandingGateSettings>{
  const {rows}=await this.db.query<{enabled:boolean;settings:LandingGateSettings}>(
   'SELECT enabled,settings FROM md_app_landing_gates WHERE tenant_id=$1 AND app_api=$2',[tenantId,app]);
  return rows[0]?{...OFF,...rows[0].settings,enabled:rows[0].enabled}:OFF;
 }
 async save(actor:Actor,app:string,raw:unknown):Promise<LandingGateSettings>{
  const settings=readGateSettings(raw);
  if(settings.enabled&&!await landingPage(this.db,actor.tenant_id,app))throw new UserActionError('Choose the page the app opens first, then switch this on');
  await this.db.transaction(async client=>{
   await client.query(`INSERT INTO md_app_landing_gates(tenant_id,app_api,enabled,settings,updated_by) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(tenant_id,app_api) DO UPDATE SET enabled=EXCLUDED.enabled,settings=EXCLUDED.settings,updated_by=EXCLUDED.updated_by,updated_at=now()`,
    [actor.tenant_id,app,settings.enabled,JSON.stringify(settings),actor.user_id]);
   await client.query("INSERT INTO md_security_events(tenant_id,actor_user_id,subject_user_id,action) VALUES($1,$2,$2,'AppLandingGateChanged')",
    [actor.tenant_id,actor.user_id]);
  });
  this.kept.delete(actor.tenant_id);
  return settings;
 }
 /** Has this login done what the landing page asks? Kept for the request once true: the action
  * that closes the drawer still finishes its own saves. */
 private async passed(tenantId:string,app:string,gate:LandingGateSettings):Promise<boolean>{
  const context=auditContext(),family=context?.sessionFamily,userId=context?.actorUser;
  if(!family||!userId)return false;
  const memo=context.landingPassed??=new Set<string>();
  if(memo.has(app))return true;
  const till=await heldTill(this.db,tenantId,family);
  if(gate.needTill&&(!till||!await tillIsActive(this.db,tenantId,till)))return false;
  const {rows}=await this.db.query<{staff_member_id:string|null;pin_verified:boolean|null}>(`SELECT
    (SELECT staff_member_id FROM md_session_staff WHERE tenant_id=$1 AND family_id=$2) AS staff_member_id,
    (SELECT pin_verified FROM md_session_groups WHERE tenant_id=$1 AND family_id=$2) AS pin_verified`,[tenantId,family]);
  const staff=rows[0]?.staff_member_id??'';
  if(gate.needStaff&&!staff&&rows[0]?.pin_verified!==true)return false;
  if(gate.recordObject){
   const own:Record<string,string>={Till:till??'',Staff:staff,User:userId};
   const filters=gate.recordConditions.map(({field,value})=>{
    const token=TOKENS.exec(value)?.[1];
    return {field,operator:'eq' as const,value:token?own[token]!:value};
   });
   if(filters.some(filter=>!filter.value))return false;
   try{
    const found=await this.records.list(tenantId,userId,gate.recordObject,1,0,{filters} as never) as {records:unknown[]};
    if(!found.records.length)return false;
   }catch(error){
    // Not readable or a field that is gone: not passed, never open by mistake.
    console.error('landing page check failed',app,error instanceof Error?error.message:error);
    return false;
   }
  }
  memo.add(app);
  return true;
 }
 /** Null when the app has no gate. Asked at the start of every request of the app. */
 async state(tenantId:string,app:string):Promise<{passed:boolean;openPages:string[]}|null>{
  const gate=(await this.gates(tenantId)).get(app);
  if(!gate)return null;
  const home=await landingPage(this.db,tenantId,app);
  return {passed:await this.passed(tenantId,app,gate),openPages:[...(home?[home]:[]),...gate.openPages]};
 }
 /** A page of the app, or its data: refused until the landing page is passed. */
 async requirePage(tenantId:string,app:string,page:string):Promise<void>{
  const state=await this.state(tenantId,app);
  if(state&&!state.passed&&!state.openPages.includes(page))throw new LandingRequiredError();
 }
 private async requireSave(tenantId:string,objectApi:string):Promise<void>{
  if(auditContext()?.sessionFamily===undefined)return;
  const gates=[...await this.gates(tenantId)].filter(([,gate])=>gate.protectedObjects.includes(objectApi));
  if(!gates.length)return;
  for(const [app,gate] of gates)if(await this.passed(tenantId,app,gate))return;
  throw new LandingRequiredError();
 }
}

/** The page an app opens first ('' when none is chosen). */
export async function landingPage(db:SqlExecutor,tenantId:string,app:string):Promise<string>{
 const {rows}=await db.query<{api_name:string}>(`SELECT p.api_name FROM md_app_home_pages h
  JOIN md_page_definitions p ON p.id=h.page_id AND p.tenant_id=h.tenant_id AND p.enabled=true
  JOIN md_apps a ON a.id=h.app_id LEFT JOIN md_tenant_app_metadata m ON m.app_id=a.id AND m.tenant_id=h.tenant_id
  WHERE h.tenant_id=$1 AND COALESCE(m.api_name,a.api_name)=$2
  ORDER BY CASE h.form_factor WHEN 'custom' THEN 1 WHEN 'desktop' THEN 2 WHEN 'tablet' THEN 3 ELSE 4 END LIMIT 1`,[tenantId,app]);
 return rows[0]?.api_name??'';
}
/** The pages a gated app's start build holds, or null when the app has no gate. */
export async function landingBuildPages(db:SqlExecutor,tenantId:string,app:string):Promise<string[]|null>{
 const {rows}=await db.query<{settings:LandingGateSettings}>(
  'SELECT settings FROM md_app_landing_gates WHERE tenant_id=$1 AND app_api=$2 AND enabled=true',[tenantId,app]);
 if(!rows[0])return null;
 const home=await landingPage(db,tenantId,app);
 return [...new Set([...(home?[home]:[]),...(rows[0].settings.openPages??[])])];
}

export function registerLandingGateRoutes(app:Express,deps:{gates:LandingGateService;rbac:Pick<RbacEngine,'require'>;
 rebuild:(tenantId:string,app:string)=>Promise<{error:string|null}>}){
 const route=(run:(req:Request&{actor?:Actor},res:Response,app:string)=>Promise<void>)=>(req:Request,res:Response,next:NextFunction)=>{
  const name=String(req.params.app);
  res.setHeader('Cache-Control','no-store');
  if(!NAME.test(name)){res.status(400).json({error:'Invalid app'});return;}
  void run(req,res,name).catch(next);
 };
 app.get('/api/metadata/apps/:app/landing-gate',route(async(req,res,name)=>{
  const actor=req.actor!;
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  res.json(await deps.gates.settings(actor.tenant_id,name));
 }));
 app.put('/api/metadata/apps/:app/landing-gate',route(async(req,res,name)=>{
  const actor=req.actor!;
  await deps.rbac.require(actor.tenant_id,actor.user_id,'App:'+name,'manage');
  const saved=await deps.gates.save(actor,name,req.body);
  // The start build (landing page only) is made now, not when the first person opens the app.
  const built=saved.enabled?await deps.rebuild(actor.tenant_id,name):{error:null};
  res.json({...saved,buildError:built.error});
 }));
}
