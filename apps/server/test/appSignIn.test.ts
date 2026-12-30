import assert from 'node:assert/strict';
import test from 'node:test';
import {readBaselineMigration} from '../scripts/baseline-sql-section.mjs';
import {AuthenticationService} from '../src/system-files/authentication.js';
import {TILL_LOGIN_DDL} from '../src/system-support/till-login-service.js';
import {APP_SIGN_IN_DDL,AppSignInService,AppSignInError,appSignInSeconds,isAppSignInExpiry} from '../src/system-support/app-sign-in-service.js';

// Pure checks (always run).
test('sign-in expiry choices map to seconds and anything else is refused',()=>{
 assert.equal(appSignInSeconds('5m'),300);
 assert.equal(appSignInSeconds('1d'),86400);
 assert.equal(appSignInSeconds('1w'),604800);
 assert.ok(appSignInSeconds('never')>5*365*86400);
 for(const bad of ['1h','','NEVER',null,undefined,5,'1d; DROP TABLE x'])assert.equal(isAppSignInExpiry(bad),false);
});

// Database checks: set METADRIVE_SQL_TEST_DATABASE_URL to an isolated test database (CI does).
const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('app sign-in: issue, expiry, refresh, revoke, landing (PostgreSQL)',{skip:!url},async()=>{
 const {Client}=await import('pg');
 const client=new Client({connectionString:url});
 await client.connect();
 const db={query:(sql:string,args?:unknown[])=>client.query(sql,args),transaction:async(run:(db:unknown)=>Promise<unknown>)=>{
  await client.query('BEGIN');
  try{const result=await run(db);await client.query('COMMIT');return result;}
  catch(error){await client.query('ROLLBACK');throw error;}
 }};
 const schema='app_sign_in_test_'+Date.now();
 await client.query('CREATE SCHEMA '+schema);
 try{
  await client.query(`SET search_path TO ${schema},public`);
  await client.query(`
   CREATE FUNCTION md_user_licensed(uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
   CREATE FUNCTION md_oauth_refresh_allowed(text,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
   CREATE FUNCTION md_oauth_token_allowed(uuid,uuid,text,text,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
   CREATE TABLE md_tenants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),status text DEFAULT 'ACTIVE');
   CREATE TABLE md_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid REFERENCES md_tenants(id),
    email text,password_hash text,enabled boolean DEFAULT true,locked_until timestamptz,landing_app_api text NOT NULL DEFAULT 'Setup',UNIQUE(tenant_id,id));
   CREATE TABLE md_security_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid REFERENCES md_tenants(id),
    actor_user_id uuid,subject_user_id uuid,action text,created_at timestamptz DEFAULT now(),
    FOREIGN KEY(tenant_id,actor_user_id) REFERENCES md_users(tenant_id,id));
   CREATE TABLE md_profiles(tenant_id uuid,id uuid DEFAULT gen_random_uuid(),label text,UNIQUE(tenant_id,id));
   CREATE TABLE md_user_profiles(tenant_id uuid,user_id uuid,profile_id uuid);
   CREATE TABLE md_sessions(id uuid DEFAULT gen_random_uuid(),tenant_id uuid,user_id uuid,token_hash text,expires_at timestamptz,mfa_verified boolean,revoked_at timestamptz);
   CREATE TABLE md_refresh_sessions(LIKE md_sessions);
   CREATE TABLE md_password_reset_challenges(id uuid DEFAULT gen_random_uuid(),tenant_id uuid,user_id uuid,token_hash text,consumed_at timestamptz,expires_at timestamptz,otp_length integer,verified_at timestamptz);
   CREATE TABLE md_named_credentials(tenant_id uuid,id uuid,protocol text,enabled boolean);
   CREATE TABLE md_password_recovery_settings(tenant_id uuid,smtp_credential_id uuid,from_email text);`);
  for(const name of ['20261121-login-password-policy.sql','20261023-mfa-identity.sql','20261122-identity-session-controls.sql'])
   await client.query(readBaselineMigration(name));
  await client.query('CREATE TABLE IF NOT EXISTS md_session_staff(tenant_id uuid,family_id uuid,staff_member_id uuid,staff_name text)');
  await client.query('CREATE OR REPLACE FUNCTION md_staff_permission_set(uuid,uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$');
  await client.query('CREATE OR REPLACE FUNCTION md_staff_user(uuid,uuid,uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT $2 $$');
  await client.query("CREATE OR REPLACE FUNCTION md_staff_signin(uuid,uuid) RETURNS TABLE(status text) LANGUAGE sql AS $$ SELECT 'ok'::text $$");
  // The real upgrade DDL, twice: it must be safe to run again.
  await client.query(APP_SIGN_IN_DDL);await client.query(APP_SIGN_IN_DDL);
  await client.query(TILL_LOGIN_DDL);await client.query(TILL_LOGIN_DDL);

  const auth=new AuthenticationService(db as never);
  const password='FirstPassword!2026';
  const tenant=(await client.query('INSERT INTO md_tenants DEFAULT VALUES RETURNING id')).rows[0].id;
  const other=(await client.query('INSERT INTO md_tenants DEFAULT VALUES RETURNING id')).rows[0].id;
  const hash=await auth.hashPassword(password,tenant);
  const user=(await client.query('INSERT INTO md_users(tenant_id,email,password_hash,landing_app_api) VALUES($1,$2,$3,$4) RETURNING id',[tenant,'a@example.test',hash,'Till'])).rows[0].id;
  const nobody=(await client.query('INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,$3) RETURNING id',[tenant,'b@example.test',hash])).rows[0].id;
  await client.query('UPDATE md_password_policies SET max_age_days=0 WHERE tenant_id=$1',[tenant]);
  // Fake RBAC: only `user` may open Till; `nobody` may open nothing. Managing needs the manage right.
  const granted=new Set([user+':App:Till:read',user+':App:Till:manage',user+':App:Shop:read']);
  const rbac={allowed:async(_t:string,u:string,r:string,a:string)=>granted.has(`${u}:${r}:${a}`),
   require:async(_t:string,u:string,r:string,a:string)=>{if(!granted.has(`${u}:${r}:${a}`))throw Error('Permission denied');}};
  const installed=new Set(['Till','Shop']);
  const service=new AppSignInService(db as never,auth,rbac as never,async(_t,app)=>installed.has(app));
  const left=async(table:string,token:string)=>(await client.query(
   `SELECT extract(epoch FROM (expires_at-now()))::int AS s,app_api FROM ${table} WHERE token_hash=encode(sha256($1::bytea),'hex')`,[token])).rows[0];

  // Default setting is 1 day; the platform sign-in is not an app sign-in.
  const first=await service.signIn(tenant,'a@example.test',password,'Till');
  assert.equal(first.expiresAfter,'1d');
  assert.equal((await auth.authenticate(first.accessToken)).user_id,user);
  const refreshRow=await left('md_refresh_sessions',first.refreshToken);
  assert.equal(refreshRow.app_api,'Till');
  assert.ok(refreshRow.s>86400-60&&refreshRow.s<=86400);
  assert.ok((await left('md_sessions',first.accessToken)).s<=900,'access token is short');
  const platform=await auth.issuePasswordSession(tenant,user);
  assert.equal((await left('md_refresh_sessions',platform.refreshToken)).app_api,null);

  // RBAC is checked on the server: no right on the app, or an app that is not installed, is refused.
  await assert.rejects(()=>service.signIn(tenant,'b@example.test',password,'Till'),(e:unknown)=>e instanceof AppSignInError&&e.status===403);
  await assert.rejects(()=>service.signIn(tenant,'a@example.test',password,'Missing'),(e:unknown)=>e instanceof AppSignInError&&e.status===403);
  await assert.rejects(()=>service.signIn(tenant,'a@example.test','wrong-password-here',"Till"),/Invalid credentials/);
  await assert.rejects(()=>service.signIn(other,'a@example.test',password,'Till'),/Invalid credentials/);

  // App Studio setting: needs manage; the value drives the new sign-in.
  await assert.rejects(()=>service.saveSettings({tenant_id:tenant,user_id:nobody},'Till','5m'),/Permission denied/);
  await assert.rejects(()=>service.saveSettings({tenant_id:tenant,user_id:user},'Till','2h'),(e:unknown)=>e instanceof AppSignInError&&e.status===400);
  await assert.rejects(()=>service.saveSettings({tenant_id:tenant,user_id:user},'Nope','5m'),/Permission denied/);
  assert.equal((await service.saveSettings({tenant_id:tenant,user_id:user},'Till','5m')).expiresAfter,'5m');
  assert.equal((await service.readSettings({tenant_id:tenant,user_id:user},'Till')).expiresAfter,'5m');
  // App Studio "Updates": on at 03:00 until changed; the same rights as the sign-in setting.
  assert.deepEqual(await service.readUpdates({tenant_id:tenant,user_id:user},'Till'),{app:'Till',autoUpdate:true,at:'03:00'});
  await assert.rejects(()=>service.saveUpdates({tenant_id:tenant,user_id:nobody},'Till',{autoUpdate:false,at:'02:30'}),/Permission denied/);
  await assert.rejects(()=>service.saveUpdates({tenant_id:tenant,user_id:user},'Till',{autoUpdate:false,at:'25:00'}),(e:unknown)=>e instanceof AppSignInError&&e.status===400);
  await assert.rejects(()=>service.saveUpdates({tenant_id:tenant,user_id:user},'Till',{autoUpdate:'no',at:'02:30'}),(e:unknown)=>e instanceof AppSignInError&&e.status===400);
  assert.deepEqual(await service.saveUpdates({tenant_id:tenant,user_id:user},'Till',{autoUpdate:false,at:'02:30'}),{app:'Till',autoUpdate:false,at:'02:30'});
  assert.deepEqual(await service.readUpdates({tenant_id:tenant,user_id:user},'Till'),{app:'Till',autoUpdate:false,at:'02:30'});
  const short=await service.signIn(tenant,'a@example.test',password,'Till');
  assert.equal(short.expiresAfter,'5m');
  const shortRow=await left('md_refresh_sessions',short.refreshToken);
  assert.ok(shortRow.s>240&&shortRow.s<=300);
  assert.ok((await left('md_sessions',short.accessToken)).s<=300);
  // Other apps keep their own value.
  assert.equal((await service.signIn(tenant,'a@example.test',password,'Shop')).expiresAfter,'1d');
  await service.saveSettings({tenant_id:tenant,user_id:user},'Till','never');
  const never=await service.signIn(tenant,'a@example.test',password,'Till');
  assert.equal(never.sessionExpiresAt,null);
  assert.ok((await left('md_refresh_sessions',never.refreshToken)).s>5*365*86400);

  // "Never" is not cut short by the platform idle timeout; a platform session still is.
  await client.query("UPDATE md_sessions SET last_seen_at=now()-interval '3 days'");
  assert.equal((await auth.authenticate(never.accessToken)).user_id,user);
  await assert.rejects(()=>auth.authenticate(platform.accessToken),/Invalid session/);

  // Refresh: rotates, stays on its app, and cannot be used twice or on another app or as a platform refresh.
  const again=await service.refresh(never.refreshToken,'Till');
  assert.notEqual(again.refreshToken,never.refreshToken);
  assert.equal((await auth.authenticate(again.accessToken)).user_id,user);
  await assert.rejects(()=>service.refresh(never.refreshToken,'Till'),(e:unknown)=>e instanceof AppSignInError&&e.status===401);
  await assert.rejects(()=>service.refresh(again.refreshToken,'Shop'),/Sign in again/);
  await assert.rejects(()=>auth.refresh(again.refreshToken),/Invalid session/);
  await assert.rejects(()=>service.refresh(platform.refreshToken,'Till'),/Sign in again/);

  // Shortening the setting also shortens a live sign-in (the sign-in time counts).
  await service.saveSettings({tenant_id:tenant,user_id:user},'Till','5m');
  await client.query("UPDATE md_refresh_sessions SET app_signed_in_at=now()-interval '10 minutes' WHERE token_hash=encode(sha256($1::bytea),'hex')",[again.refreshToken]);
  await assert.rejects(()=>service.refresh(again.refreshToken,'Till'),/Sign in again/);

  // An expired app sign-in is over, for the access token and the refresh token.
  const expiring=await service.signIn(tenant,'a@example.test',password,'Till');
  await client.query("UPDATE md_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=encode(sha256($1::bytea),'hex')",[expiring.accessToken]);
  await assert.rejects(()=>auth.authenticate(expiring.accessToken),/Invalid session/);
  await client.query("UPDATE md_refresh_sessions SET expires_at=now()-interval '1 second',absolute_expires_at=now()-interval '1 second' WHERE token_hash=encode(sha256($1::bytea),'hex')",[expiring.refreshToken]);
  await assert.rejects(()=>service.refresh(expiring.refreshToken,'Till'),/Sign in again/);

  // Platform cookie -> app token, with no second login; the platform refresh token is not used up.
  await service.saveSettings({tenant_id:tenant,user_id:user},'Till','1w');
  const shared=await service.fromPlatformSession(platform.refreshToken,'Till');
  assert.equal(shared.expiresAfter,'1w');
  assert.equal((await auth.authenticate(shared.accessToken)).user_id,user);
  assert.equal((await left('md_refresh_sessions',shared.refreshToken)).app_api,'Till');
  assert.equal((await auth.refresh(platform.refreshToken)).user_id,user,'platform session still refreshes');
  await assert.rejects(()=>service.fromPlatformSession(undefined,'Till'),(e:unknown)=>e instanceof AppSignInError&&e.status===401);
  await assert.rejects(()=>service.fromPlatformSession('x'.repeat(43),'Till'),/Not signed in/);
  const nobodyPlatform=await auth.issuePasswordSession(tenant,nobody);
  await assert.rejects(()=>service.fromPlatformSession(nobodyPlatform.refreshToken,'Till'),(e:unknown)=>e instanceof AppSignInError&&e.status===403);
  // An app token is not a platform cookie.
  await assert.rejects(()=>service.fromPlatformSession(shared.refreshToken,'Till'),/Not signed in/);

  // Sign out ends only this app sign-in.
  const keep=await service.signIn(tenant,'a@example.test',password,'Shop');
  const platformAlive=await auth.issuePasswordSession(tenant,user);
  await service.signOut(shared.accessToken,undefined);
  await assert.rejects(()=>auth.authenticate(shared.accessToken),/Invalid session/);
  await assert.rejects(()=>service.refresh(shared.refreshToken,'Till'),/Sign in again/);
  assert.equal((await auth.authenticate(keep.accessToken)).user_id,user);
  assert.equal((await auth.authenticate(platformAlive.accessToken)).user_id,user);
  const byRefresh=await service.signIn(tenant,'a@example.test',password,'Till');
  await service.signOut(undefined,byRefresh.refreshToken);
  await assert.rejects(()=>auth.authenticate(byRefresh.accessToken),/Invalid session/);

  // Landing app: the user's own default; an unusable default falls back to the first app the user may open.
  const apps=[{apiName:'Shop',label:'Shop'},{apiName:'Till',label:'Till'}];
  const landing=await service.landing(tenant,user,apps);
  assert.deepEqual([landing.landingAppApi,landing.app?.apiName,landing.fallback],['Till','Till',false]);
  const fallback=await service.landing(tenant,nobody,apps);
  assert.deepEqual([fallback.landingAppApi,fallback.app?.apiName,fallback.fallback],['Setup','Shop',true]);
  assert.equal((await service.landing(tenant,nobody,[])).app,null);
  assert.equal((await service.landing(other,user,apps)).landingAppApi,'Setup','another tenant does not see this user');

  // Log out all devices (the platform route) also ends every app token of the user, and no one else's.
  const mine=await service.signIn(tenant,'a@example.test',password,'Till');
  const mineShop=await service.signIn(tenant,'a@example.test',password,'Shop');
  const theirs=await auth.issuePasswordSession(tenant,nobody);
  const listed=(await auth.activeSessions(tenant,user)).sessions;
  assert.ok(listed.some(item=>item.app==='Till')&&listed.some(item=>item.app===null));
  await assert.rejects(()=>auth.revokeAllSessions(tenant,user,'wrong-password-here'),/Invalid credentials/);
  assert.equal((await auth.authenticate(mine.accessToken)).user_id,user);
  await auth.revokeAllSessions(tenant,user,password);
  for(const token of [mine.accessToken,mineShop.accessToken,platformAlive.accessToken])await assert.rejects(()=>auth.authenticate(token),/Invalid session/);
  for(const [token,app] of [[mine.refreshToken,'Till'],[mineShop.refreshToken,'Shop']])await assert.rejects(()=>service.refresh(token,app),/Sign in again/);
  assert.equal((await auth.authenticate(theirs.accessToken)).user_id,nobody);
  assert.equal((await auth.activeSessions(tenant,user)).sessions.length,0);
 }finally{
  await client.query('SET search_path TO public');
  await client.query('DROP SCHEMA '+schema+' CASCADE');
  await client.end();
 }
});
