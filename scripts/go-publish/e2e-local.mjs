#!/usr/bin/env node
// Local production-like GO Publish chain, end to end, no live server:
//
//   Postgres (throwaway) + platform schema/migrations
//   -> seed tenant/user/role/permissions/objects/records
//   -> convert (sample app, or a real PageBuilder export)
//   -> codegen (generate + go vet + go build; Flutter skipped, fast)
//   -> build + run the shared Go runtime (GO_PUBLISH_ROOT/DATABASE_URL/PORT)
//   -> platform refresh token -> POST /api/go/auth/app/session
//   -> POST /api/go/apps/{app}/pages/{page}/data  (assert: not 503, expect 200)
//
// Usage:
//   node scripts/go-publish/e2e-local.mjs                 # sample package (fast, CI)
//   node scripts/go-publish/e2e-local.mjs --export <file> # real export, e.g. Quidtill
//   node scripts/go-publish/e2e-local.mjs --keep          # keep the temp folder
//   node scripts/go-publish/e2e-local.mjs --page login    # page-data page override
//   node scripts/go-publish/e2e-local.mjs --skip-codegen-build  # generate only, faster rerun
//
// Postgres: uses $DATABASE_URL when set (CI service container; the public
// schema is dropped/rebuilt only with --reset or GO_E2E_RESET=1, so point
// it at a throwaway database). Otherwise initdb's a throwaway cluster from
// $PG_BIN_DIR, ~/workspace/tools/postgres/bin, or PATH. As root, Postgres
// runs as user "nobody" (it refuses to run as root).
// Go: $GO_BIN, ~/workspace/tools/go/bin/go, or PATH. Generated code needs
// go1.24; GOTOOLCHAIN=auto lets an older local Go fetch/use the cached
// 1.24 toolchain. No secrets: the only token is minted here for the
// throwaway database and never printed.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const argValue = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : null;
};
const EXPORT_PATH = argValue('--export');
const PAGE_OVERRIDE = argValue('--page');
const KEEP = args.includes('--keep');
const SKIP_CODEGEN_BUILD = args.includes('--skip-codegen-build');
const ALL_PAGES = args.includes('--all-pages');
const RESET = args.includes('--reset') || process.env.GO_E2E_RESET === '1';

// Fixed ids so reruns and logs are comparable (same shape as the Go
// Postgres integration fixture).
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const APP_ID = '33333333-3333-4333-8333-333333333333';
const ROLE_ID = '55555555-5555-4555-8555-555555555501';
const SET_ID = '66666666-6666-4666-8666-666666666601';
const FAMILY_ID = '44444444-4444-4444-8444-444444444444';
const SYSTEM_FIELDS = new Set([
  'Id', 'CreatedDate', 'CreatedAt', 'LastModifiedDate', 'CreatedById',
  'LastModifiedById', 'CreatedBy', 'LastModifiedBy', 'OwnerId', 'Owner',
  'RecordTypeId', 'IsDeleted', 'SystemModstamp', 'SYSTEM_KIND',
]);

const steps = [];
async function step(name, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    const detail = typeof result === 'string' ? result : result?.detail;
    steps.push({ name, ok: true, ms: Date.now() - started, detail });
    console.log(`ok   ${name} (${Date.now() - started}ms)${detail ? ` — ${detail}` : ''}`);
    return typeof result === 'string' ? undefined : result?.value;
  } catch (error) {
    steps.push({ name, ok: false, ms: Date.now() - started, detail: error.message });
    console.error(`FAIL ${name} (${Date.now() - started}ms) — ${error.message}`);
    throw error;
  }
}
const assert = (condition, message) => { if (!condition) throw new Error(message); };

