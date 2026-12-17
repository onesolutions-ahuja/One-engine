import test from 'node:test';
import assert from 'node:assert/strict';
import {applyQuidtillRename,QUIDTILL_RENAME_SQL} from '../src/system-support/quidtill-rename.js';

test('quidtill rename covers app id, label, references and permissions, idempotently',async()=>{
 const seen:string[]=[];
 await applyQuidtillRename({query:async(sql:string)=>{seen.push(sql);return{};}});
 assert.deepEqual(seen,[QUIDTILL_RENAME_SQL]);
 for(const needle of ["information_schema.columns","'app_api','app_api_name','landing_app_api'",
  "UPDATE md_apps SET api_name = 'quidtill', label = 'quidtill'",
  "UPDATE md_tenant_app_metadata SET api_name = 'quidtill', label = 'quidtill'",
  "resource = 'App:quidtill'","lower(api_name) = 'smarttill'"])
  assert.ok(QUIDTILL_RENAME_SQL.includes(needle),needle);
});
