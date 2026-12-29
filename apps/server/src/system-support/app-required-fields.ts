import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {ObjectDefinitionService} from '../system-files/object-definition.js';
import {fieldTypeConversionSupported,fieldTypeSignature} from '../field-engine/FieldTypeMigration.js';

/**
 * App field seeder (AppExchange apps).
 *
 * Publish: every Object and field the app's pages and flows use is listed, with its full
 * definition (never records). Fields those fields need are listed too: a lookup's target
 * Object, a formula's fields, a roll-up's child fields, a picklist's controlling field.
 *
 * Install: each listed Object / field is upserted into the tenant. Already there: left as it
 * is. Missing: created. Then every listed field is locked for that app (md_app_field_locks):
 * while the app is installed it cannot be deleted or changed to another type (API names can
 * never be renamed). Uninstalling the app deletes its installation row, which removes the locks.
 */
export type RequiredField=Record<string,unknown>&{apiName:string;dataType:string};
export type RequiredObject={apiName:string;label:string;kind:string;fields:RequiredField[]};
type SourceField=Record<string,unknown>&{apiName:string;dataType?:string;
 relationship?:{targetObject?:string}|null;formula?:{expression?:string}|null;
 rollup?:{childObject?:string|null;relationshipField?:string|null;sourceField?:string|null;filters?:unknown}|null;
 controllerFieldApiName?:string;picklistValues?:unknown;picklistRestricted?:unknown};
export type SourceObject={apiName:string;label?:string;kind?:string;fields?:readonly SourceField[]};

