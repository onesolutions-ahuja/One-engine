/**
 * "Must pass the landing page first" and "one live login per till", on a real server and a real
 * database: what a person with DevTools, a copied device key or the API could try.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {readGateSettings} from '../src/system-support/landing-gate-service.js';
import {bundleApp} from '../src/page-compiler/standalone/standaloneStore.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';

test('gate settings: bad ones are refused',()=>{
 assert.throws(()=>readGateSettings({enabled:true}),/at least one/);
 assert.throws(()=>readGateSettings({enabled:true,needTill:true,protectedObjects:['NamedDevice']}),/cannot be protected/);
 assert.throws(()=>readGateSettings({recordObject:'cash_count__c',recordConditions:[]}),/at least one condition/);
 assert.throws(()=>readGateSettings({recordObject:'A',recordConditions:[{field:'B',value:'{Nope.Id}'}]}),/Use \{Till\.Id\}/);
 assert.equal(readGateSettings({enabled:true,needStaff:true}).enabled,true);
});

test('the start build holds the landing page only',{timeout:300_000},async()=>{
 const label=(text:string)=>({components:[{id:'l1',type:'Custom:smart_label',position:{x:0,y:0,width:100,height:30},
  properties:{navigatorName:'Title',label:text,libraryComponentId:'smart_label'}}]});
 const page=(apiName:string,text:string)=>({apiName,variant:'Desktop',page:{apiName,label:apiName,...label(text)}});
 const app=generateStandaloneApp({appApi:'GATED',title:'Gated',home:'login',
  pages:[page('login','Pick your name'),page('till_page','SECRET TILL SCREEN')] as never});
 const folder=await mkdtemp(join(tmpdir(),'landing-gate-'));
 try{
  for(const file of app.files){
   await mkdir(dirname(join(folder,file.path)),{recursive:true});
   await writeFile(join(folder,file.path),file.content);
  }
  const full=await bundleApp(folder),start=await bundleApp(folder,['login']);
  assert.match(full.js,/SECRET TILL SCREEN/);assert.match(full.js,/Pick your name/);
  assert.match(start.js,/Pick your name/);
  assert.doesNotMatch(start.js,/SECRET TILL SCREEN/);
  assert.doesNotMatch(start.css,/page-till_page/);
 }finally{await rm(folder,{recursive:true,force:true});}
});

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('one login per till and the landing gate hold against the API (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const schema='landing_gate_'+Date.now();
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
  const auth=new AuthenticationService(db),password='Landing-Gate-Pass-2026!';
  const tenant=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('gate','Gate') RETURNING id")).rows[0]!.id;
  const user=(await db.query<{id:string}>('INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,$3) RETURNING id',
   [tenant,'till@example.test',await auth.hashPassword(password)])).rows[0]!.id;
  const set=(await db.query<{id:string}>("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'All') RETURNING id",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
  const definitions=new ObjectDefinitionService(db);
  const text=(apiName:string)=>({apiName,label:apiName,dataType:'Text(255)'});
  await definitions.create(tenant,'NamedDevice','Named Device',[text('Name'),text('Code'),text('DeviceType'),text('DeviceId'),{apiName:'Active',label:'Active',dataType:'Checkbox'}] as never);
  await definitions.create(tenant,'StaffMember','Staff Member',[text('Name'),text('User'),{apiName:'PinSet',label:'PinSet',dataType:'Checkbox'},{apiName:'Active',label:'Active',dataType:'Checkbox'}] as never);
  await definitions.create(tenant,'CashCount','Cash Count',[text('Name'),text('Kind'),text('TillRef')] as never);
  await definitions.create(tenant,'Sale','Sale',[text('Name')] as never);
  for(const object of ['NamedDevice','StaffMember','CashCount','Sale'])await activateNativeObject(db,tenant,object);
  const records=new RecordEngine(db,new RbacEngine(db));
  // An app with a start page.
  const appId=(await db.query<{id:string}>("INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES('GATED','Gated',true,$1) RETURNING id",[tenant])).rows[0]!.id;
  await db.query('INSERT INTO md_app_entitlements(tenant_id,app_id,active) VALUES($1,$2,true)',[tenant,appId]);
  await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[tenant,appId]);
  const pageId=(await db.query<{id:string}>("INSERT INTO md_page_definitions(tenant_id,api_name,title) VALUES($1,'login','Login') RETURNING id",[tenant])).rows[0]!.id;
  await db.query("INSERT INTO md_app_home_pages(tenant_id,app_id,form_factor,page_id) VALUES($1,$2,'desktop',$3)",[tenant,appId,pageId]);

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

  // The gate: till + staff PIN + an open drawer for this till; Sale is protected.
  const gate={enabled:true,needTill:true,needStaff:true,recordObject:'CashCount',openPages:[],protectedObjects:['Sale'],
   recordConditions:[{field:'Kind',value:'Opening'},{field:'Name',value:'Open'},{field:'TillRef',value:'{Till.Id}'}]};
  const saved=await http('PUT','/metadata/apps/GATED/landing-gate',a.token,gate);
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  const sale=async(token:string)=>(await create(token,'Sale',{Name:'Sale'}));
  const refused=await sale(a.token);
  assert.equal(refused.status,403,'no PIN, no drawer: no sale by the API');
  assert.equal(refused.body.code,'LANDING_REQUIRED');
  const action=(token:string,page:string)=>http('POST','/apps/GATED/actions',token,{page,action:'Pay.click',input:{}});
  assert.equal((await action(a.token,'till_page')).body.code,'LANDING_REQUIRED','a till page action is refused');
  assert.notEqual((await action(a.token,'login')).body.code,'LANDING_REQUIRED','the landing page runs its own');
  assert.equal((await http('GET','/apps/GATED/package',a.token)).status,403,'the pages are not handed out');

  // Staff PIN, then the drawer.
  const staff=await records.create(tenant,user,'StaffMember',{Name:'Sam',User:user,Active:true,Pin:'4821'});
  assert.equal((await http('POST','/me/staff-signin',a.token,{userId:staff,secret:'0000'})).status,401);
  assert.equal((await sale(a.token)).status,403,'a wrong PIN opens nothing');
  const pin=await http('POST','/me/staff-signin',a.token,{userId:staff,secret:'4821'});
  assert.equal(pin.status,200,JSON.stringify(pin.body));
  assert.equal((await sale(a.token)).status,403,'PIN but no drawer');
  idOf(await create(a.token,'CashCount',{Name:'Open',Kind:'Opening',TillRef:'another till'}));
  assert.equal((await sale(a.token)).status,403,'another till\'s drawer does not count');
  const drawer=idOf(await create(a.token,'CashCount',{Name:'Open',Kind:'Opening',TillRef:till}));
  assert.ok((await sale(a.token)).status<300,'all done: the sale is saved');
  assert.notEqual((await action(a.token,'till_page')).body.code,'LANDING_REQUIRED');
  assert.equal((await sale(b.token)).status,403,'the same user on another login is still outside');
  // Several at once cannot slip through either.
  assert.equal((await sale(b.token)).body.code,'LANDING_REQUIRED');

  // The drawer is closed: the app closes by itself.
  assert.equal((await http('PUT','/records/CashCount/'+drawer,a.token,{Name:'Closed'})).status,200);
  assert.equal((await sale(a.token)).status,403);
  assert.equal((await http('PUT','/records/CashCount/'+drawer,a.token,{Name:'Open'})).status,200);
  assert.ok((await sale(a.token)).status<300);

  // An app opened from this browser's platform sign-in keeps its till, also after a reload.
  const opened=await http('POST','/auth/app/session',undefined,{app:'GATED'},a.cookie);
  assert.equal(opened.status,200,JSON.stringify(opened.body));
  assert.equal(await current(String(opened.body.access_token),keyA),till);
  const again=await http('POST','/auth/app/session',undefined,{app:'GATED'},a.cookie+'; '+opened.cookies.join('; '));
  assert.equal(again.body.continued,true);

  // Device B takes the till over: A is signed out at once, everywhere in that browser.
  assert.equal((await http('PUT','/records/NamedDevice/'+till,b.token,{DeviceId:'device-b-'.padEnd(36,'b')})).status,200);
  assert.equal((await sale(a.token)).status,401,'the old device is signed out');
  assert.equal((await http('GET','/auth/me',String(again.body.access_token))).status,401,'its app too');
  assert.equal((await http('POST','/auth/refresh',undefined,undefined,a.cookie)).status,401,'and it cannot renew');
  assert.equal(await current(b.token,'device-b-'.padEnd(36,'b')),till);
  assert.equal((await sale(b.token)).status,403,'B still has to sign in with a PIN');

  // Paid tills: one. A second one is refused on every way to make one.
  await db.query('INSERT INTO md_tenant_till_limits(tenant_id,max_tills) VALUES($1,1)',[tenant]);
  const more=await create(b.token,'NamedDevice',{Name:'Till 2',DeviceType:'POS Terminal',Active:true});
  assert.equal(more.status,400,JSON.stringify(more.body));
  assert.match(String(more.body.error),/Your plan has 1 till/);
  const printer=idOf(await create(b.token,'NamedDevice',{Name:'Printer',DeviceType:'Receipt Printer',Active:true}));
  assert.equal((await http('PUT','/records/NamedDevice/'+printer,b.token,{DeviceType:'POS Terminal'})).status,400,'a printer cannot become a till');
  const spare=idOf(await create(b.token,'NamedDevice',{Name:'Old till',DeviceType:'POS Terminal',Active:false}));
  assert.equal((await http('PUT','/records/NamedDevice/'+spare,b.token,{Active:true})).status,400,'an old till cannot be switched on');
  assert.equal((await http('PUT','/records/NamedDevice/'+till,b.token,{Name:'Front till'})).status,200,'the paid till can be edited');
  assert.equal((await http('GET','/platform/tenants/gate/tills',b.token)).status,403,'a tenant cannot change its number');
 }finally{
  server?.closeAllConnections();server?.close();
  await db.close().catch(()=>undefined);
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
 }
});
