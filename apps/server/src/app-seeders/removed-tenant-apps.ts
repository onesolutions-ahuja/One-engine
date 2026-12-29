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
 return db.transaction(async client=>{
  const {rows}=await client.query<{id:string;api_name:string;tenant_id:string;name:string;keep:boolean}>(`
   SELECT a.id,a.api_name,a.tenant_owner_id AS tenant_id,COALESCE(m.api_name,a.api_name) AS name,
    (lower(COALESCE(m.api_name,''))='quidtill'
     OR EXISTS(SELECT 1 FROM md_app_publications p WHERE p.source_app_id=a.id OR p.app_id=a.id)) AS keep
   FROM md_apps a LEFT JOIN md_tenant_app_metadata m ON m.app_id=a.id AND m.tenant_id=a.tenant_owner_id
   WHERE a.api_name=ANY($1::text[]) AND a.tenant_owner_id IS NOT NULL FOR UPDATE OF a`,[[...keys]]);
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
 });
}
