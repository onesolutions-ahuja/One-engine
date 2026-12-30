/**
 * One permission engine for email users AND the staff (PIN) who work on their sign-in, on a real
 * server and a real database: a Staff Member's Permission Set narrows the sign-in, never widens
 * it, and staff cannot get around it.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('a staff permission set narrows the sign-in everywhere (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {TenantProvisioning}=await import('../src/system-files/tenant-provisioning.js');
 const schema='staff_rights_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 let server:ReturnType<ReturnType<typeof createSystemServer>['listen']>|undefined;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const password='Staff-Rights-Pass-2026!';
  // A tenant as the platform makes it (its administrator is the shop's email user).
  await new TenantProvisioning(db).provision({slug:'shop',name:'Shop',domain:'shop.example.test',developerEmail:'till@example.test',developerPassword:password,developerName:'Shop'});
  const {id:user,tenant_id:tenant}=(await db.query<{id:string;tenant_id:string}>("SELECT id,tenant_id FROM md_users WHERE email='till@example.test'")).rows[0]!;
  const set=(await db.query<{id:string}>("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'All') RETURNING id",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
  for(const name of ['StaffMember','Product','Customer'])await activateNativeObject(db,tenant,name);
  const app=(await db.query<{id:string}>("INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES('shopapp','Shop',true,$1) RETURNING id",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[tenant,app]);

  server=createSystemServer(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api';
  let token='';
  const http=async(method:string,path:string,body?:unknown)=>{
   const response=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),
    ...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,body:await response.json().catch(()=>null) as Record<string,any>};
  };
  const ok=(answer:{status:number;body:Record<string,any>})=>{assert.ok(answer.status<300,JSON.stringify(answer));return answer.body;};
  const refused=(answer:{status:number;body:Record<string,any>},why:string)=>{
   assert.ok(answer.status>=400,why+': '+JSON.stringify(answer));assert.match(JSON.stringify(answer.body),/permission/i,why);};
  const create=async(object:string,values:unknown)=>{const body=ok(await http('POST','/records/'+object,values));return String(body.id??body.record?.Id??body.Id);};
  const update=(object:string,id:string,values:unknown)=>http('PUT','/records/'+object+'/'+id,values);
  const list=async(object:string)=>ok(await http('GET','/records/'+object+'?limit=100')).records as Record<string,any>[];
  token=String(ok(await http('POST','/auth/login',{tenantSlug:'shop',email:'till@example.test',password})).access_token);
  const signIn=async(id:string,pin:string)=>ok(await http('POST','/me/staff-signin',{userId:id,secret:pin}));
  const has=async(...names:string[])=>{
   const mine=(ok(await http('GET','/auth/me')).user.customPermissions as string[]).map(name=>name.toLowerCase());
   return names.map(name=>mine.includes(name.toLowerCase()));
  };

  // Staff get their set from the same list users have. The role Admin without a set = their user decides.
  const setId=async(name:string)=>(await db.query<{id:string}>('SELECT id FROM md_permission_sets WHERE tenant_id=$1 AND api_name=$2',[tenant,name])).rows[0]!.id;
  const cashierSet=await setId('TillCashier'),supervisorSet=await setId('TillSupervisor');
  const staff=(name:string,pin:string,extra={})=>create('StaffMember',{Name:name,User:user,Active:true,Pin:pin,...extra});
  const owner=await staff('Owner','1111',{Role:'Admin'});
  const cashier=await staff('Cashier','2222',{PermissionSet:cashierSet});
  const supervisor=await staff('Supervisor','3333',{PermissionSet:supervisorSet});
  const nobody=await http('POST','/records/StaffMember',{Name:'New',User:user,Active:true,PermissionSet:cashierSet});
  assert.deepEqual([nobody.status,/New staff need a PIN/.test(nobody.body.error)],[400,true],JSON.stringify(nobody));
  const wrong=await http('POST','/records/StaffMember',{Name:'Bad',User:user,PermissionSet:'99999999-9999-4999-8999-999999999999'});
  assert.ok(wrong.status>=400,'the set must exist');
  const product=await create('Product',{Name:'Tea'});
  assert.deepEqual(await has('Till_Refund','Till_Hold','Product.Edit'),[true,true,true],'nobody signed in with a PIN');

  await signIn(owner,'1111');
  assert.deepEqual(await has('Till_Refund','Product.Edit'),[true,true],'Admin without a set');
  await signIn(cashier,'2222');
  assert.deepEqual(await has('Till_Refund','Till_Hold'),[false,true]);
  await signIn(supervisor,'3333');
  assert.deepEqual(await has('Till_Refund','Till_Admin'),[true,false],'handing over works from a limited person');
  await signIn(cashier,'2222');

  // An Object the set says nothing about follows the sign-in; once the set has rules, they decide.
  ok(await update('Product',product,{Name:'Green tea'}));
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'Product','read','allow')",[tenant,cashierSet]);
  refused(await update('Product',product,{Name:'Black tea'}),'read only for this set');
  assert.equal((await list('Product')).length,1,'still readable');
  assert.deepEqual(await has('Product.Read','Product.Edit'),[true,false],'pages see the same answer');
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'Customer','read','deny')",[tenant,cashierSet]);
  refused(await http('GET','/records/Customer?limit=5'),'a deny in the set');

  // No way around it: own set, somebody else's PIN, a new unlimited person, the roles themselves.
  refused(await update('StaffMember',cashier,{PermissionSet:null}),'own set');
  refused(await update('StaffMember',supervisor,{PermissionSet:null}),'another set');
  refused(await update('StaffMember',owner,{Pin:'9999'}),"the owner's PIN");
  refused(await http('POST','/records/StaffMember',{Name:'Me again',User:user,Active:true,Pin:'4444'}),'a new person');
  const refund=(await list('CustomPermission')).find(row=>row.Name==='Till_Refund')!;
  refused(await http('POST','/records/PermissionSetCustomPermission',{PermissionSet:cashierSet,CustomPermission:refund.Id}),'roles');
  // Their own PIN is changed with the PIN they have (CHANGEPIN), not on the record.
  refused(await update('StaffMember',cashier,{Pin:'2323'}),'their own PIN');
  refused(await update('StaffMember',supervisor,{PinSet:false}),"a reset of somebody else's PIN");

  // The set only narrows: it cannot give what the sign-in does not have.
  await signIn(supervisor,'3333');
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'CustomPermission:Till_Refund','read','deny')",[tenant,set]);
  assert.deepEqual(await has('Till_Refund'),[false]);
  await db.query("DELETE FROM md_permission_rules WHERE tenant_id=$1 AND permission_set_id=$2 AND effect='deny'",[tenant,set]);
  assert.deepEqual(await has('Till_Refund'),[true]);
  // Switched off while working: not the sign-in's full rights.
  await signIn(owner,'1111');ok(await update('StaffMember',cashier,{Pin:'2323'}));ok(await update('StaffMember',supervisor,{Active:false}));
  await db.query('UPDATE md_session_staff SET staff_member_id=$2 WHERE tenant_id=$1',[tenant,supervisor]);
  assert.deepEqual(await has('Till_Refund','Till_Hold'),[false,false]);
  await signIn(owner,'1111');

  // Reset: PIN set unticked = the old PIN stops working and a new one can be made.
  const pinned=async(id:string)=>(await list('StaffMember')).find(row=>row.Id===id)!;
  const tries=async(id:string,pin:string)=>(await http('POST','/me/staff-signin',{userId:id,secret:pin})).status;
  ok(await update('StaffMember',cashier,{Name:'Cashier',PinSet:true}));
  assert.equal(await tries(cashier,'2323'),200,'an ordinary save keeps the PIN');
  refused(await update('StaffMember',cashier,{PinSet:false}),'a reset of their own PIN');
  await signIn(owner,'1111');
  ok(await update('StaffMember',cashier,{PinSet:false}));
  assert.deepEqual([await tries(cashier,'2323'),(await pinned(cashier)).PinSet],[401,false]);
  ok(await update('StaffMember',cashier,{Pin:'8080'}));
  assert.deepEqual([await tries(cashier,'8080'),(await pinned(cashier)).PinSet],[200,true]);
  await signIn(owner,'1111');
  // An import (a transaction) keeps the hash only, like a single save.
  const {RecordEngine}=await import('../src/system-files/record-engine.js');
  const {RbacEngine:Rights}=await import('../src/system-files/rbac-engine.js');
  const engine=new RecordEngine(db,new Rights(db));
  const several=[...await engine.createMany(tenant,user,'StaffMember',['Ida','Jon'].map(Name=>({Name,User:user,Role:'Cashier',Active:true,Pin:'6161'}))),
   ...(await engine.importRecords(tenant,user,'StaffMember',[{Name:'Kim',User:user,Role:'Cashier',Active:true,Pin:'6161'}])).ids];
  for(const id of several){assert.equal(await tries(id,'6161'),200);const row=await pinned(id);assert.deepEqual([row.PinSet,row.Pin||null],[true,null]);}
  await engine.updateMany(tenant,user,'StaffMember',several.map(id=>({id,values:{Pin:'7272'}})));
  for(const id of several){assert.deepEqual([await tries(id,'6161'),await tries(id,'7272')],[401,200]);assert.equal((await pinned(id)).Pin||null,null);}
  await signIn(owner,'1111');

  // Till.Refund and Till_Refund are one permission.
  const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
  const plain=(await db.query<{id:string}>("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,'plain@example.test','x') RETURNING id",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,plain,supervisorSet]);
  assert.deepEqual(await new RbacEngine(db).allowedMany(tenant,plain,['Till.Refund','Till_Refund','Till.Admin'].map(name=>({resource:'CustomPermission:'+name,action:'read'}))),[true,true,false]);

  // A custom permission belongs to an app (blank = every app).
  const made=await create('CustomPermission',{Name:'Shop_Discount',App:'shopapp'});
  assert.equal((await list('CustomPermission')).find(row=>row.Id===made)!.App,'shopapp');
  ok(await update('CustomPermission',String(refund.Id),{App:'shopapp'}));
  assert.equal((await list('CustomPermission')).find(row=>row.Name==='Till_Refund')!.App,'shopapp');
  assert.ok((await http('POST','/records/CustomPermission',{Name:'Bad_App',App:'nope'})).status>=400);
  assert.ok((await update('CustomPermission',made,{Name:'Renamed'})).status>=400);
 }finally{
  server?.closeAllConnections();server?.close();
  await db.close().catch(()=>undefined);
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
 }
});
