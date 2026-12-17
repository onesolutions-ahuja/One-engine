import assert from 'node:assert/strict';
import test from 'node:test';
import {AppDomainService,AppDomainError,normalizeAppDomain,hostNameOf,
 appDomainTxtName,appDomainTxtValue} from '../src/system-support/app-domain-service.js';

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
   const verified=s.includes('verified_at=now()')||s.includes("VALUES($1,$2,$3,$4,$5,now()")?new Date():null;
   const old=rows.findIndex(r=>r.tenant_id===tenant&&r.app_api===app);
   const row={domain,tenant_id:tenant,app_api:app,allow_all_tenants:allow,verification_token:token,verified_at:verified};
   if(old>=0)rows[old]=row;else rows.push(row);
   return {rows:[]};}
  if(s.startsWith('UPDATE md_app_domains SET verified_at=now()')){
   const row=rows.find(r=>r.tenant_id===args[0]&&r.app_api===args[1]);if(row)row.verified_at=new Date();return {rows:[]};}
  throw new Error('unexpected SQL: '+s);
 }};
 return db;
}

test('publish on domain: save, conflict, verify, enforce checkbox',async()=>{
 const db=fakeDb();
 const granted=new Set(['owner:App:Till:manage','owner:App:Shop:manage']);
 const rbac={allowed:async()=>true,require:async(_t:string,u:string,r:string,a:string)=>{
  if(!granted.has(`${u}:${r}:${a}`))throw Error('Permission denied');}};
 let dnsOk=false;
 const service=new AppDomainService(db as never,rbac as never,async()=>true,
  ()=>'unesolutions.co.uk',
  async(name,expected)=>dnsOk&&name.startsWith('_une-app.')&&expected.startsWith('une-app=')
   ?{status:'match'}:{status:'missing'});
 const owner={tenant_id:'tenant-a',user_id:'owner'};
 const other={tenant_id:'tenant-b',user_id:'owner'};

 // No domain yet: popup shows the guide with the platform pointing target.
 const empty=await service.read(owner,'Till');
 assert.equal(empty.status,'none');assert.equal(empty.cnameTarget,'unesolutions.co.uk');

 // Only App manage may change it.
 await assert.rejects(()=>service.save({tenant_id:'tenant-a',user_id:'nobody'},'Till',{domain:'abc.com'}),
  /Permission denied/);

 // Save: pending, TXT values given, checkbox defaults off (my tenant only).
 const saved=await service.save(owner,'Till',{domain:'https://abc.com/'});
 assert.equal(saved.domain,'abc.com');assert.equal(saved.status,'pending');assert.equal(saved.allowAllTenants,false);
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
 assert.equal(await service.verifiedForHost('abc.com'),null);

 // Remove frees the domain for someone else.
 await service.remove(owner,'Till');
 assert.equal((await service.read(owner,'Till')).status,'none');
 assert.equal((await service.save(other,'Till',{domain:'app.abc.com'})).status,'pending');

 // A domain the tenant already proved as their tenant login domain is verified at once;
 // another tenant's login domain cannot be claimed.
 db.tenantDomains.set('mine.example.com','tenant-a');
 assert.equal((await service.save(owner,'Shop',{domain:'mine.example.com'})).status,'verified');
 await assert.rejects(()=>service.save(other,'Shop',{domain:'mine.example.com'}),
  (e:unknown)=>e instanceof AppDomainError&&e.status===409);
});
