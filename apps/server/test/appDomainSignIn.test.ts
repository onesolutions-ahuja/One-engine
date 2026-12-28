/** Sign-in at /login on an app's own domain (quidtill.co.uk/login), on a real server and a real database. */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('app domain sign-in: every tenant when allowed, the owner only when not (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const schema='app_domain_login_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 let server:ReturnType<ReturnType<typeof createSystemServer>['listen']>|undefined;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const auth=new AuthenticationService(db);
  const person=async(slug:string,email:string,password:string)=>{
   const found=await db.query<{id:string}>('SELECT id FROM md_tenants WHERE slug=$1',[slug]);
   const tenant=found.rows[0]?.id??(await db.query<{id:string}>('INSERT INTO md_tenants(slug,name) VALUES($1,$1) RETURNING id',[slug])).rows[0]!.id;
   const user=(await db.query<{id:string}>('INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,$3) RETURNING id',
    [tenant,email,await auth.hashPassword(password)])).rows[0]!.id;
   return {tenant,user};
  };
  const owner=await person('owner','owner@example.test','Owner-Pass-2026!'),shop=await person('shop','shop@example.test','Shop-Pass-2026!');
  // One email in both tenants: the password decides.
  await person('owner','both@example.test','Both-Owner-2026!');const both=await person('shop','both@example.test','Both-Shop-2026!');
  await db.query("INSERT INTO md_app_domains(domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at) VALUES('till.example',$1,'quidtill',true,'x',now())",[owner.tenant]);
  await db.query("INSERT INTO md_app_domains(domain,tenant_id,app_api,allow_all_tenants,verification_token) VALUES('waiting.example',$1,'other',true,'y')",[owner.tenant]);
  server=createSystemServer(db).listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/auth';
  const post=async(path:string,host:string,body:unknown,cookie='')=>{
   const response=await fetch(base+path,{method:'POST',headers:{origin:'https://'+host,'content-type':'application/json',cookie},body:JSON.stringify(body)});
   return {status:response.status,cookie:response.headers.getSetCookie().map(item=>item.split(';')[0]).join('; '),
    body:await response.json().catch(()=>null) as Record<string,any>};
  };
  const login=(host:string,email:string,password:string,more={})=>post('/login',host,{email,password,...more});
  const tenantOf=async(answer:{body:Record<string,any>})=>(await auth.authenticate(answer.body.access_token)).tenant_id;

  const first=await login('till.example','shop@example.test','Shop-Pass-2026!');
  assert.equal(first.status,200,JSON.stringify(first.body));
  assert.equal(await tenantOf(first),shop.tenant,'in their own tenant, never the owner\'s');
  assert.equal(first.body.landingAppApi,'quidtill');
  const again=await post('/refresh','till.example',{},first.cookie);
  assert.equal(again.status,200);assert.equal(again.body.landingAppApi,'quidtill');
  assert.equal(await tenantOf(await login('till.example','owner@example.test','Owner-Pass-2026!')),owner.tenant);
  assert.equal(await tenantOf(await login('till.example','both@example.test','Both-Shop-2026!')),both.tenant);
  assert.equal((await login('till.example','shop@example.test','wrong')).status,401);
  assert.equal((await login('till.example','nobody@example.test','wrong')).status,401);
  // A domain that is not verified yet signs nobody in.
  assert.notEqual((await login('waiting.example','owner@example.test','Owner-Pass-2026!')).status,200);
  // Checkbox off: the owner's people only, also when another tenant is named.
  await db.query("UPDATE md_app_domains SET allow_all_tenants=false WHERE domain='till.example'");
  assert.equal((await login('till.example','owner@example.test','Owner-Pass-2026!')).status,200);
  assert.equal((await login('till.example','shop@example.test','Shop-Pass-2026!')).status,401);
  assert.equal((await login('till.example','shop@example.test','Shop-Pass-2026!',{tenantSlug:'shop'})).status,401);
 }finally{
  server?.closeAllConnections();server?.close();await db.close?.();
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>{});await setup.end();
 }
});
