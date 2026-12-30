/**
 * A till PIN on a real server and a real database: it works under ANY login of the same shop, the
 * person then always works as their own user with their own limits, and nobody can use it to get in
 * as somebody else.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
type Any=Record<string,any>;
test('a staff PIN works under any login of the shop (PostgreSQL)',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {TenantProvisioning}=await import('../src/system-files/tenant-provisioning.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {serverSteps}=await import('../src/page-compiler/standalone/serverSteps.js');
 const schema='staff_pin_'+Date.now();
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
  const password='Staff-Pin-Pass-2026!',auth=new AuthenticationService(db);
  const tenants:Any={};
  for(const slug of ['shop','other']){
   await new TenantProvisioning(db).provision({slug,name:slug,domain:slug+'.example.test',developerEmail:slug+'@example.test',developerPassword:password,developerName:slug});
   tenants[slug]=(await db.query<Any>('SELECT id,tenant_id FROM md_users WHERE email=$1',[slug+'@example.test'])).rows[0]!;
   for(const name of ['StaffMember','Product'])await activateNativeObject(db,tenants[slug].tenant_id,name);
  }
  const tenant=String(tenants.shop.tenant_id);
  const app=(await db.query<{id:string}>("INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES('shopapp','Shop',true,NULL) RETURNING id")).rows[0]!.id;
  for(const company of [tenant,tenants.other.tenant_id]){
   await db.query('INSERT INTO md_app_entitlements(tenant_id,app_id,active) VALUES($1,$2,true)',[company,app]);
   await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[company,app]);
  }
  const user=async(email:string,rules:Array<[string,string]>,company=tenant)=>{
   const id=(await db.query<{id:string}>('INSERT INTO md_users(tenant_id,email,password_hash,display_name) VALUES($1,$2,$3,$2) RETURNING id',[company,email,await auth.hashPassword(password)])).rows[0]!.id;
   const set=(await db.query<{id:string}>('INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,$2) RETURNING id',[company,'U_'+email.split('@')[0]])).rows[0]!.id;
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[company,id,set]);
   for(const [resource,action] of rules)await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,'allow')",[company,set,resource,action]);
   return id;
  };
  // A runs the shop; B is another login of the same shop with little more than the staff list.
  const a=await user('a@shop.test',[['*','*']]);
  const b=await user('b@shop.test',[['App:shopapp','read'],['StaffMember','*'],['CustomPermission:Till_Hold','read'],
   ...['Name','User','Role','Active','PermissionSet','Pin','PinSet'].flatMap(name=>[['StaffMember.'+name,'read'],['StaffMember.'+name,'edit'],['StaffMember.'+name,'create']] as Array<[string,string]>)]);
  const x=await user('x@other.test',[['*','*']],tenants.other.tenant_id);

  server=createSystemServer(db).listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api';
  const http=async(token:string,method:string,path:string,body?:unknown,headers:Any={})=>{
   const response=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,cookies:response.headers.getSetCookie(),body:await response.json().catch(()=>null) as Any};
  };
  const ok=<T extends {status:number}>(answer:T)=>{assert.ok(answer.status<300,JSON.stringify(answer));return answer;};
  const login=async(email:string,slug='shop')=>ok(await http('','POST','/auth/login',{tenantSlug:slug,email,password}));
  const onA=String((await login('a@shop.test')).body.access_token),onB=String((await login('b@shop.test')).body.access_token);
  const onX=String((await login('x@other.test','other')).body.access_token);
  const staff=async(Name:string,values:Any)=>{const made=ok(await http(onA,'POST','/records/StaffMember',{Name,Active:true,...values})).body;return String(made.id??made.record?.Id??made.Id);};
  const setId=async(name:string)=>(await db.query<{id:string}>('SELECT id FROM md_permission_sets WHERE tenant_id=$1 AND api_name=$2',[tenant,name])).rows[0]!.id;
  const cat=await staff('Cat',{User:a,Role:'Cashier',Pin:'1111'});
  const max=await staff('Max',{User:a,Role:'Manager',PermissionSet:await setId('TillManager'),Pin:'2222'});
  const adam=await staff('Adam',{User:a,Role:'Admin',Pin:'3333'});
  const bea=await staff('Bea',{User:b,Role:'Cashier',Pin:'4444'});
  const noRole=await staff('No role',{User:a,Pin:'5555'}),noUser=await staff('No user',{Role:'Cashier',Pin:'5555'});
  const waiter=await staff('Waiter',{User:a,Role:'Waiter',Pin:'5656'});
  const pin=(token:string,id:string,secret:string,headers:Any={})=>http(token,'POST','/me/staff-signin',{userId:id,secret},headers);
  const me=async(token:string)=>ok(await http(token,'GET','/auth/me')).body.user as Any;
  const verify=async(token:string,id:string,code:string)=>(await http(token,'POST','/action-formulas/verify-pin',{userId:id,pin:code})).body.valid;
  const status=async(token:string,id:string,what?:string)=>(await http(token,'POST','/action-formulas/pin-status',{userId:id,what})).body.value;
  const can=async(token:string,...names:string[])=>{const mine=((await me(token)).customPermissions as string[]).map(name=>name.toLowerCase());return names.map(name=>mine.includes(name.toLowerCase()));};
  const update=(token:string,id:string,values:Any)=>http(token,'PUT','/records/StaffMember/'+id,values);
  const refused=(answer:{status:number;body:Any},why:string)=>{assert.ok(answer.status>=400,why+' '+JSON.stringify(answer));assert.match(JSON.stringify(answer.body),/permission/i,why);};
  const events=async(id:string)=>Number((await db.query<Any>("SELECT count(*) AS n FROM md_security_events WHERE action='StaffPinRejected' AND details->>'staffMemberId'=$1",[id])).rows[0]!.n);

  await t.test('any login of the shop; the person works as their own user, with their own limits',async()=>{
   const signed=ok(await pin(onB,cat,'1111'));
   assert.deepEqual(signed.body.staff,{id:cat,name:'Cat',userId:a});
   let who=await me(onB);
   assert.deepEqual([who.id,who.staffId,who.staffName],[a,cat,'Cat']);
   assert.deepEqual(await can(onB,'Till_Hold','Till_Refund'),[true,false],'a Cashier without a set gets the TillCashier set, never everything');
   ok(await pin(onB,max,'2222'));
   assert.deepEqual(await can(onB,'Till_Refund','Till_Admin'),[true,true]);
   // The other way: B's staff on A's login gets B's rights, not A's.
   ok(await pin(onA,bea,'4444'));
   who=await me(onA);
   assert.deepEqual([who.id,who.staffName],[b,'Bea']);
   refused(await http(onA,'POST','/records/Product',{Name:'Tea'}),"A's rights");
   ok(await pin(onA,adam,'3333'));
   assert.equal((await me(onA)).id,a);
   assert.deepEqual(await can(onA,'Till_Refund'),[true]);
   ok(await http(onA,'POST','/records/Product',{Name:'Tea'}));
   ok(await pin(onB,waiter,'5656'));
   assert.deepEqual(await can(onB,'Till_Hold','Till_Refund'),[false,false],'a role that has no set gives nothing extra');
  });

  await t.test('another shop, a guest and somebody without a role, user or job',async()=>{
   assert.equal((await pin(onX,cat,'1111')).status,401);
   assert.deepEqual([await verify(onX,cat,'1111'),await status(onX,cat)],[false,'']);
   assert.equal((await pin(onB,cat,'1111',{'x-une-guest':'1'})).status,403);
   const guest=String((await login('b@shop.test')).body.access_token);
   await db.query(`INSERT INTO md_guest_links(tenant_id,app_id,object_api,record_id,user_id,secret_hash,session_families)
    SELECT $1,'shopapp','Product',gen_random_uuid(),$2,'x',ARRAY[family_id] FROM md_sessions WHERE token_hash=encode(digest($3,'sha256'),'hex')`,[tenant,b,guest]);
   assert.equal((await pin(guest,cat,'1111')).status,403,'the server knows a guest without being told');
   assert.deepEqual([await verify(guest,cat,'1111'),await status(guest,cat)],[false,'']);
   for(const [id,reason,words] of [[noRole,'norole',/no role/],[noUser,'noparent',/no user/]] as const){
    const answer=await pin(onB,id,'5555');
    assert.deepEqual([answer.status,answer.body.reason],[403,reason]);assert.match(answer.body.error,words);
    assert.deepEqual([await verify(onB,id,'5555'),await status(onB,id)],[false,reason]);
   }
  });

  await t.test('a PIN changed in Records: the new one works, the old one stops, a lock is cleared',async()=>{
   ok(await update(onA,cat,{Pin:'1212'}));
   assert.deepEqual([(await pin(onB,cat,'1212')).status,(await pin(onB,cat,'1111')).status],[200,401]);
   ok(await pin(onB,cat,'1212'));
   const before=await events(cat);
   const answers=[];for(let i=0;i<5;i++)answers.push((await pin(i%2?onA:onB,cat,'0000')));
   assert.deepEqual(answers.map(item=>item.status),[401,401,401,401,423],'counted under any login');
   assert.deepEqual(answers.map(item=>item.body.triesLeft),[4,3,2,1,0]);
   assert.equal(await events(cat),before+5);
   assert.equal((await pin(onB,cat,'1212')).status,423);
   assert.equal(await verify(onB,cat,'1212'),false);
   assert.deepEqual([await status(onB,cat),await status(onB,cat,'LockedMinutes'),await status(onB,cat,'TriesLeft')],['locked',15,0]);
   assert.match(await status(onB,cat,'Message'),/^Locked for 15 minutes/);
   assert.equal(await status(onB,max),'ok','the lock is one person\'s');
   ok(await update(onA,cat,{Pin:'1313'}));
   assert.equal((await pin(onB,cat,'1313')).status,200,'a new PIN unlocks');
   assert.equal((await pin(onB,cat,'9')).status,401);
   assert.equal(await verify(onB,cat,'0000'),false);
   assert.deepEqual([await status(onB,cat),await status(onB,cat,'Message')],['wrong','Wrong PIN. 4 tries left']);
   assert.equal(await verify(onB,cat,'1313'),true);
   ok(await update(onA,cat,{Active:false}));
   const off=await pin(onB,cat,'1313');
   assert.deepEqual([off.status,off.body.reason,await verify(onB,cat,'1313')],[401,'inactive',false]);
   ok(await update(onA,cat,{Active:true}));
   ok(await update(onA,cat,{PinSet:false}));
   assert.deepEqual([(await pin(onB,cat,'1313')).status,await status(onB,cat)],[401,'nopin']);
   ok(await update(onA,cat,{Pin:'1111'}));
  });

  await t.test('the steps of a published page answer the same',async()=>{
   const steps=serverSteps(new RecordEngine(db,new RbacEngine(db)),{tenant_id:tenant,user_id:b} as never);
   assert.deepEqual([await steps.verifyPin!('1111',cat),await steps.verifyPin!('0000',cat),await steps.pinStatus!(cat,'TriesLeft')],[true,false,4]);
   assert.equal(await steps.verifyPin!('1111',cat),true);
   await assert.rejects(async()=>steps.verifyPin!('1111',x),/not part of this company/);
  });

  await t.test('only an Admin, or who may manage users, changes a PIN; nobody gets in as somebody else',async()=>{
   const plainB=String((await login('b@shop.test')).body.access_token);
   refused(await update(plainB,max,{Pin:'9999'}),'a plain login that can edit staff');
   refused(await update(plainB,max,{PinSet:false}),'or a reset');
   for(const [who,values] of [[bea,{User:a}],[bea,{Role:'Admin'}],[max,{PermissionSet:null}]] as const)refused(await update(plainB,who,values),JSON.stringify(values));
   refused(await http(plainB,'POST','/records/StaffMember',{Name:'Me',Active:true,User:a,Role:'Admin',Pin:'9999'}),'a new Admin of A');
   ok(await update(plainB,bea,{Name:'Bea',User:b,Role:'Cashier'}));
   ok(await pin(plainB,max,'2222'));
   refused(await update(plainB,cat,{Pin:'9999'}),'a manager');
   refused(await update(plainB,adam,{Pin:'9999'}),'a manager, the Admin');
   refused(await update(plainB,max,{Role:'Admin',PermissionSet:null}),'a manager, for himself');
   refused(await update(plainB,max,{Pin:'2323'}),'a manager, his own PIN');
   refused(await update(plainB,max,{PinSet:false}),'or its reset');
   const maxSet=await setId('TillManager');
   await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'SystemPermission:ManageUsers','read','allow')",[tenant,maxSet]);
   refused(await update(plainB,max,{Pin:'2323'}),'also when his set may manage users');
   await db.query("DELETE FROM md_permission_rules WHERE tenant_id=$1 AND permission_set_id=$2 AND resource='SystemPermission:ManageUsers'",[tenant,maxSet]);
   assert.equal((await pin(plainB,max,'2222')).status,200,'the PIN is the old one');
   // Till Admin: any staff's PIN, under whichever login.
   ok(await pin(plainB,adam,'3333'));
   ok(await update(plainB,adam,{Pin:'3535'}));ok(await update(plainB,adam,{Pin:'3333'}));
   ok(await update(plainB,cat,{Pin:'1414'}));ok(await update(plainB,bea,{Pin:'4545'}));
   assert.deepEqual([await status(plainB,cat),await verify(plainB,bea,'4545')],['ok',true]);
   // B's Admin is not a way into A's user.
   const boss=await staff('Boss of B',{User:b,Role:'Admin',Pin:'7777'});
   ok(await pin(plainB,boss,'7777'));
   ok(await update(plainB,bea,{Pin:'4646'}));
   refused(await update(plainB,adam,{Pin:'9999'}),"B's Admin, A's Admin");
   refused(await update(plainB,bea,{User:a}),"B's Admin moves staff to A");
   refused(await update(plainB,boss,{User:a}),'or himself');
   refused(await update(plainB,cat,{Role:'Admin'}),"or gives A's staff everything");
   refused(await http(plainB,'POST','/records/StaffMember',{Name:'Me',Active:true,User:a,Role:'Admin'}),'or makes one');
   ok(await http(plainB,'POST','/records/StaffMember',{Name:'New',Active:true,User:b,Role:'Cashier',Pin:'4747'}));
   assert.equal((await pin(plainB,adam,'9999')).status,401);
   // A developer or OneEngine user: no till, just the right to manage users.
   const developer=String((await login('shop@example.test')).body.access_token);
   ok(await update(developer,adam,{Pin:'3434'}));assert.equal((await pin(plainB,adam,'3434')).status,200);
   ok(await update(developer,adam,{Pin:'3333'}));
  });

  const cookieOf=(answer:{cookies:string[]},name:string)=>answer.cookies.find(item=>item.startsWith(name+'='))!.split(';')[0]!;
  const onApp=async(email:string,slug='shop')=>String(ok(await http('','POST','/auth/app/session',{app:'shopapp'},{cookie:cookieOf(await login(email,slug),'md_refresh')})).body.access_token);
  const change=async(token:string,old:string,next:string,what?:string)=>(await http(token,'POST','/action-formulas/change-pin',{old,pin:next,what})).body.value;

  await t.test('CHANGEPIN: one\'s own PIN, with the PIN one has',async()=>{
   const till=await onApp('b@shop.test');
   assert.equal(await change(till,'1414','1515'),'nostaff');
   ok(await pin(till,cat,'1414'));
   assert.deepEqual([await change(till,'1414','12'),await change(till,'1414','x','Message')],['badpin','The new PIN must have 4 to 8 digits']);
   assert.deepEqual([await change(till,'0000','1515'),await status(till,cat,'TriesLeft')],['wrong',4]);
   assert.equal(await change(till,'0000','1515','Message'),'Wrong PIN. 3 tries left');
   assert.equal(await change(till,'1414','1515','Message'),'PIN changed');
   assert.deepEqual([await verify(onB,cat,'1414'),await verify(onB,cat,'1515'),await verify(onB,max,'2222')],[false,true,true]);
   for(let i=0;i<5;i++)await change(till,'0000','1616');
   assert.deepEqual([await change(till,'1515','1616'),(await pin(onB,cat,'1515')).status],['locked',423],'the same lock as a sign-in');
   refused(await update(till,cat,{Pin:'1616'}),'not on the record');
   ok(await update(String((await login('shop@example.test')).body.access_token),cat,{Pin:'1414'}));
   // A published page's step answers the same.
   const {withAuditContext}=await import('../src/system-support/audit-context.js');
   const steps=serverSteps(new RecordEngine(db,new RbacEngine(db)),{tenant_id:tenant,user_id:a} as never);
   await withAuditContext({staffMember:cat},async()=>assert.deepEqual([await steps.changePin!('9999','1717'),await steps.changePin!('1414','1717'),await steps.changePin!('1717','1414')],['wrong','ok','ok']));
  });

  await t.test('a first PIN is an Admin\'s or a platform user\'s to set, not the till\'s',async()=>{
   const developer=String((await login('shop@example.test')).body.access_token);
   const engine=new RecordEngine(db,new RbacEngine(db));
   const [fresh,owner]=(await engine.importRecords(tenant,a,'StaffMember',[{Name:'Fresh',User:a,Role:'Cashier',Active:true},{Name:'Owner',User:a,Role:'Admin',Active:true}])).ids as [string,string];
   // The till under the login that may do everything, with nobody at work on it.
   const till=await onApp('a@shop.test');
   for(const id of [fresh,owner]){
    assert.deepEqual([await status(till,id),await status(till,id,'Message'),await status(till,id,'CanSetPin')],['nopin','No PIN yet. Ask your admin to set it',false]);
    refused(await update(till,id,{Pin:'6161'}),'nobody at work');
   }
   refused(await http(till,'POST','/records/StaffMember',{Name:'Me',Active:true,User:a,Role:'Admin',Pin:'6161'}),'nor a new Admin');
   ok(await pin(till,max,'2222'));
   refused(await update(till,fresh,{Pin:'6161'}),'a manager');
   ok(await pin(till,adam,'3333'));
   assert.equal(await status(till,fresh,'CanSetPin'),true);
   ok(await update(till,fresh,{Pin:'6161'}));assert.equal((await pin(till,fresh,'6161')).status,200);
   refused(await update(till,owner,{Pin:'6262'}),'a cashier at work');
   ok(await update(developer,owner,{Pin:'6262'}));assert.equal((await pin(till,owner,'6262')).status,200);
  });

  await t.test('new staff need a PIN by the end of the action',async()=>{
   ok(await pin(onA,adam,'3333'));
   const bare={Name:'Bare',User:a,Role:'Cashier',Active:true};
   const alone=await http(onA,'POST','/records/StaffMember',bare);
   assert.deepEqual([alone.status,/^New staff need a PIN/.test(alone.body.error)],[400,true],JSON.stringify(alone));
   const batch=(values:Any)=>http(onA,'POST','/records-transaction',{writes:[{op:'create',object:'StaffMember',values:bare},{op:'update',object:'StaffMember',id:{$ref:0},values}]});
   assert.equal((await batch({Name:'Bare 2'})).status,400);
   assert.equal(Number((await db.query<Any>("SELECT count(*) AS n FROM md_records r WHERE tenant_id=$1 AND object_api='StaffMember' AND md_record_field($1,r.id,'Name') LIKE 'Bare%'",[tenant])).rows[0]!.n),0,'nothing is kept');
   const made=ok(await batch({Pin:'8181'}));
   assert.equal((await pin(onA,String(made.body.ids[0]),'8181')).status,200);
   ok(await pin(onA,adam,'3333'));
   ok(await http(onA,'POST','/records/StaffMember',{...bare,Active:false}));
  });

  await t.test('a new shop: its Admin makes the first PIN at the till, once',async()=>{
   const other=String(tenants.other.tenant_id),{seedOwnerStaff}=await import('../src/app-seeders/owner-staff.js');
   await db.query("DELETE FROM md_records WHERE tenant_id=$1 AND object_api='StaffMember'",[other]);
   assert.equal(await db.transaction(client=>seedOwnerStaff(client,other,x)),'seeded');
   const owner=(await db.query<{id:string}>("SELECT id FROM md_records WHERE tenant_id=$1 AND object_api='StaffMember'",[other])).rows[0]!.id;
   const second=((await new RecordEngine(db,new RbacEngine(db)).importRecords(other,x,'StaffMember',[{Name:'Two',User:x,Role:'Admin',Active:true},{Name:'Cash',User:x,Role:'Cashier',Active:true}])).ids);
   await user('low@other.test',[['App:shopapp','read'],['StaffMember','*'],['StaffMember.Pin','edit'],['StaffMember.PinSet','edit'],['StaffMember.Name','read']],other);
   const low=await onApp('low@other.test','other'),one=await onApp('x@other.test','other'),two=await onApp('x@other.test','other');
   assert.deepEqual([await status(low,owner,'CanSetPin'),await status(one,second[1]!,'CanSetPin'),await status(one,owner,'CanSetPin')],[false,false,true]);
   refused(await update(low,owner,{Pin:'1212'}),'a login that may not manage users');
   refused(await update(one,second[1]!,{Pin:'1212'}),'a cashier first');
   // Two at once: one is first, the other is told to ask.
   const both=await Promise.all([update(one,owner,{Pin:'1212'}),update(two,second[0]!,{Pin:'3434'})]);
   assert.deepEqual(both.map(item=>item.status<300).sort(),[false,true],JSON.stringify(both));
   assert.equal((await db.query('SELECT 1 FROM md_staff_pins WHERE tenant_id=$1',[other])).rowCount,1);
   assert.deepEqual([await status(one,owner,'CanSetPin'),await status(two,second[0]!,'CanSetPin')],[false,false]);
   const [first,code]=both[0]!.status<300?[owner,'1212']:[second[0]!,'3434'];
   ok(await pin(one,first,code));ok(await update(one,second[1]!,{Pin:'5656'}));
  });

  await t.test('keys and consents are not for a PIN; a two-step user is not opened by one',async()=>{
   ok(await pin(onB,cat,'1414'));
   assert.equal((await http(onB,'POST','/me/access-keys',{label:'x'})).status,403);
   await db.query("INSERT INTO md_tenant_mfa_policies(tenant_id,mode) VALUES($1,'Optional') ON CONFLICT(tenant_id) DO UPDATE SET mode='Optional'",[tenant]);
   const columns=(await db.query<Any>("SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name='md_webauthn_credentials' AND is_nullable='NO' AND column_default IS NULL",[schema])).rows.map(row=>row.column_name as string);
   const value:Any={tenant_id:tenant,user_id:a};
   await db.query(`INSERT INTO md_webauthn_credentials(${columns.join(',')}) VALUES(${columns.map((_,i)=>'$'+(i+1)).join(',')})`,columns.map(name=>value[name]??(name==='public_key'?Buffer.from('x'):'1')));
   const answer=await pin(onB,adam,'3333');
   assert.equal(answer.status,403);assert.match(answer.body.error,/two-step/);
   assert.equal((await pin(onB,cat,'1414')).status,200,'a limited person still works');
   await db.query('DELETE FROM md_webauthn_credentials WHERE tenant_id=$1',[tenant]);
   await db.query("UPDATE md_tenant_mfa_policies SET mode='Off' WHERE tenant_id=$1",[tenant]);
  });

  await t.test('switched off, or their user closed, while working: never full rights',async()=>{
   ok(await pin(onB,adam,'3333'));
   await db.query('UPDATE md_users SET enabled=false WHERE id=$1',[a]);
   assert.deepEqual([(await me(onB)).id,...await can(onB,'Till_Hold','Till_Refund')],[b,false,false]);
   await db.query('UPDATE md_users SET enabled=true WHERE id=$1',[a]);
  });

  await t.test('signing in or out of the platform does not change who works in the app',async()=>{
   const cookie=(answer:{cookies:string[]},name:string)=>answer.cookies.find(item=>item.startsWith(name+'='))!.split(';')[0]!;
   const platformB=await login('b@shop.test');
   const open=(...cookies:string[])=>http('','POST','/auth/app/session',{app:'shopapp'},{cookie:cookies.join('; ')});
   const first=ok(await open(cookie(platformB,'md_refresh')));
   const token=String(first.body.access_token);
   ok(await pin(token,cat,'1414'));
   const platformA=await login('a@shop.test');
   const again=ok(await open(cookie(platformA,'md_refresh'),cookie(first,'md_app_shopapp')));
   assert.equal(again.body.continued,true);
   assert.deepEqual([(await me(String(again.body.access_token))).staffName,(await me(String(again.body.access_token))).id],['Cat',a]);
   assert.equal((await me(String(platformA.body.access_token))).staffName||'','','the platform stays its own');
   ok(await http(String(platformB.body.access_token),'POST','/auth/logout'));
   const refreshed=ok(await http('','POST','/auth/app/refresh',{app:'shopapp'},{cookie:cookie(again,'md_app_shopapp')}));
   assert.equal((await me(String(refreshed.body.access_token))).staffName,'Cat');
  });
 }finally{
  server?.close();await db.close().catch(()=>undefined);
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>undefined);await setup.end();
 }
});
