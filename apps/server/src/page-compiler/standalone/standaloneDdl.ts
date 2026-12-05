/**
 * The standalone build of an app, per tenant: the plain React app the converter writes, built
 * to one .js and one .css. The newest build is what the app link opens; the last 10 are kept
 * (the folder on disk holds the same versions).
 */
export const STANDALONE_DDL=`
CREATE TABLE IF NOT EXISTS md_app_standalone(
 tenant_id uuid NOT NULL,
 app_api text NOT NULL,
 version integer NOT NULL,
 hash text NOT NULL,
 js text NOT NULL,
 css text NOT NULL DEFAULT '',
 html text NOT NULL DEFAULT '',
 issues jsonb NOT NULL DEFAULT '[]',
 file_count integer NOT NULL DEFAULT 0,
 built_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api,version)
);
CREATE INDEX IF NOT EXISTS md_app_standalone_recent
 ON md_app_standalone(tenant_id,app_api,built_at DESC);
-- The page.server.ts of every page ({page: code}): its data actions run on the server, in one
-- transaction each (no imports in that code: only db and input are given to it).
ALTER TABLE md_app_standalone ADD COLUMN IF NOT EXISTS server jsonb NOT NULL DEFAULT '{}';
`;
