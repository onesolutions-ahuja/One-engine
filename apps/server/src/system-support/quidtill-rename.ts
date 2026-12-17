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
 * Fast path: the sweep is skipped only when NO reference to the old name is
 * left anywhere — md_apps/md_tenant_app_metadata, the guest profile, the
 * permission resource, and every text app_api/app_api_name/landing_app_api/
 * app_id column (app_id is a uuid in most tables; the text ones are
 * md_guest_links and md_screen_pairings, whose rows store the app API name).
 * Checking only md_apps orphaned SMARTTILL rows written after the first
 * rename (a guest link or app domain saved under the old name).
 * Collision safety: if a 'quidtill' app already exists, the old app row is
 * left in place (references still move) and colliding duplicate rows in the
 * known app_api-keyed tables are dropped in favour of the quidtill row, so
 * startup never crashes on a duplicate. A dropped md_app_domains row can
 * leave its Cloudflare hostname behind; it still counts in the Cloudflare
 * total the cap checks, so it can never cause a bill, and the docs cleanup
 * note covers deleting it. */
import type {Query} from './smart-chart.js';

export const QUIDTILL_RENAME_SQL = `
DO $$
DECLARE col record; fk record; needed boolean;
BEGIN
  -- Fast path: nothing anywhere still says smarttill, so nothing to do.
  needed :=
    EXISTS (SELECT 1 FROM md_apps WHERE lower(api_name) = 'smarttill'
      OR (lower(api_name) = 'quidtill' AND lower(label) IN ('smarttill','smart till')))
    OR EXISTS (SELECT 1 FROM md_tenant_app_metadata WHERE lower(api_name) = 'smarttill'
      OR lower(guest_profile) = 'smarttill_guest'
      OR (lower(guest_profile) = 'quidtill_guest' AND guest_profile <> 'quidtill_guest')
      OR (lower(api_name) = 'quidtill' AND lower(label) IN ('smarttill','smart till')));
  IF NOT needed AND to_regclass('md_profiles') IS NOT NULL THEN
    needed := EXISTS (SELECT 1 FROM md_profiles
      WHERE lower(api_name) IN ('smarttill_guest','quidtill_guest')
        AND api_name <> 'quidtill_guest');
  END IF;
  IF NOT needed AND to_regclass('md_permission_rules') IS NOT NULL THEN
    needed := EXISTS (SELECT 1 FROM md_permission_rules
      WHERE lower(resource) = 'app:smarttill');
  END IF;
  IF NOT needed THEN
    FOR col IN
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND data_type IN ('text','character varying')
        AND table_name IN (SELECT table_name FROM information_schema.tables
          WHERE table_schema = current_schema() AND table_type = 'BASE TABLE')
        AND column_name IN ('app_api','app_api_name','landing_app_api','app_id')
      ORDER BY table_name, column_name
    LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE lower(%I) = $1)',
        col.table_name, col.column_name) INTO needed USING 'smarttill';
      EXIT WHEN needed;
    END LOOP;
  END IF;
  IF NOT needed THEN RETURN; END IF;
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
  -- One domain per (tenant, app): a smarttill domain row beside a quidtill
  -- one for the same tenant would break UNIQUE(tenant_id, app_api).
  IF to_regclass('md_app_domains') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_domains s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_domains q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'')';
  END IF;
  -- Sign-in settings are keyed (tenant, app): same collision.
  IF to_regclass('md_app_sign_in_settings') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_app_sign_in_settings s WHERE lower(s.app_api) = ''smarttill''
      AND EXISTS (SELECT 1 FROM md_app_sign_in_settings q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_api) = ''quidtill'')';
  END IF;
  -- One live guest link per (tenant, app, record): revoke the smarttill link
  -- when a live quidtill link for the same record already exists (history is
  -- kept; the sweep below still renames its app_id).
  IF to_regclass('md_guest_links') IS NOT NULL THEN
    EXECUTE 'UPDATE md_guest_links s SET revoked_at = now()
      WHERE lower(s.app_id) = ''smarttill'' AND s.revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM md_guest_links q WHERE q.tenant_id = s.tenant_id
        AND lower(q.app_id) = ''quidtill'' AND q.record_id = s.record_id
        AND q.revoked_at IS NULL)';
  END IF;
  -- Guest profile row: SMARTTILL_Guest -> quidtill_guest, matching the
  -- guest_profile value renamed below (profile lookup is by exact api_name).
  -- A case variant (quidtill_Guest, made from the renamed app name) is
  -- normalised too, and duplicates merge into the quidtill_guest row:
  -- users/permission sets move over, then the old profile row goes.
  IF to_regclass('md_profiles') IS NOT NULL THEN
    EXECUTE 'UPDATE md_profiles p SET api_name = ''quidtill_guest''
      WHERE lower(p.api_name) = ''quidtill_guest'' AND p.api_name <> ''quidtill_guest''
        AND NOT EXISTS (SELECT 1 FROM md_profiles q WHERE q.tenant_id = p.tenant_id
          AND q.api_name = ''quidtill_guest'')
        AND p.ctid IN (SELECT DISTINCT ON (tenant_id) ctid FROM md_profiles
          WHERE lower(api_name) = ''quidtill_guest'' AND api_name <> ''quidtill_guest''
          ORDER BY tenant_id, ctid)';
    IF to_regclass('md_user_profiles') IS NOT NULL THEN
      EXECUTE 'UPDATE md_user_profiles up SET profile_id = q.id
        FROM md_profiles s
        JOIN md_profiles q ON q.tenant_id = s.tenant_id AND q.api_name = ''quidtill_guest''
        WHERE up.tenant_id = s.tenant_id AND up.profile_id = s.id
          AND lower(s.api_name) IN (''smarttill_guest'',''quidtill_guest'')
          AND s.api_name <> ''quidtill_guest''';
    END IF;
    IF to_regclass('md_profile_permission_sets') IS NOT NULL THEN
      EXECUTE 'DELETE FROM md_profile_permission_sets x USING md_profiles s
        JOIN md_profiles q ON q.tenant_id = s.tenant_id AND q.api_name = ''quidtill_guest''
        WHERE x.tenant_id = s.tenant_id AND x.profile_id = s.id
          AND lower(s.api_name) IN (''smarttill_guest'',''quidtill_guest'')
          AND s.api_name <> ''quidtill_guest''
          AND EXISTS (SELECT 1 FROM md_profile_permission_sets y
            WHERE y.tenant_id = x.tenant_id AND y.profile_id = q.id
              AND y.permission_set_id = x.permission_set_id)';
      EXECUTE 'UPDATE md_profile_permission_sets x SET profile_id = q.id
        FROM md_profiles s
        JOIN md_profiles q ON q.tenant_id = s.tenant_id AND q.api_name = ''quidtill_guest''
        WHERE x.tenant_id = s.tenant_id AND x.profile_id = s.id
          AND lower(s.api_name) IN (''smarttill_guest'',''quidtill_guest'')
          AND s.api_name <> ''quidtill_guest''';
    END IF;
    EXECUTE 'DELETE FROM md_profiles s
      WHERE lower(s.api_name) IN (''smarttill_guest'',''quidtill_guest'')
        AND s.api_name <> ''quidtill_guest''
        AND EXISTS (SELECT 1 FROM md_profiles q WHERE q.tenant_id = s.tenant_id
          AND q.api_name = ''quidtill_guest'')';
    EXECUTE 'UPDATE md_profiles SET api_name = ''quidtill_guest'',
        label = CASE WHEN lower(label) = ''smarttill_guest'' THEN ''quidtill_guest'' ELSE label END
      WHERE lower(api_name) = ''smarttill_guest''';
  END IF;
  -- Every text column that stores an app API name, in every table that has one
  -- (md_app_versions, md_app_version_pages, md_app_standalone, md_app_domains,
  -- md_app_code_modules, md_app_route_aliases, md_app_sign_in_settings,
  -- md_sessions, md_users.landing_app_api, and the text app_id columns in
  -- md_guest_links / md_screen_pairings; uuid app_id columns are not app
  -- names and are excluded by the data_type check).
  FOR col IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND data_type IN ('text','character varying')
      AND table_name IN (SELECT table_name FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_type = 'BASE TABLE')
      AND column_name IN ('app_api','app_api_name','landing_app_api','app_id')
    ORDER BY table_name, column_name
  LOOP
    EXECUTE format('UPDATE %I SET %I = $1 WHERE lower(%I) = $2',
      col.table_name, col.column_name, col.column_name)
      USING 'quidtill', 'smarttill';
  END LOOP;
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
  UPDATE md_tenant_app_metadata SET guest_profile = 'quidtill_guest'
    WHERE lower(guest_profile) IN ('smarttill_guest','quidtill_guest')
      AND guest_profile <> 'quidtill_guest';
  IF to_regclass('md_permission_rules') IS NOT NULL THEN
    EXECUTE 'DELETE FROM md_permission_rules s
      WHERE lower(s.resource) = ''app:smarttill''
        AND EXISTS (SELECT 1 FROM md_permission_rules q
          WHERE q.tenant_id = s.tenant_id AND q.permission_set_id = s.permission_set_id
            AND q.action = s.action AND lower(q.resource) = ''app:quidtill'')';
    EXECUTE 'UPDATE md_permission_rules SET resource = ''App:quidtill''
      WHERE lower(resource) = ''app:smarttill''';
  END IF;
END $$;
`;

export async function applyQuidtillRename(client: Query) {
  await client.query(QUIDTILL_RENAME_SQL);
}
