import {cachedMetadata} from './metadata-cache.js';
import {recordReadScope} from './record-read-scope.js';
import {recordWriteListeners} from './record-write-listeners.js';
/**
 * Which Objects one page action really changed, and which others show a value worked out from them.
 *
 * After a tap the page's held lists were ALL read again (about thirty on a till: cash counts,
 * invoices, timesheets, staff), because a roll-up or a Flow may change an Object the action does
 * not name. Nothing is guessed here instead: every record table a statement of this action's
 * transaction wrote is noted (record-read-scope.ts), whoever wrote it - the action, a roll-up, a
 * Flow - and an Object whose formula fields read a changed Object counts as changed too.
 */
type Sql={query:<T extends Record<string,unknown>>(sql:string,params?:readonly unknown[])=>Promise<{rows:T[]}>};
export type ObjectLinks={
 /** Record table -> Object. */
 tables:ReadonlyMap<string,string>;
 /** Object name in small letters -> the Object. */
 names:ReadonlyMap<string,string>;
 /** Object -> lookup field -> the Object it points at. */
 lookups:ReadonlyMap<string,ReadonlyMap<string,string>>;
 /** Object -> the other Objects its formula fields read. */
 formulaSources:ReadonlyMap<string,ReadonlySet<string>>;
 /** Object -> the child Objects its roll-up fields total. */
 rollupSources:ReadonlyMap<string,ReadonlySet<string>>;
};
// A save of any Object locks it first: noted even when the save writes no field value.
recordWriteListeners.add((_tenantId,objectApi)=>{recordReadScope()?.objects.add(objectApi);});

type FieldRow={object_api:string;api_name:string;data_type:string;related_object:string|null;formula_expression:string|null;rollup_child_object:string|null};
/** The Objects an expression reads across lookups (Product.Category.Name), or by name. */
function sourcesOf(object:string,expression:string,lookups:ReadonlyMap<string,ReadonlyMap<string,string>>,
 names:ReadonlySet<string>):Set<string>{
 const out=new Set<string>();
 for(const [path] of expression.matchAll(/[A-Za-z][A-Za-z0-9_]*(?:\s*\.\s*[A-Za-z][A-Za-z0-9_]*)*/g)){
  const parts=path.split('.').map(part=>part.trim());
  for(const part of parts)if(names.has(part)&&part!==object)out.add(part);
  let at:string|undefined=object;
  for(const part of parts.slice(0,-1)){
   at=at&&(lookups.get(at)?.get(part)??lookups.get(at)?.get(part.replace(/__r$/,'')));
   if(!at)break;
   out.add(at);
  }
 }
 return out;
}
/** Read once per tenant; any metadata write drops it (metadata-cache.ts). */
export function objectLinks(db:Sql,tenantId:string):Promise<ObjectLinks>{
 return cachedMetadata('object-links\u0000'+tenantId,async()=>{
  const native=await db.query<{object_api:string;table_name:string}>(
   'SELECT object_api,table_name FROM md_native_objects WHERE tenant_id=$1',[tenantId]);
  const fields=await db.query<FieldRow>(`SELECT object_api,api_name,data_type,related_object,formula_expression,rollup_child_object
   FROM md_field_definitions WHERE tenant_id=$1 AND deleted_at IS NULL
   AND (related_object IS NOT NULL OR data_type IN('formula','rollup'))`,[tenantId]);
  const lookups=new Map<string,Map<string,string>>();
  for(const row of fields.rows)if(row.related_object&&row.data_type==='reference'){
   if(!lookups.has(row.object_api))lookups.set(row.object_api,new Map());
   lookups.get(row.object_api)!.set(row.api_name,row.related_object);
  }
  const names=new Set(native.rows.map(row=>row.object_api));
  const formulaSources=new Map<string,Set<string>>();
  for(const row of fields.rows)if(row.data_type==='formula'&&row.formula_expression){
   const found=sourcesOf(row.object_api,row.formula_expression,lookups,names);
   if(!formulaSources.has(row.object_api))formulaSources.set(row.object_api,new Set());
   for(const name of found)formulaSources.get(row.object_api)!.add(name);
  }
  const rollupSources=new Map<string,Set<string>>();
  for(const row of fields.rows)if(row.rollup_child_object){
   if(!rollupSources.has(row.object_api))rollupSources.set(row.object_api,new Set());
   rollupSources.get(row.object_api)!.add(row.rollup_child_object);
  }
  return {tables:new Map(native.rows.map(row=>[row.table_name.toLowerCase(),row.object_api])),lookups,formulaSources,rollupSources,
   names:new Map(native.rows.map(row=>[row.object_api.toLowerCase(),row.object_api]))};
 });
}
/** `out` and every Object that shows something worked out from one of them. */
function withSources(out:Set<string>,...sources:Array<ReadonlyMap<string,ReadonlySet<string>>>):Set<string>{
 for(let size=-1;size!==out.size;){
  size=out.size;
  for(const map of sources)for(const [object,from] of map)
   if(!out.has(object)&&[...from].some(source=>out.has(source)))out.add(object);
 }
 return out;
}
/** Objects saved somewhere else, with those whose formulas or roll-ups read them. */
export const dependentObjects=(links:ObjectLinks,objects:Iterable<string>)=>
 withSources(new Set([...objects].map(name=>links.names.get(name.toLowerCase())??name)),links.formulaSources,links.rollupSources);
/**
 * The Objects changed so far in this action (`named`: those it saved itself), with every Object
 * that shows a formula over them. Null when a changed table is not known: then everything counts.
 */
export function touchedObjects(links:ObjectLinks,named:Iterable<string>):Set<string>|null{
 const scope=recordReadScope();
 if(!scope||scope.unknownWrites)return null;
 const out=new Set([...named,...scope.objects].map(name=>links.names.get(name.toLowerCase())??name));
 for(const table of scope.tables){
  const object=links.tables.get(table);
  if(!object)return null;
  out.add(object);
 }
 // Roll-ups wrote their own table: only formulas are worked out from here.
 return withSources(out,links.formulaSources);
}
