import test from 'node:test';
import assert from 'node:assert/strict';
import {applyQuidtillRename,QUIDTILL_RENAME_SQL} from '../src/system-support/quidtill-rename.js';

// Real-database proof lives in scripts/quidtill-rename-sql-smoke.mjs (CI
// PostgreSQL job): it seeds SMARTTILL with version/version-page/route-alias
// FK children and runs this SQL in a transaction. The 2026-12-17 deploy died
// because the old sweep renamed md_app_version_pages before its parent
// md_app_versions row, violating the FK at startup.
test('quidtill rename covers app id, label, references and permissions, idempotently',async()=>{
 const seen:string[]=[];
 await applyQuidtillRename({query:async(sql:string)=>{seen.push(sql);return{};}});
 assert.deepEqual(seen,[QUIDTILL_RENAME_SQL]);
 for(const needle of ["information_schema.columns","'app_api','app_api_name','landing_app_api'",
  "UPDATE md_apps SET api_name = 'quidtill', label = 'quidtill'",
  "UPDATE md_tenant_app_metadata m SET api_name = 'quidtill', label = 'quidtill'",
  "resource = 'App:quidtill'","lower(api_name) = 'smarttill'"])
  assert.ok(QUIDTILL_RENAME_SQL.includes(needle),needle);
});

test('quidtill rename is FK-safe, fast-path and collision-safe',()=>{
 // app_api FKs are deferred for the migration transaction only, so child and
 // parent rows can be renamed in any order and are checked at commit.
 for(const needle of ['DEFERRABLE INITIALLY IMMEDIATE','SET CONSTRAINTS ALL DEFERRED',
  "c.contype = 'f'","table_schema = current_schema()"])
  assert.ok(QUIDTILL_RENAME_SQL.includes(needle),needle);
 // Fast path: no smarttill app/metadata row means no reference sweep.
 assert.ok(QUIDTILL_RENAME_SQL.includes(
  "IF NOT EXISTS (SELECT 1 FROM md_apps WHERE lower(api_name) = 'smarttill')"));
 // Collision: an existing quidtill app row is never overwritten or duplicated.
 assert.ok(QUIDTILL_RENAME_SQL.includes(
  "NOT EXISTS (SELECT 1 FROM md_apps q WHERE lower(q.api_name) = 'quidtill')"));
});
