/**
 * One live login per till, on a real server and a real database: a copied device key, a takeover
 * (nobody is signed out), and an app's sign-out that frees its own device only.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('one login per till holds against the API (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const schema='till_login_'+Date.now();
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
  const auth=new AuthenticationService(db),password='Till-Login-Pass-2026!';
  const tenant=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('gate','Gate') RETURNING id")).rows[0]!.id;
  const user=(await db.query<{id:string}>('INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,$3) RETURNING id',
   [tenant,'till@example.test',await auth.hashPassword(password)])).rows[0]!.id;
  const set=(await db.query<{id:string}>("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'All') RETURNING id",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
  const definitions=new ObjectDefinitionService(db);
  const text=(apiName:string)=>({apiName,label:apiName,dataType:'Text(255)'});
  await definitions.create(tenant,'NamedDevice','Named Device',[text('Name'),text('Code'),text('DeviceType'),text('DeviceId'),{apiName:'Active',label:'Active',dataType:'Checkbox'}] as never);
  await activateNativeObject(db,tenant,'NamedDevice');
  // Two installed apps.
  for(const name of ['GATED','KIOSKAPP']){
   const appId=(await db.query<{id:string}>('INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES($2,$2,true,$1) RETURNING id',[tenant,name])).rows[0]!.id;
   await db.query('INSERT INTO md_app_entitlements(tenant_id,app_id,active) VALUES($1,$2,true)',[tenant,appId]);
   await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[tenant,appId]);
  }

  server=createSystemServer(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address() as {port:number},base='http://127.0.0.1:'+address.port+'/api';
  const http=async(method:string,path:string,token?:string,body?:unknown,cookie?:string)=>{
   const response=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(cookie?{cookie}:{}),
    ...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,cookies:response.headers.getSetCookie().map(item=>item.split(';')[0]!),
    body:await response.json().catch(()=>null) as Record<string,any>};
  };
  const login=async()=>{
   const answer=await http('POST','/auth/login',undefined,{tenantSlug:'gate',email:'till@example.test',password});
   assert.equal(answer.status,200,JSON.stringify(answer.body));
   return {token:String(answer.body.access_token),cookie:answer.cookies.join('; ')};
  };
  const create=async(token:string,object:string,values:unknown)=>http('POST','/records/'+object,token,values);
  const idOf=(answer:{status:number;body:Record<string,any>}):string=>{
   assert.ok(answer.status<300,JSON.stringify(answer));
   return String(answer.body.id??answer.body.record?.Id??answer.body.Id);
  };
  const a=await login(),b=await login();
  const keyA='device-a-'.padEnd(36,'a');
  const till=idOf(await create(a.token,'NamedDevice',{Name:'Till 1',Code:'1',DeviceType:'POS Terminal',Active:true}));
  const current=async(token:string,key:string)=>(await http('POST','/till-device/current',token,{deviceKey:key})).body.till?.Id??null;

  // Device A picks the till.
  assert.equal((await http('PUT','/records/NamedDevice/'+till,a.token,{DeviceId:keyA})).status,200);
  assert.equal(await current(a.token,keyA),till);
  // A copied device key gives another login nothing while A is signed in.
  assert.equal(await current(b.token,keyA),null);
  assert.equal(await current(a.token,keyA),till,'asking did not take the till from A');
  // The same browser signed in again after its window was closed: the sign-in left behind no longer holds the till.
  const c=await login();
  assert.equal(await current(c.token,keyA),null,'A was here a moment ago');
  const left=async(minutes:number)=>{for(const table of ['md_sessions','md_refresh_sessions'])
   await db.query(`UPDATE ${table} SET last_seen_at=now()-make_interval(mins=>$2) WHERE tenant_id=$1 AND family_id=(SELECT login_group FROM md_till_logins WHERE tenant_id=$1 AND till_id=$3)`,[tenant,minutes,till]);
   await db.query('UPDATE md_till_logins SET seen_at=now()-make_interval(mins=>$2) WHERE tenant_id=$1',[tenant,minutes]);};
  await left(4);assert.equal(await current(c.token,keyA),null,'and may still be');
  // Nobody touches it, but the app is open there: it says so by itself.
  await left(6);
  const line=new AbortController(),watching=await fetch(base+'/device-presence?key='+keyA,{headers:{authorization:'Bearer '+a.token},signal:line.signal});
  assert.equal(watching.status,200);
  await db.query("UPDATE md_sessions SET last_seen_at=now()-interval '6 minutes' WHERE tenant_id=$1",[tenant]);
  await new Promise(done=>setTimeout(done,500));
  assert.equal(await current(c.token,keyA),null,'an open page keeps its till');
  line.abort();
  await left(6);assert.equal(await current(c.token,keyA),till,'left behind: the new sign-in has the till');
  assert.equal(await current(a.token,keyA),null);
  assert.equal((await http('PUT','/records/NamedDevice/'+till,a.token,{DeviceId:keyA})).status,200);
  assert.equal(await current(a.token,keyA),till,'and A may pick it again');

  // An app opened from this browser's platform sign-in keeps its till, also after a reload.
  const opened=await http('POST','/auth/app/session',undefined,{app:'GATED'},a.cookie);
  assert.equal(opened.status,200,JSON.stringify(opened.body));
  assert.equal(await current(String(opened.body.access_token),keyA),till);
  const again=await http('POST','/auth/app/session',undefined,{app:'GATED'},a.cookie+'; '+opened.cookies.join('; '));
  assert.equal(again.body.continued,true);

  // Device B takes the till over: A only loses the till. Its platform and its app stay signed in.
  const keyB='device-b-'.padEnd(36,'b'),appA=String(again.body.access_token);
  assert.equal((await http('PUT','/records/NamedDevice/'+till,b.token,{DeviceId:keyB})).status,200);
  assert.equal(await current(b.token,keyB),till);
  assert.equal(await current(a.token,keyA),null,'the old device no longer has the till');
  assert.equal(await current(appA,keyA),null,'nor does its app');
  assert.equal((await http('GET','/auth/me',a.token)).status,200,'the platform stays signed in');
  assert.equal((await http('GET','/auth/me',appA)).status,200,'the app stays signed in');
  const renewed=await http('POST','/auth/refresh',undefined,undefined,a.cookie);
  assert.equal(renewed.status,200,'and it can renew');
  assert.equal(await current(a.token,keyB),null,'a copied key still gives nothing');

  // Any app, any type of device: signing out of an app frees its own Named Device only.
  const platform=await login();
  const open=async(app:string)=>{
   const answer=await http('POST','/auth/app/session',undefined,{app},platform.cookie);
   assert.equal(answer.status,200,JSON.stringify(answer.body));
   return {token:String(answer.body.access_token),refresh:String(answer.body.refresh_token)};
  };
  const tillApp=await open('GATED'),kioskApp=await open('KIOSKAPP');
  const keyC='device-c-'.padEnd(36,'c');
  const kiosk=idOf(await create(b.token,'NamedDevice',{Name:'Kiosk 1',DeviceType:'Kiosk',Active:true}));
  const deviceId=async(id:string)=>{const row=(await http('GET','/records/NamedDevice/'+id,b.token)).body;return String(row.record?.DeviceId??row.DeviceId??'');};
  assert.equal((await http('PUT','/records/NamedDevice/'+till,tillApp.token,{DeviceId:keyC})).status,200);
  assert.equal((await http('PUT','/records/NamedDevice/'+kiosk,kioskApp.token,{DeviceId:keyC})).status,200);
  assert.deepEqual([await deviceId(till),await deviceId(kiosk)],[keyC,keyC]);
  assert.equal((await http('POST','/auth/app/sign-out',tillApp.token,{app:'GATED',refresh_token:tillApp.refresh})).status,204);
  assert.equal(await deviceId(till),'','the till is free');
  assert.equal(await deviceId(kiosk),keyC,'the kiosk app keeps its device');
  assert.equal((await http('GET','/auth/me',tillApp.token)).status,401,'that app is signed out');
  assert.equal((await http('GET','/auth/me',kioskApp.token)).status,200,'the other app is not');
  assert.equal((await http('GET','/auth/me',platform.token)).status,200,'the platform is not');
  // A device picked elsewhere since then is not freed by the old app's sign-out.
  assert.equal((await http('PUT','/records/NamedDevice/'+kiosk,b.token,{DeviceId:keyB})).status,200);
  assert.equal((await http('POST','/auth/app/sign-out',kioskApp.token,{app:'KIOSKAPP'})).status,204);
  assert.equal(await deviceId(kiosk),keyB);

  // No limit on tills: whoever may create Named Devices adds as many as they want.
  for(const name of ['Till 2','Till 3'])
   assert.ok((await create(b.token,'NamedDevice',{Name:name,DeviceType:'POS Terminal',Active:true})).status<300);
 }finally{
  server?.closeAllConnections();server?.close();
  await db.close().catch(()=>undefined);
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
 }
});
