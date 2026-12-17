import assert from 'node:assert/strict';
import test from 'node:test';
import {AppDomainService,AppDomainError,normalizeAppDomain,hostNameOf,
 appDomainTxtName,appDomainTxtValue} from '../src/system-support/app-domain-service.js';
import type {CloudflareHostnames,CloudflareHostname} from '../src/system-support/cloudflare-custom-hostnames.js';

// Pure checks (always run).
test('domain input is cleaned or refused in plain words',()=>{
 assert.equal(normalizeAppDomain(' ABC.com ','unesolutions.co.uk'),'abc.com');
 assert.equal(normalizeAppDomain('https://app.abc.com/','unesolutions.co.uk'),'app.abc.com');
 assert.equal(normalizeAppDomain('www.abc.com','unesolutions.co.uk'),'www.abc.com');
 for(const bad of ['','abc','a b.com','abc.com:8080','*.abc.com','127.0.0.1','unesolutions.co.uk','x.unesolutions.co.uk','-abc.com'])
  assert.throws(()=>normalizeAppDomain(bad,'unesolutions.co.uk'),
   (e:unknown)=>e instanceof AppDomainError&&e.status===400,bad);
 assert.equal(hostNameOf('https://App.ABC.com:443/x'),'app.abc.com');
 assert.equal(hostNameOf('abc.com:10000'),'abc.com');
 assert.equal(hostNameOf(undefined),undefined);
});

// In-memory stand-in for the few SQL statements the service runs, so the
// save/conflict/verify/enforce rules run everywhere (no PostgreSQL needed).
function fakeDb(){
 const rows:Record<string,unknown>[]=[];
 const tenantDomains=new Map<string,string>();
 const db={rows,tenantDomains,query:async(sql:string,args:unknown[]=[]):Promise<{rows:Record<string,unknown>[]}>=>{
  const s=sql.replace(/\s+/g,' ');
  if(s.includes('count(*) AS n FROM md_app_domains'))
   return {rows:[{n:rows.filter(r=>r.cloudflare_hostname_id).length}]};
  if(s.startsWith('UPDATE md_app_domains SET cloudflare_hostname_id')){
   const row=rows.find(r=>r.tenant_id===args[0]&&r.app_api===args[1]);
   if(row){row.cloudflare_hostname_id=args[2];row.cloudflare_status=args[3];row.cloudflare_ssl_status=args[4];}
   return {rows:[]};}
  if(s.startsWith('DELETE FROM md_app_domains')){
   const at=rows.findIndex(r=>r.tenant_id===args[0]&&r.app_api===args[1]);if(at>=0)rows.splice(at,1);return {rows:[]};}
  if(s.includes('FROM md_app_domains WHERE tenant_id=$1 AND app_api=$2'))
   return {rows:rows.filter(r=>r.tenant_id===args[0]&&r.app_api===args[1])};
  if(s.startsWith('UPDATE md_app_domains SET allow_all_tenants')){
   const row=rows.find(r=>r.tenant_id===args[0]&&r.app_api===args[1]);if(row)row.allow_all_tenants=args[2];return {rows:[]};}
  if(s.includes('FROM md_app_domains WHERE domain=$1 AND verified_at IS NOT NULL'))
   return {rows:rows.filter(r=>r.domain===args[0]&&r.verified_at)};
  if(s.includes('FROM md_app_domains WHERE domain=$1'))
   return {rows:rows.filter(r=>r.domain===args[0])};
  if(s.includes('FROM md_tenant_domains WHERE domain=$1')){
   const tenant=tenantDomains.get(String(args[0]));return {rows:tenant?[{tenant_id:tenant}]:[]};}
  if(s.startsWith('INSERT INTO md_app_domains')){
   const [domain,tenant,app,allow,token]=args;
   const old=rows.findIndex(r=>r.tenant_id===tenant&&r.app_api===app);
   const row={domain,tenant_id:tenant,app_api:app,allow_all_tenants:allow,verification_token:token,verified_at:null,
    cloudflare_hostname_id:null,cloudflare_status:null,cloudflare_ssl_status:null};
   if(old>=0)rows[old]=row;else rows.push(row);
   return {rows:[]};}
  if(s.startsWith('UPDATE md_app_domains SET verified_at=now()')){
   const row=rows.find(r=>r.tenant_id===args[0]&&r.app_api===args[1]);if(row)row.verified_at=new Date();return {rows:[]};}
  throw new Error('unexpected SQL: '+s);
 }};
 return db;
}

