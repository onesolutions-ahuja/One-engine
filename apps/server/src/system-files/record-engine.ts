import {StaffPinService} from '../system-support/till-pin-service.js';
import {recordWriteListeners,recordSavedHooks} from '../system-support/record-write-listeners.js';
import {setupObject,setupRecords,changeSetupRecord,editableSetupObject,updateSetupAccess,updateCustomPermission} from '../system-support/setup-records.js';
import {randomUUID} from 'node:crypto';
import {auditContext,asStaffImport} from '../system-support/audit-context.js';
import {scopedMetadata} from '../system-support/record-read-scope.js';
import {cachedMetadata} from '../system-support/metadata-cache.js';
import {recordReadScope,forgetScopedRecords,noteChangedObject,resetRecordReadScope,withRecordReadScope as withSaveScope} from '../system-support/record-read-scope.js';
import {OBJECT_FIELDS_SQL,OBJECT_RETAINED_SQL,checkedFieldRows,fieldsKey,objectSetup,primeObjectSaveSetup,ensureObjectSaveSetup} from './object-save-setup.js';
import {autoNumberFieldTokens,autoNumberLinkTokens,autoNumberScopeFields,autoNumberSeriesKey,nextScopedAutoNumber} from '../field-engine/types/AutoNumberScope.js';
export {withRecordReadScope} from '../system-support/record-read-scope.js';
import type {RecordStoredValue} from './record-value-write.js';
import {writeNativeValues,writeNativeValuesMany} from './native-values.js';
import {activateNativeObject} from '../system-support/native-object-storage.js';
import {nativeRecordJoin,nativeValueSql,nativeTypedValueSql,nativeTableSql,recordSearchSql,loadNativeFields,readNativeValueRows,type NativeFieldsMetadata,type NativeQueryField} from './native-object-query.js';
import {decidedRecordAccess,fastRecordAccess,relatedRecordAccess} from '../system-support/record-access-fast.js';
import {validateAndMatchRecord} from '../business-rule-engine/RuleExecutionCoordinator.js';
import {requiresUniqueValue} from '../business-rule-engine/UniqueConstraintManager.js';
import {registeredRelationships} from '../relationship-engine/RelationshipRegistry.js';
import {resolveRelationshipFieldPath} from '../relationship-engine/RelationshipPathResolver.js';
import {assertDeletionAllowed,shouldCascadeReference} from '../relationship-engine/ReferentialIntegrityGuard.js';
import {assertLookupTargetExists} from '../relationship-engine/LookupResolver.js';
import {enforceMasterDetailReparenting} from '../relationship-engine/MasterDetailManager.js';
import {rollupParents,rollupParentsMany,refreshRollups,refreshRelatedFormulaRollups} from '../relationship-engine/RollupAggregationManager.js';
import {readRollupSummaryField} from '../field-engine/types/RollupSummaryField.js';
import {validateLookupField} from '../field-engine/types/LookupField.js';
import {compareLookupFilter,type LookupFilterMetadata} from './object-manager-lookup-filters.js';
import {normalizeNumberField} from '../field-engine/types/NumberField.js';
import {normalizeCheckboxField} from '../field-engine/types/CheckboxField.js';
import {validateTextField} from '../field-engine/types/TextField.js';
import {validatePicklistField} from '../field-engine/types/PicklistField.js';
import {validateMultiSelectPicklistField} from '../field-engine/types/MultiSelectPicklistField.js';
import {validatePhoneField} from '../field-engine/types/PhoneField.js';
import {validateEmailField} from '../field-engine/types/EmailField.js';
import {validateUrlField} from '../field-engine/types/UrlField.js';
import {validateImageAssetField,validateFileAssetField} from '../field-engine/types/ImageAssetField.js';
import {normalizeTimeField} from '../field-engine/types/TimeField.js';
import {normalizeDateField} from '../field-engine/types/DateField.js';
import {normalizeDateTimeField} from '../field-engine/types/DateTimeField.js';
import type {SqlPersistence} from './sql-persistence.js';
import type {PoolClient} from 'pg';
import type {RbacEngine} from './rbac-engine.js';
import {formatAutoNumberValue} from './auto-number-format.js';
import {DeclarativeRules} from './declarative-rules.js';
import {RecordMatching} from './record-matching.js';
import {evaluateFlowFormula,flowFormulaReferences,isFormulaImageResult,validateFlowFormula,
  createFormulaEvaluationContext,
  type FormulaEvaluationContext} from './flow-formula-runtime.js';
import {decryptFieldValue,encryptFieldValue,maskEncryptedFieldValue} from './encrypted-field.js';
import {evaluateResolvedFormulaSql} from '../system-support/formula-sql-runtime.js';
import {sanitizeRichText} from './rich-text.js';
import {formulaFieldReferences,compileRecordFilters,numericFormulaSql,type QueryField,type RecordCursor,type RecordFilter} from '../object-engine/QueryBuilder.js';
import {computeFilteredNumericAggregate} from '../object-engine/FilteredNumericAggregate.js';
type FieldDefinition=NativeQueryField&{api_name:string;label?:string|null;data_type:string;related_object:string|null;relationship_type:string|null;allow_reparenting:boolean;required:boolean;max_length:number|null;precision:number|null;scale:number|null;is_unique:boolean;external_id:boolean;case_sensitive:boolean;default_value:string|null;auto_number_format:string|null;rollup_child_object?:string|null;rollup_relationship_field?:string|null;rollup_operation?:string|null;rollup_source_field?:string|null;rollup_source_data_type?:string|null;formula_expression?:string|null;formula_return_type?:string|null;picklist_restricted?:boolean;controller_field_api_name?:string|null;global_value_set_api?:string|null;exact_indexed?:boolean};
type EncryptedValueVault={
  encryptOpaque(value:string):{ciphertext:Buffer;keyId:string};
  decryptOpaque(ciphertext:Buffer,keyId:string):string;
};
type Storable=RecordStoredValue;
export type RecordListOptions={sortField?:string;sortDirection?:'asc'|'desc';search?:string;prefixSearch?:boolean;filterField?:string;
      filterValue?:string;filterOperator?:'Equals'|'Includes'|'Excludes';
      relatedField?:string;relatedId?:string;filters?:RecordFilter[];filterLogic?:string;
      cursor?:RecordCursor;scope?:'my'|'all'|'my_team'|'queue';
      /** Totals instead of rows: one SQL statement over the same rows (same filters and record access). */
      aggregates?:RecordAggregate[];
      /** With aggregates: one total per value of this field (e.g. per Product), for the given values only. */
      aggregateGroupBy?:string;
      /** With aggregateGroupBy on a Date or Date/Time field: one total per day / week (Monday) / month,
       * keyed YYYY-MM-DD (the first day). Date/Times are cut in aggregateTimeZone (IANA, default UTC). */
      aggregateBucket?:RecordAggregateBucket;aggregateTimeZone?:string;
      /** With aggregates: one total per combination of these fields' values (up to 4, e.g. Category then Till),
       * each optionally cut into day / week / month like aggregateBucket. Use instead of aggregateGroupBy. */
      aggregateGroups?:Array<{field:string;bucket?:RecordAggregateBucket}>};
export type RecordAggregateBucket='day'|'week'|'month';
export const RECORD_AGGREGATE_BUCKETS:readonly RecordAggregateBucket[]=['day','week','month'];
/** A valid IANA time zone name (e.g. Europe/London), as Intl knows it. */
export function validAggregateTimeZone(zone:unknown):zone is string{
  if(typeof zone!=='string'||!/^[A-Za-z][A-Za-z0-9_+\-]*(?:\/[A-Za-z0-9_+\-]+){0,2}$/.test(zone)||zone.length>64)return false;
  try{new Intl.DateTimeFormat('en-GB',{timeZone:zone});return true;}catch{return false;}
}
/** COUNTIFS / SUMIFS / AVERAGEIFS / MINIFS / MAXIFS done by the database. */
export type RecordAggregate={kind:'COUNT'|'SUM'|'AVG'|'MIN'|'MAX';field?:string};
/** Numbers as numbers (exact database maths), dates as YYYY-MM-DD, date/times as ISO; no match: 0 or ''. */
export type RecordAggregateValue=number|string;
export type RecordAggregateResult={values:RecordAggregateValue[];
  /** keys: with aggregateGroups, one value per grouped field (key is them joined by \u001f). */
  groups?:Array<{key:string;keys?:string[];values:RecordAggregateValue[]}>};
export const MAX_AGGREGATE_GROUP_FIELDS=4;
/** System date fields usable in filters and totals like any field. */
const SYSTEM_DATE_FIELDS:Record<string,string>={CreatedDate:'r.created_at',LastModifiedDate:'r.updated_at'};
type RecordTriggerHandler=(
  client:PoolClient,tenantId:string,userId:string,objectApi:string,
  operation:'created'|'updated'|'deleted',
  record:Record<string,unknown>|null,prior:Record<string,unknown>|null,
  phase?:'before-save'|'after-save',isClone?:boolean
)=>Promise<Record<string,unknown>|void>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const api=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const contextValue=(source:object|null|undefined,key:string):unknown=>{
  if(!source)return null;
  const descriptor=Object.getOwnPropertyDescriptor(source,key);
  return descriptor&&Object.prototype.hasOwnProperty.call(descriptor,'value')
    ?descriptor.value??null:null;
};

/** One list read: formula fields share the user/tenant context and field-access checks across rows. */
type FormulaBatch={shared?:Promise<{rows:unknown[];tenants:Array<{id:string;name:string}>;
  currencyRates:Record<string,number>;actor:{id:string;email:string;display_name:string;time_zone:string;locale:string;
  user_currency_iso_code:string|null;profile_id:string|null;profile_name:string|null;profile_api:string|null};
  fields:Record<string,boolean>;permissions:Record<string,boolean>}>;visible:Map<string,boolean>;
  /** The records of one list read: a related field a formula needs is read for ALL of them at once. */
  records?:ReadonlyArray<Record<string,unknown>>;
  /** Related values read for the list: "Object.Field" -> record Id -> value. */
  cross?:Map<string,Promise<Map<string,unknown>>>};
/** StaffMember.Pin is never stored on the record: it is split off (and PinSet ticked when a PIN is given).
 * PinSet unticked without a new PIN is the reset: the old PIN stops working, the till asks for a new one. */
function takeStaffPin(objectApi:string,values:Record<string,unknown>):{rest:Record<string,unknown>;pin?:string;clear?:boolean}{
  if(objectApi!=='StaffMember')return {rest:values};
  const {Pin,...rest}=values;
  const pin=String(Pin??'').trim();
  if(pin)return {rest:{...rest,PinSet:true},pin};
  const clear=values.PinSet===false||values.PinSet==='false';
  return {rest:Object.hasOwn(values,'Pin')?rest:values,...(clear?{clear}:{})};
}

