/**
 * Object metadata kept BETWEEN actions.
 *
 * Inside one page action, recordReadScope() already reads an Object's field definitions once.
 * Between two taps nothing was kept: every tap read the same md_field_definitions rows again
 * (a JSON aggregate of all of an Object's fields, ~7 ms a read here), and a till tap does that
 * three or four times. What is cached here only changes when someone edits metadata, so the
 * cache is dropped as soon as a write to a metadata table goes through SqlPersistence, and
 * after METADATA_TTL_MS at the latest (another server instance may have changed it).
 *
 * Record data is NEVER cached here: only what an Object's definition says (its fields, its
 * native table, its rules). A permission decision is not metadata either: it is asked per action.
 */
const METADATA_TTL_MS=30_000;
/** Entries kept at most: a big tenant cannot grow this without bound. */
const MAX_ENTRIES=2000;

// Tables whose rows a save or a read uses as "how this Object is defined". A write to ANY of
// them can change what was cached (a field, its native column, a rule, a validation, a default).
const METADATA_TABLES=/(?:md_field_definitions|md_object_definitions|md_native_objects|md_native_fields|md_object_manager_settings|md_validation_rules|md_matching_rules|md_field_default_formulas|md_object_lookup_filters|md_object_lookup_filter_logic|md_object_record_types|md_field_global_value_sets|md_metadata_package_components|md_field_dependencies|md_field_exact_indexes|md_field_picklist_values|md_object_field_sets|md_object_field_set_items|md_sharing_settings)/i;
// A real write to rows, wherever it sits (a plain statement or a data-changing CTE). A SELECT
// that merely mentions the tables — a list joins md_field_definitions — changes nothing.
const WRITES_ROWS=/\bINSERT\s+INTO\b|\bUPDATE\s+\S+\s+SET\b|\bDELETE\s+FROM\b|[\s;](?:ALTER|CREATE|DROP|TRUNCATE)\s+/i;

type Entry={version:number;at:number;value:unknown};
let version=0;
const entries=new Map<string,Entry>();

/** Dropped by any metadata write: checked against the version that was current when read. */
export function noteMetadataWrite(sql:string):void{
 if(!WRITES_ROWS.test(sql))return;
 // A CTE can hide the table; only a mention of one of them counts.
 if(!METADATA_TABLES.test(sql))return;
 version+=1;
 if(entries.size)entries.clear();
}

/** Forget everything (a schema change, or a test that writes metadata outside SqlPersistence). */
export function clearMetadataCache():void{
 version+=1;
 entries.clear();
}

/** Read once per tenant+object (and per metadata version), then hand the same answer out. */
export function cachedMetadata<T>(key:string,load:()=>Promise<T>):Promise<T>{
 const held=entries.get(key);
 if(held&&held.version===version&&Date.now()-held.at<METADATA_TTL_MS)return Promise.resolve(held.value as T);
 const promise=load();
 promise.then(value=>{
  if(entries.size>=MAX_ENTRIES)entries.clear();
  entries.set(key,{version,at:Date.now(),value});
 },()=>{/* a failed read is not kept */}
  );
 return promise;
}

/** For tests and diagnostics: what is held now. */
export function metadataCacheSize():number{return entries.size;}