// Mocked Cloudflare for SaaS: records calls, status controlled by the test.
function fakeCloudflare(cap=100){
 const hosts=new Map<string,CloudflareHostname>();let seq=0;
 const cf:CloudflareHostnames&{hosts:Map<string,CloudflareHostname>;removed:string[];
  nextStatus:string;nextSsl:string}={
  cnameTarget:'customers.unesolutions.co.uk',cap,hosts,removed:[],nextStatus:'active',nextSsl:'active',
  create:async(hostname)=>{const host={id:'cf-'+(++seq),hostname,status:cf.nextStatus,sslStatus:cf.nextSsl};
   hosts.set(host.id,host);return host;},
  get:async(id)=>{const host=hosts.get(id);if(!host)throw Error('not found');
   return {...host,status:cf.nextStatus,sslStatus:cf.nextSsl};},
  remove:async(id)=>{cf.removed.push(id);hosts.delete(id);},
  count:async()=>hosts.size};
 return cf;
}
const rbacFor=(...grants:string[])=>({allowed:async()=>true,
 require:async(_t:string,u:string,r:string,a:string)=>{
  if(!grants.includes(`${u}:${r}:${a}`))throw Error('Permission denied');}});

test('publish on domain: save, conflict, verify, enforce checkbox',async()=>{
 const db=fakeDb();
 const granted=new Set(['owner:App:Till:manage','owner:App:Shop:manage']);
 const rbac={allowed:async()=>true,require:async(_t:string,u:string,r:string,a:string)=>{
  if(!granted.has(`${u}:${r}:${a}`))throw Error('Permission denied');}};
 let dnsOk=false;
 const cf=fakeCloudflare();
 const service=new AppDomainService(db as never,rbac as never,async()=>true,
  ()=>'unesolutions.co.uk',
  async(name,expected)=>dnsOk&&name.startsWith('_une-app.')&&expected.startsWith('une-app=')
   ?{status:'match'}:{status:'missing'},()=>{},cf);
 const owner={tenant_id:'tenant-a',user_id:'owner'};
 const other={tenant_id:'tenant-b',user_id:'owner'};

 // No domain yet: popup shows the guide with the platform pointing target.
 const empty=await service.read(owner,'Till');
 assert.equal(empty.status,'none');assert.equal(empty.cnameTarget,'customers.unesolutions.co.uk');

 // Only App manage may change it.
 await assert.rejects(()=>service.save({tenant_id:'tenant-a',user_id:'nobody'},'Till',{domain:'abc.com'}),
  /Permission denied/);

 // Save: pending, TXT values given, checkbox defaults off (my tenant only).
 const saved=await service.save(owner,'Till',{domain:'https://abc.com/'});
 assert.equal(saved.domain,'abc.com');assert.equal(saved.status,'pending');assert.equal(saved.allowAllTenants,false);
 assert.equal(cf.hosts.size,1); // Save creates the Cloudflare custom hostname.
 assert.equal(saved.txtRecordName,appDomainTxtName('abc.com'));
 assert.ok(saved.txtRecordValue.startsWith('une-app='));

 // Unverified never resolves.
 assert.equal(await service.verifiedForHost('abc.com'),null);
 assert.equal(await service.verifiedForHost('unesolutions.co.uk'),null);

 // One domain = one app, worldwide: another tenant and another app are refused.
 await assert.rejects(()=>service.save(other,'Till',{domain:'abc.com'}),
  (e:unknown)=>e instanceof AppDomainError&&e.status===409&&/already in use/.test(e.message));
 await assert.rejects(()=>service.save(owner,'Shop',{domain:'abc.com'}),
  (e:unknown)=>e instanceof AppDomainError&&e.status===409&&/already used by your app Till/.test(e.message));

 // Verify fails clearly until the TXT record exists, then goes live.
 await assert.rejects(()=>service.verify(owner,'Till'),
  (e:unknown)=>e instanceof AppDomainError&&e.status===422&&/TXT record not found/.test(e.message));
 dnsOk=true;
 const verified=await service.verify(owner,'Till');
 assert.equal(verified.status,'verified');assert.equal(verified.verified,true);
 const found=await service.verifiedForHost('ABC.com:443');
 assert.deepEqual(found,{domain:'abc.com',tenantId:'tenant-a',app:'Till',allowAllTenants:false});

 // Checkbox off: owner tenant only, and only this app.
 service.assertAllowed(found!,'Till','tenant-a');
 assert.throws(()=>service.assertAllowed(found!,'Till','tenant-b'),
  (e:unknown)=>e instanceof AppDomainError&&e.status===403&&/owner company only/.test(e.message));
 assert.throws(()=>service.assertAllowed(found!,'Shop','tenant-a'),
  (e:unknown)=>e instanceof AppDomainError&&e.status===403&&/different app/.test(e.message));

 // Checkbox on: any tenant may sign in (still only this app).
 await service.save(owner,'Till',{domain:'abc.com',allowAllTenants:true});
 const open=await service.verifiedForHost('abc.com');
 assert.equal(open?.allowAllTenants,true);
 service.assertAllowed(open!,'Till','tenant-b');
 assert.throws(()=>service.assertAllowed(open!,'Shop','tenant-b'),/different app/);
 // Saving the same domain keeps it verified and keeps the same TXT value.
 assert.equal((await service.read(owner,'Till')).txtRecordValue,saved.txtRecordValue);
 assert.equal(appDomainTxtValue('x'),'une-app=x');

 // Changing the domain starts verification again.
 const moved=await service.save(owner,'Till',{domain:'app.abc.com'});
 assert.equal(moved.status,'pending');assert.notEqual(moved.txtRecordValue,saved.txtRecordValue);
 assert.equal(cf.removed.length,1); // old hostname deleted so it can never bill
 assert.equal(await service.verifiedForHost('abc.com'),null);

 // Remove frees the domain for someone else.
 await service.remove(owner,'Till');
 assert.equal(cf.removed.length,2); // removed domain's hostname deleted too
 assert.equal((await service.read(owner,'Till')).status,'none');
 assert.equal((await service.save(other,'Till',{domain:'app.abc.com'})).status,'pending');

 // A domain the tenant already proved as their tenant login domain skips the TXT
 // check at Verify (Cloudflare SSL must still be active); another tenant's cannot be claimed.
 db.tenantDomains.set('mine.example.com','tenant-a');
 assert.equal((await service.save(owner,'Shop',{domain:'mine.example.com'})).status,'pending');
 dnsOk=false;
 assert.equal((await service.verify(owner,'Shop')).status,'verified');
 await assert.rejects(()=>service.save(other,'Shop',{domain:'mine.example.com'}),
  (e:unknown)=>e instanceof AppDomainError&&e.status===409);
});