function findTool(envName, candidates, fallback) {
  if (process.env[envName]) return process.env[envName];
  return candidates.find((path) => existsSync(path)) ?? fallback;
}
const GO = findTool('GO_BIN', [join(homedir(), 'workspace/tools/go/bin/go')], 'go');
const PG_BIN = findTool('PG_BIN_DIR', [join(homedir(), 'workspace/tools/postgres/bin')], null);
const pgTool = (name) => (PG_BIN ? join(PG_BIN, name) : name);

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options,
  });
  if (result.error?.code === 'ENOENT') {
    throw new Error(`${command} not found (set ${options.envName ?? 'PATH'})`);
  }
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().slice(-3000);
    throw new Error(`${command} ${commandArgs.join(' ')} exited ${result.status}\n${tail}`);
  }
  return result.stdout ?? '';
}

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
  server.on('error', reject);
});

// --- convert -------------------------------------------------------------
async function convert() {
  const { convertApp } = await import(
    join(REPO, 'apps/server/src/go-converter/index.mjs'));
  let result;
  if (EXPORT_PATH) {
    const input = JSON.parse(readFileSync(EXPORT_PATH, 'utf8'));
    result = convertApp(input, {
      memory: true, version: 1, tenantId: TENANT_ID, appId: APP_ID,
    });
  } else {
    const { sampleInput, sampleOptions } = await import(
      join(REPO, 'docs/go-publish/sample/generate.mjs'));
    const input = sampleInput();
    input.tenant = { ...input.tenant, id: TENANT_ID };
    input.app = { ...input.app, id: APP_ID };
    result = convertApp(input, { ...sampleOptions(), version: 1 });
  }
  assert(result.status === 'ok',
    `converter status ${result.status}: unsupported=${JSON.stringify(result.report?.unsupportedGrouped ?? []).slice(0, 800)}`);
  const pkg = result.packages;
  assert(pkg?.manifest?.appApiName, 'converted package has no appApiName');
  return pkg;
}

