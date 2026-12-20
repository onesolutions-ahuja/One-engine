/** PublishGO packages in SQL (see publish-go-routes.ts). Upgrade-safe DDL
 * (idempotent): run from system-migrations.ts; the same SQL is in schema.sql.
 * One row per published Go package version: the converted ui / data /
 * functions / permissions packages + manifest + conversion report as jsonb,
 * asset files as bytea rows. No filesystem: a deploy never wipes a package,
 * and no publish root env is needed. The last 10 versions per tenant + app
 * are kept (pruned in the publish transaction; assets cascade). */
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
`;
