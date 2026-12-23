/** Mail admin and the mailbox API on a real database, with a stand-in mail server. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import express from 'express';
import {mailboxUsage,registerDockerMailAdminRoutes,type MailServer} from '../src/system-support/docker-mail-admin-routes.js';
import {registerDockerMailWebRoutes} from '../src/system-support/docker-mail-web-routes.js';
import {mailDnsRecords} from '../src/system-support/mail-dns-records.js';

test('mailbox sizes are read from the mail server list',()=>{
 const used=mailboxUsage('* a@x.com ( 1.5M / 2.0G ) [1%]\n    [ aliases -> b@x.com ]\n\n* c@x.com ( 0 / ~ ) [0%]\n* d@x.com ( 12K / ~ ) [0%]\n');
 assert.deepEqual([...used],[['a@x.com',1572864],['c@x.com',0],['d@x.com',12288]]);
});

test('DNS records say what is there, missing or must change',async()=>{
 const none=()=>Promise.reject(Object.assign(new Error('x'),{code:'ENODATA'}));
 const states=(records:Awaited<ReturnType<typeof mailDnsRecords>>)=>records.map(r=>r.purpose+':'+r.state);
 const dkim={name:'k1._domainkey.shop.com.',value:'k1.shop.com.dkim.lhr1.oracleemaildelivery.com'};
 assert.deepEqual(states(await mailDnsRecords('shop.com',null,{resolveMx:none,resolveTxt:none,resolveCname:none} as never)),
  ['receive:missing','spf:missing','dkim:unavailable','dmarc:missing']);
 const old=await mailDnsRecords('shop.com',dkim,{resolveMx:async()=>[{exchange:'mx.old.com',priority:1}],
  resolveTxt:async(name:string)=>name.startsWith('_')?[['v=DMARC1; p=reject']]:[['v=spf1 include:old.com -all']],resolveCname:none} as never);
 assert.deepEqual(states(old),['receive:change','spf:change','dkim:missing','dmarc:ok']);
 assert.equal(old[1].value,'v=spf1 include:eu.rp.oracleemaildelivery.com include:old.com -all');
 assert.equal(old[2].host,'k1._domainkey');
 const failed=()=>Promise.reject(Object.assign(new Error('x'),{code:'ETIMEOUT'}));
 assert.deepEqual(states(await mailDnsRecords('shop.com',dkim,{resolveMx:failed,resolveTxt:failed,resolveCname:failed} as never)),
  ['receive:unknown','spf:unknown','dkim:unknown','dmarc:unknown']);
});

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('mail admin on a real database (PostgreSQL)',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const schema='mail_admin_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 // The stand-in keeps mailboxes the way the real one does and can be told to fail.
 const boxes=new Map<string,string>(),calls:string[]=[];let failOn='';
 const mail:MailServer=async(action,address='',password='',more={})=>{
  calls.push([action,address,more.target??more.quota].filter(x=>x!==undefined&&x!=='').join(' '));
  if(failOn===action)throw new Error('Mail server administration unavailable');
  if(action==='mailbox_add'){if(boxes.has(address))throw new Error('Mail server administration unavailable');boxes.set(address,password);}
  if(action==='mailbox_reset'){if(!boxes.has(address))throw new Error('Mail server administration unavailable');boxes.set(address,password);}
  if(action==='mailbox_delete'&&!boxes.delete(address))throw new Error('Mail server administration unavailable');
  if(action==='mailbox_list')return [...boxes.keys()].map(x=>'* '+x+' ( 2.0M / ~ ) [0%]\n').join('\n');
  if(action.startsWith('domain_dkim'))return '{}';
  return 'OK';
 };
 let server:ReturnType<ReturnType<typeof express>['listen']>|undefined;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);await applySystemMigrations(db);
  const tenant=async(slug:string)=>{
   const id=(await db.query<{id:string}>('INSERT INTO md_tenants(slug,name) VALUES($1,$1) RETURNING id',[slug])).rows[0]!.id;
   const user=(await db.query<{id:string}>("INSERT INTO md_users(tenant_id,email,display_name,password_hash) VALUES($1,$2,'A','x') RETURNING id",[id,'a@'+slug+'.com'])).rows[0]!.id;
   const domain=(await db.query<{id:string}>("INSERT INTO md_mail_domains(tenant_id,domain,verified_at) VALUES($1,$2,now()) RETURNING id",[id,slug+'.com'])).rows[0]!.id;
   return {id,user,domain};
  };
  const shop=await tenant('shop'),other=await tenant('other');
  await db.query("INSERT INTO md_platform_feature_flags(flag,enabled,updated_by_tenant_id,updated_by_user_id) VALUES('tenant_mail',true,$1,$2) ON CONFLICT(flag) DO UPDATE SET enabled=true",[shop.id,shop.user]);
  let who=shop;
  const app=express();
  registerDockerMailWebRoutes(app,db,undefined,async body=>body.password===boxes.get(String(body.username))?{ok:true,result:{got:body}}:{ok:false,error:'Mailbox request failed'},undefined,mail);
  app.use(express.json(),(req,_res,next)=>{(req as unknown as {actor:object}).actor={tenant_id:who.id,user_id:who.user};next();});
  registerDockerMailAdminRoutes(app,db,{require:async()=>{}} as never,undefined,undefined,mail,async()=>[]);
  server=app.listen(0);
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const call=async(method:string,path:string,body?:unknown)=>{
   const res=await fetch(base+'/api/mail/'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   const text=await res.text();return {status:res.status,...(text?JSON.parse(text):{})} as Record<string,any>;
  };
  const client=async(username:string,password:string,body:object)=>{
   const res=await fetch(base+'/api/mail-client/',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Basic '+Buffer.from(username+':'+password).toString('base64')},body:JSON.stringify(body)});
   return {status:res.status,...(await res.json() as object)} as Record<string,any>;
  };
  const make=(name:string,password='a-long-password',domainId=shop.domain)=>call('POST','mailboxes',{name,domainId,password});
  const list=async()=>(await call('GET','mailboxes')).mailboxes as Array<Record<string,any>>;

  await t.test('a mailbox that failed half way is shown and can be tried again',async()=>{
   failOn='mailbox_add';assert.equal((await make('sales')).status,503);failOn='';
   assert.equal((await list())[0].status,'unfinished');
   assert.equal((await make('sales')).status,201);
   assert.equal((await list())[0].status,'active');
   assert.equal((await make('sales')).status,409);
   // It did reach the mail server, only the answer was lost: the retry sets the password.
   await db.query("UPDATE md_mail_accounts SET status='error' WHERE email='sales@shop.com'");
   assert.equal((await make('sales','second-password')).status,201);
   assert.equal(boxes.get('sales@shop.com'),'second-password');
   failOn='mailbox_add';await make('gone');failOn='';
   assert.equal((await call('DELETE','mailboxes/gone@shop.com')).status,204);
   assert.equal((await list()).length,1);
  });
  await t.test('storage used comes from the mail server, for own mailboxes only',async()=>{
   boxes.set('x@other.com','p');
   assert.deepEqual((await call('GET','usage')).usage,{'sales@shop.com':2097152});
  });
  await t.test('size limit, suspend, forwarding and extra addresses',async()=>{
   await make('boss');calls.length=0;
   const change=(body:object)=>call('PATCH','mailboxes/sales@shop.com',body);
   assert.equal((await change({description:'Sales',quotaMb:2048,suspended:true,forwardTo:'boss@shop.com',aliases:['info@shop.com']})).status,200);
   assert.deepEqual(calls,['mailbox_quota sales@shop.com 2048','mailbox_suspend sales@shop.com','forward_set sales@shop.com boss@shop.com','alias_add info@shop.com sales@shop.com']);
   const row=(await list()).find(m=>m.id==='sales@shop.com')!;
   assert.deepEqual([row.status,row.quotaMb,row.forwardTo,row.aliases],['suspended',2048,'boss@shop.com',['info@shop.com']]);
   calls.length=0;await change({quotaMb:2048,aliases:['info@shop.com']});assert.deepEqual(calls,[]);
   for(const [body,status] of [[{forwardTo:'x@other.com'},400],[{forwardTo:'sales@shop.com'},400],[{aliases:['a@other.com']},400],
    [{aliases:['boss@shop.com']},409],[{quotaMb:-1},400],[{password:'x'},400]] as Array<[object,number]>)assert.equal((await change(body)).status,status,JSON.stringify(body));
   assert.equal((await call('PATCH','mailboxes/boss@shop.com',{forwardTo:'sales@shop.com'})).status,400);
   assert.equal((await call('PATCH','mailboxes/boss@shop.com',{aliases:['info@shop.com']})).status,409);
   assert.equal((await make('info')).status,409);
   // Fails on the second new address: the first one is kept and shown.
   failOn='alias_delete';assert.equal((await change({description:'New',aliases:[]})).status,503);failOn='';
   assert.deepEqual((({description,aliases})=>[description,aliases])((await list()).find(m=>m.id==='sales@shop.com')!),['New',['info@shop.com']]);
  });
  await t.test('a suspended mailbox cannot sign in, and only its owner is told why',async()=>{
   assert.equal((await client('sales@shop.com','second-password',{action:'folders'})).status,403);
   assert.equal((await client('sales@shop.com','wrong',{action:'folders'})).status,401);
   await call('PATCH','mailboxes/sales@shop.com',{suspended:false});
   assert.equal((await client('sales@shop.com','second-password',{action:'folders'})).status,200);
  });
  await t.test('the owner changes the password, with the old one',async()=>{
   const change=(old:string,newPassword:string)=>client('sales@shop.com',old,{action:'change_password',newPassword});
   assert.equal((await change('wrong','another-password')).status,401);
   assert.equal((await change('second-password','short')).status,400);
   assert.equal(boxes.get('sales@shop.com'),'second-password');
   assert.equal((await change('second-password','another-password')).status,200);
   assert.equal(boxes.get('sales@shop.com'),'another-password');
  });
  await t.test('only known fields reach the mailbox worker',async()=>{
   const {got}=await client('sales@shop.com','another-password',{action:'delete',uids:['1'],folder:'INBOX',username:'boss@shop.com',extra:1});
   assert.deepEqual(Object.keys(got).sort(),['action','folder','password','uids','username']);
   assert.equal(got.username,'sales@shop.com');
  });
  await t.test('another tenant sees and changes nothing',async()=>{
   who=other;
   assert.deepEqual(await list(),[]);
   assert.equal((await call('PATCH','mailboxes/sales@shop.com',{suspended:true})).status,400);
   assert.equal((await call('DELETE','domains/'+shop.domain)).status,400);
   assert.equal((await call('GET','domains/'+shop.domain+'/dns')).status,400);
   assert.equal((await call('DELETE','domains/'+other.domain)).status,204);
   who=shop;
  });
  await t.test('deleting clears forwarding, and a domain goes once it is empty',async()=>{
   assert.equal((await call('GET','domains/'+shop.domain+'/dns')).status,200);
   assert.equal((await call('DELETE','domains/'+shop.domain)).status,409);
   assert.equal((await call('DELETE','mailboxes/boss@shop.com')).status,204);
   assert.equal((await list())[0].forwardTo,null);assert.ok(calls.includes('forward_clear sales@shop.com'));
   await call('PATCH','mailboxes/sales@shop.com',{suspended:true});calls.length=0;
   assert.equal((await call('DELETE','mailboxes/sales@shop.com')).status,204);
   assert.deepEqual(calls.slice(0,2),['mailbox_resume sales@shop.com','mailbox_delete sales@shop.com']);
   assert.equal((await call('DELETE','domains/'+shop.domain)).status,204);
   assert.equal((await call('GET','domains')).domains.length,0);
  });
 }finally{
  server?.close();await db.close?.();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