// --- Postgres ------------------------------------------------------------
let pgProcess = null; // { stop() }
async function startPostgres(workDir) {
  if (process.env.DATABASE_URL) {
    return { url: process.env.DATABASE_URL, external: true };
  }
  const dataDir = join(workDir, 'pgdata');
  const socketDir = join(workDir, 'pgsock');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(socketDir, { recursive: true });
  const asRoot = process.getuid?.() === 0;
  // nobody cannot traverse $HOME, so stage the Postgres tools beside the
  // data dir (bin/lib/share, RUNPATH is $ORIGIN/../lib) when running as root.
  let pgBin = PG_BIN;
  if (asRoot && PG_BIN) {
    const staged = join(workDir, 'pg-tools');
    for (const part of ['bin', 'lib', 'share']) {
      const source = join(PG_BIN, '..', part);
      // cp -a, not cpSync: cpSync absolutizes symlinks (libpq.so.5 ->
      // $HOME/...), which nobody then cannot traverse.
      if (existsSync(source)) {
        mkdirSync(join(staged, part), { recursive: true });
        run('cp', ['-a', `${source}/.`, join(staged, part)]);
      }
    }
    pgBin = join(staged, 'bin');
  }
  const tool = (name) => (pgBin ? join(pgBin, name) : name);
  // Postgres refuses root: run it as nobody, owning only its own folders.
  const wrap = (command, commandArgs) => (asRoot
    ? ['runuser', ['-u', 'nobody', '--', 'env', `HOME=${workDir}`, command, ...commandArgs]]
    : [command, commandArgs]);
  if (asRoot) {
    const dirs = [workDir, dataDir, socketDir];
    if (pgBin) dirs.push(join(workDir, 'pg-tools'), pgBin);
    for (const dir of dirs) {
      chownSync(dir, 65534, 65534);
      chmodSync(dir, 0o700);
    }
    if (pgBin) run('chown', ['-R', 'nobody:nogroup', join(workDir, 'pg-tools')]);
  }
  run(...wrap(tool('initdb'), [
    '-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8',
  ]), { envName: 'PG_BIN_DIR' });
  const port = await freePort();
  const [command, commandArgs] = wrap(tool('postgres'), [
    '-D', dataDir, '-p', String(port), '-k', socketDir,
    '-c', 'listen_addresses=127.0.0.1', '-c', 'fsync=off',
  ]);
  const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  pgProcess = { child };
  const url = `postgres://postgres@127.0.0.1:${port}/postgres`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`postgres exited early:\n${log.slice(-2000)}`);
    try {
      const client = await pgClient(url);
      await client.query('SELECT 1');
      await client.end();
      return { url, external: false, port };
    } catch {
      if (Date.now() > deadline) throw new Error(`postgres did not start:\n${log.slice(-2000)}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

let pgModule = null;
async function pgClient(url) {
  if (!pgModule) {
    try {
      pgModule = await import('pg');
    } catch {
      const require = createRequire(join(REPO, 'apps/server/package.json'));
      pgModule = require('pg');
    }
  }
  const Client = pgModule.Client ?? pgModule.default?.Client;
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

// Platform DDL exactly as the Go Postgres integration fixture loads it:
// schema.sql + migrations + the applySystemMigrations DDL extracted
// verbatim from main source (never copied by hand, so it cannot drift).
function extractDDL(relativePath, name) {
  const text = readFileSync(join(REPO, 'apps/server/src', relativePath), 'utf8');
  const at = text.indexOf(name);
  assert(at >= 0, `${name} not in ${relativePath}`);
  const open = text.indexOf('`', at);
  const close = text.indexOf('`', open + 1);
  assert(open >= 0 && close > open, `${name} literal not found in ${relativePath}`);
  return text.slice(open + 1, close);
}

async function loadSchema(client, external) {
  if (!external || RESET) {
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
  const files = [
    'system-files/schema.sql',
    'system-support/migrations/native-storage-compat.sql',
    'system-support/migrations/20261107-core-baseline.sql',
    'system-support/migrations/native-storage-cutover.sql',
  ];
  for (const file of files) {
    await client.query(readFileSync(join(REPO, 'apps/server/src', file), 'utf8'));
  }
  // Copied from postgres_integration_test.go (record-access-fast.ts,
  // app-sign-in-service.ts, app-domain-service.ts, system-migrations.ts).
  await client.query(`
CREATE OR REPLACE FUNCTION md_object_access_fast(t uuid,u uuid,obj text,act text)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((
  SELECT EXISTS(SELECT 1 FROM md_object_definitions o WHERE o.tenant_id=t AND o.api_name=obj AND o.deleted_at IS NULL)
   AND md_rbac_allowed(t,u,obj,act)
   AND NOT EXISTS(SELECT 1 FROM md_permission_rules pr WHERE pr.tenant_id=t AND pr.resource LIKE 'Record:%')
   AND NOT EXISTS(SELECT 1 FROM md_record_policies rp WHERE rp.tenant_id=t AND rp.object_api=obj
    AND rp.kind='restriction' AND rp.enabled)
   AND NOT EXISTS(SELECT 1 FROM md_field_definitions master WHERE master.tenant_id=t AND master.object_api=obj
    AND master.relationship_type='Master-Detail' AND master.deleted_at IS NULL)
   AND (scope.value IS NULL OR scope.value='all')
   AND (scope.value='all'
    OR md_rbac_allowed(t,u,obj,'modifyAll') OR md_rbac_allowed(t,u,'Record','modifyAll')
    OR (act='read' AND (md_rbac_allowed(t,u,obj,'viewAll') OR md_rbac_allowed(t,u,'Record','viewAll')))
    OR (act='read' AND setting.default_access IN ('Public Read Only','Public Read/Write'))
    OR (act='edit' AND setting.default_access='Public Read/Write'))
  FROM md_users usr
  CROSS JOIN LATERAL (SELECT md_effective_reporting_scope(t,u,obj) AS value) scope
  LEFT JOIN md_sharing_settings setting ON setting.tenant_id=t AND setting.object_api=obj
  WHERE usr.tenant_id=t AND usr.id=u AND usr.enabled AND usr.user_type='internal'
 ),false)
$$;`);
  await client.query(`
ALTER TABLE md_sessions ADD COLUMN IF NOT EXISTS app_api text;
ALTER TABLE md_refresh_sessions ADD COLUMN IF NOT EXISTS app_api text;
ALTER TABLE md_refresh_sessions ADD COLUMN IF NOT EXISTS app_signed_in_at timestamptz;
CREATE TABLE IF NOT EXISTS md_app_sign_in_settings(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 expires_after text NOT NULL DEFAULT '1d' CHECK (expires_after IN ('5m','1d','1w','never')),
 updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api));`);
  await client.query(`
CREATE TABLE IF NOT EXISTS md_app_domains(
 domain text PRIMARY KEY CHECK (domain=lower(domain)),
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 allow_all_tenants boolean NOT NULL DEFAULT false,
 verification_token text NOT NULL,
 verified_at timestamptz,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,app_api));`);
  for (const [file, name] of [
    ['system-support/native-object-storage.ts', 'NATIVE_OBJECT_DDL'],
    ['system-support/screen-pairing-service.ts', 'SCREEN_PAIRING_DDL'],
    ['system-support/guest-access-service.ts', 'GUEST_ACCESS_DDL'],
    ['system-support/till-login-service.ts', 'TILL_LOGIN_DDL'],
    ['system-support/report-definition.ts', 'REPORT_DDL'],
    ['system-support/report-access.ts', 'REPORT_ACCESS_DDL'],
  ]) {
    await client.query(extractDDL(file, name));
  }
  await client.query(`
ALTER TABLE md_tenant_app_metadata
  ADD COLUMN IF NOT EXISTS guest_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS guest_page text,
  ADD COLUMN IF NOT EXISTS guest_profile text,
  ADD COLUMN IF NOT EXISTS guest_object text;
ALTER TABLE md_tenant_app_metadata
  ADD COLUMN IF NOT EXISTS lock_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lock_idle_minutes integer NOT NULL DEFAULT 5;
ALTER TABLE md_users
  ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb;`);
}

// --- seed ----------------------------------------------------------------
// Field types: converter fieldDefinitions when supplied (sample), else
// inferred from query filter literals (export: Active=true -> boolean,
// Price>0 -> currency), else text. Name is seeded as a real field.
function collectFields(pkg) {
  const objects = new Map(); // object -> Map(field -> dataType)
  const add = (object, field, type = 'text') => {
    if (!object || !field || SYSTEM_FIELDS.has(field)) return;
    if (!objects.has(object)) objects.set(object, new Map());
    const fields = objects.get(object);
    if (!fields.has(field) || (fields.get(field) === 'text' && type !== 'text')) {
      fields.set(field, type);
    }
  };
  const typeMap = {
    currency: 'currency', number: 'number', percent: 'percent',
    boolean: 'boolean', date: 'date', datetime: 'datetime',
    picklist: 'picklist', multipicklist: 'multipicklist',
  };
  for (const [object, schema] of Object.entries(pkg.data.schema?.objects ?? {})) {
    add(object, 'Name');
    for (const field of schema.fields ?? []) {
      add(object, typeof field === 'string' ? field : field.apiName);
    }
    const definitions = Array.isArray(schema.fieldDefinitions)
      ? schema.fieldDefinitions
      : Object.entries(schema.fieldDefinitions ?? {})
        .map(([apiName, def]) => ({ apiName, ...def }));
    for (const def of definitions) {
      add(object, def.apiName, typeMap[String(def.dataType ?? '').toLowerCase()] ?? 'text');
    }
  }
  const walkFilter = (object, filter) => {
    if (!filter || typeof filter !== 'object') return;
    for (const child of filter.children ?? []) walkFilter(object, child);
    if (filter.field) {
      const value = filter.value?.kind === 'literal' ? filter.value.value : undefined;
      const type = typeof value === 'boolean' ? 'boolean'
        : typeof value === 'number' ? 'currency' : 'text';
      add(object, filter.field, type);
    }
  };
  for (const query of pkg.data.queries ?? []) {
    add(query.object, 'Name');
    for (const field of query.fields ?? []) {
      if ((field.relationshipPath ?? []).length <= 1) add(query.object, field.field);
    }
    walkFilter(query.object, query.filter);
    for (const sort of query.sort ?? []) {
      if ((sort.relationshipPath ?? []).length <= 1) add(query.object, sort.field);
    }
  }
  for (const object of Object.keys(pkg.permissions.objectsUsed ?? {})) add(object, 'Name');
  return objects;
}

async function seed(client, pkg, page) {
  const appAPI = pkg.manifest.appApiName;
  const objects = collectFields(pkg);
  await client.query(
    `INSERT INTO md_tenants (id, slug, name, status) VALUES ($1,'e2e','E2E','ACTIVE')`,
    [TENANT_ID]);
  await client.query(
    `INSERT INTO md_users (id, tenant_id, email, password_hash, display_name,
       time_zone, locale, currency_iso_code)
     VALUES ($1,$2,'e2e@example.test','x','E2E User','Europe/London','en-GB','GBP')`,
    [USER_ID, TENANT_ID]);
  await client.query(
    `INSERT INTO md_roles (id, tenant_id, api_name, label) VALUES ($1,$2,'Cashier','Cashier')`,
    [ROLE_ID, TENANT_ID]);
  await client.query(
    'INSERT INTO md_user_roles (tenant_id, user_id, role_id) VALUES ($1,$2,$3)',
    [TENANT_ID, USER_ID, ROLE_ID]);
  await client.query(
    `INSERT INTO md_permission_sets (id, tenant_id, api_name, label)
     VALUES ($1,$2,'E2EUser','E2E User')`, [SET_ID, TENANT_ID]);
  await client.query(
    'INSERT INTO md_role_permission_sets (tenant_id, role_id, permission_set_id) VALUES ($1,$2,$3)',
    [TENANT_ID, ROLE_ID, SET_ID]);

  const rules = [[`App:${appAPI}`, 'read']];
  for (const [object, fields] of objects) {
    for (const action of ['read', 'create', 'edit', 'delete', 'viewAll', 'modifyAll']) {
      rules.push([object, action]);
    }
    for (const field of fields.keys()) {
      for (const action of ['read', 'create', 'edit', 'delete']) {
        rules.push([`${object}.${field}`, action]);
      }
    }
  }
  // One multi-row insert per chunk: an export package has ~60 objects.
  for (let at = 0; at < rules.length; at += 500) {
    const chunk = rules.slice(at, at + 500);
    const values = chunk.map((_, i) => `($1,$2,$${i * 2 + 3},$${i * 2 + 4},'allow')`).join(',');
    await client.query(
      `INSERT INTO md_permission_rules (tenant_id, permission_set_id, resource, action, effect)
       VALUES ${values} ON CONFLICT DO NOTHING`,
      [TENANT_ID, SET_ID, ...chunk.flat()]);
  }

  await client.query(
    'INSERT INTO md_apps (id, api_name, label) VALUES ($1,$2,$3)',
    [APP_ID, appAPI, pkg.manifest.appName ?? appAPI]);
  await client.query(
    'INSERT INTO md_app_installations (tenant_id, app_id) VALUES ($1,$2)', [TENANT_ID, APP_ID]);
  await client.query(
    'INSERT INTO md_app_entitlements (tenant_id, app_id, active) VALUES ($1,$2,true)',
    [TENANT_ID, APP_ID]);
  await client.query(
    `INSERT INTO md_tenant_app_metadata (tenant_id, app_id, api_name, label)
     VALUES ($1,$2,$3,$4)`,
    [TENANT_ID, APP_ID, appAPI, pkg.manifest.appName ?? appAPI]);

  // Object + field definitions; native DDL triggers create the typed
  // tables exactly as in production.
  for (const [object, fields] of objects) {
    await client.query(
      `INSERT INTO md_object_definitions (tenant_id, api_name, label)
       VALUES ($1,$2,$2) ON CONFLICT DO NOTHING`, [TENANT_ID, object]);
    for (const [field, type] of fields) {
      await client.query(
        `INSERT INTO md_field_definitions (tenant_id, object_api, api_name, label, data_type)
         VALUES ($1,$2,$3,$3,$4) ON CONFLICT DO NOTHING`,
        [TENANT_ID, object, field, type]);
    }
  }

  // One record per object the chosen page preloads, satisfying its eq
  // filters (sample: Product Tea/Price; export login: StaffMember
  // Active+PinSet, NamedDevice POS Terminal+Active), so page-data has
  // real rows to return.
  const plans = page
    ? (pkg.data.preload ?? []).filter((entry) =>
      entry.page === page || entry.page.startsWith(`${page}.`))
    : (pkg.data.preload ?? []);
  const seeded = new Map(); // object -> extras
  const collectEq = (filter, extras) => {
    if (!filter || typeof filter !== 'object') return;
    for (const child of filter.children ?? []) collectEq(child, extras);
    if (filter.op === 'eq' && filter.field && filter.value?.kind === 'literal') {
      extras[filter.field] = filter.value.value;
    }
    if (['gt', 'gte'].includes(filter.op) && filter.field
      && typeof filter.value?.value === 'number') {
      extras[filter.field] = filter.value.value + 2.5;
    }
  };
  for (const queryId of plans.flatMap((entry) => entry.preload ?? [])) {
    const query = (pkg.data.queries ?? []).find((entry) => entry.id === queryId);
    if (!query?.object) continue;
    if (!seeded.has(query.object)) seeded.set(query.object, {});
    collectEq(query.filter, seeded.get(query.object));
  }
  if (!seeded.size) seeded.set('Product', { Price: 2.5 });
  for (const [object, extras] of seeded) {
    if (!objects.has(object)) continue;
    const recordId = randomUUID();
    await client.query(
      'INSERT INTO md_records (id, tenant_id, object_api, owner_id) VALUES ($1,$2,$3,$4)',
      [recordId, TENANT_ID, object, USER_ID]);
    const table = (await client.query(
      'SELECT table_name FROM md_native_objects WHERE tenant_id=$1 AND object_api=$2',
      [TENANT_ID, object])).rows[0]?.table_name;
    assert(table, `no native table for ${object}`);
    const name = object === 'Product' ? 'Tea' : `E2E ${object}`;
    const present = [...new Set([...Object.keys(extras), 'Name'])];
    const nameColumn = (await client.query(
      `SELECT column_name FROM md_native_fields
       WHERE tenant_id=$1 AND object_api=$2 AND field_api='Name'`,
      [TENANT_ID, object])).rows[0]?.column_name;
    if (nameColumn) {
      await client.query(
        `UPDATE "${table}" SET extras=$3::jsonb, present_fields=$4, "${nameColumn}"=$5
         WHERE tenant_id=$1 AND id=$2`,
        [TENANT_ID, recordId, JSON.stringify(extras), present, name]);
    } else {
      await client.query(
        `UPDATE "${table}" SET extras=$3::jsonb, present_fields=$4
         WHERE tenant_id=$1 AND id=$2`,
        [TENANT_ID, recordId, JSON.stringify(extras), present]);
    }
  }

  // Platform login: a refresh session whose token only this process knows.
  const refreshToken = `e2e-${randomBytes(32).toString('hex')}`;
  const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
  await client.query(
    `INSERT INTO md_refresh_sessions
       (tenant_id, user_id, token_hash, expires_at, absolute_expires_at, family_id, last_seen_at)
     VALUES ($1,$2,$3, now()+interval '30 days', now()+interval '30 days', $4, now())`,
    [TENANT_ID, USER_ID, tokenHash, FAMILY_ID]);
  const fieldCount = [...objects.values()].reduce((sum, fields) => sum + fields.size, 0);
  return {
    refreshToken,
    detail: `${objects.size} objects, ${fieldCount} fields, ${rules.length} permission rules, `
      + `records: ${[...seeded.keys()].join(', ')}`,
  };
}

// --- main ----------------------------------------------------------------
async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'go-e2e-'));
  let runtime = null;
  let client = null;
  try {
    const pkg = await step('convert', async () => {
      const converted = await convert();
      const m = converted.manifest;
      return {
        value: converted,
        detail: `${EXPORT_PATH ? `export ${EXPORT_PATH}` : 'sample'}: app=${m.appApiName} `
          + `pages=${m.pages?.length} queries=${converted.data.queries?.length ?? 0} `
          + `unsupported=${m.unsupportedCount} blocked=${m.data?.blockedCount ?? 0}`,
      };
    });
    const appAPI = pkg.manifest.appApiName;
    const page = PAGE_OVERRIDE ?? pkg.manifest.homePageApiName
      ?? pkg.manifest.pages?.[0];
    assert(page, 'no page to request page-data for');

    const publishRoot = join(workDir, 'go-publish');
    const versionDir = join(publishRoot, 'tenants', TENANT_ID, 'apps', APP_ID, 'versions', '1');
    mkdirSync(versionDir, { recursive: true });
    for (const [file, key] of [
      ['manifest.json', 'manifest'], ['ui.json', 'ui'], ['functions.json', 'functions'],
      ['data.json', 'data'], ['permissions.json', 'permissions'],
    ]) {
      writeFileSync(join(versionDir, file), JSON.stringify(pkg[key]));
    }
    writeFileSync(join(publishRoot, 'tenants', TENANT_ID, 'apps', APP_ID, 'current.json'),
      JSON.stringify({ version: 1 }));

    await step('codegen generate + go vet/build (flutter skipped)', async () => {
      const { generate } = await import(join(REPO, 'apps/server/src/go-codegen/index.mjs'));
      const { writeFiles } = await import(join(REPO, 'apps/server/src/go-codegen/build.mjs'));
      const files = generate(pkg);
      const outDir = join(workDir, 'generated');
      writeFiles(files, outDir);
      // Generated go.mod replace is repo-relative (./apps/go-runtime):
      // link that path to the real runtime, as the codegen test does.
      mkdirSync(join(outDir, 'apps'), { recursive: true });
      symlinkSync(join(REPO, 'apps/go-runtime'), join(outDir, 'apps/go-runtime'), 'dir');
      if (SKIP_CODEGEN_BUILD) return `${files.size} files (vet/build skipped)`;
      const env = goEnv();
      run(GO, ['vet', './...'], { cwd: outDir, env, envName: 'GO_BIN' });
      run(GO, ['build', './...'], { cwd: outDir, env, envName: 'GO_BIN' });
      return `${files.size} files`;
    });

    const database = await step('postgres start', async () => {
      const started = await startPostgres(workDir);
      return {
        value: started,
        detail: started.external ? 'DATABASE_URL (external)' : `throwaway cluster on :${started.port}`,
      };
    });
    client = await pgClient(database.url);
    await step('schema + migrations', async () => {
      await loadSchema(client, database.external);
      const tables = (await client.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
         WHERE table_schema='public'`)).rows[0].n;
      return `${tables} tables`;
    });
    const seeded = await step('seed tenant/user/permissions/objects/records',
      async () => { const value = await seed(client, pkg, ALL_PAGES ? null : page); return { value, detail: value.detail }; });
    await client.end();
    client = null;

    const runtimeBin = join(workDir, 'go-runtime');
    await step('build go-runtime', async () => {
      run(GO, ['build', '-o', runtimeBin, './cmd/go-runtime'], {
        cwd: join(REPO, 'apps/go-runtime'), env: goEnv(), envName: 'GO_BIN',
      });
      return run(GO, ['version'], { env: goEnv() }).trim();
    });

    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    await step('run go-runtime + healthz', async () => {
      runtime = spawn(runtimeBin, [], {
        env: {
          ...process.env,
          GO_PUBLISH_ROOT: publishRoot,
          DATABASE_URL: database.url,
          PORT: String(port),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let log = '';
      runtime.stdout.on('data', (chunk) => { log += chunk; });
      runtime.stderr.on('data', (chunk) => { log += chunk; });
      runtime.log = () => log;
      const deadline = Date.now() + 30_000;
      for (;;) {
        if (runtime.exitCode !== null) {
          throw new Error(`go-runtime exited ${runtime.exitCode}:\n${log.slice(-2000)}`);
        }
        try {
          const response = await fetch(`${base}/healthz`, { headers: { Connection: 'close' } });
          if (response.ok) {
            const body = await response.json();
            assert(body.apps >= 1, `healthz apps=${body.apps}, package did not load:\n${log.slice(-2000)}`);
            return `apps=${body.apps} on :${port}`;
          }
        } catch { /* not up yet */ }
        if (Date.now() > deadline) throw new Error(`go-runtime did not start:\n${log.slice(-2000)}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    });

    const accessToken = await step('app session (platform refresh -> app token)', async () => {
      const response = await fetch(`${base}/api/go/auth/app/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({ app: appAPI, platformRefreshToken: seeded.refreshToken }),
      });
      const body = await response.json().catch(() => ({}));
      assert(response.status === 200,
        `app session ${response.status}: ${JSON.stringify(body).slice(0, 500)}\n${runtime.log().slice(-1000)}`);
      assert(body.access_token, 'app session returned no access_token');
      return { value: body.access_token, detail: `app=${appAPI} user=${body.user?.email ?? '?'}` };
    });

    const pagesToCheck = ALL_PAGES ? (pkg.manifest.pages ?? [page]) : [page];
    const pageFailures = [];
    for (const checkPage of pagesToCheck) {
    await step(`page-data POST /api/go/apps/${appAPI}/pages/${checkPage}/data`, async () => {
      const response = await fetch(
        `${base}/api/go/apps/${encodeURIComponent(appAPI)}/pages/${encodeURIComponent(checkPage)}/data`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json', Connection: 'close',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ values: {} }),
        });
      const text = await response.text();
      if (response.status !== 200) {
        pageFailures.push(`${checkPage}: ${response.status} ${text.slice(0, 300)}`);
        return `FAILED ${response.status}`;
      }
      const body = JSON.parse(text);
      const keys = Object.keys(body.data ?? {});
      return `200, version=${body.version}, data keys=${keys.length}`
        + (keys.length ? ` (${keys.slice(0, 3).join(', ')}${keys.length > 3 ? ', …' : ''})` : '');
    });
    }
    assert(!pageFailures.length,
      `page-data failures:\n${pageFailures.join('\n')}\n${runtime.log().slice(-2000)}`);

    console.log(`\nPASS go-e2e ${EXPORT_PATH ? 'export' : 'sample'} `
      + `(${steps.reduce((sum, entry) => sum + entry.ms, 0)}ms total)`);
  } finally {
    if (client) await client.end().catch(() => {});
    await stopChild(runtime, 'SIGTERM');
    await stopChild(pgProcess?.child, 'SIGINT');
    if (KEEP) console.log(`kept ${workDir}`);
    else rmSync(workDir, { recursive: true, force: true });
  }
}

// Kill and actually wait (bounded), so the script exits promptly
// instead of lingering on child pipes/connections.
async function stopChild(child, signal) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try { child.kill(signal); } catch { return; }
  const timeout = new Promise((resolve) => setTimeout(resolve, 5000));
  if (await Promise.race([exited.then(() => true), timeout.then(() => false)])) return;
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
}

function goEnv() {
  // Keep the default (warm) Go cache; only pin toolchain behaviour.
  // Generated code declares go 1.24, so an older local Go must be
  // allowed to switch to the 1.24 toolchain.
  return {
    ...process.env,
    GOTOOLCHAIN: process.env.GOTOOLCHAIN ?? 'auto',
    GOFLAGS: process.env.GOFLAGS ?? '-mod=mod',
  };
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(`\nFAIL go-e2e: ${error.message}`);
  process.exit(1);
});
