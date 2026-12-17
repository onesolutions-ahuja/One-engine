/** quidtill rename (2026-12-17): the app formerly SMARTTILL / Smart Till is now
 * "quidtill" everywhere, all lowercase — label, URL (/quidtill) and internal
 * app ID. Idempotent and transactional (runs inside the system-migrations
 * transaction on every start). Page/component API names inside the design
 * (smart_till_*) are the tenant's own design names, not the app name, and are
 * left alone.
 *
 * FK safety (deploy failure 2026-12-17): app_api columns are foreign keys —
 * md_app_version_pages -> md_app_versions(tenant_id,app_api,version) and
 * md_app_route_aliases.app_api -> md_apps(api_name) — with no ON UPDATE
 * CASCADE, so renaming child or parent first both violate the FK. The rename
 * therefore makes those FKs DEFERRABLE (INITIALLY IMMEDIATE, so normal writes
 * are still checked at once) and defers them for this transaction only; every
 * row is renamed before commit, when the checks pass.
 *
 * Fast path: once md_apps and md_tenant_app_metadata hold no 'smarttill' row
 * the reference sweep is skipped, so later starts do not scan every table.
 * Collision safety: if a 'quidtill' app already exists, the old app row is
 * left in place (references still move) and colliding duplicate rows in the
 * known app_api-keyed tables are dropped in favour of the quidtill row, so
 * startup never crashes on a duplicate. */
import type {Query} from './smart-chart.js';

export const QUIDTILL_RENAME_SQL = `
DO $$
DECLARE col record; fk record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM md_apps WHERE lower(api_name) = 'smarttill')
     AND NOT EXISTS (SELECT 1 FROM md_tenant_app_metadata WHERE lower(api_name) = 'smarttill') THEN
    RETURN;
  END IF;
  -- Defer every FK that keys on an app_api-style column for this transaction.
  FOR fk IN
    SELECT c.conname, t.relname AS table_name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.contype = 'f' AND n.nspname = current_schema() AND NOT c.condeferrable
      AND EXISTS (
        SELECT 1 FROM unnest(c.conkey) AS k(attnum)
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
        WHERE a.attname IN ('app_api','app_api_name','landing_app_api'))
  LOOP
    EXECUTE format('ALTER TABLE %I ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE',
      fk.table_name, fk.conname);
  END LOOP;
  EXECUTE 'SET CONSTRAINTS ALL DEFERRED';
  -- Drop smarttill rows that would collide with an existing quidtill row on
  -- the primary key of each known app_api-keyed table (duplicate-app case).
  IF to_regclass('md_app_version_pages') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_version_pages s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_version_pages q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'' AND q.version = s.version
        AND q.page_api = s.page_api AND q.layout_variant = s.layout_variant)';
  END IF;
  IF to_regclass('md_app_versions') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_versions s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_versions q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'' AND q.version = s.version)';
  END IF;
  IF to_regclass('md_app_route_aliases') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_route_aliases s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_route_aliases q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'' AND q.slug = s.slug)';
  END IF;
  IF to_regclass('md_app_standalone') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_standalone s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_standalone q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'' AND q.version = s.version)';
  END IF;
  IF to_regclass('md_app_packages') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_packages s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_packages q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'' AND q.layout_variant = s.layout_variant
        AND q.hash = s.hash)';
  END IF;
  IF to_regclass('md_app_code_modules') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_code_modules s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_code_modules q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'' AND lower(q.name) = lower(s.name))';
  END IF;
  -- Every text column that stores an app API name, in every table that has one
  -- (md_app_versions, md_app_version_pages, md_app_standalone, md_app_domains,
  -- md_app_code_modules, md_app_route_aliases, md_users.landing_app_api, ...).
  FOR col IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND data_type = 'text'
      AND column_name IN ('app_api','app_api_name','landing_app_api')
    ORDER BY table_name, column_name
  LOOP
    EXECUTE format('UPDATE %I SET %I = $1 WHERE lower(%I) = $2',
      col.table_name, col.column_name, col.column_name)
      USING 'quidtill', 'smarttill';
  END LOOP;
END $$;
UPDATE md_apps SET api_name = 'quidtill', label = 'quidtill'
  WHERE lower(api_name) = 'smarttill'
    AND NOT EXISTS (SELECT 1 FROM md_apps q WHERE lower(q.api_name) = 'quidtill');
UPDATE md_tenant_app_metadata m SET api_name = 'quidtill', label = 'quidtill'
  WHERE lower(m.api_name) = 'smarttill'
    AND NOT EXISTS (SELECT 1 FROM md_tenant_app_metadata q
      WHERE q.tenant_id = m.tenant_id AND lower(q.api_name) = 'quidtill');
UPDATE md_apps SET label = 'quidtill'
  WHERE lower(api_name) = 'quidtill' AND lower(label) IN ('smarttill','smart till');
UPDATE md_tenant_app_metadata SET label = 'quidtill'
  WHERE lower(api_name) = 'quidtill' AND lower(label) IN ('smarttill','smart till');
DELETE FROM md_permission_rules s
  WHERE lower(s.resource) = 'app:smarttill'
    AND EXISTS (SELECT 1 FROM md_permission_rules q
      WHERE q.tenant_id = s.tenant_id AND q.permission_set_id = s.permission_set_id
        AND q.action = s.action AND lower(q.resource) = 'app:quidtill');
UPDATE md_permission_rules SET resource = 'App:quidtill'
  WHERE lower(resource) = 'app:smarttill';
UPDATE md_tenant_app_metadata SET guest_profile = 'quidtill_guest'
  WHERE lower(guest_profile) = 'smarttill_guest';
`;

export async function applyQuidtillRename(client: Query) {
  await client.query(QUIDTILL_RENAME_SQL);
}
