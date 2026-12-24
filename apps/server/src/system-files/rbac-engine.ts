import {SqlPersistence} from './sql-persistence.js';
import {auditContext} from '../system-support/audit-context.js';
import {readRbac} from '../system-support/rbac-description.js';
import {recordReadScope} from '../system-support/record-read-scope.js';
import {rbacDecisionsSql} from '../system-support/rbac-decisions.js';
export type PermissionCheck={resource:string;action:string};
/**
 * @ThisTenant.Permission.<Name>: what the name asks.
 * <Object>.Create / .Read / .Edit / .Delete = the user's own right on that Object
 * (the same RBAC check the server makes when the record is saved), e.g. Product.Create.
 * Any other name is a Custom Permission (Till.Refund).
 */
const OBJECT_RIGHT=/^([A-Za-z][A-Za-z0-9_]{0,199})\.(create|read|edit|delete)$/i;
export function permissionCheck(name:string):PermissionCheck{
 const right=OBJECT_RIGHT.exec(name);
 return right?{resource:right[1],action:right[2].toLowerCase()}:{resource:'CustomPermission:'+name,action:'read'};
}
/** From this many checks on, one statement decides them together (rbac-decisions.ts). */
const TOGETHER=6;
export const OBJECT_RIGHTS=['Create','Read','Edit','Delete'] as const;

