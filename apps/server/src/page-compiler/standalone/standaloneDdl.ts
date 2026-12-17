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
-- The page files of a split build ({"chunk-<hash>.js": code}): app.js loads each page's file
-- when it first shows. Builds made before the split have none.
ALTER TABLE md_app_standalone ADD COLUMN IF NOT EXISTS chunks jsonb NOT NULL DEFAULT '{}';
-- The start build of an app that asks for its landing page first: {hash, js, css, html} with only
-- that page in it. The full build is named to a login only after it passed (landing-gate-service).
ALTER TABLE md_app_standalone ADD COLUMN IF NOT EXISTS landing jsonb;
CREATE INDEX IF NOT EXISTS md_app_standalone_landing ON md_app_standalone(app_api,(landing->>'hash')) WHERE landing IS NOT NULL;
-- Each action request's id (made per tap), so a double tap runs once and the repeat gets the
-- same answer. Kept 10 minutes; the key is the tenant AND the user, so two people never share
-- one answer. Written outside the action's transaction.
CREATE TABLE IF NOT EXISTS md_action_request(
 tenant_id uuid NOT NULL,
 user_id uuid,
 request_id text NOT NULL,
 page text NOT NULL,
 action text NOT NULL,
 answer jsonb,
 started_at timestamptz NOT NULL DEFAULT now()
);
-- Tables made before the guard knew the user: the key becomes (tenant, user, tap id).
ALTER TABLE md_action_request DROP CONSTRAINT IF EXISTS md_action_request_pkey;
ALTER TABLE md_action_request ADD COLUMN IF NOT EXISTS user_id uuid;
-- A tap id that outlived its 10 minutes has no owner: it can never be matched again, so it goes
-- before the column is made required.
DELETE FROM md_action_request WHERE user_id IS NULL OR started_at < now() - interval '10 minutes';
ALTER TABLE md_action_request ALTER COLUMN user_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS md_action_request_key
 ON md_action_request(tenant_id,user_id,request_id);
CREATE INDEX IF NOT EXISTS md_action_request_recent
 ON md_action_request(tenant_id,started_at);
`;
