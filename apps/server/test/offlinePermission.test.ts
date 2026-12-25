/**
 * The Offline tick in the database: who it blocks, and that it changes no other right.
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway); it is skipped without it.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;

test('an unticked Offline blocks the people of that set only, and no other right changes',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {RbacAdministration}=await import('../src/system-support/rbac-administration.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {readRbac}=await import('../src/system-support/rbac-description.js');
 const {offlineBlocked}=await import('../src/system-support/offline-permissions.js');
 const schema='offline_'+Date.now();
 const setup=new Pool({connectionString:url});
 for(const name of ['pgcrypto','pg_trgm'])await setup.query('CREATE EXTENSION IF NOT EXISTS '+name);
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);
 isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const one=async(sql:string,params:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',params)).rows[0]!.id;
  const tenant=await one("INSERT INTO md_tenants(slug,name) VALUES('shop','Shop')",[]);
  for(const [api,label] of [['GiftCard','Gift Card'],['Cart','Cart']])
   await db.query('INSERT INTO md_object_definitions(tenant_id,api_name,label) VALUES($1,$2,$3)',[tenant,api,label]);
  await db.query("INSERT INTO md_field_definitions(tenant_id,object_api,api_name,label,data_type) VALUES($1,'Cart','Total','Cart total','number')",[tenant]);
  const user=(email:string)=>one("INSERT INTO md_users(tenant_id,email,display_name,password_hash,enabled) VALUES($1,$2,$2,'x',true)",[tenant,email]);
  const admin=await user('admin@x.co'),cashier=await user('cashier@x.co');
  const set=async(name:string,who:string,rules:Array<[string,string]>)=>{
   const id=await one('INSERT INTO md_permission_sets(tenant_id,api_name,label) VALUES($1,$2,$2)',[tenant,name]);
   for(const [resource,action] of rules)await db.query("INSERT INTO md_permission_rules VALUES($1,$2,$3,$4,'allow')",[tenant,id,resource,action]);
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,who,id]);
   return id;
  };
  const adminSet=await set('Admin',admin,[['*','*']]);
  const tillSet=await set('Till',cashier,[['GiftCard','read'],['Cart','read'],['Cart','edit']]);
  const service=new RbacAdministration(db,new RbacEngine(db));
  const rights=async(who:string)=>(await db.query<{r:string;ok:boolean}>(
   "SELECT o||':'||a AS r,md_rbac_allowed($1,$2,o,a) AS ok FROM unnest(ARRAY['GiftCard','Cart','Cart.Total']) o,unnest(ARRAY['read','create','edit','delete']) a ORDER BY 1",[tenant,who])).rows;
  const staffRights=async(id:string)=>(await db.query<{r:string;ok:boolean}>(
   "SELECT o||':'||a AS r,md_staff_allowed($1,$2,o,a) AS ok FROM unnest(ARRAY['GiftCard','Cart','Cart.Total']) o,unnest(ARRAY['read','create','edit','delete']) a ORDER BY 1",[tenant,id])).rows;
  assert.deepEqual(await offlineBlocked(db,tenant,cashier),{});
  const before=[await rights(cashier),await rights(admin),await staffRights(tillSet),await staffRights(adminSet)];

  let state=await readRbac(db,tenant) as any;
  const edit=(id:string)=>state.permissionSets.find((item:{id:string})=>item.id===id);
  assert.equal(edit(tillSet).objectPermissions.GiftCard.offline,true);
  edit(tillSet).objectPermissions.GiftCard.offline=false;
  edit(tillSet).fieldPermissions['Cart.Total'].offline=false;
  edit(adminSet).objectPermissions.GiftCard.offline=false;
  await service.save(tenant,admin,state);state=await readRbac(db,tenant);
  assert.equal(edit(tillSet).objectPermissions.GiftCard.offline,false);
  assert.deepEqual(await offlineBlocked(db,tenant,cashier),{'Cart.Total':'Cart total',GiftCard:'Gift Card'});
  assert.deepEqual(await offlineBlocked(db,tenant,admin),{GiftCard:'Gift Card'});
  assert.deepEqual([await rights(cashier),await rights(admin),await staffRights(tillSet),await staffRights(adminSet)],before);

  // The administrator can switch their own set back on.
  edit(adminSet).objectPermissions.GiftCard.offline=true;
  edit(tillSet).objectPermissions.GiftCard.offline=true;
  await service.save(tenant,admin,state);state=await readRbac(db,tenant);
  assert.deepEqual(await offlineBlocked(db,tenant,admin),{});
  assert.deepEqual(await offlineBlocked(db,tenant,cashier),{'Cart.Total':'Cart total'});
 }finally{
  await db.close();
  await setup.query('DROP SCHEMA '+schema+' CASCADE');
  await setup.end();
 }
});
