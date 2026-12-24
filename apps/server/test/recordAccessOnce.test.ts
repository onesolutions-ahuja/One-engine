/**
 * Lists ask what is the same for every row (record type, access to a looked-up record's Object) once
 * per statement. The rows a user gets must be exactly those md_record_access() allows, row by row.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway); it is skipped without it.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fastRecordAccess,relatedRecordAccess} from '../src/system-support/record-access-fast.js';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;

test('the access parameters are checked: nothing else reaches the SQL',()=>{
 assert.throws(()=>relatedRecordAccess('$1','$3',"Invoice'; DROP TABLE x --"),/Invalid access parameters/);
 assert.throws(()=>relatedRecordAccess('$1','$3 OR true','Invoice'),/Invalid access parameters/);
 assert.throws(()=>fastRecordAccess('$1','$3','read','r',"'Invoice'"),/Invalid access parameters/);
 assert.match(relatedRecordAccess('$1','$3','Invoice'),/ELSE md_record_access\(\$1,\$3,rel\.id,'read'\)/);
});

test('one check per statement gives the rows md_record_access gives',{skip:!url,timeout:300_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const schema='access_once_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
 await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace"
  +" WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);
 isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const tenant=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('shop','Shop') RETURNING id")).rows[0]!.id;
  const user=async(email:string)=>(await db.query<{id:string}>(
   "INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,'x') RETURNING id",[tenant,email])).rows[0]!.id;
  for(const object of ['Bill','BillLine'])await db.query(
   'INSERT INTO md_object_definitions(tenant_id,api_name,label) VALUES($1,$2,$2)',[tenant,object]);
  for(const type of ['master','Refund','Trade'])await db.query(
   `INSERT INTO md_object_record_types(tenant_id,object_api,record_type_id,developer_name,label) VALUES($1,'Bill',$2,$2,$2)
    ON CONFLICT DO NOTHING`,[tenant,type]);
  /** A user with one permission set holding these [resource, action, effect] rules. */
  const withRules=async(name:string,rules:Array<[string,string,string]>)=>{
   const id=await user(name+'@shop.test');
   const set=(await db.query<{id:string}>('INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,$2) RETURNING id',[tenant,name])).rows[0]!.id;
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,id,set]);
   for(const [resource,action,effect] of rules)await db.query(
    'INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,$5)',[tenant,set,resource,action,effect]);
   return id;
  };
  const owner=await withRules('owner',[['*','*','allow']]);
  const people:Record<string,string>={owner,
   // Every bill except one record type.
   noRefunds:await withRules('noRefunds',[['*','*','allow'],['RecordType:Bill.Refund','read','deny']]),
   // The Object, only one record type, all records.
   tradeOnly:await withRules('tradeOnly',[['Bill','read','allow'],['Bill','viewAll','allow'],['RecordType:Bill.Trade','read','allow']]),
   // The Object but no broad grant: the slow, row by row way (own records only).
   ownOnly:await withRules('ownOnly',[['Bill','read','allow'],['RecordType:Bill.master','read','allow'],['RecordType:Bill.Trade','read','allow']]),
   nothing:await withRules('nothing',[])};
  const types=[null,'master','Refund','Trade'];
  for(let i=0;i<48;i++)await db.query(
   "INSERT INTO md_records(tenant_id,object_api,record_type_id,owner_id,is_deleted) VALUES($1,'Bill',$2,$3,$4)",
   [tenant,types[i%4],i%3===0?people.ownOnly:owner,i%11===10]);
  const ids=async(predicate:string,who:string,cte='')=>(await db.query<{id:string}>(
   `${cte}SELECT r.id FROM md_records r WHERE r.tenant_id=$1 AND r.object_api=$2 AND $3::uuid IS NOT NULL AND ${predicate} ORDER BY r.id`,
   [tenant,'Bill',who])).rows.map(row=>row.id);
  const fast="WITH access_fast AS MATERIALIZED (SELECT md_object_access_fast($1,$3,$2,'read') AS fast) ";
  const counts:Record<string,number>={};
  for(const [name,who] of Object.entries(people)){
   const truth=await ids("md_record_access($1,$3,r.id,'read')",who);
   assert.deepEqual(await ids(fastRecordAccess('$1','$3','read','r','$2'),who,fast),truth,name+': a list');
   assert.deepEqual(await ids(relatedRecordAccess('$1','$3','Bill','r'),who),truth,name+': a looked-up record');
   // The rows are bills: a predicate for another Object must fall back, never widen.
   assert.deepEqual(await ids(relatedRecordAccess('$1','$3','BillLine','r'),who),truth,name+': a row of another Object');
   counts[name]=truth.length;
  }
  assert.equal(counts.nothing,0);
  assert.ok(counts.owner!>counts.noRefunds!&&counts.noRefunds!>counts.tradeOnly!&&counts.tradeOnly!>0,'the people really differ');
  assert.ok(counts.ownOnly!>0&&counts.ownOnly!<counts.owner!);
  // A per-record rule turns the fast way off; the answer still matches.
  const one=(await ids('true',owner))[0]!;
  await db.query(`INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect)
   SELECT tenant_id,id,'Record:'||$2,'read','deny' FROM md_permission_sets WHERE tenant_id=$1 AND api_name='owner'`,[tenant,one]);
  const truth=await ids("md_record_access($1,$3,r.id,'read')",owner);
  assert.equal(truth.includes(one),false);
  assert.deepEqual(await ids(fastRecordAccess('$1','$3','read','r','$2'),owner,fast),truth);
  assert.deepEqual(await ids(relatedRecordAccess('$1','$3','Bill','r'),owner),truth);
 }finally{
  await db.close();
  await setup.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
 }
});
