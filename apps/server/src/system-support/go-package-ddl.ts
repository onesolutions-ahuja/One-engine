/** PublishGO packages in SQL (see publish-go-routes.ts). Upgrade-safe DDL
 * (idempotent): run from system-migrations.ts; the same SQL is in schema.sql.
 * One row per published Go package version: the converted ui / data /
 * functions / permissions packages + manifest + conversion report as jsonb,
 * asset files as bytea rows. No filesystem: a deploy never wipes a package,
 * and no publish root env is needed. The last 10 versions per tenant + app
 * are kept (pruned in the publish transaction; assets cascade).
 * md_go_publish_reports keeps only the LAST PublishGO report per tenant +
 * app (blocked / failed / published, upserted), so the full grouped
 * blockers + warnings survive a reload and can be re-read / copied. */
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
