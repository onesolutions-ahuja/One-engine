/** App versions (see app-version-service.ts). Upgrade-safe DDL (idempotent): run from
 * system-migrations.ts; the same SQL is in schema.sql. Plain rows, no JSON columns. */
export const APP_VERSION_DDL=`
CREATE TABLE IF NOT EXISTS md_app_versions(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL, version integer NOT NULL,
 published boolean NOT NULL DEFAULT false,
 error_count integer NOT NULL DEFAULT 0,
 error_text text NOT NULL DEFAULT '',
 created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
 modified_by uuid, modified_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api,version));
CREATE TABLE IF NOT EXISTS md_app_version_pages(
 tenant_id uuid NOT NULL, app_api text NOT NULL, version integer NOT NULL,
 page_api text NOT NULL, layout_variant text NOT NULL, page_version integer NOT NULL,
 PRIMARY KEY(tenant_id,app_api,version,page_api,layout_variant),
 FOREIGN KEY(tenant_id,app_api,version) REFERENCES md_app_versions(tenant_id,app_api,version) ON DELETE CASCADE);
-- App Studio: a version also keeps the app's start page and menu order (menu_position; NULL =
-- a popup), so Restore brings back the pages and the menu as they were.
ALTER TABLE md_app_versions ADD COLUMN IF NOT EXISTS home_page text NOT NULL DEFAULT '';
ALTER TABLE md_app_version_pages ADD COLUMN IF NOT EXISTS menu_position integer;
-- Made live with Publish at some time. NULL: saved before this was kept (see TS_PUBLISHED_FILL).
ALTER TABLE md_app_versions ADD COLUMN IF NOT EXISTS ts_published boolean;
ALTER TABLE md_app_versions ALTER COLUMN ts_published SET DEFAULT false;
-- Pages deleted in App Studio are hidden (enabled=false), not wiped, while a kept version of the
-- app still uses them; they are wiped for good once no kept version does.
CREATE TABLE IF NOT EXISTS md_app_deleted_pages(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id), app_api text NOT NULL, page_api text NOT NULL,
 deleted_by uuid, deleted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,page_api));
`;

/** Versions from before ts_published: only publishing ever changes a saved version, so one that is live or
 * was changed after its save was published. Not those AppExchange wrote, and only for an app that has a TS build. */
export const TS_PUBLISHED_FILL=`
UPDATE md_app_versions v SET ts_published=(v.published OR v.modified_at>v.created_at)
 AND EXISTS(SELECT 1 FROM md_app_standalone s WHERE s.tenant_id=v.tenant_id AND s.app_api=v.app_api)
 AND NOT EXISTS(SELECT 1 FROM md_app_store_copies c JOIN md_apps a ON a.id=c.app_id
  LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=c.tenant_id AND m.app_id=c.app_id
  WHERE c.tenant_id=v.tenant_id AND COALESCE(m.api_name,a.api_name)=v.app_api AND c.app_version=v.version)
WHERE v.ts_published IS NULL`;
