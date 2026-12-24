/** Upgrade-safe DDL (idempotent), run from system-migrations.ts; the same SQL is in schema.sql.
 * Publish GO uses md_go_publish_reports only: the LAST report per tenant + app (blocked / failed /
 * published, upserted), so blockers and warnings survive a reload. The apps themselves are folders
 * (go-publish-folder.ts). The three package tables are from before that: nothing writes or reads
 * them, and they stay so an update deletes no data. */
export const GO_PACKAGE_DDL=`
CREATE TABLE IF NOT EXISTS md_go_published_packages(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_id text NOT NULL, app_api text NOT NULL,
 version integer NOT NULL, app_version integer,
 manifest jsonb NOT NULL, ui jsonb NOT NULL, data jsonb NOT NULL,
 functions jsonb NOT NULL, permissions jsonb NOT NULL, report jsonb NOT NULL,
 created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_id,version));
CREATE INDEX IF NOT EXISTS md_go_published_packages_latest
 ON md_go_published_packages(tenant_id,app_api,version DESC);
CREATE TABLE IF NOT EXISTS md_go_package_assets(
 tenant_id uuid NOT NULL, app_id text NOT NULL, version integer NOT NULL,
 asset_id text NOT NULL, path text NOT NULL, name text,
 content_type text, checksum text, byte_size integer,
 content bytea NOT NULL,
 PRIMARY KEY(tenant_id,app_id,version,asset_id),
 FOREIGN KEY(tenant_id,app_id,version)
  REFERENCES md_go_published_packages(tenant_id,app_id,version) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS md_go_published_files(
 tenant_id uuid NOT NULL, app_id text NOT NULL, version integer NOT NULL,
 path text NOT NULL, content text NOT NULL,
 PRIMARY KEY(tenant_id,app_id,version,path),
 FOREIGN KEY(tenant_id,app_id,version)
  REFERENCES md_go_published_packages(tenant_id,app_id,version) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS md_go_publish_reports(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL, app_id text,
 status text NOT NULL CHECK(status IN ('blocked','failed','published')),
 version integer, app_version integer,
 report jsonb NOT NULL,
 reported_by uuid, reported_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api));
`;
