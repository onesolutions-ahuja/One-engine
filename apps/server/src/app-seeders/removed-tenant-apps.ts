import type {PoolClient} from 'pg';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {purgeRows} from '../system-files/object-schema-lifecycle.js';

/** Apps their owner asked to delete for good (2026-12-29), by the exact key they have in md_apps. */
export const REMOVED_TENANT_APPS=['Tenant_8e4f52883284444c93e6f3665943afd5_ONEpos',
 'Tenant_8e4f52883284444c93e6f3665943afd5_OneKiosk'] as const;
/** What a tenant keeps about an app under the app's own name. */
const BY_NAME=['md_app_versions','md_app_packages','md_app_standalone','md_app_code_modules','md_app_deleted_pages',
 'md_app_domains','md_app_sign_in_settings','md_app_update_settings','md_app_report_blocks','md_app_report_columns',
 'md_app_report_filters','md_app_report_shares','md_app_reports','md_app_report_folders','md_go_publish_reports',
 'md_lightning_page_activation','md_page_layout_version_activation','md_page_runtime_errors'] as const;

/**
 * Deletes these apps with their versions and settings. Objects, fields, records, pages and flows
 * stay. An app that an AppExchange app is published from, or one now called Quidtill, is never
 * deleted: it is named in `kept`. Runs at every start; once the apps are gone it does nothing.
 */
export async function deleteRemovedTenantApps(db:Pick<SqlPersistence,'transaction'>,
 keys:readonly string[]=REMOVED_TENANT_APPS):Promise<{removed:string[];kept:string[]}>{
 return db.transaction(async client=>removeApps(client,'a.api_name=ANY($1::text[])',[[...keys]]));
}

type AppRow={id:string;tenant_id:string;name:string;keep:boolean};
async function removeApps(client:PoolClient,which:string,params:unknown[]):Promise<{removed:string[];kept:string[]}>{
  const {rows}=await client.query<AppRow>(`
   SELECT a.id,a.tenant_owner_id AS tenant_id,COALESCE(m.api_name,a.api_name) AS name,
    (lower(COALESCE(m.api_name,''))='quidtill'
     OR EXISTS(SELECT 1 FROM md_app_publications p WHERE p.source_app_id=a.id OR p.app_id=a.id)) AS keep
   FROM md_apps a LEFT JOIN md_tenant_app_metadata m ON m.app_id=a.id AND m.tenant_id=a.tenant_owner_id
   WHERE ${which} AND a.tenant_owner_id IS NOT NULL FOR UPDATE OF a`,params);
  for(const app of rows.filter(row=>!row.keep)){
   const own=[app.tenant_id,app.name];
   await client.query("UPDATE md_users SET landing_app_api='Setup' WHERE tenant_id=$1 AND landing_app_api=$2",own);
   await client.query("UPDATE md_durable_jobs SET status='cancelled',lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$1 AND app_api_name=$2 AND status IN ('queued','leased')",own);
   await client.query("DELETE FROM md_permission_rules WHERE tenant_id=$1 AND resource='App:'||$2",own);
   for(const table of BY_NAME){
    const {rows:[found]}=await client.query<{found:boolean}>('SELECT to_regclass($1) IS NOT NULL AS found',[table]);
    if(found?.found)await purgeRows(client,table,'tenant_id=$1 AND app_api=$2',own);
   }
   await purgeRows(client,'md_apps','id=$1',[app.id]);
  }
  return {removed:rows.filter(row=>!row.keep).map(row=>row.name),kept:rows.filter(row=>row.keep).map(row=>row.name)};
}

/** What the main account no longer needs (its owner's choice, 2026-12-29): everything of its old
 * tills, kiosks and tests. By exact name; Quidtill, users, roles, Objects and records are not here. */
export const OLD_MAIN_ACCOUNT={tenant:'unesolutions-dev',
 apps:['SMARTKITCHEN','SMARTORDER','SMARTTILL_GO','smartassist','smartkiosk','test','testing_app'],
 pages:['Build_Your_Bucket','CODEXTILL','COPILOTACETILL','COPILOTTILL','COPILOTTILL_POS','Kiosk_Menu','Kiosk_Welcome',
  'Product_Detail','SMARTTILL_CUSTOMERDISPLAY','SMARTTILL_POS','Service_Mode','advanced_formula_multi_cart_stress_test',
  'buffy_qa_test_page','complex_formula_runtime_stress_test','formula_test','runtime_formula_stress_test',
  'serviceflowcalendar','serviceflowclients','serviceflowcreateinvoice','serviceflowcreatequote','serviceflowhome',
  'serviceflownewappointment','serviceflowpaymentcollection','serviceflowquotepreview','serviceflowvisitcheckin',
  'serviceflowworkinghours','settings_2','smart_kiosk_basket','smart_kiosk_confirmation','smart_kiosk_customise',
  'smart_kiosk_menu','smart_kiosk_order_type','smart_kiosk_payment','smart_kiosk_product','smart_kiosk_review',
  'smart_kiosk_upsell_2','smart_kiosk_welcome','smart_self_order','smart_till_reports','smartkiosk_customise',
  'smartkiosk_home','smarttill_go_home','Testing_123','qa_prop_audit','qa_prop_audit_2','smart_kiosk_customise_2',
  'smart_kiosk_upsell','zz_claude_ios_test']} as const;