export class RecordEngine {
  private recordTrigger?:RecordTriggerHandler;
  private get declarativeRules(){return new DeclarativeRules(this.rbac);}
  private get recordMatching(){return new RecordMatching(this.rbac);}
  private richTextFilePruner?:(
    client:PoolClient,tenantId:string,objectApi:string,recordId:string,fieldApi:string,html:string|null
  )=>Promise<void>;
  constructor(private readonly db:SqlPersistence,private readonly rbac:RbacEngine,
    private readonly encryptedValueVault?:EncryptedValueVault) {}
  private async lockObjectForWrite(client:PoolClient,tenantId:string,objectApi:string) {
    // Every record write passes here: caches of that Object's records hear of it.
    for(const listener of recordWriteListeners)listener(tenantId,objectApi);
    // In one page action (one transaction) the Object lock taken first is held to the end.
    const scope=recordReadScope(),lockKey=tenantId+':'+objectApi;
    if(scope?.locked.has(lockKey)&&this.db.inTransaction())return;
    // Rules that prevent duplicates need serial writes (exclusive lock). Other objects
    // retain shared metadata-migration locks to avoid regressing generic CRUD concurrency.
    // A rule activated while waiting for the shared lock fails the save (retry).
    await client.query('SELECT md_lock_object_for_write($1,$2,$3)',[lockKey,tenantId,objectApi]);
    if(scope&&this.db.inTransaction()){
      scope.locked.add(lockKey);
      // Under the lock: all of this Object's save setup in one read, kept for the scope.
      await primeObjectSaveSetup(client,tenantId,objectApi);
    }
  }
  setRecordTriggerHandler(handler:RecordTriggerHandler) {
    this.recordTrigger=handler;
  }
  private recordTriggerMayRun?:(client:PoolClient,tenantId:string,objectApi:string,
    operation:'created'|'updated'|'deleted',phase:'before-save'|'after-save')=>Promise<boolean>;
  /** Tells whether a record trigger (Flow) could run for a save. Without it, one always could. */
  setRecordTriggerProbe(probe:NonNullable<RecordEngine['recordTriggerMayRun']>){
    this.recordTriggerMayRun=probe;
  }
  private async triggerMayRun(client:PoolClient,tenantId:string,objectApi:string,
    operation:'created'|'updated'|'deleted',phase:'before-save'|'after-save'){
    if(!this.recordTrigger)return false;
    return this.recordTriggerMayRun?this.recordTriggerMayRun(client,tenantId,objectApi,operation,phase):true;
  }
  setRichTextFilePruner(handler:NonNullable<RecordEngine['richTextFilePruner']>) {
    this.richTextFilePruner=handler;
  }
  /**
   * Object permission check. Where decisions are remembered (one page action, one save, or
   * one request), the same action on the Object's fields (or only on the named fields),
   * plus read when the save will read records back, is asked in the SAME query, so the
   * field checks that follow need no further trip. Returns the field definitions.
   */
  private async requireObjectAccess(tenantId:string,userId:string,objectApi:string,action:string,
    fieldNames:readonly string[]|null,client?:PoolClient,extra:readonly {resource:string;action:string}[]=[]){
    let definitions:FieldDefinition[];
    try{definitions=await this.fields(tenantId,objectApi,client);}
    catch(error){await this.rbac.require(tenantId,userId,objectApi,action);throw error;}
    const names=fieldNames??definitions.map(field=>field.api_name);
    const all=definitions.map(field=>field.api_name);
    const checks=[{resource:objectApi,action},...names.map(name=>({resource:objectApi+'.'+name,action})),...extra];
    if(action!=='read')checks.push({resource:objectApi,action:'read'},
      ...all.map(name=>({resource:objectApi+'.'+name,action:'read'})));
    await this.rbac.prime(tenantId,userId,checks);
    await this.rbac.require(tenantId,userId,objectApi,action);
    return definitions;
  }
  /** A record's current record type: from the record already read since the last write
   * in this scope (records are forgotten at every write and Flow), else read now. */
  private async storedRecordTypeId(tenantId:string,userId:string,objectApi:string,id:string,client?:PoolClient){
    const cached=recordReadScope()?.records.get([tenantId,userId,objectApi,id].join('\u0000')) as
      Promise<Record<string,unknown>>|undefined;
    if(cached){
      const record=await cached.catch(()=>null);
      if(record&&Object.hasOwn(record,'RecordTypeId'))
        return typeof record.RecordTypeId==='string'?record.RecordTypeId:null;
    }
    return (await (client??this.db).query<{record_type_id:string|null}>(
      'SELECT record_type_id FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=false',
      [tenantId,objectApi,id])).rows[0]?.record_type_id??null;
  }
  private lookupKey=(tenantId:string,userId:string,objectApi:string,id:string)=>
    ['lookup-target',tenantId,userId,objectApi,id.toLowerCase()].join('\u0000');
  /** Check several lookup targets (exists, not deleted, readable) in one read; the answers
   * are kept like a record read (forgotten at the next write or Flow). */
  private async prefetchLookupTargets(executor:SqlPersistence|PoolClient,tenantId:string,userId:string,
    targets:Array<{objectApi:string;id:string}>){
    const scope=recordReadScope();
    if(!scope)return;
    const missing=targets.filter(target=>!scope.records.has(this.lookupKey(tenantId,userId,target.objectApi,target.id)));
    if(missing.length<2)return;
    // One read per Object, by primary key (tenant_id, id): the ids come from the browser's tap, so
    // nothing here may scan md_records — a scan ran the access check on every row (570 ms a tap).
    const idsByObject=new Map<string,string[]>();
    for(const target of missing)
      idsByObject.set(target.objectApi,[...(idsByObject.get(target.objectApi)??[]),target.id]);
    const client=executor===this.db?undefined:executor as PoolClient;
    const reads=new Map<string,Promise<Set<string>>>();
    for(const [objectApi,ids] of idsByObject){
      const found=this.accessFast(tenantId,userId,objectApi,'read',client).then(fast=>executor.query<{id:string}>(
        `SELECT r.id::text AS id FROM md_records r
          WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=ANY($3::uuid[]) AND r.is_deleted=false
            AND ${decidedRecordAccess('$1','$4','read','r','$5')}`,
        [tenantId,objectApi,ids,userId,fast]))
        .then(result=>new Set(result.rows.map(row=>row.id.toLowerCase())));
      reads.set(objectApi,found);
      // Never an unhandled rejection: the answer is read below, and a failure is no answer.
      found.catch(()=>undefined);
    }
    for(const target of missing){
      const answer=reads.get(target.objectApi)!.then(set=>set.has(target.id.toLowerCase()));
      answer.catch(()=>undefined);
      scope.records.set(this.lookupKey(tenantId,userId,target.objectApi,target.id),answer);
    }
    await Promise.all([...reads.values()]).catch(()=>undefined);
  }
  private async assertLookupTarget(executor:SqlPersistence|PoolClient,tenantId:string,userId:string,
    objectApi:string|null,id:string,fieldKey:string){
    const scope=recordReadScope();
    const key=objectApi&&objectApi!=='User'?this.lookupKey(tenantId,userId,objectApi,id):null;
    const known=key?scope?.records.get(key) as Promise<boolean>|undefined:undefined;
    if(known&&await known.catch(()=>undefined)===true)return;
    await assertLookupTargetExists(executor,tenantId,objectApi,id,fieldKey,userId);
    if(key&&scope)scope.records.set(key,Promise.resolve(true));
  }
  /**
   * One read or save on its own gets its own scope. Outside a transaction it starts from the
   * permission answers this request already remembered; a read (which changes nothing)
   * gives its answers back to the request, as reads outside a scope always did.
   */
  private soloScope<T>(run:()=>Promise<T>,read:boolean):Promise<T>{
    const context=auditContext();
    const request=context&&!this.db.inTransaction()?(context.rbacMemo??=new Map<string,boolean>()):undefined;
    return withSaveScope(async()=>{
      const scope=recordReadScope()!;
      if(request)for(const [key,value] of request)scope.rbac.set(key,value);
      const value=await run();
      if(request&&read&&scope.generation===0)for(const [key,answer] of scope.rbac)request.set(key,answer);
      return value;
    });
  }
  /** Fields a create will set: given values and fields with a default value. */
  private async createFieldNames(tenantId:string,objectApi:string,values:Record<string,unknown>,client?:PoolClient){
    let definitions:FieldDefinition[]=[];
    try{definitions=await this.fields(tenantId,objectApi,client);}catch{/* reported by the checks */}
    return [...new Set([...Object.keys(values).filter(key=>key!=='RecordTypeId'),
      ...definitions.filter(field=>field.default_value!==null).map(field=>field.api_name)])];
  }
  /** The record type read check a create will ask (given or the Object's default). */
  private async defaultRecordTypeCheck(tenantId:string,objectApi:string,values:Record<string,unknown>,client?:PoolClient){
    let selected=typeof values.RecordTypeId==='string'?values.RecordTypeId:null;
    if(!selected&&values.RecordTypeId===undefined)try{
      selected=(await objectSetup<{record_type_id:string}>(client??this.db,'default-record-type',tenantId,objectApi)).rows[0]?.record_type_id??null;
    }catch{selected=null;}
    return selected?[{resource:'RecordType:'+objectApi+'.'+selected,action:'read'}]:[];
  }
  private async fields(tenantId:string,objectApi:string,client?:PoolClient):Promise<FieldDefinition[]> {
    const scope=recordReadScope();
    if(!scope)return this.loadFields(tenantId,objectApi,client);
    const cacheKey=tenantId+'\u0000'+objectApi;
    let hit=scope.fields.get(cacheKey) as Promise<FieldDefinition[]>|undefined;
    if(!hit){
      hit=this.loadFields(tenantId,objectApi,client);
      scope.fields.set(cacheKey,hit);
      hit.catch(()=>{if(scope.fields.get(cacheKey)===hit)scope.fields.delete(cacheKey);});
    }
    return hit;
  }
  private loadFields(tenantId:string,objectApi:string,client?:PoolClient):Promise<FieldDefinition[]> {
    const executor=client??this.db;
    // Read once per tenant+Object for the whole process (a tap does not re-read what only a
    // metadata change can alter): system-support/metadata-cache.ts drops it on such a write.
    return cachedMetadata(fieldsKey(tenantId,objectApi),async()=>{
      const {rows}=await executor.query<FieldDefinition&{package_object_retained?:boolean}>(OBJECT_FIELDS_SQL,[tenantId,objectApi]);
      const retained=rows.length?false:(await executor.query<{retained:boolean}>(OBJECT_RETAINED_SQL,[tenantId,objectApi])).rows[0]?.retained;
      return checkedFieldRows(objectApi,rows,retained);
    });
  }
  /** Reuse the native metadata already returned by fields() rather than issuing a
   * separate md_native_objects/md_native_fields SELECT for each read or save.
   * fields() is request-scoped by recordReadScope; only objects without any
   * active Field definitions need the Task 0 metadata loader.
   */
  /**
   * md_object_access_fast() for this user and Object, asked ONCE for the action (it is the same
   * answer for every record of the Object, and it costs ~10 ms a call). The read and the lock then
   * take the answer as a parameter, exactly as list already does with its access_fast CTE.
   */
  private accessFastKey=(tenantId:string,userId:string,objectApi:string,act:'read'|'edit'|'delete')=>
    ['access-fast',tenantId,userId,objectApi,act].join('\u0000');
  private accessFast(tenantId:string,userId:string,objectApi:string,
    act:'read'|'edit'|'delete',client?:PoolClient):Promise<boolean>{
    return scopedMetadata(this.accessFastKey(tenantId,userId,objectApi,act),async()=>
      (await (client??this.db).query<{fast:boolean}>(
        'SELECT md_object_access_fast($1,$2,$3,$4) AS fast',[tenantId,userId,objectApi,act]))
        .rows[0]?.fast===true);
  }
  /**
   * The same answer for a list or a total: an action lists one Object many times (the open sale's
   * lines), and each statement worked it out again. `sql` is what the statement selects; `learn`
   * keeps the answer the first statement gave for the others of this action.
   */
  private async listAccessFast(tenantId:string,userId:string,objectApi:string):Promise<{sql:string;learn:(fast:unknown)=>void}>{
    const asked="SELECT md_object_access_fast($1,$3,$2,'read') AS fast";
    const scope=recordReadScope();
    if(!scope)return {sql:asked,learn:()=>undefined};
    const key=this.accessFastKey(tenantId,userId,objectApi,'read');
    const known=await (scope.fields.get(key) as Promise<boolean>|undefined)?.catch(()=>undefined);
    if(typeof known==='boolean')return {sql:'SELECT '+(known?'true':'false')+' AS fast',learn:()=>undefined};
    const generation=scope.generation;
    return {sql:asked,learn:fast=>{
      if(typeof fast==='boolean'&&scope.generation===generation&&!scope.fields.has(key))scope.fields.set(key,Promise.resolve(fast));
    }};
  }
  /**
   * Read (and, for `written`, create and edit) rights on several Objects and their fields, asked in
   * ONE query and remembered for this action. It decides nothing: every read and save still checks
   * its own rights, and finds the answer here. A tap asked them Object by Object, a query each.
   */
  async primeAccess(tenantId:string,userId:string,read:readonly string[],written:readonly string[]=[]):Promise<void>{
    if(!recordReadScope())return;
    const checks:Array<{resource:string;action:string}>=[];
    for(const objectApi of new Set([...read,...written])){
      if(setupObject(objectApi))continue;
      let names:string[];
      try{names=(await this.fields(tenantId,objectApi)).map(field=>field.api_name);}
      catch{continue;/* said by the read or save itself */}
      for(const action of written.includes(objectApi)?['read','create','edit']:['read'])
        checks.push({resource:objectApi,action},...names.map(name=>({resource:objectApi+'.'+name,action})));
    }
    if(checks.length)await this.rbac.prime(tenantId,userId,checks);
  }
  private async nativeMeta(tenantId:string,objectApi:string,client?:PoolClient,
    definitions?:readonly FieldDefinition[]):Promise<NativeFieldsMetadata>{
    const fields=definitions??await this.fields(tenantId,objectApi,client);
    const table=fields.find(field=>field.native_table)?.native_table;
    if(!table)return scopedMetadata('native-meta\u0000'+tenantId+'\u0000'+objectApi,
      ()=>loadNativeFields(client??this.db,tenantId,objectApi));
    const meta:NativeFieldsMetadata={table,fields:new Map()};
    for(const field of fields){
      if(!field.native_type)continue;
      meta.fields.set(field.api_name,{column:field.native_column??null,
        sqlType:field.native_type,dataType:field.data_type});
    }
    nativeTableSql(meta);
    return meta;
  }
  private async formulaContext(tenantId:string,userId:string,objectApi:string,
    record:Record<string,unknown>,definitions:readonly FieldDefinition[],
    client?:PoolClient,now:Date|string=new Date(),batch?:FormulaBatch):Promise<FormulaEvaluationContext>{
    const executor=client??this.db;
    const formulas=definitions.filter(field=>field.data_type==='formula'
      &&typeof field.formula_expression==='string');
    const references=[...new Set(formulas.flatMap(field=>
      flowFormulaReferences(field.formula_expression!)))];
    // The user, tenant and field-access part does not depend on the row: a list read loads it once.
    const loadShared=async()=>{
    const [{rows},{rows:tenants}]=await Promise.all([
      executor.query<{
      id:string;email:string;display_name:string;time_zone:string;locale:string;
      user_currency_iso_code:string|null;profile_id:string|null;profile_name:string|null;
      profile_api:string|null;has_currency_settings:boolean;
      currency_iso_code:string|null;conversion_rate:string|null
    }>(`SELECT u.id,u.email,u.display_name,u.time_zone,u.locale,
        u.currency_iso_code AS user_currency_iso_code,p.id AS profile_id,
        p.label AS profile_name,p.api_name AS profile_api,
        (s.tenant_id IS NOT NULL) AS has_currency_settings,
        currency.value->>'currencyIsoCode' AS currency_iso_code,
        currency.value->>'conversionRate' AS conversion_rate
      FROM md_users u
      LEFT JOIN md_user_profiles up ON up.tenant_id=u.tenant_id AND up.user_id=u.id
      LEFT JOIN md_profiles p ON p.tenant_id=up.tenant_id AND p.id=up.profile_id
      LEFT JOIN md_tenant_settings s ON s.tenant_id=u.tenant_id AND s.setting_key='currencies'
      LEFT JOIN LATERAL jsonb_array_elements(
        COALESCE(s.properties->'currencies','{"currencies":[]}'::jsonb)->'currencies'
      ) currency(value) ON true
      WHERE u.tenant_id=$1 AND u.id=$2 AND u.enabled=true`,
      [tenantId,userId]),
      references.some(reference=>reference.startsWith('$Organization.'))
        ?executor.query<{id:string;name:string}>('SELECT id,name FROM md_tenants WHERE id=$1',[tenantId])
        :Promise.resolve({rows:[] as Array<{id:string;name:string}>})
    ]);
    if(!rows.length)throw new Error('Formula evaluation user is unavailable in this tenant');
    const currencyRates:Record<string,number>={};
    if(!rows[0].has_currency_settings)currencyRates.USD=1;
    for(const row of rows){
      if(row.currency_iso_code&&row.conversion_rate!==null){
        const rate=Number(row.conversion_rate);
        if(!/^[A-Z]{3}$/.test(row.currency_iso_code)||!Number.isFinite(rate)||rate<=0)
          throw new Error('Invalid tenant currency rate configuration');
        currencyRates[row.currency_iso_code]=rate;
      }
    }
    const actor=rows[0];
    const fields:Record<string,boolean>=Object.create(null) as Record<string,boolean>;
    const permissions:Record<string,boolean>=Object.create(null) as Record<string,boolean>;
    for(const reference of references){
      let field:string|null=null;
      if(reference.startsWith('$Record.'))field=reference.slice(8);
      else if(reference.startsWith(objectApi+'.'))field=reference.slice(objectApi.length+1);
      else if(api.test(reference)&&definitions.some(item=>item.api_name===reference))field=reference;
      else if(reference.startsWith('$Permission.')){
        const name=reference.slice('$Permission.'.length);
        if(!api.test(name))throw new Error('Invalid formula custom permission reference');
        permissions[name]=await this.rbac.allowed(
          tenantId,userId,'CustomPermission:'+name,'read');
      }else if(reference.startsWith('$')&&!reference.startsWith('$User.')
        &&!reference.startsWith('$Profile.')&&!reference.startsWith('$Organization.')
        &&!reference.startsWith('$RecordType.')&&reference!=='$Record')
        throw new Error('Unsupported formula global reference: '+reference);
      if(field){
        const path=field.split('.');
        if(!path.every(segment=>api.test(segment)))throw new Error('Invalid formula field reference');
        field=path[0];
        fields[field]=await this.rbac.allowed(tenantId,userId,objectApi+'.'+field,'read');
      }
    }
    return {rows,tenants,currencyRates,actor,fields,permissions};
    };
    const {tenants,currencyRates,actor,fields,permissions}=
      await (batch?(batch.shared??=loadShared()):loadShared());
    let organization:FormulaEvaluationContext['organization'];
    if(references.some(reference=>reference.startsWith('$Organization.'))){
      if(!tenants[0])throw new Error('Formula organization context is unavailable');
      organization={Id:tenants[0].id,Name:tenants[0].name};
    }
    let recordType:FormulaEvaluationContext['recordType'];
    if(references.some(reference=>reference.startsWith('$RecordType.'))){
      const recordTypeId=typeof record.RecordTypeId==='string'?record.RecordTypeId:null;
      if(!recordTypeId)recordType={Id:null,Name:null,DeveloperName:null};
      else{
        const {rows:types}=await executor.query<{record_type_id:string;label:string;
          developer_name:string}>(`SELECT record_type_id,label,developer_name
          FROM md_object_record_types WHERE tenant_id=$1 AND object_api=$2
            AND record_type_id=$3 AND active=true`,[tenantId,objectApi,recordTypeId]);
        if(!types[0])throw new Error('Formula record type is unavailable');
        await this.rbac.require(tenantId,userId,'RecordType:'+objectApi+'.'+recordTypeId,'read');
        recordType={Id:types[0].record_type_id,Name:types[0].label,
          DeveloperName:types[0].developer_name};
      }
    }
    return createFormulaEvaluationContext({
      timeZone:actor.time_zone,locale:actor.locale,
      currencyIsoCode:actor.user_currency_iso_code,currencyRates,now,
      transactionStage:'formula-field',isClone:record.__isClone===true,
      currentRecord:record,
      actor:{Id:actor.id,Name:actor.display_name,Email:actor.email,TimeZone:actor.time_zone,
        Locale:actor.locale,CurrencyIsoCode:actor.user_currency_iso_code},
      profile:{Id:actor.profile_id,Name:actor.profile_name,DeveloperName:actor.profile_api},
      ...(organization?{organization}:{}),...(recordType?{recordType}:{}),
      permissionSnapshot:permissions,fieldAccess:fields
    });
  }
  private async picklistValues(tenantId:string,objectApi:string,fieldApi:string,client?:PoolClient) {
    // Setup: read once per page action / save.
    const {rows}=await scopedMetadata('picklist-values\u0000'+tenantId+'\u0000'+objectApi+'\u0000'+fieldApi,()=>(client??this.db).query<{value:string}>(`
      SELECT p.value FROM md_field_picklist_values p
      WHERE p.tenant_id=$1 AND p.object_api=$2 AND p.field_api=$3
        AND NOT EXISTS(SELECT 1 FROM md_field_global_value_sets g
          WHERE g.tenant_id=p.tenant_id AND g.object_api=p.object_api AND g.field_api=p.field_api)
      UNION
      SELECT v.value FROM md_field_global_value_sets g
      JOIN md_global_value_sets s ON s.tenant_id=g.tenant_id AND s.api_name=g.value_set_api
      JOIN md_global_value_set_values v ON v.tenant_id=s.tenant_id AND v.value_set_id=s.id
      WHERE g.tenant_id=$1 AND g.object_api=$2 AND g.field_api=$3 AND v.active
      ORDER BY value`,[tenantId,objectApi,fieldApi]));
    return rows.map(row=>row.value);
  }
  private async outputFieldValue(tenantId:string,userId:string,objectApi:string,fieldApi:string,
    recordId:string,value:string|null) {
    if(value===null)return null;
    const reveal=await this.rbac.allowed(tenantId,userId,'ViewEncryptedData','read');
    if(!reveal)return maskEncryptedFieldValue();
    if(!this.encryptedValueVault)throw new Error('Encrypted field vault is unavailable');
    const plaintext=decryptFieldValue(this.encryptedValueVault,tenantId,objectApi,fieldApi,value);
    await this.db.query(`INSERT INTO md_encrypted_field_access_audit
      (tenant_id,record_id,object_api,field_api,accessed_by)
      VALUES($1,$2,$3,$4,$5)`,[tenantId,recordId,objectApi,fieldApi,userId]);
    return plaintext;
  }
  // Legacy engine surface retained for system tests and trusted callers.
  private async rollupParents(client:PoolClient,tenantId:string,childObject:string,recordId:string){
    return rollupParents(client,tenantId,childObject,recordId);
  }
  private async refreshRollups(client:PoolClient,tenantId:string,childObject:string,
    parentIds:Map<string,Set<string>>,visited=new Set<string>(),depth=0){
    return refreshRollups(client,tenantId,childObject,parentIds,visited,depth);
  }
  private async applyFormulaFields(tenantId:string,userId:string,objectApi:string,
    record:Record<string,unknown>,definitions:readonly FieldDefinition[],client?:PoolClient,
    migrationMode=false,formulaContext:FormulaEvaluationContext={},batch?:FormulaBatch) {
    const formulas=new Map(definitions.filter(field=>field.data_type==='formula'
      &&typeof field.formula_expression==='string').map(field=>[field.api_name,field]));
    const calculated=new Map<string,unknown>();
    const calculating=new Set<string>();
    const referenceCache=new Map<string,unknown>();
    const relatedMetaCache=new Map<string,Promise<NativeFieldsMetadata>>();
    const visible=batch?.visible??new Map<string,boolean>();
    const canRead=async(targetObject:string,fieldApi:string)=>{
      if(migrationMode)return true;
      const key=targetObject+'.'+fieldApi;
      if(!visible.has(key))visible.set(key,await this.rbac.allowed(tenantId,userId,key,'read'));
      return visible.get(key)===true;
    };
    const fetchCrossReference=async(targetObject:string,fieldApi:string)=>{
      const key=targetObject+'.'+fieldApi;
      if(referenceCache.has(key))return;
      const relationship=definitions.find(field=>field.data_type==='reference'
        &&field.related_object===targetObject);
      const recordId=relationship?record[relationship.api_name]:undefined;
      if(!relationship||typeof recordId!=='string'||!uuid.test(recordId)
        ||!await canRead(objectApi,relationship.api_name)||!await canRead(targetObject,fieldApi)){
        referenceCache.set(key,null);return;
      }
      let metaPromise=relatedMetaCache.get(targetObject);
      if(!metaPromise){
        metaPromise=this.nativeMeta(tenantId,targetObject,client);
        relatedMetaCache.set(targetObject,metaPromise);
      }
      const meta=await metaPromise;
      type CrossRow={record_id:string;value_text:string|null;reference_record_id:string|null;data_type:string|null;
        value_date:string|null;value_datetime:Date|string|null;rollup_source_data_type:string|null};
      // One read for every record of the list (it was one read per record per related field).
      const read=async(ids:readonly string[])=>{
        const result=await (client??this.db).query<CrossRow>(`SELECT r.id::text AS record_id,v.value_text,v.reference_record_id,f.data_type,v.value_date::text AS value_date,
          v.value_datetime,
          (SELECT source.data_type FROM md_field_definitions summary
           JOIN md_field_definitions source ON source.tenant_id=summary.tenant_id
             AND source.object_api=summary.rollup_child_object
             AND source.api_name=summary.rollup_source_field AND source.deleted_at IS NULL
           WHERE summary.tenant_id=f.tenant_id AND summary.object_api=f.object_api
             AND summary.api_name=f.api_name AND summary.data_type='rollup') AS rollup_source_data_type
        FROM md_records r
        ${readNativeValueRows(meta,'r')} AND v.field_api=$4
        LEFT JOIN md_field_definitions f ON f.tenant_id=r.tenant_id AND f.object_api=r.object_api
          AND f.api_name=v.field_api AND f.deleted_at IS NULL
        WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=ANY($3::uuid[]) AND r.is_deleted=false
          AND ${migrationMode?'true':"md_record_access($1,$5,r.id,'read')"}`,
        migrationMode?[tenantId,targetObject,ids,fieldApi]:[tenantId,targetObject,ids,fieldApi,userId]);
        const values=new Map<string,unknown>();
        for(const row of result.rows){
          const value=row.data_type==='encryptedtext'?null:
            row.data_type==='rollup'&&row.rollup_source_data_type==='date'?row.value_date:
            row.data_type==='rollup'&&row.rollup_source_data_type==='datetime'?
              row.value_datetime===null?null:new Date(row.value_datetime).toISOString():
            row.reference_record_id??row.value_text;
          values.set(row.record_id,value===null?null:
            ['number','currency','percent'].includes(String(row.data_type))?Number(value):
              row.data_type==='boolean'?value==='true':value);
        }
        return values;
      };
      let values:Map<string,unknown>;
      if(batch?.records&&batch.cross){
        let held=batch.cross.get(key);
        if(!held){
          const ids=[...new Set(batch.records.map(item=>item[relationship.api_name])
            .filter((id):id is string=>typeof id==='string'&&uuid.test(id)))];
          held=read(ids.length?ids:[recordId]);
          batch.cross.set(key,held);
        }
        values=await held;
        if(!values.has(recordId)&&!batch.records.some(item=>item[relationship.api_name]===recordId))
          values=await read([recordId]);
      }else values=await read([recordId]);
      referenceCache.set(key,values.has(recordId)?values.get(recordId):null);
    };
    const calculate=async(field:FieldDefinition):Promise<unknown>=>{
      if(calculated.has(field.api_name))return calculated.get(field.api_name);
      if(calculating.has(field.api_name))throw new Error('Cyclic formula dependency: '+field.api_name);
      calculating.add(field.api_name);
      for(const reference of flowFormulaReferences(field.formula_expression!)){
        if(reference==='$Record')continue;
        const globalField=(prefix:string)=>reference.startsWith(prefix)
          ?reference.slice(prefix.length):null;
        const userField=globalField('$User.');
        if(userField!==null){
          if(!['Id','Name','Email','TimeZone','Locale','CurrencyIsoCode'].includes(userField))
            throw new Error('Unsupported formula global reference: '+reference);
          continue;
        }
        const profileField=globalField('$Profile.');
        if(profileField!==null){
          if(!['Id','Name','DeveloperName'].includes(profileField))
            throw new Error('Unsupported formula global reference: '+reference);
          continue;
        }
        const organizationField=globalField('$Organization.');
        if(organizationField!==null){
          if(!['Id','Name'].includes(organizationField))
            throw new Error('Unsupported formula global reference: '+reference);
          continue;
        }
        const recordTypeField=globalField('$RecordType.');
        if(recordTypeField!==null){
          if(!['Id','Name','DeveloperName'].includes(recordTypeField))
            throw new Error('Unsupported formula global reference: '+reference);
          continue;
        }
        if(reference.startsWith('$Permission.'))continue;
        if(reference.startsWith('$Record__Prior'))
          throw new Error('$Record__Prior is unavailable in formula fields');
        if(reference.startsWith('$')&&!reference.startsWith('$Record.'))
          throw new Error('Unsupported formula global reference: '+reference);
        // Related-field aliases and multi-hop paths use the canonical metadata
        // graph. Legacy Object.Field remains valid when exactly one lookup
        // points to that object; ambiguous lookups must be named explicitly.
        const segments=(reference.startsWith('$Record.')?reference.slice(8):reference).split('.');
        const steps=segments[0]===objectApi||segments[0]==='Record'
          ?segments.slice(1):segments;
        const sameTarget=steps.length===2?definitions.filter(item=>
          item.data_type==='reference'&&item.related_object===steps[0]).length:0;
        if(steps.length>=2&&(steps.length>2||sameTarget!==1)){
          const resolved=await resolveRelationshipFieldPath(client??this.db,tenantId,userId,
            objectApi,record,steps,migrationMode);
          referenceCache.set(reference,resolved);
          continue;
        }
        const [referenceObject,referenceField]=reference.split('.');
        const targetObject=reference.startsWith('$Record.')?objectApi:
          referenceField?referenceObject:objectApi;
        const fieldApi=reference.startsWith('$Record.')?reference.slice(8):
          referenceField??reference;
        if(!api.test(fieldApi))throw new Error('Invalid formula field reference');
        if(targetObject==='Record'&&!referenceField)continue;
        const resolvedObject=targetObject==='Record'?objectApi:targetObject;
        if(resolvedObject===objectApi){
          if(!await canRead(objectApi,fieldApi)){calculating.delete(field.api_name);return null;}
          const dependency=formulas.get(fieldApi);
          if(dependency)await calculate(dependency);
        }
        if(resolvedObject!==objectApi){
          const relationship=definitions.find(item=>item.data_type==='reference'&&item.related_object===resolvedObject);
          if(!relationship||!await canRead(objectApi,relationship.api_name)
            ||!await canRead(resolvedObject,fieldApi)){
            calculating.delete(field.api_name);return null;
          }
          await fetchCrossReference(resolvedObject,fieldApi);
        }
      }
      validateFlowFormula(field.formula_expression!,'formula_field');
      const result=await evaluateResolvedFormulaSql(client??this.db,field.formula_expression!,name=>{
        if(name==='$Record')return formulaContext.currentRecord;
        if(name.startsWith('$Record.'))
          return referenceCache.has(name)?referenceCache.get(name):
            calculated.has(name.slice(8))?calculated.get(name.slice(8)):formulaContext.currentRecord?.[name.slice(8)]??null;
        if(name.startsWith('$User.'))return contextValue(formulaContext.actor,name.slice(6));
        if(name.startsWith('$Profile.'))return contextValue(formulaContext.profile,name.slice(9));
        if(name.startsWith('$Organization.'))
          return contextValue(formulaContext.organization,name.slice(14));
        if(name.startsWith('$RecordType.'))
          return contextValue(formulaContext.recordType,name.slice(12));
        if(name.startsWith('$Permission.'))
          return formulaContext.permissionSnapshot?.[name.slice(12)]===true;
        if(name.startsWith('$'))throw new Error('Unsupported formula global reference: '+name);
        if(referenceCache.has(name))return referenceCache.get(name);
        const parts=/^([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/.exec(name);
        if(!parts)return record[name]??null;
        if(parts[1]===objectApi||parts[1]==='Record')
          return calculated.has(parts[2])?calculated.get(parts[2]):record[parts[2]]??null;
        return referenceCache.get(parts[1]+'.'+parts[2])??null;
      },{...formulaContext,isClone:record.__isClone===true},'formula_field');
      calculating.delete(field.api_name);
      calculated.set(field.api_name,result);
      return result;
    };
    for(const field of formulas.values()){
      if(!await canRead(objectApi,field.api_name))continue;
      const value=await calculate(field);
      const returnType=field.formula_return_type?.toLowerCase();
      if(['number','currency','percent'].includes(String(returnType))){
        const number=Number(value);
        if(value!==null&&!Number.isFinite(number))throw new Error('Formula did not return a finite number: '+field.api_name);
        record[field.api_name]=value===null?null:number;
      }else if(returnType==='checkbox'){
        if(value!==null&&typeof value!=='boolean')throw new Error('Formula did not return a checkbox value: '+field.api_name);
        record[field.api_name]=value;
      }else if(returnType==='date'){
        const date=value===null?null:String(value);
        if(date!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(date))
          throw new Error('Formula did not return a date value: '+field.api_name);
        record[field.api_name]=date;
      }else if(returnType==='datetime'){
        const dateTime=value===null?null:String(value);
        const timestamp=dateTime===null?null:Date.parse(dateTime);
        if(timestamp!==null&&!Number.isFinite(timestamp))
          throw new Error('Formula did not return a date/time value: '+field.api_name);
        record[field.api_name]=timestamp===null?null:new Date(timestamp).toISOString();
      }else if(returnType==='time'){
        const time=value===null?null:String(value);
        const match=time===null?null:/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$/.exec(time);
        if(time!==null&&!match)throw new Error('Formula did not return a time value: '+field.api_name);
        record[field.api_name]=match
          ?`${match[1]}:${match[2]}:${match[3]??'00'}.${(match[4]??'').padEnd(3,'0')}`
          :null;
      }else record[field.api_name]=value===null?null:
        isFormulaImageResult(value)?value:String(value);
    }
  }
  async evaluateFormulaForMigration(client:PoolClient,tenantId:string,userId:string,
    objectApi:string,fieldApi:string,recordId:string) {
    const definitions=await this.fields(tenantId,objectApi,client);
    const formula=definitions.find(field=>field.api_name===fieldApi&&field.data_type==='formula');
    if(!formula||!formula.formula_expression)
      throw new Error('Formula field definition is unavailable for migration');
    const meta=await this.nativeMeta(tenantId,objectApi,client,definitions);
    const {rows}=await client.query<{
      field_api:string|null;data_type:string|null;value_text:string|null;value_number:string|null;
      value_boolean:boolean|null;value_date:string|null;value_datetime:Date|string|null;
      reference_record_id:string|null;geo_latitude:number|null;geo_longitude:number|null;
      address_street:string|null;address_city:string|null;address_state:string|null;
      address_postal_code:string|null;address_country:string|null;is_clone:boolean
    }>(`SELECT v.field_api,f.data_type,v.value_text,v.value_number::text AS value_number,
        v.value_boolean,v.value_date::text AS value_date,v.value_datetime,v.reference_record_id,
        v.geo_latitude,v.geo_longitude,v.address_street,v.address_city,v.address_state,
        v.address_postal_code,v.address_country,r.is_clone
      FROM md_records r
      ${readNativeValueRows(meta,'r')}
      LEFT JOIN md_field_definitions f ON f.tenant_id=r.tenant_id
        AND f.object_api=r.object_api AND f.api_name=v.field_api AND f.deleted_at IS NULL
      WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3 AND r.is_deleted=false
        AND (v.field_api IS NULL OR f.api_name IS NOT NULL)`,
    [tenantId,objectApi,recordId]);
    const byApi=new Map(rows.filter(row=>row.field_api!==null)
      .map(row=>[row.field_api as string,row]));
    const record:Record<string,unknown>={Id:recordId,__isClone:rows[0]?.is_clone===true};
    for(const field of definitions){
      if(field.data_type==='formula')continue;
      const row=byApi.get(field.api_name);
      if(!row)continue;
      if(field.data_type==='encryptedtext')record[field.api_name]=null;
      else if(field.data_type==='reference')record[field.api_name]=row.reference_record_id??row.value_text;
      else if(field.data_type==='rollup')
        record[field.api_name]=readRollupSummaryField(field.rollup_source_data_type,row.value_date,row.value_datetime,row.value_number);
      else if(['number','currency','percent'].includes(field.data_type))
        record[field.api_name]=row.value_number===null?null:Number(row.value_number);
      else if(field.data_type==='boolean')record[field.api_name]=row.value_boolean;
      else if(field.data_type==='date')record[field.api_name]=row.value_date;
      else if(field.data_type==='datetime')record[field.api_name]=row.value_datetime===null?null:
        new Date(row.value_datetime).toISOString();
      else if(field.data_type==='address')record[field.api_name]={
        street:row.address_street,city:row.address_city,state:row.address_state,
        postalCode:row.address_postal_code,country:row.address_country
      };
      else if(field.data_type==='geolocation')record[field.api_name]=
        row.geo_latitude===null||row.geo_longitude===null?null:
          {latitude:row.geo_latitude,longitude:row.geo_longitude};
      else record[field.api_name]=row.value_text;
    }
    const formulaContext=await this.formulaContext(
      tenantId,userId,objectApi,record,definitions,client);
    await this.applyFormulaFields(tenantId,userId,objectApi,record,definitions,client,true,formulaContext);
    return record[fieldApi]??null;
  }

  async recalculateRollupForMigration(client:PoolClient,tenantId:string,objectApi:string,fieldApi:string) {
    const field=await client.query<{child_object:string}>(`SELECT rollup_child_object AS child_object
      FROM md_field_definitions WHERE tenant_id=$1 AND object_api=$2 AND api_name=$3
        AND data_type='rollup' AND deleted_at IS NULL`,
    [tenantId,objectApi,fieldApi]);
    if(!field.rows[0])throw new Error('Roll-Up Summary definition is unavailable for migration');
    const records=await client.query<{id:string}>(
      'SELECT id FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND is_deleted=false ORDER BY id',
      [tenantId,objectApi]);
    await refreshRollups(client,tenantId,field.rows[0].child_object,
      new Map([[objectApi,new Set(records.rows.map(row=>row.id))]]));
  }

  /** Required lookup filters run for every shared Record write, including APIs,
   * imports, and Flows. Optional criteria remain advisory to the lookup picker. */
  private async enforceRequiredLookupFilters(
    tenantId:string,objectApi:string,prepared:Map<string,Storable>,
    client?:PoolClient,recordId?:string,definitions?:readonly FieldDefinition[]
  ):Promise<void>{
    const executor=client??this.db;
    const {rows}=await objectSetup<{
      field_api:string;related_object:string;related_field_api:string;
      operator:LookupFilterMetadata['operator'];value_text:string;
      value_field_api:string|null
    }>(executor,'lookup-filters',tenantId,objectApi);
    if(!rows.length)return;
    const targets=[...new Set(rows.map(row=>row.field_api))];
    const targetMetaCache=new Map<string,Promise<NativeFieldsMetadata>>();
    // Read all previous references and source fields together, not one SELECT per
    // dynamic filter. The metadata comes from the prepare() field query.
    const names=[...new Set([...targets,...rows.map(row=>row.value_field_api)
      .filter((name):name is string=>typeof name==='string')])];
    const sourceMeta=recordId?await this.nativeMeta(tenantId,objectApi,client,definitions):null;
    const previous=sourceMeta?await executor.query<{
      field_api:string;value_text:string|null;reference_record_id:string|null
    }>(`SELECT v.field_api,v.value_text,v.reference_record_id
      FROM md_records r ${readNativeValueRows(sourceMeta,'r')}
      WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3
        AND v.field_api=ANY($4::text[])`,
      [tenantId,objectApi,recordId,names]):{rows:[]};
    const previousMap=new Map(previous.rows.map(row=>[row.field_api,row.reference_record_id]));
    const sourceCache=new Map(previous.rows.map(row=>[
      row.field_api,row.reference_record_id??row.value_text??null]));
    const sourceValue=async(name:string):Promise<string|null>=>{
      const preparedValue=prepared.get(name);
      if(preparedValue)return preparedValue.reference_record_id??preparedValue.value_text??null;
      return sourceCache.get(name)??null;
    };
    const ruleLogic=await objectSetup<{field_api:string;logic:'All'|'Any'}>(
      executor,'lookup-filter-logic',tenantId,objectApi);
    const logic=new Map(ruleLogic.rows.map(row=>[row.field_api,row.logic]));
    for(const fieldApi of targets){
      const lookup=prepared.has(fieldApi)
        ?prepared.get(fieldApi)?.reference_record_id??null
        :previousMap.get(fieldApi)??null;
      if(!lookup)continue;
      const matches:boolean[]=[];
      for(const filter of rows.filter(row=>row.field_api===fieldApi)){
        // Query values through the same tenant boundary without dynamic SQL.
        let targetMetaPromise=targetMetaCache.get(filter.related_object);
        if(!targetMetaPromise){
          targetMetaPromise=this.nativeMeta(tenantId,filter.related_object,client);
          targetMetaCache.set(filter.related_object,targetMetaPromise);
        }
        const targetMeta=await targetMetaPromise;
        const target=await executor.query<{
          value_text:string|null;reference_record_id:string|null;id:string
        }>(`SELECT r.id,v.value_text,v.reference_record_id FROM md_records r
          ${readNativeValueRows(targetMeta,'r')} AND v.field_api=$4
          WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3 AND r.is_deleted=false`,
          [tenantId,filter.related_object,lookup,filter.related_field_api]);
        if(!target.rows[0])throw Error('Invalid required lookup filter: '+fieldApi);
        const actual=filter.related_field_api==='Id'
          ?target.rows[0].id
          :target.rows[0].reference_record_id??target.rows[0].value_text;
        const expected=filter.value_field_api
          ?await sourceValue(filter.value_field_api):filter.value_text;
        matches.push(compareLookupFilter(actual,expected,filter.operator));
      }
      if(!(logic.get(fieldApi)==='Any'?matches.some(Boolean):matches.every(Boolean)))
        throw Error('Invalid required lookup filter: '+fieldApi);
    }
  }

  /** May this sign-in change a Staff Member's PIN, or their user, role and Permission Set? An Admin
   * of the till, or whoever may Manage Users (md_staff_change, asked by the Go server too). */
  private async requireStaffChange(tenantId:string,userId:string,kind:'pin'|'rights',target:string|null,newUser:string|null,client?:PoolClient){
    const context=auditContext();
    const answer=(await (client??this.db).query<{answer:string}>('SELECT md_staff_change($1,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7) AS answer',
      [tenantId,userId,context?.staffMember??null,target,kind,newUser,context?.appSession===true])).rows[0]?.answer;
    if(answer==='signin')throw new Error('Only an Admin can do this: an Admin signs in with their PIN first (Permission denied)');
    if(answer==='no')throw new Error(kind==='pin'?'Only an Admin can set or change a PIN (Permission denied)'
      :'You cannot change your own permission set (Permission denied)');
    if(answer!=='yes')await this.rbac.require(tenantId,userId,'SystemPermission:ManageUsers','read');
  }
  /** Who a Staff Member works for and what they may do is a permission change: nobody widens their
   * own rights, or signs in as somebody they made. The same value again is no change. */
  private async guardStaffRights(tenantId:string,userId:string,values:Record<string,unknown>,recordId?:string,client?:PoolClient){
    const id=(value:unknown)=>value===null||value===undefined||value===''?'':
      String(typeof value==='object'?(value as {id?:unknown;Id?:unknown}).id??(value as {Id?:unknown}).Id??'':value).trim();
    const given=['User','Role','PermissionSet'].filter(key=>Object.hasOwn(values,key));
    if(!given.length)return;
    const now=recordId?(await (client??this.db).query<Record<string,string|null>>(`SELECT md_record_field($1,$2::uuid,'User') AS "User",
      md_record_field($1,$2::uuid,'Role') AS "Role",md_record_field($1,$2::uuid,'PermissionSet') AS "PermissionSet"`,[tenantId,recordId])).rows[0]:undefined;
    const changed=given.filter(key=>id(values[key])!==(now?.[key]??''));
    if(changed.length)await this.requireStaffChange(tenantId,userId,'rights',recordId??null,
      changed.includes('User')?id(values.User):null,client);
  }
  /** One at a time in a company: of two people making the shop's first PIN at once, one is first. */
  private async guardStaffPin(tenantId:string,userId:string,id:string,client:PoolClient){
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tenantId+':staff-pins']);
    await this.requireStaffChange(tenantId,userId,'pin',id,null,client);
  }
  /** PINSTATUS(id, "CanSetPin"): would this sign-in be let set that person's PIN? */
  async maySetStaffPin(tenantId:string,userId:string,id:string):Promise<boolean>{
    try{await this.requireStaffChange(tenantId,userId,'pin',id,null);return true;}
    catch(error){if(/Permission denied/.test((error as Error).message))return false;throw error;}
  }
  /** A new person at work needs a PIN by the end of the action that adds them (the PIN may be its
   * next step). An import and the first Owner may come without one. */
  private needStaffPin(tenantId:string,id:string){
    if(auditContext()?.staffImport)return;
    this.db.beforeCommit('staff-pin:'+id,async client=>{
      if((await client.query(`SELECT 1 FROM md_records r WHERE r.tenant_id=$1 AND r.id=$2 AND NOT r.is_deleted
        AND COALESCE(md_record_field($1,r.id,'Active'),'true')<>'false'
        AND NOT EXISTS(SELECT 1 FROM md_staff_pins p WHERE p.tenant_id=$1 AND p.staff_member_id=r.id)`,[tenantId,id])).rowCount)
        throw new Error('New staff need a PIN: enter one (4 to 8 digits), or save them as not active');
    });
  }
  private async prepare(tenantId:string,userId:string,objectApi:string,values:Record<string,unknown>,creating:boolean,client?:PoolClient,recordId?:string,deferRequired=false,prior?:Record<string,unknown>,
    /** The record's current record type, when the caller has just read it under its lock. */
    knownRecordTypeId?:string|null) {
    if(Object.getPrototypeOf(values)!==Object.prototype && Object.getPrototypeOf(values)!==null) throw new Error('Invalid record');
    const definitions=await this.fields(tenantId,objectApi,client);
    const fields=new Map(definitions.map(f=>[f.api_name,f]));
    const inputValues={...values};
    // Which rights a Staff Member gets is a permission change, not an ordinary field.
    if(objectApi==='StaffMember')await this.guardStaffRights(tenantId,userId,inputValues,creating?undefined:recordId,client);
    if(creating)for(const field of definitions){
      if(inputValues[field.api_name]===undefined&&field.default_value!==null)
        inputValues[field.api_name]=['number','currency','percent'].includes(field.data_type)
          ?Number(field.default_value):field.data_type==='boolean'?field.default_value==='true':field.default_value;
    }
    if(creating&&!deferRequired) for(const field of definitions)
      if(field.required&&!['formula','autonumber'].includes(field.data_type)
        &&field.api_name!=='OwnerId'&&(inputValues[field.api_name]===undefined||inputValues[field.api_name]===null))
        throw new Error((field.label||field.api_name)+' is required (Required field missing: '+field.api_name+')');
    const prepared=new Map<string,Storable>();
    // All lookup targets of this save checked in ONE read (each is then asserted in order).
    await this.prefetchLookupTargets(client??this.db,tenantId,userId,
      Object.entries(inputValues).flatMap(([key,value])=>{
        const field=fields.get(key);
        return field?.data_type==='reference'&&field.related_object&&field.related_object!=='User'
          &&typeof value==='string'&&uuid.test(value)?[{objectApi:field.related_object,id:value}]:[];
      }));
    // Field write permissions for every written field in ONE decision query.
    const writable=Object.keys(inputValues).filter(key=>key!=='OwnerId'&&key!=='RecordTypeId'&&fields.has(key));
    const writeAllowed=new Map(writable.map((key,index)=>[key,index]));
    const writeDecisions=await this.rbac.allowedMany(tenantId,userId,
      writable.map(key=>({resource:objectApi+'.'+key,action:creating?'create':'edit'})));
    for(let [key,value] of Object.entries(inputValues)) {
      if(key==='OwnerId'){
        if(typeof value!=='string'||!uuid.test(value))throw Error('Invalid record owner');
        await this.rbac.require(tenantId,userId,objectApi+'.OwnerId',creating?'create':'edit');
        const target=await (client??this.db).query<{id:string;queue:boolean}>(
          "SELECT id,false AS queue FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true UNION ALL SELECT queue_id,true AS queue FROM md_queue_objects WHERE tenant_id=$1 AND queue_id=$2 AND object_api=$3",
          [tenantId,value,objectApi]);
        if(!target.rows[0])throw Error('Record owner not found');
        prepared.set('__OwnerId__',{value_text:value,reference_record_id:null,is_unique:false,case_sensitive:false});
        prepared.set('__OwnerQueue__',{value_text:String(target.rows[0].queue),reference_record_id:null,is_unique:false,case_sensitive:false});
        continue;
      }
      if(key==='RecordTypeId'){
        if(typeof value!=='string'||value.length>128)throw new Error('Invalid record type');
        const {rows}=await objectSetup<{record_type_id:string}>(client??this.db,'active-record-types',tenantId,objectApi);
        if(!rows.some(row=>row.record_type_id===value))throw new Error('Invalid record type');
        await this.rbac.require(tenantId,userId,'RecordType:'+objectApi+'.'+value,'read');
        prepared.set('__RecordTypeId__',{value_text:value,reference_record_id:null,is_unique:false,case_sensitive:false});
        continue;
      }
      const field=fields.get(key);
      if(!field) throw new Error('Unknown field: '+key);
      if(field.data_type==='formula'||field.data_type==='autonumber'||field.data_type==='rollup')
        throw new Error('Field is read-only: '+key);
      // Name the field: "Permission denied" alone leaves the user guessing what to fix.
      if(!writeDecisions[writeAllowed.get(key)!])
        throw Error("You don't have permission to "+(creating?'set ':'edit ')+(field.label||key)+' (Permission denied)');
      const metadata={is_unique:requiresUniqueValue(field),case_sensitive:field.case_sensitive};
      // An emptied box (number, date, time, Yes/No, lookup) clears the field instead of failing.
      if(value===''&&['currency','percent','number','boolean','date','datetime','time','reference'].includes(field.data_type))
        value=null;
      if(value===null) {
        if(field.required&&!deferRequired)throw new Error((field.label||key)+' is required (Required field cannot be null: '+key+')');
        prepared.set(key,{value_text:null,reference_record_id:null,
          ...(field.data_type==='multipicklist'?{multi_values:[]}:{}),...metadata});
        continue;
      }
      let text:string,reference:string|null=null;
      switch(field.data_type) {
        case 'text':
        case 'email':
        case 'phone':
        case 'url':
        case 'image':
        case 'file':
        case 'textarea':
        case 'longtext':
        case 'richtext':
        case 'encryptedtext':
        case 'picklist':
        case 'multipicklist':
          validateTextField(value,key,field.max_length);
          if(field.data_type==='phone')validatePhoneField(value,key);
          if(field.data_type==='email')validateEmailField(value,key);
          if(field.data_type==='url')validateUrlField(value,key);
          if(field.data_type==='image')
            await validateImageAssetField(client??this.db,this.rbac,tenantId,userId,value,key);
          if(field.data_type==='file')
            await validateFileAssetField(client??this.db,this.rbac,tenantId,userId,value,key);
          if(field.data_type==='picklist'&&field.picklist_restricted!==false)
            await validatePicklistField(value,key,()=>this.picklistValues(tenantId,objectApi,key,client));
          if(field.data_type==='multipicklist'&&field.picklist_restricted!==false)
            await validateMultiSelectPicklistField(value,key,()=>this.picklistValues(tenantId,objectApi,key,client));
          text=field.data_type==='richtext'?sanitizeRichText(value):value;
          if(field.data_type==='richtext'&&field.max_length!==null&&field.max_length!==undefined
            &&text.length>field.max_length)
            throw new Error('Invalid text length: '+key);
          if(field.data_type==='encryptedtext'){
            if(!this.encryptedValueVault)throw new Error('Encrypted field vault is unavailable');
            text=encryptFieldValue(this.encryptedValueVault,tenantId,objectApi,key,value);
          }
          break;
        case 'time':
          text=normalizeTimeField(value,key);break;
        case 'currency':
        case 'percent':
        case 'number':
          text=normalizeNumberField(value,key,field.precision,field.scale);break;
        case 'boolean':
          text=normalizeCheckboxField(value,key);break;
        case 'date':
          text=normalizeDateField(value,key);break;
        case 'datetime':
          text=normalizeDateTimeField(value,key);break;
        case 'reference':
          validateLookupField(value,key,field.related_object);
          if(recordId&&field.relationship_type==='Master-Detail'&&!field.allow_reparenting){
            // The caller's access-checked record read already contains this lookup.
            // Fall back to one native lookup only when field-level read permission
            // omitted it from that record.
            const loaded=prior&&Object.hasOwn(prior,key)?prior[key]:undefined;
            let previousId=typeof loaded==='string'?loaded:loaded===null?null:undefined;
            if(previousId===undefined){
              const meta=await this.nativeMeta(tenantId,objectApi,client,definitions);
              const previous=await (client??this.db).query<{reference_record_id:string|null}>(
                `SELECT ${nativeValueSql(meta,key,'nr')} AS reference_record_id
                  FROM ${nativeTableSql(meta)} nr WHERE nr.tenant_id=$1 AND nr.id=$2`,
                [tenantId,recordId]);
              previousId=previous.rows[0]?.reference_record_id??null;
            }
            enforceMasterDetailReparenting(previousId,value,key,field.allow_reparenting);
          }
          await this.assertLookupTarget(client??this.db,tenantId,userId,field.related_object,value,key);
          // User references are kept as validated IDs in their text representation;
          // other reference fields use native UUID values.
          if(field.related_object==='User'){text=value;reference=null;break;}
          text='';reference=value;break;
        case 'geolocation': {
          if(!value||typeof value!=='object'||Array.isArray(value))
            throw new Error('Invalid geolocation field: '+key);
          const coordinates=value as Record<string,unknown>;
          const latitude=coordinates.latitude,longitude=coordinates.longitude;
          const validLatitude=latitude===null||(typeof latitude==='number'&&Number.isFinite(latitude)&&latitude>=-90&&latitude<=90);
          const validLongitude=longitude===null||(typeof longitude==='number'&&Number.isFinite(longitude)&&longitude>=-180&&longitude<=180);
          if(!validLatitude||!validLongitude||(field.required&&(latitude===null||longitude===null)))
            throw new Error('Invalid geolocation field: '+key);
          text='';
          prepared.set(key,{value_text:null,reference_record_id:null,
            geo_latitude:latitude as number|null,geo_longitude:longitude as number|null,...metadata});
          continue;
        }
        case 'address': {
          if(!value||typeof value!=='object'||Array.isArray(value)
            ||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))
            throw new Error('Invalid address field: '+key);
          const address=value as Record<string,unknown>;
          const limits:Record<string,number>={street:255,city:40,state:80,postalCode:20,country:80};
          const normalized:Record<string,string|null>={};
          for(const [component,limit] of Object.entries(limits)){
            const componentValue=address[component];
            if(componentValue!==undefined&&componentValue!==null
              &&(typeof componentValue!=='string'||componentValue.length>limit))
              throw new Error('Invalid address component: '+component);
            normalized[component]=typeof componentValue==='string'&&componentValue.trim()
              ?componentValue.trim():null;
          }
          if(Object.keys(address).some(component=>!Object.hasOwn(limits,component)))
            throw new Error('Invalid address component');
          if(field.required&&!Object.values(normalized).some(Boolean))
            throw new Error('Required address field is empty: '+key);
          prepared.set(key,{value_text:null,reference_record_id:null,
            address_street:normalized.street,address_city:normalized.city,address_state:normalized.state,
            address_postal_code:normalized.postalCode,address_country:normalized.country,...metadata});
          continue;
        }
        default:throw new Error('Invalid metadata data type: '+field.data_type);
      }
      prepared.set(key,{value_text:reference?null:text,reference_record_id:reference,
        ...(field.data_type==='number'||field.data_type==='currency'||field.data_type==='percent'
          ?{value_number:text}:{}),
        ...(field.data_type==='date'?{value_date:text}:{}),
        ...(field.data_type==='datetime'?{value_datetime:new Date(text)}:{}),
        ...(field.data_type==='boolean'?{value_boolean:value as boolean}:{}),
        ...(field.data_type==='multipicklist'?{multi_values:(value as string).split(';')}:{}),...metadata});
    }
    // Load persisted fields for dependency and record-type checks at most once.
    // Reuse the access-checked prior record when supplied by the update caller;
    // a single native query fills any fields not available in that snapshot.
    const storedValidationFields=new Map<string,string|null>();
    if(recordId){
      const needed=new Set<string>();
      for(const field of definitions){
        const controllerApi=field.controller_field_api_name;
        if(!controllerApi||(!Object.hasOwn(values,field.api_name)
          &&!Object.hasOwn(values,controllerApi)))continue;
        if(inputValues[field.api_name]===undefined)needed.add(field.api_name);
        if(inputValues[controllerApi]===undefined)needed.add(controllerApi);
      }
      if(prepared.has('__RecordTypeId__'))
        for(const field of definitions)
          if((field.data_type==='picklist'||field.data_type==='multipicklist')
            &&!prepared.has(field.api_name))needed.add(field.api_name);
      for(const name of needed){
        if(!prior||!Object.hasOwn(prior,name))continue;
        const value=prior[name];
        if(value===null||typeof value==='string'||typeof value==='number'||typeof value==='boolean'){
          storedValidationFields.set(name,value===null?null:String(value));
          needed.delete(name);
        }
      }
      if(needed.size){
        const meta=await this.nativeMeta(tenantId,objectApi,client,definitions);
        const {rows:stored}=await (client??this.db).query<{field_api:string;value_text:string|null}>(`
          SELECT v.field_api,v.value_text FROM md_records r
          ${readNativeValueRows(meta,'r')}
          WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3
            AND v.field_api=ANY($4::text[])`,
          [tenantId,objectApi,recordId,[...needed]]);
        for(const row of stored)storedValidationFields.set(row.field_api,row.value_text);
      }
    }
    for(const field of definitions){
      const controllerApi=field.controller_field_api_name;
      if(!controllerApi||(!Object.hasOwn(values,field.api_name)&&!Object.hasOwn(values,controllerApi)))continue;
      let dependentValue=inputValues[field.api_name];
      if(dependentValue===undefined&&recordId)
        dependentValue=storedValidationFields.get(field.api_name);
      if(dependentValue===undefined||dependentValue===null)continue;
      let controllerValue=inputValues[controllerApi];
      if(controllerValue===undefined&&recordId)
        controllerValue=storedValidationFields.get(controllerApi);
      if(typeof controllerValue==='boolean')controllerValue=String(controllerValue);
      if(typeof controllerValue!=='string'||typeof dependentValue!=='string')
        throw new Error('Invalid dependent picklist value: '+field.api_name);
      const allowed=await (client??this.db).query<{picklist_value:string}>(
        `SELECT picklist_value FROM md_field_dependency_values
         WHERE tenant_id=$1 AND object_api=$2 AND field_api=$3 AND controller_value=$4
           AND picklist_value=ANY($5::text[])`,
        [tenantId,objectApi,field.api_name,controllerValue,[dependentValue]]);
      if(!allowed.rowCount)throw new Error('Invalid dependent picklist value: '+field.api_name);
    }
    if(creating&&!prepared.has('__RecordTypeId__')){
      const defaults=await objectSetup<{record_type_id:string}>(client??this.db,'default-record-type',tenantId,objectApi);
      if(defaults.rows[0]){
        const selected=defaults.rows[0].record_type_id;
        await this.rbac.require(tenantId,userId,'RecordType:'+objectApi+'.'+selected,'read');
        prepared.set('__RecordTypeId__',{value_text:selected,reference_record_id:null,is_unique:false,case_sensitive:false});
      }
    }
    // Record-type picklist restrictions are authoritative for API, Flow and import writes.
    // Validate in the same persistence transaction, including old values on a type change.
    const activeType=prepared.get('__RecordTypeId__')?.value_text
      ??(recordId?knownRecordTypeId!==undefined?knownRecordTypeId:await this.storedRecordTypeId(tenantId,userId,objectApi,recordId,client):null);
    if(activeType){
      const switched=Boolean(recordId&&prepared.has('__RecordTypeId__'));
      const existing=switched?storedValidationFields:new Map<string,string|null>();
      for(const field of definitions){
        if(field.data_type!=='picklist'&&field.data_type!=='multipicklist')continue;
        const proposed=prepared.get(field.api_name)?.value_text;
        const selected=prepared.has(field.api_name)?proposed:existing.get(field.api_name);
        if(selected===undefined||selected===null||selected==='')continue;
        const options=field.data_type==='multipicklist'?selected.split(';'): [selected];
        for(const option of options){
          const result=await (client??this.db).query<{allowed:boolean}>(`
            SELECT NOT EXISTS(SELECT 1 FROM md_object_record_type_values
              WHERE tenant_id=$1 AND object_api=$2 AND record_type_id=$3 AND field_api=$4)
              OR EXISTS(SELECT 1 FROM md_object_record_type_values
                WHERE tenant_id=$1 AND object_api=$2 AND record_type_id=$3
                  AND field_api=$4 AND field_value=$5) AS allowed`,
            [tenantId,objectApi,activeType,field.api_name,option]);
          if(result.rows[0]?.allowed===false)
            throw new Error('Invalid record-type picklist value: '+field.api_name);
        }
      }
    }
    if(definitions.some(field=>field.data_type==='reference'))
      await this.enforceRequiredLookupFilters(tenantId,objectApi,prepared,client,recordId,definitions);
    return prepared;
  }
  async create(tenantId:string,userId:string,objectApi:string,values:Record<string,unknown>) {
    return this.createRecord(tenantId,userId,objectApi,values,false);
  }
  private async createRecord(tenantId:string,userId:string,objectApi:string,
    given:Record<string,unknown>,isClone:boolean,existingClient?:PoolClient):Promise<string> {
    // Every way to create one (a page, an import, a Flow): the PIN is kept as a hash only.
    const {rest:values,pin}=takeStaffPin(objectApi,given);
    if(pin!==undefined){
      const create=async(client:PoolClient)=>{
        const id=await this.createRecord(tenantId,userId,objectApi,values,isClone,client);
        await this.guardStaffPin(tenantId,userId,id,client);
        await new StaffPinService(this.db).set(tenantId,id,pin,client);
        return id;
      };
      return existingClient?create(existingClient):this.db.transaction(create);
    }
    if(objectApi==='StaffMember'&&!this.db.inTransaction())
      return this.db.transaction(client=>this.createRecord(tenantId,userId,objectApi,values,isClone,existingClient??client));
    if(setupObject(objectApi)){
      if(isClone)throw Error('Setup records cannot be cloned');
      return changeSetupRecord(this.db,this.rbac,tenantId,userId,objectApi,values);
    }
    if(!recordReadScope())return this.soloScope(()=>
      this.createRecord(tenantId,userId,objectApi,values,isClone,existingClient),false);
    forgetScopedRecords();
    // Before the lock: this Object's save setup in one read (read again under the lock).
    await ensureObjectSaveSetup(existingClient??this.db,tenantId,objectApi);
    await this.requireObjectAccess(tenantId,userId,objectApi,'create',
      await this.createFieldNames(tenantId,objectApi,values,existingClient),existingClient,
      await this.defaultRecordTypeCheck(tenantId,objectApi,values,existingClient));
    // External-ID upserts reuse the same before/after Flow contract inside their lock.
    const initialPrepared=await this.prepare(
      tenantId,userId,objectApi,values,true,existingClient,undefined,true);
    const save=async(client:PoolClient)=>{
      await this.lockObjectForWrite(client,tenantId,objectApi);
      // Company holds the tenant's own details: exactly one record (under the write lock).
      if(objectApi==='Company'&&(await client.query(
        `SELECT 1 FROM md_records WHERE tenant_id=$1 AND object_api='Company' AND is_deleted=false LIMIT 1`,[tenantId])).rowCount)
        throw new Error('There is only one Company record: edit it instead');
      const defaults=await this.fields(tenantId,objectApi,client);
      // A newly defined Object may not have been activated yet. Activate before
      // inserting md_records so its trigger creates the native row for this save.
      if(!defaults.some(field=>field.native_table)){
        await activateNativeObject(this.db,tenantId,objectApi);
        recordReadScope()?.fields.clear();
      }
      const literals=Object.fromEntries(defaults.filter(field=>field.default_value!==null)
        .map(field=>[field.api_name,['number','currency','percent'].includes(field.data_type)
          ?Number(field.default_value):field.data_type==='boolean'
            ?field.default_value==='true':field.default_value]));
      const lifecycle={stage:isClone?'clone' as const:'create' as const,isClone,
        recordTypeId:initialPrepared.get('__RecordTypeId__')?.value_text??null,now:new Date()};
      let rowValues=await this.declarativeRules.defaults(client,tenantId,userId,objectApi,
        {...values,...(lifecycle.recordTypeId?{RecordTypeId:lifecycle.recordTypeId}:{})},
        literals,lifecycle);
      if(this.recordTrigger){
        const proposed=await this.recordTrigger(client,tenantId,userId,objectApi,'created',
          rowValues,null,'before-save',isClone);
        if(proposed)rowValues={...rowValues,...proposed};
      }
      const finalValues=await this.prepare(tenantId,userId,objectApi,rowValues,true,client);
      const matches=await validateAndMatchRecord(this.declarativeRules,this.recordMatching,
        client,tenantId,userId,objectApi,rowValues,null,undefined,{
          ...lifecycle,recordTypeId:finalValues.get('__RecordTypeId__')?.value_text??null
        });
      const id=await this.insertPrepared(client,tenantId,userId,objectApi,finalValues,isClone);
      if(objectApi==='StaffMember')this.needStaffPin(tenantId,id);
      await recordSavedHooks.get(objectApi)?.(client,tenantId,id,Object.fromEntries([...finalValues].map(([field,value])=>[field,value.value_text])));
      // Records read before this write (e.g. the prior values) are now out of date.
      forgetScopedRecords();
      await this.recordMatching.save(client,tenantId,objectApi,id,matches);
      // The saved record is read for after-save Flows only when one could run.
      if(this.recordTrigger&&await this.triggerMayRun(client,tenantId,objectApi,'created','after-save')){
        const record=await this.get(tenantId,userId,objectApi,id,client);
        await this.recordTrigger(client,tenantId,userId,objectApi,'created',record,null,'after-save',isClone);
      }
      return id;
    };
    return existingClient?save(existingClient):this.db.transaction(save);
  }
  async createWithTriggersInTransaction(client:PoolClient,tenantId:string,userId:string,
    objectApi:string,values:Record<string,unknown>) {
    return this.createRecord(tenantId,userId,objectApi,values,false,client);
  }
  async clone(tenantId:string,userId:string,objectApi:string,sourceId:string) {
    if(objectApi==='User')throw new Error('User records cannot be cloned');
    await this.rbac.require(tenantId,userId,objectApi,'create');
    const source=await this.get(tenantId,userId,objectApi,sourceId);
    const definitions=await this.fields(tenantId,objectApi);
    const values:Record<string,unknown>={};
    for(const field of definitions){
      if(!Object.hasOwn(source,field.api_name)
        ||['formula','rollup','autonumber','encryptedtext','richtext'].includes(field.data_type)
        ||!await this.rbac.allowed(tenantId,userId,objectApi+'.'+field.api_name,'create'))continue;
      values[field.api_name]=source[field.api_name];
    }
    if(objectApi==='StaffMember'&&Object.hasOwn(values,'PinSet'))values.PinSet=false; // the copy has no PIN yet
    if(typeof source.RecordTypeId==='string')values.RecordTypeId=source.RecordTypeId;
    return this.createRecord(tenantId,userId,objectApi,values,true);
  }
  /** Reuse the same before-save/after-save trigger contract for Flows, imports and API writes. */
  async createInTransaction(client:PoolClient,tenantId:string,userId:string,objectApi:string,values:Record<string,unknown>) {
    return this.createWithTriggersInTransaction(client,tenantId,userId,objectApi,values);
  }
  /** Shared, atomic CSV/Data Loader import: new records or explicitly selected existing IDs. */
  async importRecords(tenantId:string,userId:string,objectApi:string,records:unknown) {
    forgetScopedRecords();
    if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi) || objectApi==='User')
      throw new Error('Invalid import object');
    if(!Array.isArray(records)||records.length===0||records.length>200)
      throw new Error('Invalid import batch size (1-200 records)');
    const seenIds=new Set<string>();
    const updates=records.map((item:unknown)=>{
      if(!item||typeof item!=='object'||Array.isArray(item)
        ||(Object.getPrototypeOf(item)!==Object.prototype&&Object.getPrototypeOf(item)!==null))
        throw new Error('Invalid import record');
      const data=item as Record<string,unknown>;
      const id=data.Id;
      if(id!==undefined&&(!('Id' in data)||typeof id!=='string'||!uuid.test(id)))
        throw new Error('Invalid import record ID');
      if(typeof id==='string'){
        if(seenIds.has(id.toLowerCase()))throw new Error('Duplicate import record ID');
        seenIds.add(id.toLowerCase());
      }
      const values=Object.fromEntries(Object.entries(data).filter(([key])=>key!=='Id'));
      if(!Object.keys(values).length)throw new Error('Invalid import record without fields');
      return {id,values};
    });
    const mode=updates.every(item=>typeof item.id==='string')?'update'
      :updates.every(item=>item.id===undefined)?'create':null;
    if(!mode)throw new Error('Invalid import batch: cannot mix creates and updates');
    const resultIds:string[]=[];
    await asStaffImport(()=>this.db.transaction(async client=>{
      for(const item of updates){
        if(mode==='update'){
          await this.updateInTransaction(client,tenantId,userId,objectApi,item.id as string,item.values);
          resultIds.push(item.id as string);
        }else resultIds.push(await this.createInTransaction(client,tenantId,userId,objectApi,item.values));
      }
    }));
    return {count:updates.length,mode,ids:resultIds};
  }
  /**
   * Bulk saves: many records of one Object in one transaction, with every check of a
   * single save. When nothing can see the records part-way through the batch (no Flow,
   * validation, matching or required-lookup-filter rule for the Object, and the batch
   * needs no per-record step that reads other records) the checks run per record and the
   * writes are set-based: one statement per table. Otherwise, or if anything in the
   * batch fails, the records are saved one at a time exactly as single saves (the failed
   * fast attempt is undone first), so results and errors are the same as before.
   */
  async createMany(tenantId:string,userId:string,objectApi:string,
    list:ReadonlyArray<Record<string,unknown>>,client?:PoolClient):Promise<string[]>{
    if(!recordReadScope())return this.soloScope(()=>this.createMany(tenantId,userId,objectApi,list,client),false);
    const oneByOne=async(tx:PoolClient)=>{
      const ids:string[]=[];
      for(const values of list)ids.push(await this.createRecord(tenantId,userId,objectApi,values,false,tx));
      return ids;
    };
    const run=async(tx:PoolClient)=>{
      if(list.length<2||!await this.bulkAllowed(tx,tenantId,userId,objectApi,'created',list))return oneByOne(tx);
      return this.orOneByOne(tx,()=>this.createManyNow(tx,tenantId,userId,objectApi,list),()=>oneByOne(tx));
    };
    return client?run(client):this.db.transaction(run);
  }
  /** Bulk update (each item as updateWithTriggersInTransaction, in order). */
  async updateMany(tenantId:string,userId:string,objectApi:string,
    items:ReadonlyArray<{id:string;values:Record<string,unknown>}>,client?:PoolClient):Promise<void>{
    if(!recordReadScope())return this.soloScope(()=>this.updateMany(tenantId,userId,objectApi,items,client),false);
    const oneByOne=async(tx:PoolClient)=>{
      for(const item of items)await this.update(tenantId,userId,objectApi,item.id,item.values,undefined,tx,true);
    };
    const run=async(tx:PoolClient)=>{
      const ids=new Set(items.map(item=>String(item.id).toLowerCase()));
      if(items.length<2||ids.size!==items.length||!items.every(item=>uuid.test(item.id))
        ||!await this.bulkAllowed(tx,tenantId,userId,objectApi,'updated',items.map(item=>item.values)))
        return oneByOne(tx);
      return this.orOneByOne(tx,()=>this.updateManyNow(tx,tenantId,userId,objectApi,items),()=>oneByOne(tx));
    };
    return client?run(client):this.db.transaction(run);
  }
  /** Delete many records in one transaction: one at a time (cascades differ per record),
   * sharing the Object lock, setup and permission answers. */
  /**
   * Delete many records of one Object.
   * - Nothing depends on them (no lookup or child field points at this Object, no delete Flow):
   *   ONE statement deletes all (same record access, recycle bin group and audit per record,
   *   roll-ups refreshed once). All or none: a record that is gone or not allowed stops them all.
   * - Otherwise one by one (cascades, cleared lookups and Flows run exactly as for one record).
   */
  async removeMany(tenantId:string,userId:string,objectApi:string,ids:readonly string[],client?:PoolClient):Promise<void>{
    if(!recordReadScope())return this.soloScope(()=>this.removeMany(tenantId,userId,objectApi,ids,client),false);
    const unique=[...new Set(ids)];
    const oneByOne=async(tx:PoolClient)=>{for(const id of unique)await this.remove(tenantId,userId,objectApi,id,tx);};
    const run=async(tx:PoolClient)=>{
      if(unique.length<2||setupObject(objectApi)||!await this.bulkDeletable(tx,tenantId,objectApi)){await oneByOne(tx);return;}
      forgetScopedRecords();
      if(objectApi==='CashLedger')throw Error('CashLedger entries cannot be deleted; post a reversal');
      if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi)||unique.some(id=>!uuid.test(id)))throw new Error('Invalid record reference');
      await this.requireObjectAccess(tenantId,userId,objectApi,'delete',[],tx);
      const locked=await objectSetup<{label:string}>(tx,'prevent-delete',tenantId,objectApi);
      if(locked.rows[0])throw Error(locked.rows[0].label+' records can\'t be deleted. Change the Status to Cancelled instead.');
      await this.lockObjectForWrite(tx,tenantId,objectApi);
      const parents=await rollupParentsMany(tx,tenantId,objectApi,unique);
      const {rows}=await tx.query<{id:string;deletion_group_id:string}>(`
        UPDATE md_records SET is_deleted=true,deleted_at=now(),deleted_by=$4,
          deletion_group_id=gen_random_uuid(),deletion_root_id=id,updated_at=now()
        WHERE tenant_id=$1 AND object_api=$2 AND id=ANY($3::uuid[]) AND is_deleted=false
          AND md_record_access($1,$4,id,'delete')
        RETURNING id,deletion_group_id`,[tenantId,objectApi,unique,userId]);
      if(rows.length!==unique.length)throw new Error('Record not found');
      await tx.query(`INSERT INTO md_record_lifecycle_audit
        (tenant_id,record_id,object_api,deletion_group_id,actor_id,operation)
        SELECT $1,deleted.id,$2,deleted.group_id,$3,'delete'
        FROM unnest($4::uuid[],$5::uuid[]) AS deleted(id,group_id)`,
        [tenantId,objectApi,userId,rows.map(row=>row.id),rows.map(row=>row.deletion_group_id)]);
      await this.refreshRollups(tx,tenantId,objectApi,parents);
      forgetScopedRecords();
    };
    return client?run(client):this.db.transaction(run);
  }
  /** One statement is safe: no reference field points at this Object and no delete Flow runs. */
  private async bulkDeletable(client:PoolClient,tenantId:string,objectApi:string){
    if(await this.triggerMayRun(client,tenantId,objectApi,'deleted','after-save'))return false;
    const {rowCount}=await client.query(`SELECT 1 FROM md_field_definitions
      WHERE tenant_id=$1 AND data_type='reference' AND related_object=$2 AND deleted_at IS NULL LIMIT 1`,
      [tenantId,objectApi]);
    return !rowCount;
  }
  private bulkSavepoints=0;
  /** Try the set-based save; if it fails, undo it completely and save one at a time instead. */
  private async orOneByOne<T>(client:PoolClient,fast:()=>Promise<T>,slow:()=>Promise<T>):Promise<T>{
    const name='md_bulk_'+(++this.bulkSavepoints);
    await client.query('SAVEPOINT '+name);
    let value:T;
    try{value=await fast();}
    catch{
      await client.query('ROLLBACK TO SAVEPOINT '+name);
      await client.query('RELEASE SAVEPOINT '+name);
      // What was remembered may come from the undone attempt.
      resetRecordReadScope();
      return slow();
    }
    await client.query('RELEASE SAVEPOINT '+name);
    return value;
  }
  /** Can this batch be saved set-based without anything seeing it part-way? */
  private async bulkAllowed(client:PoolClient,tenantId:string,userId:string,objectApi:string,
    operation:'created'|'updated',lists:ReadonlyArray<Record<string,unknown>>){
    // A Staff Member's PIN is taken off the record by the single save.
    if(objectApi==='CashLedger'||objectApi==='User'||objectApi==='StaffMember'||setupObject(objectApi)||recordSavedHooks.has(objectApi))return false;
    if(lists.some(values=>Object.getPrototypeOf(values)!==Object.prototype&&Object.getPrototypeOf(values)!==null))return false;
    if(lists.some(values=>Object.hasOwn(values,'OwnerId')||Object.hasOwn(values,'RecordTypeId')))return false;
    if(await this.triggerMayRun(client,tenantId,objectApi,operation,'before-save')
      ||await this.triggerMayRun(client,tenantId,objectApi,operation,'after-save'))return false;
    // Permission and lock first, as a single save does; then the Object's save setup.
    const names=[...new Set(lists.flatMap(values=>Object.keys(values)))];
    await this.requireObjectAccess(tenantId,userId,objectApi,operation==='created'?'create':'edit',names,client,
      operation==='created'?await this.defaultRecordTypeCheck(tenantId,objectApi,{},client):[]);
    if(operation==='updated')await this.rbac.require(tenantId,userId,objectApi,'read');
    await this.lockObjectForWrite(client,tenantId,objectApi);
    const setup=async(name:Parameters<typeof objectSetup>[1])=>
      (await objectSetup<Record<string,unknown>>(client,name,tenantId,objectApi)).rows.length>0;
    if(await setup('validation-rules')||await setup('matching-rules')||await setup('lookup-filters'))return false;
    const definitions=await this.fields(tenantId,objectApi,client);
    if(!definitions.some(field=>field.native_table))return false;
    if(operation==='created'){
      if(await setup('default-formulas'))return false;
      const auto=(await objectSetup<{auto_number_scope_field:string|null}>(client,'auto-number-fields',tenantId,objectApi)).rows;
      if(auto.some(field=>autoNumberScopeFields(field.auto_number_scope_field).length))return false;
    }else{
      const richText=new Set(definitions.filter(field=>field.data_type==='richtext').map(field=>field.api_name));
      if(this.richTextFilePruner&&names.some(name=>richText.has(name)))return false;
    }
    return true;
  }
  private async createManyNow(client:PoolClient,tenantId:string,userId:string,objectApi:string,
    list:ReadonlyArray<Record<string,unknown>>):Promise<string[]>{
    forgetScopedRecords();
    const definitions=await this.fields(tenantId,objectApi,client);
    const byName=new Map(definitions.map(field=>[field.api_name,field]));
    await this.prefetchLookupTargets(client,tenantId,userId,list.flatMap(values=>Object.entries(values).flatMap(([key,value])=>{
      const field=byName.get(key);
      return field?.data_type==='reference'&&field.related_object&&field.related_object!=='User'
        &&typeof value==='string'&&uuid.test(value)?[{objectApi:field.related_object,id:value}]:[];
    })));
    const literals=Object.fromEntries(definitions.filter(field=>field.default_value!==null)
      .map(field=>[field.api_name,['number','currency','percent'].includes(field.data_type)
        ?Number(field.default_value):field.data_type==='boolean'?field.default_value==='true':field.default_value]));
    // Every check of a single create, per record, in order.
    const prepared:Array<Map<string,Storable>>=[];
    for(const values of list){
      const initial=await this.prepare(tenantId,userId,objectApi,values,true,client,undefined,true);
      const lifecycle={stage:'create' as const,isClone:false,
        recordTypeId:initial.get('__RecordTypeId__')?.value_text??null,now:new Date()};
      const rowValues=await this.declarativeRules.defaults(client,tenantId,userId,objectApi,
        {...values,...(lifecycle.recordTypeId?{RecordTypeId:lifecycle.recordTypeId}:{})},literals,lifecycle);
      const finalValues=await this.prepare(tenantId,userId,objectApi,rowValues,true,client);
      await validateAndMatchRecord(this.declarativeRules,this.recordMatching,client,tenantId,userId,objectApi,
        rowValues,null,undefined,{...lifecycle,recordTypeId:finalValues.get('__RecordTypeId__')?.value_text??null});
      prepared.push(finalValues);
    }
    // The writes: one statement per table.
    const ids=prepared.map(()=>randomUUID());
    await client.query(`INSERT INTO md_records (id,tenant_id,object_api,record_type_id,owner_id,owner_queue_id,is_clone)
      SELECT v.id,$1,$2,v.record_type_id,$3,NULL,false
      FROM unnest($4::uuid[],$5::text[]) WITH ORDINALITY AS v(id,record_type_id,n) ORDER BY v.n`,
      [tenantId,objectApi,userId,ids,prepared.map(values=>values.get('__RecordTypeId__')?.value_text??null)]);
    const rollupFields=await objectSetup<{api_name:string;operation:string;source_data_type:string|null}>(
      client,'rollup-fields',tenantId,objectApi);
    for(const values of prepared)for(const field of rollupFields.rows)if(typeof field.api_name==='string'){
      const zero=field.operation==='COUNT'||field.operation==='SUM';
      values.set(field.api_name,{value_text:zero?'0':null,reference_record_id:null,
        value_number:zero&&field.source_data_type!=='date'&&field.source_data_type!=='datetime'?'0':null,
        value_date:null,value_datetime:null,is_unique:false,case_sensitive:false});
    }
    const autoFields=await objectSetup<{api_name:string;auto_number_format:string|null;is_unique:boolean;external_id:boolean;case_sensitive:boolean}>(
      client,'auto-number-fields',tenantId,objectApi);
    for(const field of autoFields.rows){
      if(typeof field.api_name!=='string')continue;
      const needing=prepared.filter(values=>!values.has(field.api_name));
      if(!needing.length)continue;
      // The next numbers for all records in one step, in record order.
      const counter=await client.query<{first:string}>(`INSERT INTO md_auto_number_counters
        (tenant_id,object_api,field_api,next_value) VALUES($1,$2,$3,$4::bigint+1)
        ON CONFLICT(tenant_id,object_api,field_api)
        DO UPDATE SET next_value=md_auto_number_counters.next_value+$4::bigint
        RETURNING (next_value-$4::bigint)::text AS first`,[tenantId,objectApi,field.api_name,needing.length]);
      const first=Number(counter.rows[0]?.first);
      if(!Number.isSafeInteger(first))throw new Error('Unable to allocate auto-number value');
      for(const [index,values] of needing.entries()){
        const storedValue=(name:string)=>{const stored=values.get(name);return stored?.reference_record_id??stored?.value_text??'';};
        const format=autoNumberFieldTokens(await autoNumberLinkTokens(client,tenantId,field.auto_number_format??'{000000}',storedValue),storedValue);
        values.set(field.api_name,{value_text:formatAutoNumberValue(format,first+index),reference_record_id:null,
          is_unique:requiresUniqueValue(field),case_sensitive:field.case_sensitive});
      }
    }
    await writeNativeValuesMany(client,tenantId,objectApi,ids.map((id,index)=>({id,values:prepared[index]})));
    await refreshRollups(client,tenantId,objectApi,await rollupParentsMany(client,tenantId,objectApi,ids));
    forgetScopedRecords();
    return ids;
  }
  private async updateManyNow(client:PoolClient,tenantId:string,userId:string,objectApi:string,
    items:ReadonlyArray<{id:string;values:Record<string,unknown>}>):Promise<void>{
    forgetScopedRecords();
    const ids=items.map(item=>item.id);
    // Lock all the records at once; each must exist and be editable and readable by the user.
    // Record access per record, decided once per Object where that gives the same answer.
    const locked=await client.query<{id:string;record_type_id:string|null}>(
      `WITH access_fast AS MATERIALIZED (SELECT md_object_access_fast($1,$4,$2,'edit') AS fast)
       SELECT r.id::text AS id,r.record_type_id FROM md_records r WHERE r.tenant_id=$1 AND r.object_api=$2
        AND r.id=ANY($3::uuid[]) AND r.is_deleted=false AND ${fastRecordAccess('$1','$4','edit')} FOR UPDATE OF r`,
      [tenantId,objectApi,ids,userId]);
    if(locked.rows.length!==items.length)throw new Error('Record not found');
    const readable=await client.query<{total:number}>(
      `WITH access_fast AS MATERIALIZED (SELECT md_object_access_fast($1,$4,$2,'read') AS fast)
       SELECT count(*)::integer AS total FROM md_records r WHERE r.tenant_id=$1 AND r.object_api=$2
        AND r.id=ANY($3::uuid[]) AND ${fastRecordAccess('$1','$4','read')}`,[tenantId,objectApi,ids,userId]);
    if(readable.rows[0]?.total!==items.length)throw new Error('Record not found');
    const recordType=new Map(locked.rows.map(row=>[row.id.toLowerCase(),row.record_type_id]));
    const definitions=await this.fields(tenantId,objectApi,client);
    const byName=new Map(definitions.map(field=>[field.api_name,field]));
    await this.prefetchLookupTargets(client,tenantId,userId,items.flatMap(item=>Object.entries(item.values).flatMap(([key,value])=>{
      const field=byName.get(key);
      return field?.data_type==='reference'&&field.related_object&&field.related_object!=='User'
        &&typeof value==='string'&&uuid.test(value)?[{objectApi:field.related_object,id:value}]:[];
    })));
    const prepared:Array<Map<string,Storable>>=[];
    for(const item of items)prepared.push(await this.prepare(tenantId,userId,objectApi,item.values,false,client,
      item.id,false,undefined,recordType.get(item.id.toLowerCase())??null));
    // The writes: one statement per table.
    const affectedParents=await rollupParentsMany(client,tenantId,objectApi,ids);
    await client.query('UPDATE md_records SET updated_at=now() WHERE tenant_id=$1 AND object_api=$2 AND id=ANY($3::uuid[])',
      [tenantId,objectApi,ids]);
    const tracked=new Set((await objectSetup<{api_name:string}>(client,'history-fields',tenantId,objectApi)).rows.map(row=>row.api_name));
    const trackedNames=[...new Set(prepared.flatMap(values=>[...values.keys()].filter(name=>tracked.has(name))))];
    if(trackedNames.length){
      type Previous={id:string;field_api:string;value_text:string|null;reference_record_id:string|null;geo_latitude:number|null;geo_longitude:number|null;address_street:string|null;address_city:string|null;address_state:string|null;address_postal_code:string|null;address_country:string|null};
      const meta=await this.nativeMeta(tenantId,objectApi,client);
      const previous=(await client.query<Previous>(`SELECT r.id::text AS id,v.field_api,v.value_text,v.reference_record_id,
          v.geo_latitude,v.geo_longitude,v.address_street,v.address_city,
          v.address_state,v.address_postal_code,v.address_country
          FROM md_records r ${readNativeValueRows(meta,'r')}
          WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=ANY($3::uuid[]) AND v.field_api=ANY($4::text[])`,
        [tenantId,objectApi,ids,trackedNames])).rows;
      const before=new Map<string,Previous>();
      for(const row of previous){const key=row.id.toLowerCase()+'\u0000'+row.field_api;if(!before.has(key))before.set(key,row);}
      const history:Array<[string,string,string|null,string|null]>=[];
      items.forEach((item,index)=>{
        for(const [field,value] of prepared[index]){
          if(field.startsWith('__')||!tracked.has(field))continue;
          const prior=before.get(item.id.toLowerCase()+'\u0000'+field);
          const old=prior?.reference_record_id??prior?.value_text
            ??(prior?.geo_latitude!==null&&prior?.geo_latitude!==undefined?`${prior.geo_latitude},${prior.geo_longitude??''}`:null);
          const now=value.reference_record_id??value.value_text
            ??(value.geo_latitude!==undefined?`${value.geo_latitude??''},${value.geo_longitude??''}`:null);
          const oldAddress=value.address_street!==undefined&&prior?[prior.address_street,prior.address_city,
            prior.address_state,prior.address_postal_code,prior.address_country].join('|'):undefined;
          const newAddress=value.address_street!==undefined?[value.address_street,value.address_city,
            value.address_state,value.address_postal_code,value.address_country].join('|'):undefined;
          if(old!==now||oldAddress!==newAddress)history.push([item.id,field,oldAddress??old??null,newAddress??now??null]);
        }
      });
      if(history.length)await client.query(
        'INSERT INTO md_record_history(tenant_id,record_id,object_api,field_api,changed_by,old_value,new_value) '+
        'SELECT $1,h.record_id,$2,h.field_api,$3,h.old_value,h.new_value '+
        'FROM unnest($4::uuid[],$5::text[],$6::text[],$7::text[]) WITH ORDINALITY AS h(record_id,field_api,old_value,new_value,ordinal) '+
        'WHERE EXISTS (SELECT 1 FROM md_field_definitions f JOIN md_object_manager_settings settings '+
        'ON settings.tenant_id=f.tenant_id AND settings.object_api=f.object_api '+
        'WHERE f.tenant_id=$1 AND f.object_api=$2 AND f.api_name=h.field_api AND f.track_history=true '+
        'AND settings.track_field_history=true AND f.data_type<>\'encryptedtext\' AND f.deleted_at IS NULL) '+
        'ORDER BY h.ordinal',
        [tenantId,objectApi,userId,history.map(h=>h[0]),history.map(h=>h[1]),history.map(h=>h[2]),history.map(h=>h[3])]);
    }
    await writeNativeValuesMany(client,tenantId,objectApi,items.map((item,index)=>({id:item.id,values:prepared[index]})));
    for(const [parentObject,parentIds] of await rollupParentsMany(client,tenantId,objectApi,ids)){
      const affected=affectedParents.get(parentObject)??new Set<string>();
      for(const parentId of parentIds)affected.add(parentId);
      affectedParents.set(parentObject,affected);
    }
    await refreshRelatedFormulaRollups(client,tenantId,objectApi,ids);
    await refreshRollups(client,tenantId,objectApi,affectedParents);
    forgetScopedRecords();
  }
  private async insertPrepared(client:PoolClient,tenantId:string,userId:string,objectApi:string,
    prepared:Map<string,Storable>,isClone=false) {
    const selectedType=prepared.get('__RecordTypeId__')?.value_text??null;
    const selectedOwner=prepared.get('__OwnerId__')?.value_text??userId,queue=prepared.get('__OwnerQueue__')?.value_text==='true';
    const {rows}=await client.query<{id:string}>(
      'INSERT INTO md_records (tenant_id,object_api,record_type_id,owner_id,owner_queue_id,is_clone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [tenantId,objectApi,selectedType,queue?null:selectedOwner,queue?selectedOwner:null,isClone]);
    const autoFields=await objectSetup<{api_name:string;auto_number_format:string|null;is_unique:boolean;external_id:boolean;case_sensitive:boolean;auto_number_scope_field:string|null;scope_label:string|null}>(
      client,'auto-number-fields',tenantId,objectApi);
    const rollupFields=await objectSetup<{api_name:string;operation:string;source_data_type:string|null}>(
      client,'rollup-fields',tenantId,objectApi);
    for(const field of rollupFields.rows)if(typeof field.api_name==='string'){
      const zero=field.operation==='COUNT'||field.operation==='SUM';
      prepared.set(field.api_name,{value_text:zero?'0':null,reference_record_id:null,
        value_number:zero&&field.source_data_type!=='date'&&field.source_data_type!=='datetime'?'0':null,
        value_date:null,value_datetime:null,is_unique:false,case_sensitive:false});
    }
    for(const field of autoFields.rows){
      if(typeof field.api_name!=='string')continue;
      if(prepared.has(field.api_name))continue;
      const storedValue=(name:string)=>{const stored=prepared.get(name);return stored?.reference_record_id??stored?.value_text??'';};
      // {FieldName} tokens: the record's own value in the number ("{InvoiceType}-{0}").
      const format=autoNumberFieldTokens(await autoNumberLinkTokens(client,tenantId,field.auto_number_format??'{000000}',storedValue),storedValue);
      // Numbered separately for each value (or pair of values) of other fields, e.g. each
      // Location, or each Location and Invoice Type. A blank value has its own series.
      const scopeFields=autoNumberScopeFields(field.auto_number_scope_field);
      if(scopeFields.length){
        const sequence=await nextScopedAutoNumber(client,tenantId,objectApi,field.api_name,
          autoNumberSeriesKey(scopeFields.map(storedValue)));
        prepared.set(field.api_name,{value_text:formatAutoNumberValue(format,sequence),
          reference_record_id:null,is_unique:false,case_sensitive:field.case_sensitive});
        continue;
      }
      const counter=await client.query<{sequence:string}>(`INSERT INTO md_auto_number_counters
        (tenant_id,object_api,field_api,next_value) VALUES($1,$2,$3,2)
        ON CONFLICT(tenant_id,object_api,field_api)
        DO UPDATE SET next_value=md_auto_number_counters.next_value+1
        RETURNING (next_value-1)::text AS sequence`,[tenantId,objectApi,field.api_name]);
      const sequence=counter.rows[0]?.sequence;
      if(!sequence)throw new Error('Unable to allocate auto-number value');
      const value=formatAutoNumberValue(format,Number(sequence));
      prepared.set(field.api_name,{value_text:value,reference_record_id:null,
        is_unique:requiresUniqueValue(field),case_sensitive:field.case_sensitive});
    }
    await writeNativeValues(client,tenantId,objectApi,rows[0].id,prepared);
    const parents=await rollupParents(client,tenantId,objectApi,rows[0].id);
    await refreshRollups(client,tenantId,objectApi,parents);
    return rows[0].id;
  }
  /** The totals statement for listInScope: the same rows (authorized CTE) as the list. */
  private async aggregateRows(params:unknown[],where:string,definitions:FieldDefinition[],
    nativeMeta:Awaited<ReturnType<RecordEngine['nativeMeta']>>,byApi:Map<string,FieldDefinition>,
    canRead:(field:string)=>Promise<boolean>,options:RecordListOptions):Promise<RecordAggregateResult>{
    const bind=(value:unknown)=>{params.push(value);return '$'+params.length;};
    const numericTypes=new Set(['number','currency','percent']);
    const valueOf=async(name:string)=>{
      if(name in SYSTEM_DATE_FIELDS&&!byApi.has(name))return {sql:SYSTEM_DATE_FIELDS[name]!,type:'datetime'};
      if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(name))throw new Error('Totals cannot use the field '+name+' (use a field of this Object)');
      const field=byApi.get(name);
      if(!field)throw new Error('Unknown field '+name);
      if(!await canRead(name))throw new Error('Permission error: you cannot read '+name);
      if(field.data_type==='formula'){
        if(!field.formula_expression||!numericTypes.has(String(field.formula_return_type).toLowerCase()))
          throw new Error('Totals cannot use the formula field '+name);
        for(const source of formulaFieldReferences(field.formula_expression))
          if(byApi.has(source)&&!await canRead(source))throw new Error('Permission error: you cannot read '+source);
        const fields=new Map<string,QueryField>(definitions.filter(f=>nativeMeta.fields.has(f.api_name)).map(f=>[f.api_name,
          {...f,nativeValue:numericTypes.has(f.data_type)?nativeTypedValueSql(nativeMeta,f.api_name,'numeric'):nativeValueSql(nativeMeta,f.api_name)}]));
        const sql=numericFormulaSql(field.formula_expression,fields,value=>bind(value)+'::numeric');
        if(!sql)throw new Error('Totals cannot use the formula field '+name);
        return {sql,type:'number'};
      }
      const type=field.data_type==='rollup'?String(field.rollup_source_data_type??'number'):field.data_type;
      if(!nativeMeta.fields.has(name))throw new Error('Totals cannot use the field '+name);
      if(numericTypes.has(type)||field.data_type==='rollup')return {sql:nativeTypedValueSql(nativeMeta,name,'numeric'),type:'number'};
      if(type==='date')return {sql:nativeTypedValueSql(nativeMeta,name,'date'),type:'date'};
      if(type==='datetime')return {sql:nativeTypedValueSql(nativeMeta,name,'timestamptz'),type:'datetime'};
      return {sql:nativeValueSql(nativeMeta,name,'nr',true),type:'text'};
    };
    const columns:string[]=[],types:string[]=[];
    for(const item of options.aggregates!){
      if(item.kind==='COUNT'){columns.push('count(*)::text');types.push('number');continue;}
      if(!['SUM','AVG','MIN','MAX'].includes(item.kind)||!item.field)throw new Error('Invalid totals request');
      const value=await valueOf(item.field);
      if((item.kind==='SUM'||item.kind==='AVG')&&value.type!=='number')
        throw new Error((item.kind==='SUM'?'SUMIFS':'AVERAGEIFS')+' needs a number field: '+item.field+' is not');
      if(value.type==='text')throw new Error((item.kind==='MIN'?'MINIFS':'MAXIFS')+' needs a number or date field: '+item.field+' is not');
      const fn=item.kind.toLowerCase();
      // No match: 0 for numbers, blank for dates (never NaN, never a number for a date).
      if(value.type==='number')columns.push(`COALESCE(${fn}(${value.sql}),0)::text`);
      else if(value.type==='date')columns.push(`COALESCE(${fn}(${value.sql})::text,'')`);
      else columns.push(`COALESCE(to_char(${fn}(${value.sql}) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'')`);
      types.push(value.type);
    }
    // SQL for one grouped value: a day / week / month of a date, the record Id, or a field's value.
    const groupSql=async(name:string,bucket:RecordAggregateBucket|undefined)=>{
      if(bucket!==undefined){
        // Per day / week / month of a date: date_trunc in SQL (week = ISO week, from Monday).
        if(!RECORD_AGGREGATE_BUCKETS.includes(bucket)||!name)throw new Error('Invalid totals grouping');
        if(options.aggregateTimeZone!==undefined&&!validAggregateTimeZone(options.aggregateTimeZone))
          throw new Error('Invalid time zone');
        const value=await valueOf(name);
        if(value.type!=='date'&&value.type!=='datetime')
          throw new Error('A date bucket needs a Date or Date/Time field: '+name+' is not');
        const local=value.type==='date'?`(${value.sql})::timestamp`
          :`(${value.sql}) AT TIME ZONE ${bind(options.aggregateTimeZone??'UTC')}::text`;
        return `to_char(date_trunc('${bucket}',${local}),'YYYY-MM-DD')`;
      }
      if(name==='Id')return 'r.id::text';
      const field=byApi.get(name);
      if(!field||!nativeMeta.fields.has(name)||['formula','geolocation','address','encryptedtext'].includes(field.data_type))
        throw new Error('Invalid totals grouping');
      if(!await canRead(name))throw new Error('Permission error: you cannot read '+name);
      return nativeValueSql(nativeMeta,name,'nr',true);
    };
    const groups:string[]=[];
    if(options.aggregateGroups!==undefined){
      if(options.aggregateGroupBy!==undefined||options.aggregateBucket!==undefined||!Array.isArray(options.aggregateGroups)
        ||!options.aggregateGroups.length||options.aggregateGroups.length>MAX_AGGREGATE_GROUP_FIELDS)
        throw new Error('Invalid totals grouping');
      for(const item of options.aggregateGroups)groups.push(await groupSql(String(item?.field??''),item?.bucket));
    }
    else if(options.aggregateBucket!==undefined){
      if(!options.aggregateGroupBy)throw new Error('Invalid totals grouping');
      groups.push(await groupSql(options.aggregateGroupBy,options.aggregateBucket));
    }
    else if(options.aggregateGroupBy!==undefined)groups.push(await groupSql(options.aggregateGroupBy,undefined));
    const native=Boolean(nativeRecordJoin(definitions));
    const select=columns.map((sql,index)=>sql+' AS a'+index).join(',');
    const access=await this.listAccessFast(String(params[0]),String(params[2]),String(params[1]));
    const {rows}=await this.db.query<Record<string,string|null>>(`
      WITH access_fast AS MATERIALIZED (
        ${access.sql}
      ), authorized AS MATERIALIZED (
        SELECT r.id
        FROM md_records r ${nativeRecordJoin(definitions)}
        WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false${native?' AND nr.is_deleted=false':''}
          ${where}
          AND ${fastRecordAccess('$1','$3','read','r','$2')}
      )
      SELECT ${groups.map((sql,index)=>sql+' AS group_key'+index+',').join('')}${select}
      FROM authorized a JOIN md_records r ON r.tenant_id=$1 AND r.object_api=$2 AND r.id=a.id
      ${nativeRecordJoin(definitions)}
      ${groups.length?'GROUP BY '+groups.map((_,index)=>index+1).join(','):''}`,params);
    const read=(row:Record<string,string|null>|undefined)=>types.map((type,index)=>{
      const raw=row?.['a'+index]??null;
      if(type==='number')return raw===null?0:Number(raw);
      return raw??'';
    });
    if(!groups.length)return {values:read(rows[0])};
    const empty=read(undefined);
    if(options.aggregateGroups===undefined)return {values:empty,groups:rows.map(row=>({key:String(row.group_key0??''),values:read(row)}))};
    return {values:empty,groups:rows.map(row=>{
      const keys=groups.map((_,index)=>String(row['group_key'+index]??''));
      return {key:keys.join('\u001f'),keys,values:read(row)};
    })};
  }
  /** Totals by the database: one statement, no rows loaded, no row cap, the list's record access. */
  async aggregate(tenantId:string,userId:string,objectApi:string,
    options:RecordListOptions&{aggregates:RecordAggregate[]}):Promise<RecordAggregateResult>{
    if(setupObject(objectApi))throw new Error('Totals are not available for '+objectApi);
    if(!options.aggregates.length||options.aggregates.length>50)throw new Error('Invalid totals request');
    // Totals have no order, page or search rank (those would leave unused SQL parameters).
    if(options.cursor||options.search||options.sortField)throw new Error('Invalid totals request');
    const run=()=>this.listInScope(tenantId,userId,objectApi,1,0,options) as unknown as Promise<RecordAggregateResult>;
    return recordReadScope()?run():this.soloScope(run,true) as Promise<RecordAggregateResult>;
  }
  async list(tenantId:string,userId:string,objectApi:string,limit=50,offset=0,
    options:RecordListOptions={}) {
    if(setupObject(objectApi))return setupRecords(this.db,this.rbac,tenantId,userId,objectApi,limit,offset,options);
    // One list read on its own: setup and decisions are read once for it, not kept after.
    if(!recordReadScope())return this.soloScope(()=>this.listInScope(tenantId,userId,objectApi,limit,offset,options),true);
    return this.listInScope(tenantId,userId,objectApi,limit,offset,options);
  }
  private async listInScope(tenantId:string,userId:string,objectApi:string,limit:number,offset:number,
    options:RecordListOptions) {
    // Field definitions, then the Object and all field read decisions in one query.
    const definitions=await this.requireObjectAccess(tenantId,userId,objectApi,'read',null);
    const nativeMeta=await this.nativeMeta(tenantId,objectApi,undefined,definitions);
    const pageSize=Math.min(Math.max(limit,1),100),start=options.cursor?0:Math.max(offset,0);
    const byApi=new Map(definitions.map(field=>[field.api_name,field]));
    const fieldFor=(name:string|undefined)=>{
      if(name===undefined)return undefined;
      if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(name))throw new Error('Invalid list field');
      const field=byApi.get(name);
      if(!field||['formula','geolocation','address','encryptedtext'].includes(field.data_type))
        throw new Error('Invalid list field');
      return field;
    };
    const sortField=fieldFor(options.sortField);
    const filterField=fieldFor(options.filterField);
    if((options.relatedField===undefined)!==(options.relatedId===undefined))
      throw new Error('Related list requires both relationship field and parent record');
    const relatedField=fieldFor(options.relatedField);
    if(relatedField&&(
      relatedField.data_type!=='reference'||!relatedField.related_object||
      !uuid.test(options.relatedId??'')))
      throw new Error('Invalid related-list relationship');
    const search=options.search?.trim().slice(0,256)??'';
    // Only Smart Lookup opts into prefix matching; other searches are unchanged.
    const searchTerm=options.prefixSearch&&search
      ?(search.match(/[\p{L}\p{N}]+/gu)??[]).slice(0,12).map(part=>part+':*').join(' & ')
      :search;
    const searchFunction=options.prefixSearch?'to_tsquery':'websearch_to_tsquery';
    const filterValue=options.filterValue;
    const filterOperator=options.filterOperator??'Equals';
    if(!['Equals','Includes','Excludes'].includes(filterOperator)
      ||(filterOperator!=='Equals'&&filterField?.data_type!=='multipicklist'))
      throw new Error('Invalid record list filter operator');
    const multiValues=filterField?.data_type==='multipicklist'&&filterOperator!=='Equals'
      ?filterValue?.split(';'):undefined;
    if(multiValues&&(multiValues.some(value=>!value||value.length>512)
      ||multiValues.length>200||new Set(multiValues).size!==multiValues.length))
      throw new Error('Invalid multi-select list filter');
    if(multiValues){
      const configured=new Set(await this.picklistValues(tenantId,objectApi,filterField?.api_name??''));
      if(multiValues.some(value=>!configured.has(value)))
        throw new Error('Invalid multi-select list filter');
    }
    if(options.sortDirection!==undefined&&!['asc','desc'].includes(options.sortDirection))
      throw new Error('Invalid sort direction');
    // Every field's read permission in ONE query (it was one query per field, in turn).
    const readable=new Map<string,boolean>();
    {
      const names=definitions.map(field=>field.api_name);
      const answers=await this.rbac.allowedMany(tenantId,userId,
        names.map(name=>({resource:objectApi+'.'+name,action:'read'})));
      names.forEach((name,index)=>readable.set(name,answers[index]===true));
    }
    const canRead=async(fieldApi:string)=>{
      if(!readable.has(fieldApi))readable.set(fieldApi,
        await this.rbac.allowed(tenantId,userId,objectApi+'.'+fieldApi,'read'));
      return readable.get(fieldApi)===true;
    };
    if(sortField&&!await canRead(sortField.api_name))throw new Error('Field is not readable');
    if(filterField&&!await canRead(filterField.api_name))throw new Error('Field is not readable');
    if(relatedField){
      if(!await canRead(relatedField.api_name))throw new Error('Field is not readable');
      const parentObject=relatedField.related_object!;
      await this.rbac.require(tenantId,userId,parentObject,'read');
      await this.rbac.requireRecord(tenantId,userId,parentObject,options.relatedId!,'read');
      const parent=await this.db.query(
        'SELECT id FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=false',
        [tenantId,parentObject,options.relatedId]);
      if(!parent.rowCount)throw new Error('Related parent record not found');
    }
    const searchFields:Array<{api:string;weight:string}>=[];
    let searchScore='';
    if(search){
      const {rows:configuredSearchFields}=await this.db.query<{field_api:string;weight:string}>(`
        SELECT search_fields.field_api,search_fields.weight FROM md_search_layout_fields search_fields
        LEFT JOIN md_object_manager_settings settings
          ON settings.tenant_id=search_fields.tenant_id AND settings.object_api=search_fields.object_api
        WHERE search_fields.tenant_id=$1 AND search_fields.object_api=$2
          AND COALESCE(settings.allow_search,true) ORDER BY search_fields.field_api`,
      [tenantId,objectApi]);
      for(const {field_api:fieldApi,weight} of configuredSearchFields)
        if(byApi.has(fieldApi)&&nativeMeta.fields.has(fieldApi)&&await canRead(fieldApi))searchFields.push({api:fieldApi,weight});
    }
    const predicates:string[]=[];
    const conditionParams:unknown[]=[];
    if(filterField&&filterValue!==undefined){
      if(filterOperator!=='Equals'&&filterField.data_type==='multipicklist'){
        conditionParams.push(filterField.api_name);
        const fieldParam='$'+(3+conditionParams.length);
        conditionParams.push(multiValues);
        const valueParam='$'+(3+conditionParams.length);
        const membership=`COALESCE((SELECT array_agg(mv.value ORDER BY mv.sort_order)
          FROM md_record_multi_values mv WHERE mv.tenant_id=r.tenant_id AND mv.record_id=r.id
            AND mv.object_api=r.object_api AND mv.field_api=${fieldParam}),ARRAY[]::text[]) @> ${valueParam}::text[]`;
        predicates.push(filterOperator==='Includes'?membership:`NOT (${membership})`);
      }else{
        conditionParams.push(filterValue);
        const valueParam='$'+(3+conditionParams.length);
        if(['number','currency','percent'].includes(filterField.data_type)){
          if(!/^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(filterValue))
            throw new Error('Invalid numeric list filter');
          predicates.push(`${nativeValueSql(nativeMeta,filterField.api_name,'nr')}=${valueParam}::numeric`);
        }else{
          predicates.push(`${nativeValueSql(nativeMeta,filterField.api_name,'nr',true)}=${valueParam}::text`);
        }
      }
    }
    if(relatedField){
      conditionParams.push(options.relatedId!);
      const parentParam='$'+(3+conditionParams.length);
      predicates.push(`${nativeValueSql(nativeMeta,relatedField.api_name,'nr')}=${parentParam}::uuid`);
    }
    if(options.filters?.length){
      // One-level lookup paths (e.g. Product.AgeRestricted) are checked against
      // the lookup field, the related Object and the related Field, and the SQL
      // predicate re-applies record access to the related record.
      const compareAs=(f:{data_type:string;rollup_source_data_type?:string|null})=>({datetime:'timestamptz',date:'date',number:'numeric',currency:'numeric',percent:'numeric',boolean:'boolean'} as Record<string,string>)[String(f.data_type==='rollup'?f.rollup_source_data_type:f.data_type)];
      const filterFields=new Map<string,QueryField>(definitions.map(f=>[f.api_name,{...f,nativeValue:nativeMeta.fields.has(f.api_name)?(compareAs(f)?nativeTypedValueSql(nativeMeta,f.api_name,compareAs(f)!):nativeValueSql(nativeMeta,f.api_name)):undefined,nativeText:nativeMeta.fields.has(f.api_name)?nativeValueSql(nativeMeta,f.api_name,'nr',true):undefined}]));
      // Created / last modified date: usable in filters like any Date/Time field.
      for(const [name,column] of Object.entries(SYSTEM_DATE_FIELDS))if(!filterFields.has(name))
        filterFields.set(name,{api_name:name,data_type:'datetime',nativeValue:column,nativeText:column+'::text'});
      for(const filter of options.filters){
        const path=/^([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/.exec(filter.field);
        if(!path){
          // Id is the record's system key; its visibility follows record read access.
          if(filter.field!=='Id'&&!(filter.field in SYSTEM_DATE_FIELDS&&!byApi.has(filter.field))
            &&!await canRead(filter.field))throw new Error('Field is not readable');
          // A formula filter reads its source fields: each must be readable too.
          const formulaField=byApi.get(filter.field);
          if(formulaField?.data_type==='formula'&&formulaField.formula_expression)
            for(const source of formulaFieldReferences(formulaField.formula_expression))
              if(byApi.has(source)&&!await canRead(source))throw new Error('Field is not readable');
          continue;
        }
        const lookup=byApi.get(path[1]);
        if(!lookup||lookup.data_type!=='reference'||!lookup.related_object)
          throw new Error('Invalid list field');
        if(!await canRead(lookup.api_name))throw new Error('Field is not readable');
        const target=lookup.related_object;
        await this.rbac.require(tenantId,userId,target,'read');
        if(!await this.rbac.allowed(tenantId,userId,target+'.'+path[2],'read'))
          throw new Error('Field is not readable');
        const related=(await this.fields(tenantId,target)).find(field=>field.api_name===path[2]);
        if(!related)throw new Error('Invalid list field');
        filterFields.set(filter.field,{...related,
          via:{lookupField:lookup.api_name,access:relatedRecordAccess('$1','$3',target)}});
      }
      const equalityFields=[...new Set(options.filters.filter(filter=>filter.operator==='eq'
        &&filter.field!=='Id'&&!filter.field.includes('.')).map(filter=>filter.field))];
      // One tenant-scoped preference lookup; published list views and ad hoc
      // filters reuse the same QueryBuilder and OneEngine Field readability.
      // Exact-match indexes come with the field definitions (no extra read).
      const indexed=new Set(equalityFields.filter(name=>byApi.get(name)?.exact_indexed===true));
      const compiled=compileRecordFilters(options.filters,options.filterLogic,filterFields,
        4+conditionParams.length,indexed);
      predicates.push(compiled.predicate);
      conditionParams.push(...compiled.parameters);
    }else if(options.filterLogic?.trim())throw new Error('Filter logic requires filters');
    if(options.scope==='my')predicates.push('r.owner_id=$3');
    else if(options.scope==='my_team')predicates.push(`r.owner_id IN(
      SELECT user_id FROM md_reporting_users($1,$3,'descendants'))`);
    else if(options.scope==='queue')predicates.push(`r.owner_queue_id IS NOT NULL
      AND md_access_member($1,$3,r.owner_queue_id)`);
    else if(options.scope!==undefined&&options.scope!=='all')throw new Error('Invalid list view scope');
    if(search){
      const bindSearch=(value:string)=>{conditionParams.push(value);return '$'+(3+conditionParams.length);};
      const found=recordSearchSql(nativeMeta,searchFields,search,options.prefixSearch===true,searchFunction+"('simple',"+bindSearch(searchTerm)+'::text)',bindSearch);
      predicates.push(found.matches);
      searchScore=found.score;
    }
    const where=predicates.length?' AND '+predicates.join(' AND '):'';
    let pageCursorPredicate:string|undefined;
    const params:unknown[]=[tenantId,objectApi,userId,...conditionParams];
    let effectiveDirection=options.sortDirection??(search?'desc':'asc');
    let orderBy=search?'r.sort_value DESC,r.created_at ASC,r.id ASC':'r.created_at ASC,r.id ASC';
    let sortSelection=search?'search_rank.score AS sort_value':'r.created_at AS sort_value';
    let resultOrder='r.created_at,r.id,v.field_api';
    let sortJoin='';
    let cursorValueType=search?'numeric':'timestamptz';
    let cursorExpression=search?'search_rank.score':'r.created_at';
    if(search&&!sortField){
      sortJoin=`CROSS JOIN LATERAL (SELECT ${searchScore} AS score) search_rank`;
      orderBy='search_rank.score DESC,r.id ASC';
      resultOrder='r.sort_value DESC,r.id ASC,v.field_api';
    }
    if(sortField){
      const direction=options.sortDirection==='desc'?'DESC':'ASC';
      const sortType=sortField.data_type==='rollup'
        ?sortField.rollup_source_data_type:sortField.data_type;
      const nativeExpr=nativeValueSql(nativeMeta,sortField.api_name,'nr');
      const sortValue=['number','currency','percent','date','datetime','boolean'].includes(String(sortType))
        ?nativeExpr
        :sortField.data_type==='reference'?`${nativeExpr}::text`
          :`lower(${nativeValueSql(nativeMeta,sortField.api_name,'nr',true)})`;
      sortSelection=`${sortValue} AS sort_value`;
      cursorExpression=sortValue;
      cursorValueType=['number','currency','percent'].includes(String(sortType))?'numeric'
        :sortType==='date'?'date':sortType==='datetime'?'timestamptz'
          :sortType==='boolean'?'boolean':'text';
      orderBy=`${sortValue} ${direction} NULLS LAST,r.id ASC`;
      resultOrder=`r.sort_value ${direction} NULLS LAST,r.id ASC,v.field_api`;
      effectiveDirection=options.sortDirection??'asc';
    }
    if(options.cursor){
      const {field,direction,value,id}=options.cursor;
      if(field!==(sortField?.api_name??null)||direction!==effectiveDirection)
        throw new Error('Record cursor does not match the requested sort');
      params.push(id);
      const idParam=`$${params.length}`;
      if(value===null){
        predicates.push(`${cursorExpression} IS NULL AND r.id>${idParam}::uuid`);
      }else{
        params.push(value);
        const valueParam=`$${params.length}::${cursorValueType}`;
        const comparison=direction==='desc'?'<':'>';
        predicates.push(`(${cursorExpression}${comparison}${valueParam}
          OR ${cursorExpression} IS NULL
          OR (${cursorExpression}=${valueParam} AND r.id>${idParam}::uuid))`);
      }
      pageCursorPredicate=predicates.pop();
    }
    if(options.aggregates?.length)
      return this.aggregateRows(params,where,definitions,nativeMeta,byApi,canRead,options) as never;
    params.push(pageSize,start);
    const limitParam=params.length-1,offsetParam=params.length;
    const native=Boolean(nativeRecordJoin(definitions));
    const access=await this.listAccessFast(tenantId,userId,objectApi);
    const slowListStarted=performance.now();
    const {rows}=await this.db.query<{
      access_fast:boolean|null;
      id:string|null;created_at:Date|null;updated_at:Date|null;owner_id:string|null;record_type_id:string|null;is_clone:boolean|null;
      total_count:string;
      sort_value:string|Date|null;
      field_api:string|null;value_text:string|null;reference_record_id:string|null;data_type:string|null;
      value_number:string|null;value_date:string|null;value_datetime:Date|null;value_boolean:boolean|null;
      geo_latitude:number|null;geo_longitude:number|null;address_street:string|null;address_city:string|null;
      address_state:string|null;address_postal_code:string|null;address_country:string|null
    }>(`
      WITH access_fast AS MATERIALIZED (
        ${access.sql}
      ), authorized AS MATERIALIZED (
        SELECT r.id
        FROM md_records r ${nativeRecordJoin(definitions)}
        WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false${native?' AND nr.is_deleted=false':''}
          ${where}
          AND ${fastRecordAccess('$1','$3','read','r','$2')}
      ), totals AS (
        SELECT count(*)::text AS total_count FROM authorized
      ), selected AS (
        SELECT r.id,r.created_at,r.updated_at,COALESCE(r.owner_id,r.owner_queue_id) AS owner_id,
          r.record_type_id,r.is_clone,${sortSelection}
        FROM authorized a JOIN md_records r
          ON r.tenant_id=$1 AND r.object_api=$2 AND r.id=a.id
        ${nativeRecordJoin(definitions)}
        ${sortJoin}
        ${pageCursorPredicate?`WHERE ${pageCursorPredicate}`:''}
        ORDER BY ${orderBy} LIMIT $${limitParam} OFFSET $${offsetParam}
      )
      SELECT (SELECT fast FROM access_fast) AS access_fast,
        r.id,r.created_at,r.updated_at,r.owner_id,r.record_type_id,r.is_clone,r.sort_value,
        totals.total_count,
        v.field_api,v.value_text,v.reference_record_id,
        v.value_number,v.value_date,v.value_datetime,v.value_boolean,
        v.geo_latitude,v.geo_longitude,v.address_street,v.address_city,v.address_state,v.address_postal_code,
        v.address_country,f.data_type
      FROM totals LEFT JOIN selected r ON true
      ${readNativeValueRows(nativeMeta,'r')}
      LEFT JOIN md_field_definitions f ON f.tenant_id=$1 AND f.object_api=$2 AND f.api_name=v.field_api
        AND f.deleted_at IS NULL
      ORDER BY ${resultOrder}
    `,params);
    // Generic slow-list detector: names the Object and the filter fields of any list query that
    // takes over 400 ms, so slow lookups on ANY Object show up in the server log
    // (search the log for "[slow-list]"). Logs field names only, never values.
    access.learn(rows[0]?.access_fast);
    const slowListMs=performance.now()-slowListStarted;
    if(slowListMs>400)console.warn('[slow-list] object='+objectApi+' ms='+Math.round(slowListMs)
      +' rows='+rows.length+' filters='+JSON.stringify((options.filters??[]).map(f=>f.field+' '+f.operator))
      +' search='+(search?'yes':'no'));
    const collected=new Map<string,Record<string,unknown>>();
    const allowed=new Map<string,boolean>();
    let lastCursor:RecordCursor|undefined;
    for(const row of rows) {
      if(!row.id)continue;
      if(!collected.has(row.id)){
        collected.set(row.id,{Id:row.id,CreatedAt:row.created_at,
          LastModifiedDate:row.updated_at,OwnerId:row.owner_id,RecordTypeId:row.record_type_id,
          __isClone:row.is_clone===true});
        const rawValue=row.sort_value;
        lastCursor={field:sortField?.api_name??null,
          direction:sortField?(options.sortDirection??'asc'):(search?'desc':'asc'),
          value:rawValue===null?null:rawValue instanceof Date?rawValue.toISOString():String(rawValue),id:row.id};
      }
      if(!row.field_api||row.field_api==='OwnerId')continue;
      if(!allowed.has(row.field_api))allowed.set(row.field_api,await canRead(row.field_api));
      if(!allowed.get(row.field_api))continue;
      const value=row.reference_record_id??row.value_text;
      collected.get(row.id)![row.field_api]=row.data_type==='geolocation'
        ?row.geo_latitude===null&&row.geo_longitude===null?null:{latitude:row.geo_latitude,longitude:row.geo_longitude}
        :row.data_type==='address'
          ?[row.address_street,row.address_city,row.address_state,row.address_postal_code,row.address_country].every(item=>item===null)
            ?null:{street:row.address_street,city:row.address_city,state:row.address_state,postalCode:row.address_postal_code,country:row.address_country}
        :row.data_type==='encryptedtext'
          ?await this.outputFieldValue(tenantId,userId,objectApi,row.field_api,row.id,row.value_text)
        :row.data_type==='rollup'&&byApi.get(row.field_api)?.rollup_source_data_type==='date'
          ?row.value_date
        :row.data_type==='rollup'&&byApi.get(row.field_api)?.rollup_source_data_type==='datetime'
          ?row.value_datetime?new Date(row.value_datetime).toISOString():null
        :value===null?null:
        ['number','currency','percent','rollup'].includes(String(row.data_type))?Number(row.value_number??value):
        row.data_type==='boolean'?(row.value_boolean??value==='true'):
        row.data_type==='date'?(row.value_date??value):
        row.data_type==='datetime'?(row.value_datetime?new Date(row.value_datetime).toISOString():value):value;
    }
    const records=[...collected.values()];
    if(definitions.some(field=>field.data_type==='formula')){
      const formulaNow=new Date();
      const batch:FormulaBatch={visible:new Map(),records,cross:new Map()};
      for(const record of records){
        const formulaContext=await this.formulaContext(
          tenantId,userId,objectApi,record,definitions,undefined,formulaNow,batch);
        await this.applyFormulaFields(tenantId,userId,objectApi,record,definitions,undefined,false,formulaContext,batch);
      }
    }
    for(const record of records)delete record.__isClone;
    const nextCursor=records.length&&lastCursor
      &&(lastCursor.value===null||lastCursor.value.length<=512)
      ?Buffer.from(JSON.stringify(lastCursor)).toString('base64url'):undefined;
    return {records,total:Number(rows[0]?.total_count??0),...(nextCursor?{nextCursor}:{})};
  }
  /** Typed SQL filtering with existing Object, Field and Record authorization. */
  async filterTyped(tenantId:string,userId:string,objectApi:string,fieldApi:string,
    operator:'eq'|'lt'|'lte'|'gt'|'gte',raw:string,limit=50,direction:'asc'|'desc'='asc') {
    if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi)||!/^[A-Za-z][A-Za-z0-9_]*$/.test(fieldApi))
      throw new Error('Invalid field reference');
    if(!['eq','lt','lte','gt','gte'].includes(operator))throw new Error('Invalid filter operator');
    if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error('Invalid record limit');
    if(direction!=='asc'&&direction!=='desc')throw new Error('Invalid sort direction');
    await this.rbac.require(tenantId,userId,objectApi,'read');
    await this.rbac.require(tenantId,userId,objectApi+'.'+fieldApi,'read');
    const {rows:fields}=await this.db.query<{data_type:string;rollup_source_type:string|null}>(`
      SELECT f.data_type,
        (SELECT s.data_type FROM md_field_definitions s
         WHERE s.tenant_id=f.tenant_id AND s.object_api=f.rollup_child_object
           AND s.api_name=f.rollup_source_field AND s.deleted_at IS NULL) AS rollup_source_type
      FROM md_field_definitions f
      WHERE f.tenant_id=$1 AND f.object_api=$2 AND f.api_name=$3`,
      [tenantId,objectApi,fieldApi]);
    const definition=fields[0];
    const type=definition?.data_type==='rollup'?definition.rollup_source_type:definition?.data_type;
    if(!type)throw new Error('Invalid typed filter field');
    const columns:Record<string,string>={number:'value_number',currency:'value_number',
      percent:'value_number',date:'value_date',datetime:'value_datetime',boolean:'value_boolean'};
    const column=columns[type];
    if(!column)throw new Error('Invalid typed filter field');
    const casts:Record<string,string>={value_number:'numeric',value_date:'date',
      value_datetime:'timestamptz',value_boolean:'boolean'};
    if(column==='value_boolean' && operator!=='eq')throw new Error('Invalid boolean comparison');
    const ops={eq:'=',lt:'<',lte:'<=',gt:'>',gte:'>='} as const;
    const meta=await this.nativeMeta(tenantId,objectApi);
    const expression=nativeValueSql(meta,fieldApi,'nr');
    const {rows}=await this.db.query<{id:string}>(`
      SELECT r.id FROM md_records r
      JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
      WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false
        AND nr.is_deleted=false AND ${expression} ${ops[operator]} $3::${casts[column]}
        AND md_record_access($1,$4,r.id,'read')
      ORDER BY ${expression} ${direction==='desc'?'DESC':'ASC'},r.id LIMIT $5
    `,[tenantId,objectApi,raw,userId,limit]);
    return rows.map(row=>row.id);
  }

  /** Numeric aggregation over only records visible to the actor. */
  async aggregateNumeric(tenantId:string,userId:string,objectApi:string,fieldApi:string) {
    if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi)||!/^[A-Za-z][A-Za-z0-9_]*$/.test(fieldApi))
      throw new Error('Invalid field reference');
    await this.rbac.require(tenantId,userId,objectApi,'read');
    await this.rbac.require(tenantId,userId,objectApi+'.'+fieldApi,'read');
    const {rows:fields}=await this.db.query<{data_type:string}>(
      'SELECT data_type FROM md_field_definitions WHERE tenant_id=$1 AND object_api=$2 AND api_name=$3',
      [tenantId,objectApi,fieldApi]);
    if(!['number','currency','percent'].includes(fields[0]?.data_type??''))
      throw new Error('Invalid numeric aggregate field');
    const meta=await this.nativeMeta(tenantId,objectApi);
    const expression=nativeValueSql(meta,fieldApi,'nr');
    const {rows}=await this.db.query<{count:string;sum:string|null;min:string|null;max:string|null;avg:string|null}>(`
      SELECT count(${expression})::text AS count,sum(${expression})::text AS sum,
        min(${expression})::text AS min,max(${expression})::text AS max,
        avg(${expression})::text AS avg
      FROM md_records r JOIN ${nativeTableSql(meta)} nr
        ON nr.tenant_id=r.tenant_id AND nr.id=r.id
      WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false
        AND nr.is_deleted=false AND md_record_access($1,$3,r.id,'read')`,
      [tenantId,objectApi,userId]);
    return rows[0]??{count:'0',sum:null,min:null,max:null,avg:null};
  }

  /** SQL aggregate shares the same query-builder field, row and lookup access checks as list. */
  async aggregateFiltered(tenantId:string,userId:string,objectApi:string,fieldApi:string,
    filters:RecordFilter[],filterLogic?:string){
    const fields=await this.fields(tenantId,objectApi);
    return computeFilteredNumericAggregate(this.db,this.rbac,
      async name=>name===objectApi?fields:this.fields(tenantId,name),
      tenantId,userId,objectApi,fieldApi,filters,filterLogic);
  }

  /** Single-record read uses the same tenant and field-level grants as list, without pagination. */
  async get(tenantId:string,userId:string,objectApi:string,id:string,client?:PoolClient):Promise<Record<string,unknown>> {
    if(setupObject(objectApi)){
      const result=await setupRecords(client??this.db,this.rbac,tenantId,userId,objectApi,1,0,{},id);
      if(!result.records[0])throw Error('Record not found');
      return result.records[0];
    }
    // In a page action a record read between two writes is read once (any write forgets all).
    const scope=recordReadScope();
    // One read on its own: setup and decisions are read once for it and not kept after.
    if(!scope)return this.soloScope(()=>this.loadRecord(tenantId,userId,objectApi,id,client),true);
    const cacheKey=[tenantId,userId,objectApi,id].join('\u0000');
    let hit=scope.records.get(cacheKey) as Promise<Record<string,unknown>>|undefined;
    if(!hit){
      const promise=this.loadRecord(tenantId,userId,objectApi,id,client);hit=promise;
      scope.records.set(cacheKey,promise);
      promise.catch(()=>{if(scope.records.get(cacheKey)===promise)scope.records.delete(cacheKey);});
    }
    return {...await hit};
  }
  private async loadRecord(tenantId:string,userId:string,objectApi:string,id:string,client?:PoolClient) {
    if(!uuid.test(id))throw new Error('Invalid record ID');
    const definitions=await this.requireObjectAccess(tenantId,userId,objectApi,'read',null,client);
    const query=client??this.db;
    const nativeMeta=await this.nativeMeta(tenantId,objectApi,client,definitions);
    const {rows}=await query.query<{
      id:string;created_at:Date;updated_at:Date;owner_id:string|null;record_type_id:string|null;is_clone:boolean;
      field_api:string|null;value_text:string|null;reference_record_id:string|null;data_type:string|null;
      value_number:string|null;value_date:string|null;value_datetime:Date|null;value_boolean:boolean|null;
      geo_latitude:number|null;geo_longitude:number|null;address_street:string|null;address_city:string|null;
      address_state:string|null;address_postal_code:string|null;address_country:string|null
    }>(`SELECT r.id,r.created_at,r.updated_at,COALESCE(r.owner_id,r.owner_queue_id) AS owner_id,
      r.record_type_id,r.is_clone,
      v.field_api,v.value_text,v.reference_record_id,f.data_type,v.value_number,v.value_date,v.value_datetime,v.value_boolean,
      v.geo_latitude,v.geo_longitude,v.address_street,v.address_city,v.address_state,v.address_postal_code,v.address_country
      FROM md_records r ${nativeRecordJoin(definitions)}
      ${readNativeValueRows(nativeMeta,'r')}
      LEFT JOIN md_field_definitions f ON f.tenant_id=r.tenant_id AND f.object_api=r.object_api
        AND f.api_name=v.field_api AND f.deleted_at IS NULL
      WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3 AND r.is_deleted=false
        AND ${decidedRecordAccess('$1','$4','read','r','$5')} ORDER BY v.field_api`,
    [tenantId,objectApi,id,userId,await this.accessFast(tenantId,userId,objectApi,'read',client)]);
    if(!rows.length)throw new Error('Record not found');
    const record:Record<string,unknown>={
      Id:rows[0].id,CreatedAt:rows[0].created_at,
      LastModifiedDate:rows[0].updated_at,OwnerId:rows[0].owner_id,RecordTypeId:rows[0].record_type_id,
      __isClone:rows[0].is_clone===true
    };
    const visible=rows.filter(row=>row.field_api!==null&&row.field_api!=='OwnerId');
    const fields=visible.map(row=>row.field_api as string);
    const access=await this.rbac.allowedMany(tenantId,userId,
      fields.map(field=>({resource:objectApi+'.'+field,action:'read'})));
    for(const [index,row] of visible.entries()){
      if(!access[index])continue;
      const val=row.reference_record_id??row.value_text;
      record[row.field_api as string]=row.data_type==='geolocation'
        ?row.geo_latitude===null&&row.geo_longitude===null?null:{latitude:row.geo_latitude,longitude:row.geo_longitude}
        :row.data_type==='address'
          ?[row.address_street,row.address_city,row.address_state,row.address_postal_code,row.address_country].every(item=>item===null)
            ?null:{street:row.address_street,city:row.address_city,state:row.address_state,postalCode:row.address_postal_code,country:row.address_country}
        :row.data_type==='encryptedtext'
          ?await this.outputFieldValue(tenantId,userId,objectApi,row.field_api as string,row.id,row.value_text)
        :val===null?null:
        ['number','currency','percent','rollup'].includes(String(row.data_type))?Number(row.value_number??val):
        row.data_type==='boolean'?(row.value_boolean??val==='true'):
        row.data_type==='date'?(row.value_date??val):
        row.data_type==='datetime'?(row.value_datetime?new Date(row.value_datetime).toISOString():val):val;
    }
    if(definitions.some(field=>field.data_type==='formula')){
      const formulaContext=await this.formulaContext(
        tenantId,userId,objectApi,record,definitions,client);
      await this.applyFormulaFields(tenantId,userId,objectApi,record,definitions,client,false,formulaContext);
    }
    delete record.__isClone;
    return record;
  }
  async updateInTransaction(client:PoolClient,tenantId:string,userId:string,objectApi:string,id:string,
    values:Record<string,unknown>,ifUnmodifiedSince?:string) {
    return this.update(tenantId,userId,objectApi,id,values,ifUnmodifiedSince,client,true);
  }
  async updateWithTriggersInTransaction(client:PoolClient,tenantId:string,userId:string,
    objectApi:string,id:string,values:Record<string,unknown>) {
    return this.update(tenantId,userId,objectApi,id,values,undefined,client,true);
  }
  async update(tenantId:string,userId:string,objectApi:string,id:string,values:Record<string,unknown>,
    ifUnmodifiedSince?:string,client?:PoolClient,runTriggers=false):Promise<void> {
    if(setupObject(objectApi)){
      // A role's Object / field rights are toggled here (UPDATERECORD(ObjectAccess, id, Read, TRUE)).
      if(editableSetupObject(objectApi)){
        if(!uuid.test(id))throw new Error('Invalid record ID');
        await updateSetupAccess(this.db,this.rbac,tenantId,userId,objectApi,id,values);
        return;
      }
      if(objectApi==='CustomPermission'){
        if(!uuid.test(id))throw new Error('Invalid record ID');
        await updateCustomPermission(this.db,this.rbac,tenantId,userId,id,values);
        return;
      }
      throw Error("Read-only setup fields");
    }
    if(!recordReadScope())return this.soloScope(()=>
      this.update(tenantId,userId,objectApi,id,values,ifUnmodifiedSince,client,runTriggers),false);
    forgetScopedRecords();
    if(!uuid.test(id))throw new Error('Invalid record ID');
    if(objectApi==='CashLedger')throw new Error('CashLedger entries are immutable; post a reversal');
    // StaffMember.Pin: hashed into md_staff_pins, never kept on the record (PinSet shows it is set).
    const staffPin=takeStaffPin(objectApi,values);
    values=staffPin.rest;
    if(staffPin.pin!==undefined||staffPin.clear){
      await this.requireObjectAccess(tenantId,userId,objectApi,'edit',Object.keys(values),client);
      const change=async(open:PoolClient)=>{
        await this.guardStaffPin(tenantId,userId,id,open);
        const pins=new StaffPinService(this.db);
        if(staffPin.pin!==undefined)await pins.set(tenantId,id,staffPin.pin,open);
        else await pins.clear(tenantId,id,open);
      };
      await (client?change(client):this.db.transaction(change));
    }
    const checkDate=ifUnmodifiedSince?new Date(ifUnmodifiedSince):null;
    if(checkDate&&!Number.isFinite(checkDate.getTime()))throw new Error('Invalid record modification precondition');
    await this.requireObjectAccess(tenantId,userId,objectApi,'edit',Object.keys(values),client);
    if(client)await this.lockObjectForWrite(client,tenantId,objectApi);
    // Inside an outer transaction the values are prepared again under the record lock
    // below, so the early (lock-free) validation pass would only repeat the same reads.
    // For explicit transactional callers the prior record is loaded below;
    // validate against it rather than independently reading each lookup first.
    if(!client&&!this.db.inTransaction())
      await this.prepare(tenantId,userId,objectApi,values,false,client,id);
    const write=async(transactionClient:PoolClient,writeValues:Map<string,Storable>,
      lockedRow?:{updated_at:Date})=>{
      // Existing records can also predate native activation. Copy before taking
      // the md_records row lock; the native writer remains the sole value writer.
      if(!(await this.fields(tenantId,objectApi,transactionClient)).some(field=>field.native_table)){
        await activateNativeObject(this.db,tenantId,objectApi);
        recordReadScope()?.fields.clear();
      }
      // Already locked and read in this save, with no Flow run since: not read again.
      const found=lockedRow?{rowCount:1,rows:[lockedRow]}
        :await transactionClient.query<{updated_at:Date}>("SELECT updated_at FROM md_records r WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3 AND r.is_deleted=false"
         +` AND ${decidedRecordAccess('$1','$4','edit','r','$5')} FOR UPDATE`,
        [tenantId,objectApi,id,userId,await this.accessFast(tenantId,userId,objectApi,'edit',transactionClient)]);
      if(!found.rowCount)throw new Error('Record not found');
      if(checkDate&&new Date(found.rows[0].updated_at).getTime()>checkDate.getTime()+999)
        throw new Error('Record has changed since it was loaded');
      // Recheck required relationship rules under the record write lock to close
      // the interval between UI/API validation and transactional persistence.
      const recordFields=await this.fields(tenantId,objectApi,transactionClient);
      if(recordFields.some(f=>f.data_type==='reference'))
        await this.enforceRequiredLookupFilters(tenantId,objectApi,writeValues,transactionClient,id,recordFields);
      const affectedParents=await rollupParents(transactionClient,tenantId,objectApi,id);
      if(writeValues.has('__OwnerId__')){
        const queue=writeValues.get('__OwnerQueue__')?.value_text==='true',owner=writeValues.get('__OwnerId__')?.value_text;
        await transactionClient.query('UPDATE md_records SET owner_id=$4,owner_queue_id=$5 WHERE tenant_id=$1 AND object_api=$2 AND id=$3',
          [tenantId,objectApi,id,queue?null:owner,queue?owner:null]);
      }
      if(writeValues.has('__RecordTypeId__'))await transactionClient.query(
        'UPDATE md_records SET record_type_id=$4,updated_at=now() WHERE tenant_id=$1 AND object_api=$2 AND id=$3',
        [tenantId,objectApi,id,writeValues.get('__RecordTypeId__')?.value_text]);
      else await transactionClient.query('UPDATE md_records SET updated_at=now() WHERE tenant_id=$1 AND object_api=$2 AND id=$3',
        [tenantId,objectApi,id]);
      // Field history: previous values of all written fields in ONE read, changed ones in ONE insert.
      type Previous={field_api:string;value_text:string|null;reference_record_id:string|null;geo_latitude:number|null;geo_longitude:number|null;address_street:string|null;address_city:string|null;address_state:string|null;address_postal_code:string|null;address_country:string|null};
      // Only fields that keep history are compared (setup, read with the Object's save setup).
      const tracked=new Set((await objectSetup<{api_name:string}>(transactionClient,'history-fields',tenantId,objectApi))
        .rows.map(row=>row.api_name));
      const historyFields=[...writeValues.keys()].filter(field=>!field.startsWith('__')&&tracked.has(field));
      const historyMeta=historyFields.length?await this.nativeMeta(tenantId,objectApi,transactionClient):null;
      const previousRows=historyMeta?(await transactionClient.query<Previous>(
        `SELECT v.field_api,v.value_text,v.reference_record_id,
          v.geo_latitude,v.geo_longitude,v.address_street,v.address_city,
          v.address_state,v.address_postal_code,v.address_country
          FROM md_records r ${readNativeValueRows(historyMeta,'r')}
          WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3
            AND v.field_api=ANY($4::text[])`,
        [tenantId,objectApi,id,historyFields])).rows:[];
      const previousByField=new Map<string,Previous>();
      for(const row of previousRows)if(!previousByField.has(row.field_api))previousByField.set(row.field_api,row);
      const history:Array<[string,string|null,string|null]>=[];
      for(const field of historyFields){
        const value=writeValues.get(field)!;
        const prior=previousByField.get(field);
        const before=prior?.reference_record_id??prior?.value_text
          ??(prior?.geo_latitude!==null&&prior?.geo_latitude!==undefined
            ?`${prior.geo_latitude},${prior.geo_longitude??''}`:null);
        const after=value.reference_record_id??value.value_text
          ??(value.geo_latitude!==undefined?`${value.geo_latitude??''},${value.geo_longitude??''}`:null);
        const oldAddress=value.address_street!==undefined&&prior
          ?[prior.address_street,prior.address_city,
            prior.address_state,prior.address_postal_code,prior.address_country].join('|')
          :undefined;
        const newAddress=value.address_street!==undefined?[value.address_street,value.address_city,
          value.address_state,value.address_postal_code,value.address_country].join('|'):undefined;
        if(before!==after||oldAddress!==newAddress)history.push([field,oldAddress??before??null,newAddress??after??null]);
      }
      if(history.length)await transactionClient.query(
        'INSERT INTO md_record_history(tenant_id,record_id,object_api,field_api,changed_by,old_value,new_value) '+
        'SELECT $1,$2,$3,h.field_api,$4,h.old_value,h.new_value '+
        'FROM unnest($5::text[],$6::text[],$7::text[]) WITH ORDINALITY AS h(field_api,old_value,new_value,ordinal) '+
        'WHERE EXISTS (SELECT 1 FROM md_field_definitions f JOIN md_object_manager_settings settings '+
        'ON settings.tenant_id=f.tenant_id AND settings.object_api=f.object_api '+
        'WHERE f.tenant_id=$1 AND f.object_api=$3 AND f.api_name=h.field_api AND f.track_history=true '+
        'AND settings.track_field_history=true AND f.data_type<>\'encryptedtext\' AND f.deleted_at IS NULL) '+
        'ORDER BY h.ordinal',
        [tenantId,id,objectApi,userId,history.map(h=>h[0]),history.map(h=>h[1]),history.map(h=>h[2])]);
      await writeNativeValues(transactionClient,tenantId,objectApi,id,writeValues);
      await recordSavedHooks.get(objectApi)?.(transactionClient,tenantId,id,Object.fromEntries([...writeValues].map(([field,value])=>[field,value.value_text])));
      if(this.richTextFilePruner){
        const richTextFields=(await this.fields(tenantId,objectApi,transactionClient))
          .filter(field=>field.data_type==='richtext'&&writeValues.has(field.api_name));
        for(const field of richTextFields)
          await this.richTextFilePruner(transactionClient,tenantId,objectApi,id,field.api_name,
            writeValues.get(field.api_name)?.value_text??null);
      }
      const currentParents=await rollupParents(transactionClient,tenantId,objectApi,id);
      for(const [parentObject,parentIds] of currentParents){
        const affected=affectedParents.get(parentObject)??new Set<string>();
        for(const parentId of parentIds)affected.add(parentId);
        affectedParents.set(parentObject,affected);
      }
      await refreshRelatedFormulaRollups(transactionClient,tenantId,objectApi,[id]);
      await refreshRollups(transactionClient,tenantId,objectApi,affectedParents);
    };
    if(client){
      let previous:Record<string,unknown>|undefined;
      const loadPrior=async()=>previous??(previous=await this.get(tenantId,userId,objectApi,id,client));
      const prior=await loadPrior();
      let writeValues=await this.prepare(tenantId,userId,objectApi,values,false,client,id,false,prior);
      if(runTriggers&&this.recordTrigger){
        const proposed=await this.recordTrigger(client,tenantId,userId,objectApi,'updated',
          {...prior,...values},prior,'before-save');
        if(proposed){
          const changed={...values};
          for(const [field,value] of Object.entries(proposed))
            if(!['Id','CreatedAt','LastModifiedDate','OwnerId','RecordTypeId'].includes(field)
               &&!Object.is(value,prior?.[field]))changed[field]=value;
          writeValues=await this.prepare(tenantId,userId,objectApi,changed,false,client,id,false,prior);
        }
      }
      const proposedValues={...(prior??{}),...values};
      if(runTriggers){
        const declaredTypes=new Map((await this.fields(tenantId,objectApi,client))
          .map(field=>[field.api_name,field.data_type]));
        for(const [field,value] of writeValues){
          if(field.startsWith('__'))continue;
          const type=declaredTypes.get(field);
          proposedValues[field]=value.reference_record_id??(
            type==='boolean'?value.value_boolean:
            ['number','currency','percent'].includes(type??'')
              ?(value.value_number===null||value.value_number===undefined?null:Number(value.value_number))
              :value.value_text);
        }
      }
      const snapshot=async()=>({...await loadPrior(),...proposedValues});
      const lifecycle={stage:'update' as const,
        now:new Date(),
        recordTypeId:writeValues.get('__RecordTypeId__')?.value_text
          ??(typeof prior.RecordTypeId==='string'?prior.RecordTypeId:null)};
      const matches=await validateAndMatchRecord(this.declarativeRules,this.recordMatching,
        client,tenantId,userId,objectApi,snapshot,loadPrior,id,lifecycle);
      await write(client,writeValues);
      // Records read before this write (e.g. the prior values) are now out of date.
      forgetScopedRecords();
      await this.recordMatching.save(client,tenantId,objectApi,id,matches);
      if(runTriggers&&this.recordTrigger&&await this.triggerMayRun(client,tenantId,objectApi,'updated','after-save')){
        const record=await this.get(tenantId,userId,objectApi,id,client);
        await this.recordTrigger(client,tenantId,userId,objectApi,'updated',record,prior,'after-save');
      }
    }
    else await this.db.transaction(async transactionClient=>{
      await this.lockObjectForWrite(transactionClient,tenantId,objectApi);
      const locked=await transactionClient.query<{id:string;updated_at:Date}>(
        "SELECT r.id,r.updated_at FROM md_records r WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3 AND r.is_deleted=false"
         +` AND ${decidedRecordAccess('$1','$4','edit','r','$5')} FOR UPDATE`,
        [tenantId,objectApi,id,userId,await this.accessFast(tenantId,userId,objectApi,'edit',transactionClient)]);
      if(!locked.rowCount)throw new Error('Record not found');
      const generation=recordReadScope()?.generation;
      const prior=await this.get(tenantId,userId,objectApi,id,transactionClient);
      let finalPrepared=await this.prepare(tenantId,userId,objectApi,values,false,transactionClient,id,false,prior);
      if(this.recordTrigger){
        const proposed=await this.recordTrigger(transactionClient,tenantId,userId,objectApi,'updated',
          {...prior,...values},prior,'before-save');
        if(proposed){
          const changed={...values};
          for(const [field,value] of Object.entries(proposed))
            if(!['Id','CreatedAt','LastModifiedDate','OwnerId','RecordTypeId'].includes(field)
              &&!Object.is(value,prior[field]))changed[field]=value;
          finalPrepared=await this.prepare(tenantId,userId,objectApi,changed,false,transactionClient,id,false,prior);
        }
      }
      const proposedValues={...prior,...values};
      const declaredTypes=new Map((await this.fields(tenantId,objectApi,transactionClient))
        .map(field=>[field.api_name,field.data_type]));
      for(const [field,value] of finalPrepared){
        if(field.startsWith('__'))continue;
        const type=declaredTypes.get(field);
        proposedValues[field]=value.reference_record_id??(
          type==='boolean'?value.value_boolean:
          ['number','currency','percent'].includes(type??'')
            ?(value.value_number===null||value.value_number===undefined?null:Number(value.value_number))
            :value.value_text);
      }
      const matches=await validateAndMatchRecord(this.declarativeRules,this.recordMatching,
        transactionClient,tenantId,userId,objectApi,proposedValues,prior,id,{
          stage:'update',now:new Date(),recordTypeId:finalPrepared.get('__RecordTypeId__')?.value_text
            ??(typeof prior.RecordTypeId==='string'?prior.RecordTypeId:null)
        });
      await write(transactionClient,finalPrepared,
        recordReadScope()?.generation===generation?locked.rows[0]:undefined);
      // Records read before this write (e.g. the prior values) are now out of date.
      forgetScopedRecords();
      await this.recordMatching.save(transactionClient,tenantId,objectApi,id,matches);
      if(this.recordTrigger&&await this.triggerMayRun(transactionClient,tenantId,objectApi,'updated','after-save')){
        const record=await this.get(tenantId,userId,objectApi,id,transactionClient);
        await this.recordTrigger(transactionClient,tenantId,userId,objectApi,'updated',record,prior,'after-save');
      }
    });
  }
  async history(tenantId:string,userId:string,objectApi:string,id:string){
    if(!uuid.test(id)||!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi))throw new Error('Invalid record reference');
    await this.rbac.require(tenantId,userId,objectApi,'read');
    await this.rbac.requireRecord(tenantId,userId,objectApi,id,'read');
    const found=await this.db.query('SELECT id FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=false',[tenantId,objectApi,id]);
    if(!found.rowCount)throw new Error('Record not found');
    const {rows}=await this.db.query<{id:string;field_api:string;changed_by:string;changed_at:Date;old_value:string|null;new_value:string|null}>(
      'SELECT h.id,h.field_api,h.changed_by,h.changed_at,h.old_value,h.new_value FROM md_record_history h '+
      'JOIN md_field_definitions f ON f.tenant_id=h.tenant_id AND f.object_api=h.object_api AND f.api_name=h.field_api '+
      'JOIN md_object_manager_settings settings ON settings.tenant_id=h.tenant_id AND settings.object_api=h.object_api '+
      'WHERE h.tenant_id=$1 AND h.object_api=$2 AND h.record_id=$3 AND f.track_history=true '+
      'AND settings.track_field_history=true AND f.data_type<>\'encryptedtext\' AND f.deleted_at IS NULL '+
      'ORDER BY h.changed_at DESC,h.id DESC LIMIT 100',
      [tenantId,objectApi,id]);
    const readable=new Map<string,boolean>();
    const history=[];
    for(const row of rows){
      if(!readable.has(row.field_api))readable.set(row.field_api,
        await this.rbac.allowed(tenantId,userId,objectApi+'.'+row.field_api,'read'));
      if(!readable.get(row.field_api))continue;
      history.push({id:row.id,fieldApiName:row.field_api,changedBy:row.changed_by,
        changedAt:new Date(row.changed_at).toISOString(),oldValue:row.old_value,newValue:row.new_value});
    }
    return {history};
  }
  /** Transfer record ownership without bypassing Object/Record permissions or tenant boundaries. */
  async transferOwner(tenantId:string,userId:string,objectApi:string,id:string,ownerId:string,ifUnmodifiedSince?:string){
    forgetScopedRecords();
    if(!uuid.test(id)||!uuid.test(ownerId)||!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi))
      throw new Error('Invalid record ownership');
    await this.rbac.require(tenantId,userId,objectApi,'edit');
    await this.rbac.require(tenantId,userId,objectApi+'.OwnerId','edit');
    let revisionDate:Date|undefined;
    if(ifUnmodifiedSince){
      revisionDate=new Date(ifUnmodifiedSince);
      if(!Number.isFinite(revisionDate.getTime()))throw new Error('Invalid record modification precondition');
    }
    return this.db.transaction(async client=>{
      const target=await client.query<{id:string;queue:boolean}>("SELECT id,false AS queue FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true UNION ALL SELECT q.queue_id,true AS queue FROM md_queue_objects q WHERE q.tenant_id=$1 AND q.queue_id=$2 AND q.object_api=$3",[tenantId,ownerId,objectApi]);
      if(!target.rowCount)throw new Error('Record owner not found');
      const found=await client.query<{updated_at:Date}>(
        "SELECT updated_at FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=false AND md_record_access($1,$4,id,'edit') FOR UPDATE",
        [tenantId,objectApi,id,userId]);
      if(!found.rows[0])throw new Error('Record not found');
      if(revisionDate&&new Date(found.rows[0].updated_at).getTime()>revisionDate.getTime()+999)
        throw new Error('Record has changed since it was loaded');
      const {rows}=await client.query<{owner_id:string;updated_at:Date}>(
        'UPDATE md_records SET owner_id=$4,owner_queue_id=$5,updated_at=now() WHERE tenant_id=$1 AND object_api=$2 AND id=$3 RETURNING COALESCE(owner_id,owner_queue_id) AS owner_id,updated_at',
        [tenantId,objectApi,id,target.rows[0].queue?null:ownerId,target.rows[0].queue?ownerId:null]);
      return {Id:id,OwnerId:rows[0].owner_id,LastModifiedDate:rows[0].updated_at};
    });
  }
  /** Retain business records and their dependent SQL rows for recoverable deletion. */
  private async removeRecordTree(client:PoolClient,tenantId:string,userId:string,objectApi:string,id:string,
    root:boolean,visiting:Set<string>,deletionGroupId:string,rootId:string){
    if(objectApi==='CashLedger')throw Error('CashLedger entries cannot be deleted; post a reversal');
    // Object setting "Records can't be deleted" (numbered documents): cancel them instead.
    const locked=await objectSetup<{label:string}>(client,'prevent-delete',tenantId,objectApi);
    if(locked.rows[0])throw Error(locked.rows[0].label+' records can\'t be deleted. Change the Status to Cancelled instead.');
    await this.lockObjectForWrite(client,tenantId,objectApi);
    const recordKey=JSON.stringify([objectApi,id]);
    if(visiting.has(recordKey))throw new Error('Cascading relationship record cycle detected');
    const record=await client.query<{id:string}>(root
      ?`SELECT id FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3
         AND is_deleted=false AND md_record_access($1,$4,id,'delete') FOR UPDATE`
      :`SELECT id FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3
         AND is_deleted=false FOR UPDATE`,
    root?[tenantId,objectApi,id,userId]:[tenantId,objectApi,id]);
    if(!record.rowCount){
      if(root)throw new Error('Record not found');
      return;
    }
    // A configured Master-Detail or Lookup Cascade is a platform-owned
    // consequence of deleting the parent. The actor must be authorised to
    // delete the root, but does not need separate visibility or delete grants
    // on every descendant. A direct child deletion still enters as root=true
    // and enforces the child record's normal permission/restriction policy.
    // This intentionally matches Salesforce cascade-delete behaviour.
    const affectedParents=await rollupParents(client,tenantId,objectApi,id);
    visiting.add(recordKey);
    const references=await registeredRelationships(client,tenantId,{recordId:id,objectApi});
    assertDeletionAllowed(references);
    const cascaded=new Set<string>();
    for(const reference of references){
      if(!shouldCascadeReference(reference))continue;
      const key=JSON.stringify([reference.object_api,reference.record_id]);
      if(cascaded.has(key))continue;
      cascaded.add(key);
      await this.removeRecordTree(client,tenantId,userId,reference.object_api,reference.record_id,
        false,visiting,deletionGroupId,rootId);
    }
    // Clear lookup links per SOURCE record, not per field. The native row is the
    // authoritative value, so do not clear a reference changed since it was listed.
    const lookupClears=new Map<string,{objectApi:string;recordId:string;fields:Set<string>}>();
    for(const reference of references){
      if(reference.relationship_type!=='Hierarchical'
        &&!(reference.relationship_type==='Lookup'&&(reference.delete_behavior??'Clear')==='Clear'))continue;
      await client.query(`INSERT INTO md_deleted_lookup_links
        (tenant_id,deletion_group_id,source_record_id,source_object_api,field_api,target_record_id)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [tenantId,deletionGroupId,reference.record_id,reference.object_api,reference.field_api,id]);
      const key=JSON.stringify([reference.object_api,reference.record_id]);
      let entry=lookupClears.get(key);
      if(!entry){
        entry={objectApi:reference.object_api,recordId:reference.record_id,fields:new Set()};
        lookupClears.set(key,entry);
      }
      entry.fields.add(reference.field_api);
    }
    const clearingMeta=new Map<string,Promise<NativeFieldsMetadata>>();
    for(const entry of lookupClears.values()){
      let metaPromise=clearingMeta.get(entry.objectApi);
      if(!metaPromise){
        metaPromise=this.nativeMeta(tenantId,entry.objectApi,client);
        clearingMeta.set(entry.objectApi,metaPromise);
      }
      const meta=await metaPromise;
      const {rows:current}=await client.query<{field_api:string;reference_record_id:string|null}>(`
        SELECT v.field_api,v.reference_record_id FROM md_records r
        ${readNativeValueRows(meta,'r')}
        WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3
          AND v.field_api=ANY($4::text[])`,
        [tenantId,entry.objectApi,entry.recordId,[...entry.fields]]);
      const clearedFields=current.filter(row=>row.reference_record_id===id)
        .map(row=>row.field_api);
      if(!clearedFields.length)continue;
      const changes=new Map<string,Storable>(clearedFields.map(field=>[field,{
        value_text:null,reference_record_id:null,is_unique:false,case_sensitive:false
      }] as [string,Storable]));
      await writeNativeValues(client,tenantId,entry.objectApi,entry.recordId,changes);
      await client.query('UPDATE md_records SET updated_at=now() WHERE tenant_id=$1 AND id=$2',
        [tenantId,entry.recordId]);
      await client.query(`INSERT INTO md_record_history
        (tenant_id,record_id,object_api,field_api,changed_by,old_value,new_value)
        SELECT $1,$2,$3,fields.field_api,$4,$5,NULL
        FROM unnest($6::text[]) AS fields(field_api)`,
        [tenantId,entry.recordId,entry.objectApi,userId,id,clearedFields]);
    }
    noteChangedObject(objectApi);
    await client.query(`UPDATE md_records SET is_deleted=true,deleted_at=now(),deleted_by=$4,
      deletion_group_id=$5,deletion_root_id=$6,updated_at=now()
      WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=false`,
      [tenantId,objectApi,id,userId,deletionGroupId,rootId]);
    await refreshRollups(client,tenantId,objectApi,affectedParents);
    visiting.delete(recordKey);
  }

  /** Object-level delete permission and record access are checked for the root. */
  async remove(tenantId:string,userId:string,objectApi:string,id:string,client?:PoolClient,ifUnmodifiedSince?:string):Promise<void> {
    if(setupObject(objectApi)){await changeSetupRecord(this.db,this.rbac,tenantId,userId,objectApi,null,id);return;}
    if(!recordReadScope())return this.soloScope(()=>
      this.remove(tenantId,userId,objectApi,id,client,ifUnmodifiedSince),false);
    forgetScopedRecords();
    if(objectApi==='CashLedger')throw Error('CashLedger entries cannot be deleted; post a reversal');
    if(!uuid.test(id)||!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi))
      throw new Error('Invalid record reference');
    const checkDate=ifUnmodifiedSince?new Date(ifUnmodifiedSince):null;
    if(checkDate&&!Number.isFinite(checkDate.getTime()))throw Error('Invalid record modification precondition');
    await this.requireObjectAccess(tenantId,userId,objectApi,'delete',[],client);
    const run=async(transactionClient:PoolClient)=>{
      await this.lockObjectForWrite(transactionClient,tenantId,objectApi);
      const locked=await transactionClient.query<{id:string;updated_at:Date}>(
        "SELECT id,updated_at FROM md_records WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=false AND md_record_access($1,$4,id,'delete') FOR UPDATE",
        [tenantId,objectApi,id,userId]);
      if(!locked.rowCount)throw new Error('Record not found');
      if(checkDate&&new Date(locked.rows[0].updated_at).getTime()>checkDate.getTime()+999)
        throw new Error('Record has changed since it was loaded');
      const deleteFlows=Boolean(this.recordTrigger)
        &&await this.triggerMayRun(transactionClient,tenantId,objectApi,'deleted','after-save');
      const prior=deleteFlows?await this.get(tenantId,userId,objectApi,id,transactionClient):null;
      const deletionGroupId=randomUUID();
      await this.removeRecordTree(transactionClient,tenantId,userId,objectApi,id,
        true,new Set(),deletionGroupId,id);
      forgetScopedRecords();
      await transactionClient.query(`INSERT INTO md_record_lifecycle_audit
        (tenant_id,record_id,object_api,deletion_group_id,actor_id,operation)
        VALUES($1,$2,$3,$4,$5,'delete')`,
        [tenantId,id,objectApi,deletionGroupId,userId]);
      if(this.recordTrigger&&deleteFlows)
        await this.recordTrigger(transactionClient,tenantId,userId,objectApi,'deleted',prior,prior,'after-save');
    };
    if(client)await run(client);
    else await this.db.transaction(run);
  }

  /** Deleted record metadata only; fields remain subject to normal Field permissions. */
  async recycleBin(tenantId:string,userId:string,objectApi:string,limit=50,offset=0){
    if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi)
      ||!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)
      throw new Error('Invalid Recycle Bin request');
    await this.rbac.require(tenantId,userId,objectApi,'read');
    await this.rbac.require(tenantId,userId,objectApi,'delete');
    const count=await this.db.query<{total:string}>(`
      SELECT count(*)::text AS total FROM md_records
      WHERE tenant_id=$1 AND object_api=$2 AND is_deleted=true
        AND deletion_root_id=id AND md_record_access($1,$3,id,'delete')`,
      [tenantId,objectApi,userId]);
    const {rows}=await this.db.query<{
      id:string;deleted_at:Date;deleted_by:string;deletion_group_id:string
    }>(`SELECT id,deleted_at,deleted_by,deletion_group_id FROM md_records
      WHERE tenant_id=$1 AND object_api=$2 AND is_deleted=true
        AND deletion_root_id=id AND md_record_access($1,$3,id,'delete')
      ORDER BY deleted_at DESC,id LIMIT $4 OFFSET $5`,
      [tenantId,objectApi,userId,limit,offset]);
    return {records:rows.map(row=>({
      Id:row.id,DeletedAt:new Date(row.deleted_at).toISOString(),
      DeletedBy:row.deleted_by,DeletionGroupId:row.deletion_group_id
    })),total:Number(count.rows[0]?.total??0)};
  }

  /** Recover the exact deletion group; never overwrite a subsequently edited lookup. */
  async restore(tenantId:string,userId:string,objectApi:string,id:string){
    forgetScopedRecords();
    if(!uuid.test(id)||!/^[A-Za-z][A-Za-z0-9_]*$/.test(objectApi))
      throw new Error('Invalid record reference');
    await this.rbac.require(tenantId,userId,objectApi,'create');
    await this.rbac.require(tenantId,userId,objectApi,'delete');
    return this.db.transaction(async client=>{
      await this.lockObjectForWrite(client,tenantId,objectApi);
      const root=await client.query<{deletion_group_id:string;deletion_root_id:string}>(`
        SELECT deletion_group_id,deletion_root_id FROM md_records
        WHERE tenant_id=$1 AND object_api=$2 AND id=$3 AND is_deleted=true
          AND md_record_access($1,$4,id,'delete') FOR UPDATE`,
        [tenantId,objectApi,id,userId]);
      const record=root.rows[0];
      if(!record)throw new Error('Deleted record not found or unavailable');
      if(record.deletion_root_id!==id)throw new Error('Restore the deleted parent record');
      const {rows}=await client.query<{id:string;object_api:string}>(`
        SELECT id,object_api FROM md_records
        WHERE tenant_id=$1 AND deletion_group_id=$2 AND is_deleted=true
        ORDER BY object_api,id FOR UPDATE`,[tenantId,record.deletion_group_id]);
      // Restore never bypasses Object and Record permissions for cascaded detail records.
      for(const item of rows){
        await this.rbac.require(tenantId,userId,item.object_api,'create');
        await this.rbac.require(tenantId,userId,item.object_api,'delete');
        await this.rbac.requireRecord(tenantId,userId,item.object_api,item.id,'delete');
      }
      // A deleted master outside this group must not be resurrected. Resolve
      // each affected Object through its validated native metadata, then check
      // all Objects in one SQL query (not one query per record or field).
      const groupObjects=[...new Set(rows.map(row=>row.object_api))];
      const externalParts=await Promise.all(groupObjects.map(async (name,index)=>{
        const meta=await this.nativeMeta(tenantId,name,client);
        return `SELECT 1 FROM md_records r
          ${readNativeValueRows(meta,'r')}
          JOIN md_field_definitions f ON f.tenant_id=r.tenant_id
            AND f.object_api=r.object_api AND f.api_name=v.field_api
            AND f.relationship_type='Master-Detail' AND f.deleted_at IS NULL
          JOIN md_records parent ON parent.tenant_id=r.tenant_id
            AND parent.id=v.reference_record_id
          WHERE r.tenant_id=$1 AND r.object_api=$${index+4}
            AND r.id=ANY($2::uuid[])
            AND parent.is_deleted=true
            AND parent.deletion_group_id IS DISTINCT FROM $3::uuid`;
      }));
      const external=externalParts.length?await client.query(`
        SELECT 1 FROM (${externalParts.join(' UNION ALL ')}) blocked_masters LIMIT 1`,
        [tenantId,rows.map(row=>row.id),record.deletion_group_id,...groupObjects]
      ):{rowCount:0};
      if(external.rowCount)throw new Error('Restore the master record first');
      // md_records is authoritative for deletion state; its native-row trigger
      // restores is_deleted at the same time, without touching EAV flags.
      await client.query(`UPDATE md_records SET is_deleted=false,deleted_at=NULL,deleted_by=NULL,
        deletion_group_id=NULL,deletion_root_id=NULL,updated_at=now()
        WHERE tenant_id=$1 AND deletion_group_id=$2 AND is_deleted=true`,
        [tenantId,record.deletion_group_id]);
      const {rows:links}=await client.query<{
        source_record_id:string;source_object_api:string;field_api:string;target_record_id:string
      }>(`SELECT source_record_id,source_object_api,field_api,target_record_id
        FROM md_deleted_lookup_links WHERE tenant_id=$1 AND deletion_group_id=$2`,
        [tenantId,record.deletion_group_id]);
      const restoreBySource=new Map<string,{
        objectApi:string;recordId:string;targets:Map<string,string>
      }>();
      for(const link of links){
        const resource=link.source_object_api+'.'+link.field_api;
        if(!await this.rbac.allowed(tenantId,userId,link.source_object_api,'edit')
          ||!await this.rbac.allowed(tenantId,userId,resource,'edit'))continue;
        try {
          await this.rbac.requireRecord(tenantId,userId,link.source_object_api,link.source_record_id,'edit');
        } catch {continue;}
        // Only recover into a live source when the target and field still match.
        const valid=await client.query(`SELECT 1 FROM md_records source
          JOIN md_records target ON target.tenant_id=source.tenant_id
            AND target.id=$5::uuid AND target.is_deleted=false
          JOIN md_field_definitions field ON field.tenant_id=source.tenant_id
            AND field.object_api=source.object_api AND field.api_name=$4
            AND field.related_object=target.object_api AND field.deleted_at IS NULL
          WHERE source.tenant_id=$1 AND source.id=$2 AND source.object_api=$3
            AND source.is_deleted=false`,
          [tenantId,link.source_record_id,link.source_object_api,link.field_api,link.target_record_id]);
        if(!valid.rowCount)continue;
        const key=JSON.stringify([link.source_object_api,link.source_record_id]);
        let entry=restoreBySource.get(key);
        if(!entry){
          entry={objectApi:link.source_object_api,recordId:link.source_record_id,targets:new Map()};
          restoreBySource.set(key,entry);
        }
        if(!entry.targets.has(link.field_api))entry.targets.set(link.field_api,link.target_record_id);
      }
      const restoringMeta=new Map<string,Promise<NativeFieldsMetadata>>();
      for(const entry of restoreBySource.values()){
        let metaPromise=restoringMeta.get(entry.objectApi);
        if(!metaPromise){
          metaPromise=this.nativeMeta(tenantId,entry.objectApi,client);
          restoringMeta.set(entry.objectApi,metaPromise);
        }
        const meta=await metaPromise;
        const {rows:current}=await client.query<{
          field_api:string;value_text:string|null;reference_record_id:string|null
        }>(`SELECT v.field_api,v.value_text,v.reference_record_id FROM md_records r
          ${readNativeValueRows(meta,'r')}
          WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.id=$3
            AND v.field_api=ANY($4::text[])`,
          [tenantId,entry.objectApi,entry.recordId,[...entry.targets.keys()]]);
        const existing=new Map(current.map(row=>[row.field_api,row]));
        const recovered=[...entry.targets].filter(([field])=>{
          const value=existing.get(field);
          return !value||(value.reference_record_id===null&&(value.value_text===null||value.value_text===''));
        });
        if(!recovered.length)continue;
        // One UPDATE on the source's native row, even if multiple links recover.
        const values=new Map<string,Storable>(recovered.map(([field,target])=>[field,{
          value_text:'',reference_record_id:target,is_unique:false,case_sensitive:false
        }] as [string,Storable]));
        await writeNativeValues(client,tenantId,entry.objectApi,entry.recordId,values);
        await client.query(`DELETE FROM md_deleted_lookup_links
          WHERE tenant_id=$1 AND deletion_group_id=$2 AND source_record_id=$3
            AND field_api=ANY($4::text[])`,
          [tenantId,record.deletion_group_id,entry.recordId,recovered.map(([field])=>field)]);
        await client.query('UPDATE md_records SET updated_at=now() WHERE tenant_id=$1 AND object_api=$2 AND id=$3',
          [tenantId,entry.objectApi,entry.recordId]);
        const sourceParents=await rollupParents(client,tenantId,entry.objectApi,entry.recordId);
        await refreshRollups(client,tenantId,entry.objectApi,sourceParents);
        await client.query(`INSERT INTO md_record_history
          (tenant_id,record_id,object_api,field_api,changed_by,old_value,new_value)
          SELECT $1,$2,$3,links.field_api,$4,NULL,links.target_id
          FROM unnest($5::text[],$6::text[]) AS links(field_api,target_id)`,
          [tenantId,entry.recordId,entry.objectApi,userId,
            recovered.map(([field])=>field),recovered.map(([,target])=>target)]);
      }
      // Keep unresolved recovery links for privileged/manual reconciliation.
      // Never discard them when a source Field or the user's edit rights have changed.
      const outstanding=await client.query<{total:number}>(`SELECT count(*)::integer AS total
        FROM md_deleted_lookup_links WHERE tenant_id=$1 AND deletion_group_id=$2`,
        [tenantId,record.deletion_group_id]);
      for(const restored of rows){
        const parents=await rollupParents(client,tenantId,restored.object_api,restored.id);
        await refreshRollups(client,tenantId,restored.object_api,parents);
      }
      await client.query(`INSERT INTO md_record_lifecycle_audit
        (tenant_id,record_id,object_api,deletion_group_id,actor_id,operation)
        VALUES($1,$2,$3,$4,$5,'restore')`,
        [tenantId,id,objectApi,record.deletion_group_id,userId]);
      return {restored:rows.length,unresolvedLookupLinks:outstanding.rows[0]?.total??0};
    }).catch((error:unknown)=>{
      if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')
        throw new Error('Restore conflicts with an existing unique field value');
      throw error;
    });
  }
}