/** One central SQL RBAC evaluator. OneEngine is an ordinary configurable permission set. */
export class RbacEngine{
 constructor(private readonly db:SqlPersistence){}
 /** Where decisions are remembered. Inside one page action or one save (record read
  * scope) they are kept until a Flow runs or setup changes. Otherwise, within ONE request
  * outside a transaction they are kept until any database write in the request. */
 private memo():Map<string,boolean>|undefined{
  const scope=recordReadScope();
  if(scope)return scope.rbac;
  if(!(this.db instanceof SqlPersistence))return undefined;
  const context=auditContext();
  return !this.db.inTransaction()&&context?(context.rbacMemo??=new Map<string,boolean>()):undefined;
 }
 /** Ask several decisions now in ONE query and remember them for the checks that follow.
  * Does nothing where decisions are not remembered (they are then asked when needed). */
 async prime(tenantId:string,userId:string,checks:readonly PermissionCheck[]):Promise<void>{
  const memo=this.memo();
  if(!memo)return;
  const keyOf=this.keyOf(tenantId,userId);
  const seen=new Set<string>();
  const missing=checks.filter(check=>{const key=keyOf(check);if(memo.has(key)||seen.has(key))return false;seen.add(key);return true;});
  if(!missing.length)return;
  const answers=await this.decide(tenantId,userId,missing);
  missing.forEach((check,index)=>memo.set(keyOf(check),answers[index]));
 }
 async allowedMany(tenantId:string,userId:string,checks:readonly PermissionCheck[]):Promise<boolean[]>{
  if(!checks.length)return [];
  const memo=this.memo();
  const keyOf=this.keyOf(tenantId,userId);
  if(memo){
   const missing=checks.filter(check=>!memo.has(keyOf(check)));
   if(missing.length){
    const answers=await this.decide(tenantId,userId,missing);
    missing.forEach((check,index)=>memo.set(keyOf(check),answers[index]));
   }
   return checks.map(check=>memo.get(keyOf(check))===true);
  }
  return this.decide(tenantId,userId,checks);
 }
 /** The Permission Set of the Staff Member working on this user's sign-in ('' = none). */
 private staffSet(tenantId:string,userId:string):string{
  const staff=auditContext()?.staffRights;
  return staff&&staff.tenant===tenantId&&staff.user===userId?staff.permissionSet:'';
 }
 private keyOf(tenantId:string,userId:string){
  const who=tenantId+'\u0000'+userId+'\u0000'+this.staffSet(tenantId,userId)+'\u0000';
  return (check:PermissionCheck)=>who+check.resource+'\u0000'+check.action;
 }
 /** The one permission decision: the user's rights AND, while a Staff Member (PIN) works on this
  * sign-in, the rights of their Permission Set. A custom permission may be asked with a dot
  * (Till.Refund) and saved with an underscore (Till_Refund): both names are the same permission. */
 private async decide(tenantId:string,userId:string,checks:readonly PermissionCheck[]):Promise<boolean[]>{
  if(checks.length>=TOGETHER)return this.decideTogether(tenantId,userId,checks);
  const staff=this.staffSet(tenantId,userId);
  const dotted=checks.some(check=>/^CustomPermission:.*\./.test(check.resource));
  const {rows}=await this.db.query<{ordinal:number;allow_granted:boolean;deny_granted:boolean}>(
   'SELECT q.ordinal::integer AS ordinal,'
   +(dotted?'(d.allow_granted OR COALESCE(o.allow_granted,false))':'d.allow_granted')
   +(staff?' AND md_staff_allowed($1,$5::uuid,q.resource,q.action)':'')+' AS allow_granted,'
   +(dotted?'(d.deny_granted OR COALESCE(o.deny_granted,false))':'d.deny_granted')+' AS deny_granted'
   +' FROM unnest($3::text[],$4::text[]) WITH ORDINALITY AS q(resource,action,ordinal) CROSS JOIN LATERAL md_rbac_decision($1,$2,q.resource,q.action) d'
   +(dotted?" LEFT JOIN LATERAL md_rbac_decision($1,$2,replace(q.resource,'.','_'),q.action) o ON q.resource LIKE 'CustomPermission:%.%'":'')
   +' ORDER BY q.ordinal',
   [tenantId,userId,checks.map(c=>c.resource),checks.map(c=>c.action),...(staff?[staff]:[])]);
  const byIndex=new Map(rows.map(row=>[Number(row.ordinal)-1,row]));
  return checks.map((_,index)=>byIndex.get(index)?.allow_granted===true&&byIndex.get(index)?.deny_granted!==true);
 }
 /** The same decision for many checks: the user's sets and rules are read once, not once per check. */
 private async decideTogether(tenantId:string,userId:string,checks:readonly PermissionCheck[]):Promise<boolean[]>{
  const staff=this.staffSet(tenantId,userId);
  // Till.Refund and Till_Refund are one permission: both names are asked, either allows, either denies.
  const names=checks.flatMap((check,index)=>/^CustomPermission:.*\./.test(check.resource)
   ?[{...check,index},{resource:check.resource.replaceAll('.','_'),action:check.action,index}]:[{...check,index}]);
  const {rows}=await this.db.query<{ordinal:number;allow_granted:boolean;deny_granted:boolean}>(rbacDecisionsSql(Boolean(staff)),
   [tenantId,userId,names.map(name=>name.resource),names.map(name=>name.action),...(staff?[staff]:[])]);
  const allow=checks.map(()=>false),deny=checks.map(()=>false);
  for(const row of rows){
   const {index}=names[Number(row.ordinal)-1]!;
   if(row.allow_granted===true)allow[index]=true;
   if(row.deny_granted===true)deny[index]=true;
  }
  return checks.map((_,index)=>allow[index]!&&!deny[index]);
 }
 async allowed(tenantId:string,userId:string,resource:string,action:string){
  return (await this.allowedMany(tenantId,userId,[{resource,action}]))[0];
 }
 async require(tenantId:string,userId:string,resource:string,action:string){
  if(!await this.allowed(tenantId,userId,resource,action))throw Error('Permission denied');
 }
 async describe(tenantId:string,userId:string){
  await this.require(tenantId,userId,'Security','read');
  return this.db.transaction(async tx=>{
   await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await new RbacEngine(tx as unknown as SqlPersistence).require(tenantId,userId,'Security','read');
   return readRbac(tx,tenantId);
  });
 }
 async requireRecord(tenantId:string,userId:string,objectApi:string,id:string,action:string){
  const {rows}=await this.db.query<{allowed:boolean}>(
   'SELECT md_record_access($1,$2,id,$5) AS allowed FROM md_records WHERE tenant_id=$1 AND object_api=$3 AND id=$4',
   [tenantId,userId,objectApi,id,action]);
  if(!rows[0]?.allowed)throw Error('Permission denied');
  if(this.staffSet(tenantId,userId))await this.require(tenantId,userId,objectApi,action);
 }
}
