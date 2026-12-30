/** The search box reads the records' own text indexes; no second copy of the text is kept (PostgreSQL). */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('search finds the same records without a copy',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const schema='search_'+Date.now(),setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 t.after(async()=>{await db.close();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();});
 await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
 await applySystemMigrations(db);await applySystemMigrations(db);
 const one=async(sql:string,values:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',values)).rows[0]!.id;
 const tenant=await one("INSERT INTO md_tenants(slug,name,status) VALUES('s','s','ACTIVE')",[]);
 const user=await one("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,'a@b.test','x')",[tenant]);
 const set=await one("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'all')",[tenant]);
 await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
 await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
 const field=(apiName:string,dataType='Text(80)')=>({apiName,label:apiName,dataType});
 await new ObjectDefinitionService(db).create(tenant,'Item','Item',[field('Name'),field('Barcode'),field('Note'),field('Price','Number(8,2)')] as never);
 await activateNativeObject(db,tenant,'Item');
 const records=new RecordEngine(db,new RbacEngine(db)),ids:Record<string,string>={};
 for(const [Name,Barcode,Note] of [['Cola Large','5000123','cold drink'],['Cola small','5000124',"men's pick"],['Tea','5000999','goes with cola'],['Water',null,null]])
  ids[Name!]=await records.create(tenant,user,'Item',{Name,Price:2,...(Barcode?{Barcode,Note}:{})} as never);
 const audit=async()=>Number((await db.query<{n:string}>("SELECT count(*) AS n FROM md_setup_audit_events WHERE table_name='md_record_search_values'")).rows[0].n);
 const find=async(search:string,prefixSearch=false)=>
  (await records.list(tenant,user,'Item',50,0,{search,...(prefixSearch?{prefixSearch}:{})})).records.map(row=>row.Name);
 assert.deepEqual((await find('cola')).sort(),['Cola Large','Cola small','Tea']);
 assert.equal((await find('cola')).at(-1),'Tea','a match in the name comes first');
 assert.deepEqual(await find('COLA large'),['Cola Large']);
 assert.deepEqual(await find('"cola large"'),['Cola Large']);
 assert.deepEqual(await find('"large cola"'),[]);
 assert.deepEqual(await find('cola -large'),['Cola small','Tea']);
 assert.deepEqual((await find('water or tea')).sort(),['Tea','Water']);
 assert.deepEqual(await find('col'),[],'a whole word without prefix search');
 assert.deepEqual((await find('50001',true)).sort(),['Cola Large','Cola small']);
 assert.deepEqual(await find("men's"),['Cola small']);
 for(const nothing of ['%','_','zzz',"'"])assert.deepEqual(await find(nothing),[]);
 await records.update(tenant,user,'Item',ids.Tea,{Name:'Green tea'} as never);
 assert.deepEqual(await find('green'),['Green tea']);
 await records.remove(tenant,user,'Item',ids.Water);
 assert.deepEqual(await find('water'),[]);
 const kept=async()=>Number((await db.query<{n:string}>('SELECT count(*) AS n FROM md_record_search_values')).rows[0].n);
 assert.equal(await kept(),0);assert.equal(await audit(),0);
 // A copy left by an older version is emptied at the next start, and search still works.
 await db.query("SELECT md_refresh_record_search_value($1,$2,'Item','Name','old')",[tenant,ids.Tea]);
 assert.equal(await kept(),1);
 await applySystemMigrations(db);
 assert.equal(await kept(),0);
 assert.deepEqual(await find('green'),['Green tea']);
});