const IDENT=/[A-Za-z_][A-Za-z0-9_]*/g;
const CHAIN=/[$@]?[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+/g;
const isRecord=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

function strings(value:unknown,out:string[]=[],depth=0):string[]{
 if(depth>40)return out;
 if(typeof value==='string')out.push(value);
 else if(Array.isArray(value))for(const item of value)strings(item,out,depth+1);
 else if(isRecord(value))for(const item of Object.values(value))strings(item,out,depth+1);
 return out;
}

/** Base type of a field type label: "Text(80)" and "Text(255)" are both Text. */
export const baseFieldType=(dataType:unknown)=>String(dataType??'').replace(/\(.*$/,'').trim().toLowerCase();

/** Every Object and field the pages / flows use, plus what those fields need. */
export function collectAppRequiredFields(input:{pages?:readonly unknown[];flows?:readonly unknown[]},
 objects:readonly SourceObject[]):RequiredObject[]{
 const byName=new Map(objects.map(o=>[o.apiName,o]));
 const fieldOf=(object:string,field:string)=>byName.get(object)?.fields?.find(f=>f.apiName===field);
 const wanted=new Map<string,Set<string>>();
 const queue:Array<[string,string]>=[];
 const useObject=(object:string)=>{if(byName.has(object)&&!wanted.has(object))wanted.set(object,new Set());};
 const use=(object:string,field:string)=>{
  if(!fieldOf(object,field))return;
  useObject(object);
  const set=wanted.get(object)!;
  if(!set.has(field)){set.add(field);queue.push([object,field]);}
 };
 /** Object.Field, Object.Lookup.Field, @ThisTenant.Object.Field, $Record.Field. */
 const chains=(texts:readonly string[],context?:string)=>{
  for(const text of texts)for(const [match] of text.matchAll(CHAIN)){
   const parts=match.replace(/^[$@]/,'').split('.');
   let start=parts.findIndex(part=>byName.has(part));
   let object:string|undefined;
   if(start>=0)object=parts[start];
   else if(context&&/^\$?Record(__Prior)?$/.test(parts[0])){object=context;start=0;}
   if(!object)continue;
   useObject(object);
   for(const part of parts.slice(start+1)){
    const field=fieldOf(object,part);
    if(!field)break;
    use(object,part);
    const target=field.relationship?.targetObject;
    if(!target||!byName.has(target))break;
    object=target;
   }
  }
 };
 /** A component (or flow) bound to an Object: field names it mentions are that Object's fields. */
 const unit=(value:unknown,context?:string)=>{
  const texts=strings(value);
  const tokens=new Set(texts.flatMap(text=>text.match(IDENT)??[]));
  const bound=new Set([...tokens].filter(token=>byName.has(token)));
  if(context&&byName.has(context))bound.add(context);
  for(const object of bound){
   useObject(object);
   for(const field of byName.get(object)?.fields??[])if(tokens.has(field.apiName))use(object,field.apiName);
  }
  chains(texts,context);
 };
 for(const page of input.pages??[]){
  if(!isRecord(page))continue;
  const target=typeof page.targetObject==='string'?page.targetObject:undefined;
  const layouts=Array.isArray(page.layouts)?page.layouts.filter(isRecord):[];
  for(const list of [page.components,...layouts.map(layout=>layout.components)])
   if(Array.isArray(list))for(const component of list)unit(component,target);
  const {components:_components,layouts:_layouts,...rest}=page;
  unit(rest,target);
 }
 for(const flow of input.flows??[])
  if(isRecord(flow))unit(flow,typeof flow.triggerObject==='string'?flow.triggerObject:undefined);
 // What the used fields need in turn.
 while(queue.length){
  const [object,name]=queue.shift()!;
  const field=fieldOf(object,name)!;
  const target=field.relationship?.targetObject;
  if(target)useObject(target);
  if(field.controllerFieldApiName)use(object,field.controllerFieldApiName);
  if(field.formula?.expression){
   const expression=field.formula.expression;
   for(const token of expression.match(IDENT)??[])use(object,token);
   chains([expression],object);
  }
  const rollup=field.rollup;
  if(rollup?.childObject){
   useObject(rollup.childObject);
   if(rollup.relationshipField)use(rollup.childObject,rollup.relationshipField);
   if(rollup.sourceField)use(rollup.childObject,rollup.sourceField);
   for(const token of strings(rollup.filters).flatMap(text=>text.match(IDENT)??[]))use(rollup.childObject,token);
  }
 }
 return [...wanted.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([apiName,names])=>{
  const object=byName.get(apiName)!;
  return {apiName,label:String(object.label||apiName),kind:String(object.kind||'Custom Object'),
   fields:(object.fields??[]).filter(f=>names.has(f.apiName)).map(({id:_id,...field})=>field as RequiredField)
    .sort((a,b)=>a.apiName.localeCompare(b.apiName))};
 });
}

export function parseRequiredObjects(value:unknown):RequiredObject[]{
 if(!Array.isArray(value))return [];
 return value.filter((item):item is RequiredObject=>isRecord(item)&&typeof item.apiName==='string'
  &&Array.isArray(item.fields)&&item.fields.every(f=>isRecord(f)&&typeof f.apiName==='string'));
}

/**
 * A field both the tenant and the package have. Undefined: really different types. Otherwise the size
 * to keep, never smaller than either side's (null = no limit), and whether the tenant's must grow.
 * Sizes are checked on save only, so growing one changes no stored value.
 */
export function mergedFieldSize(tenantType:string,packageType:string){
 const mine=fieldTypeSignature(tenantType),theirs=fieldTypeSignature(packageType);
 const size={maxLength:mine.maxLength,precision:mine.precision,scale:mine.scale};
 if(tenantType===packageType)return {...size,grows:false};
 if(mine.dataType!==theirs.dataType)return undefined;
 if(mine.dataType==='text'){
  const maxLength=mine.maxLength===null||theirs.maxLength===null?null:Math.max(mine.maxLength,theirs.maxLength);
  return {...size,maxLength,grows:maxLength!==mine.maxLength};
 }
 if(!['number','currency','percent'].includes(mine.dataType))return undefined;
 if(mine.precision===null||theirs.precision===null)
  return {...size,precision:null,scale:null,grows:mine.precision!==null};
 const scale=Math.max(mine.scale??0,theirs.scale??0);
 const whole=Math.max(mine.precision-(mine.scale??0),theirs.precision-(theirs.scale??0));
 // Past the widest a field can be, the tenant's own size stays.
 if(whole+scale>18)return {...size,grows:false};
 return {...size,precision:whole+scale,scale,grows:whole+scale!==mine.precision||scale!==mine.scale};
}

const NUMERIC=new Set(['number','currency','percent']);
const PLAIN=new Set(['text','textarea','longtext','richtext','email','phone','url','picklist','multipicklist',
 'number','currency','percent','boolean','date','datetime','time']);
/**
 * Fields the tenant has with another type that install may safely change to the app's: a list of
 * numbers becoming a number (VAT rates 20 / 5 / 0), or any plain field while its Object holds no
 * records. Everything else stays a conflict for the tenant to decide.
 */
export async function fieldTypeChanges(db:Pick<SqlPersistence,'query'>,tenant:string,
 wanted:readonly {apiName:string;fields:readonly {apiName:string;dataType?:unknown}[]}[],
 current:readonly SourceObject[]):Promise<Set<string>>{
 const byName=new Map(current.map(o=>[o.apiName,o]));
 const candidates:Array<{object:string;name:string;always:boolean}>=[];
 for(const object of wanted)for(const field of object.fields){
  const prior=byName.get(object.apiName)?.fields?.find(f=>f.apiName===field.apiName);
  if(!prior||mergedFieldSize(String(prior.dataType),String(field.dataType)))continue;
  const from=fieldTypeSignature(String(prior.dataType)).dataType,to=fieldTypeSignature(String(field.dataType)).dataType;
  if(from===to||!PLAIN.has(from)||!PLAIN.has(to)||prior.controllerFieldApiName
   ||!fieldTypeConversionSupported(String(prior.dataType),String(field.dataType)))continue;
  const values=prior.picklistValues;
  candidates.push({object:object.apiName,name:object.apiName+'.'+field.apiName,always:from==='picklist'&&NUMERIC.has(to)
   &&prior.picklistRestricted!==false&&Array.isArray(values)&&values.length>0
   &&values.every(value=>typeof value==='string'&&/^\d{1,9}(\.\d{1,2})?$/.test(value))});
 }
 const asked=[...new Set(candidates.filter(item=>!item.always).map(item=>item.object))];
 const used=new Set(asked.length?(await db.query<{object_api:string}>(`SELECT o AS object_api FROM unnest($2::text[]) o
  WHERE EXISTS(SELECT 1 FROM md_records r WHERE r.tenant_id=$1 AND r.object_api=o)`,[tenant,asked]))
  .rows.map(row=>row.object_api):[]);
 return new Set(candidates.filter(item=>item.always||!used.has(item.object)).map(item=>item.name));
}
/** Change a field to the app's type; its stored values are converted, and checked, with it. */
export async function changeFieldType(definitions:Pick<ObjectDefinitionService,'updateField'>,
 db:Pick<SqlPersistence,'query'>,tenant:string,object:string,label:string,field:RequiredField,user:string){
 const to=fieldTypeSignature(String(field.dataType));
 const open=NUMERIC.has(to.dataType)&&to.precision===null;
 await definitions.updateField(tenant,object,field.apiName,{label,
  // Values are converted to a stated size; a type without one has its limit lifted afterwards.
  dataType:open?String(field.dataType)+'(18, 2)':field.dataType,defaultValue:null,
  ...(Array.isArray(field.picklistValues)?{picklistValues:field.picklistValues,picklistRestricted:field.picklistRestricted}:{})},user);
 if(open)await db.query(`UPDATE md_field_definitions SET precision=NULL,scale=NULL
  WHERE tenant_id=$1 AND object_api=$2 AND api_name=$3 AND deleted_at IS NULL`,[tenant,object,field.apiName]);
}

/**
 * The app in the tenant's own spelling. Names are unique whatever their letter case, but are read
 * exactly: an app that says VATRate would find nothing in a tenant whose field is VatRate. Such names
 * are written the tenant's way everywhere in the app (Objects, pages, flows, rights).
 */
export async function inTenantSpelling<T>(db:Pick<SqlPersistence,'query'>,tenant:string,value:T,
 objects:readonly {apiName:string;fields:readonly {apiName:string}[]}[]):Promise<{value:T;changed:boolean}>{
 const wanted=new Map(objects.flatMap(o=>o.fields.map(f=>[(o.apiName+'.'+f.apiName).toLowerCase(),f.apiName] as const)));
 const {rows}=await db.query<{key:string;api_name:string}>(`SELECT lower(object_api||'.'||api_name) AS key,api_name
  FROM md_field_definitions WHERE tenant_id=$1 AND deleted_at IS NULL AND object_api=ANY($2::text[])`,
  [tenant,[...new Set(objects.map(o=>o.apiName))]]);
 const names=new Map<string,string>();
 for(const row of rows){
  const mine=wanted.get(row.key);
  if(mine&&mine!==row.api_name)names.set(mine,row.api_name);
 }
 if(!names.size)return {value,changed:false};
 // API names are letters, digits and _ only, so nothing in them is special to a pattern.
 const pattern=new RegExp('(?<![A-Za-z0-9_])(?:'+[...names.keys()].join('|')+')(?![A-Za-z0-9_])','g');
 const write=(input:unknown):unknown=>typeof input==='string'?input.replace(pattern,name=>names.get(name)!)
  :Array.isArray(input)?input.map(write)
  :isRecord(input)?Object.fromEntries(Object.entries(input).map(([key,item])=>[key.replace(pattern,name=>names.get(name)!),write(item)]))
  :input;
 return {value:write(value) as T,changed:true};
}

/** What install will do: Objects / fields it adds, and fields the tenant has with another type. */
export function requiredFieldsPlan(required:readonly RequiredObject[],current:readonly SourceObject[]){
 const byName=new Map(current.map(o=>[o.apiName,o]));
 const createObjects:string[]=[],addFields:string[]=[];
 const conflicts:Array<{type:string;apiName:string;reason:string}>=[];
 for(const object of required){
  const existing=byName.get(object.apiName);
  if(!existing){
   if(object.kind==='System Object')conflicts.push({type:'object',apiName:object.apiName,
    reason:'This app needs the System Object '+object.apiName+', which this company does not have'});
   else createObjects.push(object.apiName);
  }
  for(const field of object.fields){
   const prior=existing?.fields?.find(f=>f.apiName===field.apiName);
   if(!prior)addFields.push(object.apiName+'.'+field.apiName);
   else if(baseFieldType(prior.dataType)!==baseFieldType(field.dataType))
    conflicts.push({type:'field',apiName:object.apiName+'.'+field.apiName,
     reason:'This company has this field as '+String(prior.dataType)+'; the app needs '+field.dataType});
  }
 }
 return {createObjects,addFields,conflicts};
}

/** Upsert: create missing Objects / fields, leave existing ones as they are. */
export async function ensureAppRequiredFields(definitions:ObjectDefinitionService,tenant:string,
 required:readonly RequiredObject[]):Promise<{createdObjects:string[];addedFields:string[];skippedFields:string[]}>{
 const list=async()=>await definitions.list(tenant) as unknown as SourceObject[];
 const plan=requiredFieldsPlan(required,await list());
 if(plan.conflicts.length)throw new Error('App cannot be installed: '+plan.conflicts.map(c=>c.reason+' ('+c.apiName+')').join('; '));
 for(const name of plan.createObjects){
  const object=required.find(o=>o.apiName===name)!;
  await definitions.create(tenant,object.apiName,object.label,[]);
 }
 const current=new Map((await list()).map(o=>[o.apiName,new Set((o.fields??[]).map(f=>f.apiName))]));
 const {added,skipped}=await addFieldsInOrder(definitions,tenant,required.flatMap(o=>
  o.fields.filter(f=>!current.get(o.apiName)?.has(f.apiName)).map(field=>({object:o.apiName,field}))));
 return {createdObjects:plan.createObjects,addedFields:added,skippedFields:skipped};
}

export type PendingField={object:string;field:RequiredField};
/**
 * Add fields of any number of Objects, whatever they need of each other. A roll-up needs its child's
 * lookup and amount, a formula its fields, a dependent picklist its controller, and they can be on
 * different Objects. So: plain fields first, then lookups, then the rest, trying again while any is
 * added. Every field left over is named with its own reason.
 * A formula or roll-up that cannot work here (it reads something this tenant does not have) is
 * skipped and reported: it holds no data, and one must not stop a whole app.
 */
export async function addFieldsInOrder(definitions:Pick<ObjectDefinitionService,'addField'|'addPlainFields'>,tenant:string,
 items:readonly PendingField[]):Promise<{added:string[];skipped:string[]}>{
 const computed=(f:RequiredField)=>/^(roll-up summary|rollup|formula)/.test(baseFieldType(f.dataType))
  ||isRecord(f.rollup)||isRecord(f.formula);
 const rank=(f:RequiredField)=>computed(f)?3:typeof f.controllerFieldApiName==='string'?2
  :isRecord(f.relationship)||typeof f.relatedObject==='string'?1:0;
 let pending=items.map(item=>({...item,reason:''})).sort((a,b)=>rank(a.field)-rank(b.field));
 const added=[...await definitions.addPlainFields(tenant,items)],done=new Set(added);
 pending=pending.filter(item=>!done.has(item.object+'.'+item.field.apiName));
 while(pending.length){
  const failed:typeof pending=[];
  for(const item of pending){
   const {field}=item;
   const target=isRecord(field.relationship)&&typeof field.relationship.targetObject==='string'
    ?field.relationship.targetObject:typeof field.relatedObject==='string'?field.relatedObject:undefined;
   try{
    await definitions.addField(tenant,item.object,field.apiName,String(field.dataType),target,
     typeof field.label==='string'?field.label:undefined,field);
    added.push(item.object+'.'+field.apiName);
   }catch(error){failed.push({...item,reason:error instanceof Error?error.message:String(error)});}
  }
  if(failed.length===pending.length)break;
  pending=failed;
 }
 const name=(item:typeof pending[number])=>item.object+'.'+item.field.apiName+': '+item.reason;
 const stopping=pending.filter(item=>!computed(item.field));
 if(stopping.length)throw new Error('App fields could not be added. '+stopping.map(name).join('; '));
 return {added,skipped:pending.map(name)};
}

/** Lock the app's fields in this tenant (replaces the app's previous locks). */
export async function lockAppRequiredFields(db:SqlPersistence,tenant:string,appId:string,
 required:readonly RequiredObject[]):Promise<void>{
 await db.query('DELETE FROM md_app_field_locks WHERE tenant_id=$1 AND app_id=$2',[tenant,appId]);
 const objects=required.map(o=>o.apiName);
 const fields=required.flatMap(o=>o.fields.map(f=>[o.apiName,f.apiName]));
 if(objects.length)await db.query(`INSERT INTO md_app_field_locks(tenant_id,app_id,object_api,field_api)
  SELECT $1,$2,o,'' FROM unnest($3::text[]) o ON CONFLICT DO NOTHING`,[tenant,appId,objects]);
 if(fields.length)await db.query(`INSERT INTO md_app_field_locks(tenant_id,app_id,object_api,field_api)
  SELECT $1,$2,o,n FROM unnest($3::text[],$4::text[]) AS t(o,n) ON CONFLICT DO NOTHING`,[tenant,appId,fields.map(f=>f[0]),fields.map(f=>f[1])]);
}

/**
 * Locks: field_api '' = the whole Object. The triggers are the guard for every path
 * (Object Manager, API, migrations): a locked field cannot be deleted, renamed or change
 * type, and a locked Object cannot be deleted or renamed, while the app is installed.
 * The FK cascade removes the locks when the app is uninstalled.
 */
export const APP_FIELD_LOCK_DDL=`
ALTER TABLE md_app_package_manifests ADD COLUMN IF NOT EXISTS required_fields jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS md_app_field_locks(
 tenant_id uuid NOT NULL, app_id uuid NOT NULL, object_api text NOT NULL, field_api text NOT NULL DEFAULT '',
 PRIMARY KEY(tenant_id,app_id,object_api,field_api),
 FOREIGN KEY(tenant_id,app_id) REFERENCES md_app_installations(tenant_id,app_id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS md_app_field_locks_field ON md_app_field_locks(tenant_id,object_api,field_api);
CREATE OR REPLACE FUNCTION md_app_lock_holder(t uuid,o text,f text) RETURNS text LANGUAGE sql STABLE AS $lock$
 SELECT COALESCE(m.label,a.label,a.api_name) FROM md_app_field_locks l
 JOIN md_apps a ON a.id=l.app_id
 LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=l.tenant_id AND m.app_id=l.app_id
 WHERE l.tenant_id=t AND l.object_api=o AND l.field_api=f ORDER BY 1 LIMIT 1
$lock$;
CREATE OR REPLACE FUNCTION md_protect_app_fields() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE holder text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL
  AND NEW.api_name IS NOT DISTINCT FROM OLD.api_name AND NEW.object_api IS NOT DISTINCT FROM OLD.object_api
  AND NEW.data_type IS NOT DISTINCT FROM OLD.data_type THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND OLD.deleted_at IS NOT NULL THEN RETURN OLD; END IF;
 holder:=md_app_lock_holder(OLD.tenant_id,OLD.object_api,OLD.api_name);
 IF holder IS NOT NULL THEN
  RAISE EXCEPTION 'Field %.% is used by the installed app %. Uninstall the app first.',OLD.object_api,OLD.api_name,holder
   USING ERRCODE='check_violation';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS md_protect_app_fields ON md_field_definitions;
CREATE TRIGGER md_protect_app_fields BEFORE UPDATE OR DELETE ON md_field_definitions
 FOR EACH ROW EXECUTE FUNCTION md_protect_app_fields();
CREATE OR REPLACE FUNCTION md_protect_app_objects() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE holder text;
BEGIN
 IF TG_OP='UPDATE' AND (OLD.deleted_at IS NOT NULL OR (NEW.deleted_at IS NULL
  AND NEW.api_name IS NOT DISTINCT FROM OLD.api_name)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND OLD.deleted_at IS NOT NULL THEN RETURN OLD; END IF;
 holder:=md_app_lock_holder(OLD.tenant_id,OLD.api_name,'');
 IF holder IS NOT NULL THEN
  RAISE EXCEPTION 'Object % is used by the installed app %. Uninstall the app first.',OLD.api_name,holder
   USING ERRCODE='check_violation';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS md_protect_app_objects ON md_object_definitions;
CREATE TRIGGER md_protect_app_objects BEFORE UPDATE OR DELETE ON md_object_definitions
 FOR EACH ROW EXECUTE FUNCTION md_protect_app_objects();
`;
