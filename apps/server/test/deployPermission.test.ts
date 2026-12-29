/**
 * Who may press "Deploy latest to OCI": a OneEngine holder of any tenant. A tenant's own
 * administrator (TenantDeveloper) may not, and an explicit deny still wins.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway); it is skipped without it.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('OneEngine holders of any tenant can deploy, nobody else (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {TenantProvisioning}=await import('../src/system-files/tenant-provisioning.js');
 const schema='deploy_rights_'+Date.now();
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
  const password='Deploy-Rights-Pass-2026!';
  for(const slug of ['owner','shop'])await new TenantProvisioning(db).provision({slug,name:slug,domain:slug+'.example.test',
   developerEmail:slug+'@example.test',developerPassword:password,developerName:slug});
  server=createSystemServer(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api';
  const call=async(method:string,path:string,token:string,body?:unknown)=>{
   const response=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,body:await response.json().catch(()=>null) as Record<string,any>};
  };
  const signIn=async(slug:string)=>{
   const answer=await call('POST','/auth/login','',{tenantSlug:slug,email:slug+'@example.test',password});
   assert.ok(answer.status<300,JSON.stringify(answer));return String(answer.body.access_token);
  };
  const deploy='/platform/production-deployment';
  // An invalid commit never reaches OCI: 403 = not allowed, anything else = allowed past the permission check.
  const mayDeploy=async(token:string)=>{
   const shown=(await call('GET',deploy,token)).body.canDeploy as boolean;
   const refused=(await call('POST',deploy,token,{expectedCommit:'invalid'})).status===403;
   assert.equal(shown,!refused,'the button and the server must agree');
   return shown;
  };
  assert.equal(await mayDeploy(await signIn('owner')),true,'the system owner');
  const shop=await signIn('shop');
  assert.equal(await mayDeploy(shop),false,'a tenant administrator without OneEngine');

  const {id:user,tenant_id:tenant}=(await db.query<{id:string;tenant_id:string}>("SELECT id,tenant_id FROM md_users WHERE email='shop@example.test'")).rows[0]!;
  const set=(await db.query<{id:string}>("SELECT id FROM md_permission_sets WHERE tenant_id=$1 AND api_name='OneEngine'",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
  assert.equal(await mayDeploy(shop),true,'OneEngine in another tenant');

  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'PlatformOperations','manage','deny')",[tenant,set]);
  assert.equal(await mayDeploy(shop),false,'an explicit deny wins');
 }finally{
  server?.close();server?.closeAllConnections();
  await db.close?.();
  await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
