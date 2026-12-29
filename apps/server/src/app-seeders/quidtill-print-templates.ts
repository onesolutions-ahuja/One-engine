import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {loadNativeFields,readNativeValueRows} from '../system-files/native-object-query.js';
import {purgeRows} from '../system-files/object-schema-lifecycle.js';

/**
 * The till's print templates are named after Quidtill (owner, 2026-12-29): smart_till_receipt_print is
 * quidtill_receipt_print. One the till neither prints nor opens is deleted, and so are the old popups
 * below. Runs once in the company the app is made in; companies that installed it get the new names
 * with the next AppExchange update.
 */
export const OLD_TEMPLATE='^smart_?till_';
const OLD_POPUPS=['SMARTTILL_LOCKSCREEN','smart_till_refund_confirm','smart_till_refund_confirm_mp'];
/** Texts of the company that can name a page: formulas and code of pages, components and flows. */
const TEXTS:ReadonlyArray<readonly [table:string,column:string]>=[['md_page_layout_version_properties','value_text'],
 ['md_page_component_properties','value_text'],['md_component_properties','value_text'],['md_page_properties','value_text'],
 ['md_flow_editor_values','value_text'],['md_app_code_modules','code']];

/** The name a template printed by its old name has now (a screen still open, a saved setting). */
export const renamedTemplate=(name:string):string|null=>
 /^smart_?till_/i.test(name)?name.toLowerCase().replace(/^smart_?till_/,'quidtill_'):null;

export async function renameQuidtillPrintTemplates(db:Pick<SqlPersistence,'transaction'>,slug='unesolutions-dev',app='quidtill'):
 Promise<{renamed:string[];removed:string[];kept:string[]}|null>{
 return db.transaction(async client=>{
  const receipt='quidtill-print-templates-v1:'+slug;
  if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount)return null;
  const {rows:[tenant]}=await client.query<{id:string}>('SELECT id FROM md_tenants WHERE slug=$1',[slug]);
  if(!tenant)return null;
  const {rows:pages}=await client.query<{id:string;api_name:string;title:string;template:boolean;own:boolean}>(`
   SELECT p.id,p.api_name,p.title,d.page_type='Print Template' AS template,
    EXISTS(SELECT 1 FROM md_app_version_pages v JOIN md_app_versions a ON a.tenant_id=v.tenant_id AND a.app_api=v.app_api AND a.version=v.version
     WHERE v.tenant_id=p.tenant_id AND lower(v.app_api)=$2 AND v.page_api=p.api_name
      AND (a.published OR a.version=(SELECT max(version) FROM md_app_versions l WHERE l.tenant_id=a.tenant_id AND l.app_api=a.app_api))) AS own
   FROM md_page_definitions p JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
   WHERE p.tenant_id=$1 AND ((d.page_type='Print Template' AND p.api_name ~* $3) OR p.api_name=ANY($4::text[]))`,
   [tenant.id,app,OLD_TEMPLATE,OLD_POPUPS]);
  const names=pages.map(page=>page.api_name);
  /** Which of them these texts name. */
  const named=async(sql:string,params:unknown[])=>new Set((await client.query<{name:string}>(
   `SELECT n.name FROM unnest($1::text[]) n(name) WHERE EXISTS(SELECT 1 FROM (${sql}) t(text) WHERE t.text ~* ('\\m'||n.name||'\\M'))`,
   [names,...params])).rows.map(row=>row.name));
  const layouts=`SELECT v.value_text FROM md_page_layout_version_properties v
   JOIN md_page_layout_heads h ON h.tenant_id=v.tenant_id AND h.page_id=v.page_id AND h.variant=v.variant AND v.version IN (h.draft_version,h.published_version)
   WHERE v.tenant_id=$2 AND v.value_text IS NOT NULL AND `;
  const used=new Set(pages.filter(page=>page.own).map(page=>page.api_name));
  const add=(found:ReadonlySet<string>)=>found.forEach(name=>used.add(name));
  if(names.length){
   add(await named(layouts+'NOT v.page_id=ANY($3::uuid[])',[tenant.id,pages.map(page=>page.id)]));
   for(const sql of ['SELECT value_text FROM md_flow_editor_values WHERE tenant_id=$2','SELECT code FROM md_app_code_modules WHERE tenant_id=$2',
    'SELECT properties::text FROM md_tenant_settings WHERE tenant_id=$2'])add(await named(sql,[tenant.id]));
   // A saved setting (a printer, a kitchen section) can name a template too.
   const {rows:objects}=await client.query<{object_api:string}>('SELECT object_api FROM md_native_objects WHERE tenant_id=$1',[tenant.id]);
   for(const {object_api:object} of objects){
    const values=readNativeValueRows(await loadNativeFields(client,tenant.id,object),'r');
    const {rows}=await client.query<{name:string}>(`SELECT DISTINCT n.name FROM md_records r ${values}
     JOIN unnest($3::text[]) n(name) ON v.value_text ~* ('\\m'||n.name||'\\M')
     WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false`,[tenant.id,object,names]);
    add(new Set(rows.map(row=>row.name)));
   }
   // What a used popup or template names is used as well.
   for(let size=-1;size!==used.size;){
    size=used.size;
    add(await named(layouts+'v.page_id=ANY($3::uuid[])',[tenant.id,pages.filter(page=>used.has(page.api_name)).map(page=>page.id)]));
   }
  }
  const unused=pages.filter(page=>!used.has(page.api_name));
  if(unused.length)await purgeRows(client,'md_page_definitions','tenant_id=$1 AND id=ANY($2::uuid[])',[tenant.id,unused.map(page=>page.id)]);
  const renamed:string[]=[],kept:string[]=[];
  for(const page of pages.filter(item=>used.has(item.api_name))){
   const next=page.template?renamedTemplate(page.api_name):null;
   const taken=next&&(await client.query('SELECT 1 FROM md_page_definitions WHERE tenant_id=$1 AND lower(api_name)=$2',[tenant.id,next])).rowCount;
   if(!next||taken){kept.push(page.api_name);continue;}
   await client.query('UPDATE md_page_definitions SET api_name=$3,title=$4 WHERE tenant_id=$1 AND id=$2',[tenant.id,page.id,next,
    page.title.replace(/smart[ _]?till/gi,'Quidtill')]);
   for(const [table,column] of TEXTS)await client.query(`UPDATE ${table} SET ${column}=regexp_replace(${column},$2,$3,'gi')
    WHERE tenant_id=$1 AND ${column} ~* $2`,[tenant.id,'\\m'+page.api_name+'\\M',next]);
   await client.query('UPDATE md_app_version_pages SET page_api=$3 WHERE tenant_id=$1 AND page_api=$2',[tenant.id,page.api_name,next]);
   renamed.push(next);
  }
  await client.query("INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant') ON CONFLICT(version) DO NOTHING",[receipt]);
  return {renamed:renamed.sort(),removed:unused.map(page=>page.api_name).sort(),kept};
 });
}
