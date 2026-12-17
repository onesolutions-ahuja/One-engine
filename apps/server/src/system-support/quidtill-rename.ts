/** quidtill rename (2026-12-17): the app formerly SMARTTILL / Smart Till is now
 * "quidtill" everywhere, all lowercase — label, URL (/quidtill) and internal
 * app ID. Idempotent and transactional (runs inside the system-migrations
 * transaction on every start): once renamed, every statement matches nothing.
 * Page/component API names inside the design (smart_till_*) are the tenant's
 * own design names, not the app name, and are left alone. */
import type {Query} from './smart-chart.js';

export const QUIDTILL_RENAME_SQL = `
DO $$
DECLARE col record;
BEGIN
  -- Every text column that stores an app API name, in every table that has one
  -- (md_app_versions, md_app_version_pages, md_app_standalone, md_app_domains,
  -- md_app_code_modules, md_app_route_aliases, md_users.landing_app_api, ...).
  FOR col IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type = 'text'
      AND column_name IN ('app_api','app_api_name','landing_app_api')
  LOOP
    EXECUTE format('UPDATE %I SET %I = $1 WHERE lower(%I) = $2',
      col.table_name, col.column_name, col.column_name)
      USING 'quidtill', 'smarttill';
  END LOOP;
END $$;
UPDATE md_apps SET api_name = 'quidtill', label = 'quidtill'
  WHERE lower(api_name) = 'smarttill';
UPDATE md_tenant_app_metadata SET api_name = 'quidtill', label = 'quidtill'
  WHERE lower(api_name) = 'smarttill';
UPDATE md_apps SET label = 'quidtill'
  WHERE lower(api_name) = 'quidtill' AND lower(label) IN ('smarttill','smart till');
UPDATE md_tenant_app_metadata SET label = 'quidtill'
  WHERE lower(api_name) = 'quidtill' AND lower(label) IN ('smarttill','smart till');
UPDATE md_permission_rules SET resource = 'App:quidtill'
  WHERE lower(resource) = 'app:smarttill';
UPDATE md_tenant_app_metadata SET guest_profile = 'quidtill_guest'
  WHERE lower(guest_profile) = 'smarttill_guest';
`;

export async function applyQuidtillRename(client: Query) {
  await client.query(QUIDTILL_RENAME_SQL);
}