test('cloudflare: live only when hostname and SSL are both active',async()=>{
 const db=fakeDb();const cf=fakeCloudflare();
 cf.nextStatus='pending';cf.nextSsl='pending_validation';
 const service=new AppDomainService(db as never,rbacFor('owner:App:Till:manage') as never,
  async()=>true,()=>'unesolutions.co.uk',async()=>({status:'match'}),()=>{},cf);
 const owner={tenant_id:'tenant-a',user_id:'owner'};
 const saved=await service.save(owner,'Till',{domain:'app.abc.com'});
 assert.equal(saved.liveStatus,'waiting-dns');
 // TXT passes but Cloudflare is not ready: still not live, plain status.
 const waiting=await service.verify(owner,'Till');
 assert.equal(waiting.status,'pending');assert.equal(waiting.liveStatus,'waiting-dns');
 assert.equal(await service.verifiedForHost('app.abc.com'),null);
 cf.nextStatus='active'; // DNS found, certificate still being made.
 const making=await service.verify(owner,'Till');
 assert.equal(making.status,'pending');assert.equal(making.liveStatus,'making-ssl');
 cf.nextSsl='active';
 const live=await service.verify(owner,'Till');
 assert.equal(live.status,'verified');assert.equal(live.liveStatus,'live');
 assert.ok(await service.verifiedForHost('app.abc.com'));
});

test('cloudflare: hard cap refuses the next hostname, nothing created',async()=>{
 const db=fakeDb();const cf=fakeCloudflare(1);
 const service=new AppDomainService(db as never,
  rbacFor('owner:App:Till:manage','owner:App:Shop:manage') as never,
  async()=>true,()=>'unesolutions.co.uk',async()=>({status:'match'}),()=>{},cf);
 const owner={tenant_id:'tenant-a',user_id:'owner'};
 await service.save(owner,'Till',{domain:'one.example.com'});
 assert.equal(cf.hosts.size,1);
 const refused=await service.save(owner,'Shop',{domain:'two.example.com'});
 assert.equal(cf.hosts.size,1); // 2nd hostname never created: no bill possible
 assert.equal(refused.status,'pending');assert.equal(refused.liveStatus,'not-set-up');
 assert.match(refused.message,/free domain limit \(1\) is full/);
 assert.match(refused.message,/nothing was charged/);
 // Freeing one lets the next save create again.
 await service.remove(owner,'Till');
 const retry=await service.save(owner,'Shop',{domain:'two.example.com'});
 assert.equal(cf.hosts.size,1);assert.equal(retry.liveStatus,'making-ssl');
});

test('cloudflare: env missing fails safe, domain saves pending and never lives',async()=>{
 const db=fakeDb();
 const service=new AppDomainService(db as never,rbacFor('owner:App:Till:manage') as never,
  async()=>true,()=>'unesolutions.co.uk',async()=>({status:'match'}),()=>{},null);
 const owner={tenant_id:'tenant-a',user_id:'owner'};
 const saved=await service.save(owner,'Till',{domain:'abc.com'});
 assert.equal(saved.status,'pending');assert.equal(saved.liveStatus,'not-set-up');
 assert.match(saved.message,/not live yet/);
 assert.equal(saved.cnameTarget,'customers.unesolutions.co.uk');
 const verified=await service.verify(owner,'Till');
 assert.equal(verified.status,'pending');
 assert.equal(await service.verifiedForHost('abc.com'),null);
 await service.remove(owner,'Till'); // remove still works with no Cloudflare
 assert.equal((await service.read(owner,'Till')).status,'none');
});
