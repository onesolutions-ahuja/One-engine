// quidtill rename on real PostgreSQL (deploy failure 2026-12-17): renaming
// SMARTTILL -> quidtill must not violate the app_api foreign keys
// (md_app_version_pages -> md_app_versions, md_app_route_aliases -> md_apps),
// must rename every reference, must be a no-op on the second run, and must
// not crash when a quidtill app already exists beside SMARTTILL.
// Run in CI with a disposable database; never uses the application's .env.
import assert from 'node:assert/strict';
import {Pool} from 'pg';
import {applyQuidtillRename} from '../src/system-support/quidtill-rename.ts';

const url = process.env.METADRIVE_SQL_TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/metadrive_native_copy_test')
  throw Error('Disposable SQL database required');
const setup = new Pool({connectionString: url});
await setup.query('DROP SCHEMA IF EXISTS quidtill_probe CASCADE');
await setup.query('CREATE SCHEMA quidtill_probe');
await setup.end();
const isolated = new URL(url);
isolated.searchParams.set('options', '-c search_path=quidtill_probe,public');
const db = new Pool({connectionString: isolated.toString()});

const DDL = `
CREATE TABLE md_tenants(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE md_apps(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_name text NOT NULL UNIQUE, label text NOT NULL);
CREATE TABLE md_tenant_app_metadata(tenant_id uuid NOT NULL REFERENCES md_tenants(id),
  app_id uuid NOT NULL REFERENCES md_apps(id), api_name text NOT NULL, label text NOT NULL,
  guest_profile text, PRIMARY KEY(tenant_id,app_id), UNIQUE(tenant_id,api_name));
CREATE TABLE md_app_versions(tenant_id uuid NOT NULL REFERENCES md_tenants(id),
  app_api text NOT NULL, version integer NOT NULL, published boolean NOT NULL DEFAULT false,
  PRIMARY KEY(tenant_id,app_api,version));
CREATE TABLE md_app_version_pages(tenant_id uuid NOT NULL, app_api text NOT NULL,
  version integer NOT NULL, page_api text NOT NULL, layout_variant text NOT NULL,
  page_version integer NOT NULL,
  PRIMARY KEY(tenant_id,app_api,version,page_api,layout_variant),
  FOREIGN KEY(tenant_id,app_api,version)
    REFERENCES md_app_versions(tenant_id,app_api,version) ON DELETE CASCADE);
CREATE TABLE md_app_route_aliases(tenant_id uuid NOT NULL REFERENCES md_tenants(id),
  app_api text NOT NULL REFERENCES md_apps(api_name), slug text NOT NULL,
  PRIMARY KEY(tenant_id,app_api,slug));
CREATE TABLE md_app_domains(domain text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES md_tenants(id), app_api text NOT NULL);
CREATE TABLE md_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES md_tenants(id), landing_app_api text NOT NULL DEFAULT 'Setup');
CREATE TABLE md_permission_rules(tenant_id uuid NOT NULL, permission_set_id uuid NOT NULL,
  resource text NOT NULL, action text NOT NULL, effect text NOT NULL,
  PRIMARY KEY(tenant_id,permission_set_id,resource,action));
`;

async function seed(withQuidtill) {
  await db.query('DROP TABLE IF EXISTS md_permission_rules, md_users, md_app_domains,'
    + ' md_app_route_aliases, md_app_version_pages, md_app_versions,'
    + ' md_tenant_app_metadata, md_apps, md_tenants CASCADE');
  await db.query(DDL);
  const tenant = (await db.query('INSERT INTO md_tenants DEFAULT VALUES RETURNING id')).rows[0].id;
  const app = (await db.query(
    "INSERT INTO md_apps(api_name,label) VALUES('SMARTTILL','Smart Till') RETURNING id")).rows[0].id;
  await db.query('INSERT INTO md_tenant_app_metadata(tenant_id,app_id,api_name,label,guest_profile)'
    + " VALUES($1,$2,'SMARTTILL','Smart Till','smarttill_guest')", [tenant, app]);
  await db.query("INSERT INTO md_app_versions VALUES($1,'SMARTTILL',249,true)", [tenant]);
  await db.query("INSERT INTO md_app_version_pages VALUES($1,'SMARTTILL',249,'smart_till_billing_mp','Desktop',7)",
    [tenant]);
  await db.query("INSERT INTO md_app_route_aliases VALUES($1,'SMARTTILL','till')", [tenant]);
  await db.query("INSERT INTO md_app_domains VALUES('shop.example',$1,'SMARTTILL')", [tenant]);
  await db.query("INSERT INTO md_users(tenant_id,landing_app_api) VALUES($1,'SMARTTILL')", [tenant]);
  const set = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
  await db.query("INSERT INTO md_permission_rules VALUES($1,$2,'App:SMARTTILL','open','allow')",
    [tenant, set]);
  if (withQuidtill) {
    const other = (await db.query(
      "INSERT INTO md_apps(api_name,label) VALUES('quidtill','quidtill') RETURNING id")).rows[0].id;
    await db.query('INSERT INTO md_tenant_app_metadata(tenant_id,app_id,api_name,label)'
      + " VALUES($1,$2,'quidtill','quidtill')", [tenant, other]);
    await db.query("INSERT INTO md_app_versions VALUES($1,'quidtill',249,true)", [tenant]);
    await db.query("INSERT INTO md_app_version_pages VALUES($1,'quidtill',249,'smart_till_billing_mp','Desktop',7)",
      [tenant]);
    await db.query("INSERT INTO md_permission_rules VALUES($1,$2,'App:quidtill','open','allow')",
      [tenant, set]);
  }
  return tenant;
}

async function renameInTransaction() {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await applyQuidtillRename(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function count(sql) {
  return (await db.query(sql)).rows[0].n;
}

try {
  // Normal case: SMARTTILL only. Old code died here on the version-pages FK.
  await seed(false);
  await renameInTransaction();
  assert.equal(await count("SELECT count(*)::int n FROM md_apps WHERE api_name='quidtill' AND label='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_tenant_app_metadata WHERE api_name='quidtill' AND guest_profile='quidtill_guest'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_versions WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_version_pages WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_route_aliases WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_domains WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_users WHERE landing_app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_permission_rules WHERE resource='App:quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_versions WHERE lower(app_api)='smarttill'"), 0);
  // Second run: fast-path no-op, still no FK error.
  await renameInTransaction();
  assert.equal(await count("SELECT count(*)::int n FROM md_app_version_pages WHERE app_api='quidtill'"), 1);
  // FKs are enforced again immediately for normal writes after the rename.
  await assert.rejects(
    () => db.query("INSERT INTO md_app_version_pages SELECT tenant_id,'nope',249,'p','Desktop',1 FROM md_app_versions"),
    /foreign key/);

  // Collision case: quidtill already exists beside SMARTTILL. Startup must
  // not crash; references move, colliding duplicates drop, old app row stays.
  await seed(true);
  await renameInTransaction();
  assert.equal(await count("SELECT count(*)::int n FROM md_app_versions WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_version_pages WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_app_route_aliases WHERE app_api='quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_permission_rules WHERE resource='App:quidtill'"), 1);
  assert.equal(await count("SELECT count(*)::int n FROM md_apps WHERE api_name='quidtill'"), 1);
  await renameInTransaction();
  console.log('quidtill rename SQL smoke: ok');
} finally {
  await db.end();
}
