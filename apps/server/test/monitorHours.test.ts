/** Requests are counted per hour and never listed; safety rules keep working (PostgreSQL). */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('requests are only counted, and rules still block',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {SecurityMonitorService}=await import('../src/system-support/security-monitor-service.js');
 const schema='monitor_'+Date.now(),setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 t.after(async()=>{await db.close();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();});
 await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
 const id=async(sql:string,values:unknown[]=[])=>(await db.query<{id:string}>(sql,values)).rows[0].id;
 const tenant=await id("INSERT INTO md_tenants(slug,name) VALUES('shop','Shop') RETURNING id");
 const quiet=await id("INSERT INTO md_tenants(slug,name) VALUES('quiet','Quiet') RETURNING id");
 const user=await id("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,'a@shop.test','x') RETURNING id",[tenant]);
 // A list from before the update is emptied by it, and a second start changes nothing.
 await db.query(`INSERT INTO md_monitor_events(tenant_id,correlation_id,event_type,resource,method,status_code,elapsed_ms)
  VALUES($1,$2,'api','/api/x','GET',200,1)`,[tenant,randomUUID()]);
 await applySystemMigrations(db);await applySystemMigrations(db);
 await db.query('INSERT INTO md_monitor_settings VALUES($1,false,365)',[quiet]);
 const monitor=new SecurityMonitorService(db,{require:async()=>{}} as never);
 const ask=(of:string)=>monitor.enforce({actor:{tenant_id:of,user_id:user},correlationId:randomUUID(),eventType:'api',path:'/api/records/Product',method:'GET',ip:null});
 const one=async(of:string,status:number,ms:number)=>{const event=await ask(of);await monitor.complete(of,event.id,status,ms);return event.blocked;};
 await Promise.all([one(tenant,200,10),one(tenant,200,20),one(tenant,500,60),one(quiet,200,5)]);
 await one(tenant,404,30);
 assert.deepEqual((await monitor.describe(tenant,user)).summary,{requests:4,errors:2,average_ms:30});
 assert.equal((await monitor.describe(quiet,user)).summary.requests,0,'counting is off');
 const count=async(table:string)=>Number((await db.query<{n:string}>('SELECT count(*) AS n FROM '+table)).rows[0].n);
 assert.equal(await count('md_monitor_events'),0);
 assert.equal(await count('md_monitor_hours'),1);
 assert.equal(await count("md_setup_audit_events WHERE table_name='md_monitor_hours'"),0);
 // Old hours are not shown and go away.
 await db.query("INSERT INTO md_monitor_hours VALUES($1,date_trunc('hour',now())-interval '30 hours',100,1,1),($1,date_trunc('hour',now())-interval '60 hours',100,1,1)",[tenant]);
 await one(tenant,200,30);
 assert.equal((await monitor.describe(tenant,user)).summary.requests,5);
 assert.equal(await count('md_monitor_hours'),2);
 await monitor.saveRule(tenant,user,{label:'Burst',enabled:true,event_type:'api',method:'GET',path_prefix:'/api/records',threshold:2,window_seconds:60,response:'Block'});
 assert.equal((await ask(tenant)).blocked,false);
 assert.equal((await ask(tenant)).blocked,true);
});
