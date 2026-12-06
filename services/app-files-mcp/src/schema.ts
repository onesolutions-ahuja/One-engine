/**
 * The server's own tables. Idempotent, so it is safe to run on every start.
 * Nothing here writes to platform tables: this service only reads tenants, apps and the
 * published app code the platform already keeps.
 */
export const APP_MCP_SCHEMA = `
CREATE TABLE IF NOT EXISTS md_mcp_app_versions(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_id text NOT NULL,
 version integer NOT NULL CHECK (version >= 1),
 status text NOT NULL CHECK (status IN ('draft','live','superseded')),
 note text NOT NULL DEFAULT '',
 created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz,
 parent_version integer,
 PRIMARY KEY(tenant_id, app_id, version));
-- Exactly one live version per app, at most one draft.
CREATE UNIQUE INDEX IF NOT EXISTS md_mcp_app_versions_live
 ON md_mcp_app_versions(tenant_id, app_id) WHERE status = 'live';
CREATE UNIQUE INDEX IF NOT EXISTS md_mcp_app_versions_draft
 ON md_mcp_app_versions(tenant_id, app_id) WHERE status = 'draft';
CREATE TABLE IF NOT EXISTS md_mcp_app_version_files(
 tenant_id uuid NOT NULL,
 app_id text NOT NULL,
 version integer NOT NULL,
 path text NOT NULL,
 content text NOT NULL,
 sha256 text NOT NULL,
 size integer NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id, app_id, version, path),
 FOREIGN KEY(tenant_id, app_id, version)
  REFERENCES md_mcp_app_versions(tenant_id, app_id, version) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS md_mcp_app_version_files_path
 ON md_mcp_app_version_files(tenant_id, app_id, path);
CREATE TABLE IF NOT EXISTS md_mcp_audit(
 id bigserial PRIMARY KEY,
 at timestamptz NOT NULL DEFAULT now(),
 token_id text NOT NULL,
 actor text NOT NULL,
 action text NOT NULL,
 tenant_id uuid,
 app_id text,
 path text,
 version integer,
 request_id text NOT NULL,
 ip text,
 detail jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX IF NOT EXISTS md_mcp_audit_recent ON md_mcp_audit(at DESC);
CREATE INDEX IF NOT EXISTS md_mcp_audit_app ON md_mcp_audit(tenant_id, app_id, at DESC);
CREATE TABLE IF NOT EXISTS md_mcp_oauth_clients(
 client_id text PRIMARY KEY,
 client_name text NOT NULL,
 redirect_uris text[] NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS md_mcp_oauth_codes(
 code_hash text PRIMARY KEY,
 client_id text NOT NULL,
 redirect_uri text NOT NULL,
 code_challenge text NOT NULL,
 scopes text[] NOT NULL,
 resource text NOT NULL,
 expires_at timestamptz NOT NULL,
 used_at timestamptz);
CREATE TABLE IF NOT EXISTS md_mcp_oauth_tokens(
 token_hash text PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('access','refresh')),
 client_id text NOT NULL,
 scopes text[] NOT NULL,
 resource text NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS md_mcp_oauth_tokens_expiry ON md_mcp_oauth_tokens(expires_at);
`;