/** Once. A page that the kept app has, or names anywhere in its pages, code or menu, is not deleted. */
export async function clearOldMainAccount(db:Pick<SqlPersistence,'transaction'>,
 old:{tenant:string;apps:readonly string[];pages:readonly string[]}=OLD_MAIN_ACCOUNT,keepApp='quidtill'):
 Promise<{apps:string[];pages:string[];kept:string[];failed:string[]}|null>{
 return db.transaction(async client=>{
  const receipt='old-main-account-v1:'+old.tenant;
  if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount)return null;
  const {rows:[tenant]}=await client.query<{id:string}>('SELECT id FROM md_tenants WHERE slug=$1',[old.tenant]);
  if(!tenant)return null;
  // One at a time: something that cannot be deleted is named and tried again at the next start,
  // and never holds up the rest.
  const failed:string[]=[],apps={removed:[] as string[],kept:[] as string[]};
  const alone=async(name:string,run:()=>Promise<void>)=>{
   await client.query('SAVEPOINT old_item');
   try{await run();await client.query('RELEASE SAVEPOINT old_item');return true;}
   catch(error){
    await client.query('ROLLBACK TO SAVEPOINT old_item');await client.query('RELEASE SAVEPOINT old_item');
    failed.push(name+': '+(error instanceof Error?error.message:String(error)));return false;
   }
  };
  for(const name of old.apps)if(name.toLowerCase()!==keepApp)await alone(name,async()=>{
   const done=await removeApps(client,'a.tenant_owner_id=$1 AND COALESCE(m.api_name,a.api_name)=$2',[tenant.id,name]);
   apps.removed.push(...done.removed);apps.kept.push(...done.kept);
  });
  const {rows}=await client.query<{id:string;api_name:string;used:boolean}>(`
   WITH own AS (SELECT DISTINCT page_api FROM md_app_version_pages WHERE tenant_id=$1 AND lower(app_api)=$3),
   words AS MATERIALIZED (
    SELECT v.value_text AS text FROM md_page_layout_version_properties v
     JOIN md_page_layout_heads h ON h.tenant_id=v.tenant_id AND h.page_id=v.page_id AND h.variant=v.variant AND v.version IN (h.draft_version,h.published_version)
     JOIN md_page_definitions p ON p.tenant_id=v.tenant_id AND p.id=v.page_id
     WHERE v.tenant_id=$1 AND v.value_text IS NOT NULL AND (NOT p.api_name=ANY($2::text[]) OR p.api_name IN (SELECT page_api FROM own))
    UNION ALL SELECT to_jsonb(c)::text FROM md_app_code_modules c WHERE c.tenant_id=$1 AND lower(c.app_api)=$3
    UNION ALL SELECT n.api_name FROM md_tenant_app_navigation n JOIN md_tenant_app_metadata m ON m.tenant_id=n.tenant_id AND m.app_id=n.app_id
     WHERE n.tenant_id=$1 AND lower(m.api_name)=$3
    UNION ALL SELECT p.api_name FROM md_app_home_pages h JOIN md_page_definitions p ON p.tenant_id=h.tenant_id AND p.id=h.page_id
     JOIN md_tenant_app_metadata m ON m.tenant_id=h.tenant_id AND m.app_id=h.app_id WHERE h.tenant_id=$1 AND lower(m.api_name)=$3)
   SELECT p.id,p.api_name,(p.api_name IN (SELECT page_api FROM own)
    OR EXISTS(SELECT 1 FROM words w WHERE w.text ~ ('\\m'||p.api_name||'\\M'))) AS used
   FROM md_page_definitions p WHERE p.tenant_id=$1 AND p.api_name=ANY($2::text[])`,[tenant.id,[...old.pages],keepApp]);
  const gone:string[]=[];
  for(const row of rows.filter(item=>!item.used))if(await alone(row.api_name,async()=>{
   await purgeRows(client,'md_page_definitions','tenant_id=$1 AND id=$2',[tenant.id,row.id]);}))gone.push(row.api_name);
  if(!failed.length)
   await client.query("INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant') ON CONFLICT(version) DO NOTHING",[receipt]);
  return {apps:apps.removed,pages:gone,kept:[...apps.kept,...rows.filter(row=>row.used).map(row=>row.api_name)],failed};
 });
}
