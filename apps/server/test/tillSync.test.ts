/**
 * A till's own Go server and Postgres, kept the same as the platform's: it gets everything it needs,
 * sells with no internet, and both ends agree when the internet is back.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway; its user must be a superuser) and Go; skipped without them.
 */
import assert from 'node:assert/strict';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {createServer as createHttp,request as httpRequest} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
const windows=process.platform==='win32',exe=windows?'.exe':'';
const go=(()=>{try{execFileSync('go',['version']);return true;}catch{return false;}})();
type Any=Record<string,any>;
const freePort=async()=>{const s=createServer().listen(0,'127.0.0.1');await once(s,'listening');const {port}=s.address() as {port:number};s.close();await once(s,'close');return port;};
let log='',last='';
const until=async(what:string,check:()=>Promise<unknown>,ms=30_000)=>{
 for(const end=Date.now()+ms;;await new Promise(done=>setTimeout(done,100))){
  const answer=await check();
  if(answer)return answer as Any;
  assert.ok(Date.now()<end,'waited too long: '+what+'\n'+last+'\n'+log.slice(-2500));
 }
};

test('a till works from its own database and syncs with the platform',{skip:!url||!go,timeout:1_200_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const {TillPinService,StaffPinService}=await import('../src/system-support/till-pin-service.js');
 process.env.METADRIVE_CREDENTIAL_ENCRYPTION_KEY??=randomBytes(32).toString('base64');

 const work=mkdtempSync(join(tmpdir(),'till-sync-')),stamp=Date.now(),names=['till_cloud_'+stamp,'till_shop_'+stamp,'till_second_'+stamp,'till_third_'+stamp,'till_fourth_'+stamp,'till_fifth_'+stamp,'till_sixth_'+stamp,'till_seventh_'+stamp,'till_eighth_'+stamp];
 const admin=new Pool({connectionString:url}),processes:ChildProcess[]=[],pools:InstanceType<typeof Pool>[]=[];
 const address=(name:string)=>{const own=new URL(url!);own.pathname='/'+name;return own.toString();};
 for(const name of names)await admin.query('CREATE DATABASE '+name);
 const db=new SqlPersistence(address(names[0]!));
 // The shop's internet: switched off, every call to the platform breaks.
 let online=true,cloudPort=0,lose=false,older=false,whole=false;
 // The main server's part of the platform (/api, not /api/go): the few calls the test needs.
 let mainDb:{query(sql:string,values?:unknown[]):Promise<{rows:Any[]}>}|undefined;
 let mainTenant='';
 const mainCalls:string[]=[],mainOrigins:string[]=[];
 const main=createHttp(async(request,answer)=>{
  mainCalls.push(request.method+' '+request.url);mainOrigins.push(String(request.headers.origin??''));
  const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(chunk as Buffer);
  const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};
  const send=(status:number,value:unknown,headers:Record<string,string>={})=>{answer.writeHead(status,{'content-type':'application/json',...headers});answer.end(JSON.stringify(value));};
  if(request.url==='/api/apps/quidtill/runtime-metadata')return send(200,{app:'quidtill',settings:{theme:'dark'}});
  // The main server knows a sign-in only when it is in the platform's own database.
  if((request.url==='/api/auth/me'||request.url==='/api/auth/logout')&&mainDb){
   const found=(await mainDb.query(`SELECT s.user_id,s.family_id,w.staff_name FROM md_sessions s LEFT JOIN md_session_staff w ON w.tenant_id=s.tenant_id AND w.family_id=s.family_id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()`,[createHash('sha256').update(String(request.headers.authorization).slice(7)).digest('hex')])).rows[0];
   if(!found)return send(401,{error:'Invalid session'});
   if(request.url==='/api/auth/me')return send(200,{user:{id:found.user_id,staffName:found.staff_name??'',...(whole?{tenantId:mainTenant,staffId:'',
    permissions:['flows:run','security:manage'],fieldAccess:{'Product.Name':{read:true,edit:true},'Product.Price':{read:true,edit:true}},recordTypeAccess:{},
    customPermissions:['Till_Refund','Till_Void','Product.Create','Product.Read'],offlineBlocked:{}}:{})}});
   await mainDb.query('UPDATE md_sessions SET revoked_at=now() WHERE family_id=$1',[found.family_id]);
   answer.writeHead(204);answer.end();return;
  }
  if(request.url?.startsWith('/api/auth/refresh')&&mainDb){
   const token=/md_refresh=([^;]+)/.exec(String(request.headers.cookie))?.[1]??'',hash=(text:string)=>createHash('sha256').update(text).digest('hex');
   const found=(await mainDb.query('UPDATE md_refresh_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING tenant_id,user_id,family_id',[hash(token)])).rows[0];
   if(!found)return send(401,{error:'Invalid refresh session'});
   const access=randomBytes(32).toString('base64url'),next=randomBytes(32).toString('base64url');
   await mainDb.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '15 minutes',false,$4)",[found.tenant_id,found.user_id,hash(access),found.family_id]);
   await mainDb.query("INSERT INTO md_refresh_sessions(tenant_id,user_id,token_hash,expires_at,absolute_expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '7 days',now()+interval '7 days',false,$4)",[found.tenant_id,found.user_id,hash(next),found.family_id]);
   return send(200,{access_token:access,expires_in:900,userId:found.user_id,appRuntime:{app:'quidtill',kept:true}},{'set-cookie':'md_refresh='+next+'; HttpOnly; Path=/api/auth; Secure; SameSite=Lax'});
  }
  if(request.url==='/smart-icons/lock.svg'){answer.writeHead(200,{'content-type':'image/svg+xml'});answer.end('<svg id="lock"/>');return;}
  if(request.url==='/api/auth/app/refresh'&&mainDb){
   const found=(await mainDb.query("SELECT tenant_id,user_id,family_id FROM md_refresh_sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()",
    [createHash('sha256').update(String(body.refresh_token)).digest('hex')])).rows[0];
   if(!found)return send(401,{error:'Session expired'});
   const access=randomBytes(32).toString('base64url');
   await mainDb.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id,app_api) VALUES($1,$2,$3,now()+interval '15 minutes',true,$4,'quidtill')",
    [found.tenant_id,found.user_id,createHash('sha256').update(access).digest('hex'),found.family_id]);
   return send(200,{access_token:access,refresh_token:body.refresh_token,token_type:'Bearer',expires_in:900,app:'quidtill',expires_after:'1w'},
    {'set-cookie':'md_app_quidtill='+body.refresh_token+'; HttpOnly; Path=/api/auth/app; Secure; SameSite=Lax'});
  }
  const decided=/^\/api\/approvals\/([^/]+)\/decision$/.exec(request.url??'')?.[1];
  if(decided&&mainDb){await mainDb.query('UPDATE md_approval_requests SET status=$2 WHERE id=$1',[decided,body.decision]);return send(200,{request:{id:decided,status:body.decision}});}
  send(404,{error:'Not found'});
 }).listen(0,'127.0.0.1');
 await once(main,'listening');
 const line=createHttp((request,answer)=>{
  if(!online){request.socket.destroy();return;}
  // A platform from before this till file: it does not know these.
  if(older&&/\/till-sync\/(?:tell|do)$/.test(request.url!)){request.resume();answer.writeHead(404);answer.end();return;}
  const port=request.url!.startsWith('/api/go/')?cloudPort:(main.address() as {port:number}).port;
  const forward=httpRequest({host:'127.0.0.1',port,path:request.url,method:request.method,headers:request.headers},reply=>{
   // The platform did it, but its answer never arrives.
   if(lose&&request.url!.endsWith('/push')){lose=false;reply.resume();request.socket.destroy();return;}
   answer.writeHead(reply.statusCode!,reply.headers);reply.pipe(answer);
  });
  forward.on('error',()=>request.socket.destroy());
  request.pipe(forward);
 }).listen(0,'127.0.0.1');
 await once(line,'listening');
 try{
  await db.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await db.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const one=async(sql:string,values:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',values)).rows[0]!.id;
  const auth=new AuthenticationService(db);
  const tenant=await one("INSERT INTO md_tenants(slug,name,status) VALUES('shop','Shop','ACTIVE')",[]),other=await one("INSERT INTO md_tenants(slug,name,status) VALUES('other','Other','ACTIVE')",[]);
  const person=async(email:string,rules:Array<[string,string]>,company=tenant)=>{
   const id=await one('INSERT INTO md_users(tenant_id,email,password_hash,display_name) VALUES($1,$2,$3,$2)',[company,email,await auth.hashPassword('Till-Sync-E2E-1!')]);
   const set=await one('INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,$2)',[company,email.split('@')[0]]);
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[company,id,set]);
   for(const [resource,action] of rules)await db.query("INSERT INTO md_permission_rules VALUES($1,$2,$3,$4,'allow')",[company,set,resource,action]);
   return {id,set};
  };
  const owner=await person('owner@example.test',[['*','*']]);
  const cashier=await person('cashier@example.test',[['Product','read'],['Product.Name','read'],['Sale','read'],['Sale','create'],['Sale.Name','read'],['Sale.Name','edit'],['Sale.Name','create']]);
  await person('stranger@example.test',[['*','*']],other);
  const rbac=new RbacEngine(db),records=new RecordEngine(db,rbac),definitions=new ObjectDefinitionService(db);
  const field=(apiName:string,dataType:string,more:Any={})=>({apiName,label:apiName,dataType,...more});
  const objects:Record<string,Any[]>={
   Product:[field('Name','Text(80)'),field('Price','Currency(12,2)'),field('Stock','Number(8,0)'),field('Tags','Multi-Select Picklist',{picklistValues:['x','y','z']}),field('Made','Date')],
   Sale:[field('Name','Text(80)'),field('Total','Currency(12,2)'),field('At','Date/Time'),field('Code','Text(20)',{unique:true})],
   SaleLine:[field('Sale','Lookup(Sale)',{relatedObject:'Sale'}),field('Product','Lookup(Product)',{relatedObject:'Product'}),field('Qty','Number(8,0)')],
   NamedDevice:[field('Name','Text(80)'),field('DeviceType','Text(40)'),field('Active','Checkbox'),field('DeviceId','Text(128)'),field('Address','Text(80)')],
   StaffMember:[field('Pin','Text(8)'),field('PinSet','Checkbox'),field('Name','Text(80)'),field('User','Text(80)'),field('Role','Text(40)'),field('Active','Checkbox'),field('PermissionSet','Text(80)')]};
  for(const [name,fields] of Object.entries(objects)){await definitions.create(tenant,name,name,fields as never);await activateNativeObject(db,tenant,name);}
  await definitions.create(other,'Product','Product',objects.Product as never);await activateNativeObject(db,other,'Product');
  const make=(object:string,values:Any)=>records.create(tenant,owner.id,object,values as never);
  const tea=await make('Product',{Name:'Tea',Price:2.5,Stock:10,Tags:'x;z',Made:'2026-12-01'}),cake=await make('Product',{Name:'Cake',Price:4,Stock:5});
  const till=await make('NamedDevice',{Name:'Till 1',DeviceType:'POS Terminal',Active:true}),till2=await make('NamedDevice',{Name:'Till 2',DeviceType:'POS Terminal',Active:true});
  await new TillPinService(db).set(tenant,owner.id,'4821');
  await db.query("INSERT INTO md_named_credentials(tenant_id,name,label,protocol,base_url,auth_type,secret_ciphertext) VALUES($1,'Pay','Pay','HTTPS','https://pay.example/','Bearer','\\x01')",[tenant]);

  const runtimeDir=fileURLToPath(new URL('../../go-runtime/',import.meta.url)),program=join(work,'go-runtime'+exe);
  // The helper's key pair, as ssh-keygen makes it.
  execFileSync('ssh-keygen',['-q','-t','ed25519','-N','','-C','helper','-f',join(work,'helper')]);
  const helperKey=readFileSync(join(work,'helper.pub'),'utf8').trim();
  // The platform's program, and one a till has from before it.
  const older1=join(work,'go-runtime-older'+exe);
  for(const [target,built] of [[program,200],[older1,100]] as const)execFileSync('go',['build',...(process.env.GO_TEST_MODFILE?['-modfile='+process.env.GO_TEST_MODFILE]:[]),'-ldflags',"-X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.builtAt="+built+" -X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.testCallouts=on -X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.testClock=quick -X 'github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline.testKeys="+helperKey+"'",'-o',target,'./cmd/go-runtime'],{cwd:runtimeDir,stdio:'pipe'});
  for(const name of ['till-line','tillhelp'])execFileSync('go',['build',...(process.env.GO_TEST_MODFILE?['-modfile='+process.env.GO_TEST_MODFILE]:[]),'-o',join(work,name+exe),'./cmd/'+name],{cwd:runtimeDir,stdio:'pipe'});
  const start=async(database:string,env:Any={},file=program)=>{
   const port=await freePort(),run=spawn(file,[],{env:{...process.env,GO_PUBLISH_ROOT:work,DATABASE_URL:address(database),PORT:String(port),...env},stdio:['ignore','pipe','pipe']});
   processes.push(run);
   for(const stream of [run.stdout!,run.stderr!])stream.on('data',chunk=>{log+=database.slice(5,10)+' '+chunk;});
   const base='http://127.0.0.1:'+port;
   await until('the server starts',()=>fetch(base+'/healthz').then(answer=>answer.ok,()=>false));
   return {base,port,run};
  };
  // A sign-in made by hand: signing in on the till itself is its own part.
  const signIn=async(where:{query(sql:string,values?:unknown[]):Promise<unknown>},user:string,company=tenant)=>{
   const token=randomBytes(32).toString('base64url');
   await where.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '1 hour',true,gen_random_uuid())",
    [company,user,createHash('sha256').update(token).digest('hex')]);
   return token;
  };
  const ask=async(base:string,token:string,method:string,path:string,body?:unknown)=>{
   const answer=await fetch(base+path,{method,headers:{authorization:token.includes(' ')?token:'Bearer '+token,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:answer.status,body:await answer.json().catch(()=>null) as Any};
  };
  const cloud=await start(names[0]!);cloudPort=cloud.port;
  const boss=await signIn(db,owner.id),worker=await signIn(db,cashier.id);

  await t.test('only someone who manages security can let a till in',async()=>{
   assert.equal((await ask(cloud.base,worker,'POST','/api/go/till-sync/enroll',{tillId:till})).status,403);
   assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/enroll',{tillId:tea})).status,404);
   assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/records',{})).status,401);
   assert.equal((await ask(cloud.base,'Till '+'0'.repeat(64),'POST','/api/go/till-sync/records',{})).status,401);
  });
  const enroll=async(id:string)=>String((await ask(cloud.base,boss,'POST','/api/go/till-sync/enroll',{tillId:id})).body.token);
  const key=await enroll(till);
  const platform='http://127.0.0.1:'+(line.address() as {port:number}).port;
  const open=async(database:string,token:string,env:Any={})=>{
   const own=await start(database,{TILL_PLATFORM:platform,TILL_TOKEN:token,...env}),pool=new Pool({connectionString:address(database)});
   pools.push(pool);
   const status=async()=>(await fetch(own.base+'/api/go/till-sync/status')).json() as Promise<Any>;
   // A quiet till waits up to 25 s on the line: it is woken, as a save on it would.
   const synced=async(what:string)=>{const from=Date.now();await new Promise(done=>setTimeout(done,60));await pool.query("SELECT pg_notify('md_live_changes','{}')");return until(what,async()=>{const now=await status();last=JSON.stringify(now);return now.online&&now.waiting===0&&Date.parse(now.lastSync)>from+50&&now;});};
   await synced('the first copy');
   const token2=await signIn(pool,owner.id);
   return {...own,pool,status,synced,token:token2,call:(method:string,path:string,body?:unknown,as=token2)=>ask(own.base,as,method,'/api/go/ui'+path,body)};
  };
  const shop=await open(names[1]!,key);
  const values=async(pool:{query(sql:string,values?:unknown[]):Promise<{rows:Any[]}>},object:string,id:string)=>{
   const table=(await db.query<{table_name:string}>('SELECT table_name FROM md_native_objects WHERE tenant_id=$1 AND object_api=$2',[tenant,object])).rows[0]!.table_name;
   const columns=(await db.query<{field_api:string;column_name:string|null}>('SELECT field_api,column_name FROM md_native_fields WHERE tenant_id=$1 AND object_api=$2',[tenant,object])).rows;
   const row=(await pool.query('SELECT to_jsonb(t) AS row FROM '+table+' t WHERE id=$1',[id])).rows[0]?.row as Any|undefined;
   return row&&{...Object.fromEntries(columns.map(c=>[c.field_api,(c.column_name?row[c.column_name]:row.extras[c.field_api])??null])),deleted:row.is_deleted};
  };

  await t.test('the till has the shop, and nothing it must not have',async()=>{
   const list=async(call:typeof shop.call)=>(await call('GET','/records/Product?limit=100')).body;
   const here=await list(shop.call),there=(await ask(cloud.base,boss,'GET','/api/go/ui/records/Product?limit=100')).body;
   assert.equal(here.total,2);assert.deepEqual(here.records,there.records);
   const count=async(sql:string)=>Number((await shop.pool.query(sql)).rows[0].n);
   assert.equal(await count("SELECT count(*) AS n FROM md_users WHERE password_hash<>''"),0);
   assert.equal(await count('SELECT count(*) AS n FROM md_users WHERE till_pin_hash IS NOT NULL'),1);
   assert.equal(await count('SELECT count(*) AS n FROM md_named_credentials WHERE length(secret_ciphertext)>0 OR configuration_ciphertext IS NOT NULL'),0);
   // Only that there is a key (CONNECTED() in a formula), never the key.
   assert.equal(await count("SELECT count(*) AS n FROM md_named_credentials WHERE secret_ciphertext='\\x'"),1);
   assert.equal(await count('SELECT count(*) AS n FROM md_named_credentials'),1);
   assert.equal(await count('SELECT count(*) AS n FROM md_refresh_sessions'),0);
   assert.equal(await count('SELECT count(*) AS n FROM md_tenants'),1);
   assert.equal(await count("SELECT count(*) AS n FROM md_users WHERE email='stranger@example.test'"),0);
   assert.equal(await count('SELECT count(*) AS n FROM till_outbox'),0);
  });

  let sale='',line1='';
  await t.test('the platform pushes a change to the till at once, and the till sends a sale at once',async()=>{
   await shop.synced('quiet first');
   await new Promise(done=>setTimeout(done,1500)); // the till is now waiting on the line
   let from=Date.now();
   await records.update(tenant,owner.id,'Product',cake,{Price:4.5} as never);
   await until('pushed',async()=>(await values(shop.pool,'Product',cake))?.Price==4.5,10_000);
   const there=Date.now()-from;
   await new Promise(done=>setTimeout(done,1500));
   from=Date.now();
   const made=await shop.call('POST','/records/Sale',{Name:'Quick'}),id=String(made.body.record?.Id??made.body.id);
   await until('sent',async()=>(await values(db.pool as never,'Sale',id))?.Name==='Quick',10_000);
   const back=Date.now()-from;
   // Asking every minute would take up to 60 s; told, it takes about one.
   assert.ok(there<2500&&back<2500,'pushed in '+there+' ms, sent in '+back+' ms');
   // A right taken away reaches the till the same way.
   const as=await signIn(shop.pool,cashier.id);
   await db.query("INSERT INTO md_permission_rules VALUES($1,$2,'Product.Price','read','allow')",[tenant,cashier.set]);
   from=Date.now();
   await until('right pushed',async()=>Number((await shop.pool.query("SELECT count(*) AS n FROM md_permission_rules WHERE resource='Product.Price' AND permission_set_id=$1",[cashier.set])).rows[0].n)===1,10_000);
   assert.ok(Date.now()-from<2500,'right pushed in '+(Date.now()-from)+' ms');
   void as;
  });
  await t.test('App Studio\'s sign-in time of the app reaches the till, which locks by it',async()=>{
   const locks=async()=>(await (await fetch(shop.base+'/api/go/till-sync/status')).json() as Any).lockAfterSeconds;
   for(const [choice,seconds] of [['5m',300],['never',0],['1w',604800]] as const){
    await db.query("INSERT INTO md_app_sign_in_settings(tenant_id,app_api,expires_after) VALUES($1,'quidtill',$2) ON CONFLICT(tenant_id,app_api) DO UPDATE SET expires_after=EXCLUDED.expires_after",[tenant,choice]);
    await until('the till locks after '+choice,async()=>await locks()===seconds,90_000);
   }
  });
  await t.test('with no internet the till reads, sells and refuses as before',async()=>{
   online=false;
   await until('the till knows it is offline',async()=>!(await shop.status()).online);
   const made=await shop.call('POST','/records/Sale',{Name:'Offline sale',Total:7.5,Code:'A1'});
   assert.equal(made.status<300,true,JSON.stringify(made));
   sale=String(made.body.record?.Id??made.body.id);
   const row=await shop.call('POST','/records/SaleLine',{Sale:sale,Product:tea,Qty:3});
   assert.equal(row.status<300,true,JSON.stringify(row));line1=String(row.body.record?.Id??row.body.id);
   assert.equal((await shop.call('PATCH','/records/Product/'+tea,{Stock:7,Tags:'y'})).status<300,true);
   assert.equal((await shop.call('PATCH','/records/Sale/'+sale,{Total:8})).status<300,true);
   assert.ok((await shop.call('GET','/records/Sale?limit=10')).body.records.some((row:Any)=>row.Id===sale));
   // The cashier's own rights, from the till's copy.
   const as=await signIn(shop.pool,cashier.id);
   assert.equal((await shop.call('PATCH','/records/Product/'+tea,{Price:1},as)).status,403);
   assert.equal((await values(db.pool as never,'Sale',sale)),undefined);
   await until('it counts what waits',async()=>(await shop.status()).waiting>=3);
  });
  await t.test('meanwhile the platform changed too: both changes stay',async()=>{
   await records.update(tenant,owner.id,'Product',tea,{Stock:8,Price:3} as never);   // sold 2 elsewhere, dearer now
   await records.update(tenant,owner.id,'Product',cake,{Name:'Big cake'} as never);
   lose=true;online=true; // and the answer to the first send is lost
   await shop.synced('back online');
   await shop.synced('and once more');
   assert.deepEqual(await values(db.pool as never,'Sale',sale),await values(shop.pool,'Sale',sale));
   assert.equal((await values(db.pool as never,'Sale',sale))!.Total,8);
   assert.equal((await values(db.pool as never,'SaleLine',line1))!.Sale,sale);
   for(const [where,pool] of [['platform',db.pool],['till',shop.pool]] as const){
    const product=(await values(pool as never,'Product',tea))!;
    assert.deepEqual([product.Stock,product.Price,product.Tags],[5,3,'y'],where); // 10 - 2 there - 3 here, once
    assert.equal((await values(pool as never,'Product',cake))!.Name,'Big cake',where);
    assert.deepEqual((await pool.query('SELECT value FROM md_record_multi_values WHERE record_id=$1',[tea])).rows,[{value:'y'}],where);
   }
   assert.equal(Number((await db.query('SELECT count(*) AS n FROM md_records WHERE id=$1',[sale])).rows[0]!.n),1);
  });
  await t.test('a second till: both sell the same tea offline, and both sales count',async()=>{
   const second=await open(names[2]!,await enroll(till2));
   assert.equal((await values(second.pool,'Sale',sale))!.Total,8);
   online=false;
   await until('offline',async()=>!(await second.status()).online&&!(await shop.status()).online);
   await shop.call('PATCH','/records/Product/'+tea,{Stock:4});await second.call('PATCH','/records/Product/'+tea,{Stock:3});
   // The same number twice: one of them needs a person.
   await shop.call('POST','/records/Sale',{Name:'First',Code:'SAME'});await second.call('POST','/records/Sale',{Name:'Second',Code:'SAME'});
   online=true;
   await Promise.all([shop.synced('first'),second.synced('second')]);await Promise.all([shop.synced('first'),second.synced('second')]);
   for(const pool of [db.pool,shop.pool,second.pool])assert.equal((await values(pool as never,'Product',tea))!.Stock,2);
   const states=[await shop.status(),await second.status()];
   assert.equal(states[0]!.attention+states[1]!.attention,1);
   assert.equal(Number((await db.query("SELECT sum(attention)::int AS n FROM go_till_links")).rows[0]!.n)<=1,true);
   // The refused one is still on its till, with the reason.
   const kept=(await Promise.all([shop,second].map(item=>item.pool.query('SELECT error FROM till_push')))).flatMap(item=>item.rows);
   // It holds nothing else up, and the same number again is refused at the till itself.
   const later=await second.call('POST','/records/Sale',{Name:'Later'});
   await until('the next sale goes',async()=>(await values(db.pool as never,'Sale',String(later.body.record?.Id??later.body.id)))?.Name==='Later');
   assert.equal((await second.call('POST','/records/Sale',{Name:'Third',Code:'same'})).status>=400,true);
   assert.equal(kept.length,1);assert.match(kept[0].error,/duplicate|unique|already/i);
  });
  await t.test('rights, fields and deletes reach the till',async()=>{
   const as=await signIn(shop.pool,cashier.id);
   assert.equal((await shop.call('GET','/records/Product?limit=5',undefined,as)).status,200);
   await db.query("DELETE FROM md_permission_rules WHERE permission_set_id=$1 AND resource='Product'",[cashier.set]);
   await until('the right is gone',async()=>(await shop.call('GET','/records/Product?limit=5',undefined,as)).status===403);
   await definitions.addField(tenant,'Product','Shelf','Text(20)');
   await records.update(tenant,owner.id,'Product',cake,{Shelf:'B4'} as never);
   await until('the new field',async()=>(await values(shop.pool,'Product',cake))?.Shelf==='B4');
   await records.remove(tenant,owner.id,'Product',cake);
   await until('the delete',async()=>(await values(shop.pool,'Product',cake))?.deleted);
   assert.equal((await shop.call('DELETE','/records/SaleLine/'+line1)).status<300,true);
   await until('and the other way',async()=>(await values(db.pool as never,'SaleLine',line1))?.deleted);
  });
  await t.test('sales made while it syncs are never lost or counted twice',async()=>{
   const before=(await values(db.pool as never,'Product',tea))!.Stock as number;
   let made=0;const refused:string[]=[];
   for(let round=0;round<12;round++){
    await Promise.all(Array.from({length:4},async(_,n)=>{
     const answer=await shop.call('POST','/records/Sale',{Name:'Rush '+round+'/'+n,Total:n});
     if(answer.status<300)made++;else refused.push(round+'/'+n+' '+answer.status+' '+JSON.stringify(answer.body));
    }));
    if(round%3===0)online=!online;
   }
   // The platform's tables change meanwhile (an update there): the till changes its own, and the sales go first.
   online=true;
   for(const name of ['more_a','more_b']){
    await db.query('ALTER TABLE md_tenants ADD COLUMN '+name+' text');
    await db.query('UPDATE md_tenants SET '+name+"='x'"); // the till needs the new column for it at once
    const there=async()=>(await shop.pool.query("SELECT 1 FROM pg_attribute WHERE attrelid='md_tenants'::regclass AND attname=$1",[name])).rows.length>0;
    for(const began=Date.now(),end=began+(windows?60_000:20_000);;){ // GitHub's Windows is slow: four sales at once leave the till little room
     await Promise.all(Array.from({length:4},async()=>{
      const answer=await shop.call('POST','/records/Sale',{Name:'Rush '+name});
      if(answer.status>=300)refused.push(name+' '+answer.status+' '+JSON.stringify(answer.body));
     }));
     if(await there())break;
     // A till that sells without a pause waits; it catches its breath like a shop does.
     if(Date.now()>began+3_000)await new Promise(done=>setTimeout(done,200));
     assert.ok(Date.now()<end,'the till never took '+name);
    }
   }
   assert.deepEqual(refused,[]);
   // Only the table that changed is waited for: a sale that is not finished yet, in any other table, holds nothing up.
   const saleTable=(await shop.pool.query("SELECT table_name FROM md_native_objects WHERE object_api='Sale'")).rows[0].table_name as string,slow=await shop.pool.connect();
   const column=async(table:string,name:string)=>(await shop.pool.query('SELECT 1 FROM pg_attribute WHERE attrelid=$1::regclass AND attname=$2',[table,name])).rows.length>0;
   try{
    await slow.query('BEGIN');await slow.query('LOCK TABLE '+saleTable+',md_records,md_field_exact_index_entries IN ROW EXCLUSIVE MODE');
    await db.query('ALTER TABLE md_tenants ADD COLUMN more_d text');await db.query("UPDATE md_tenants SET more_d='x'");
    await until('the till changes its table beside an open sale',()=>column('md_tenants','more_d'));
    await slow.query('COMMIT');
   }catch(error){slow.release(true);throw error;}
   // The worst moment, made by hand: the till waits for a table a sale is in, and the sale then needs one the till holds.
   try{
    await slow.query('BEGIN');await slow.query('LOCK TABLE md_tenants IN ROW EXCLUSIVE MODE');
    await db.query('ALTER TABLE md_field_exact_index_entries ADD COLUMN more_c text');await db.query('ALTER TABLE md_tenants ADD COLUMN more_c text');await db.query("UPDATE md_tenants SET more_c='x'");
    await until('the till waits for the sale',async()=>(await shop.pool.query('SELECT 1 FROM pg_locks WHERE NOT granted AND relation=$1::regclass',['md_tenants'])).rows.length>0);
    await new Promise(done=>setTimeout(done,1200));
    await slow.query('LOCK TABLE md_field_exact_index_entries IN ROW EXCLUSIVE MODE');
    await slow.query('COMMIT');
   }finally{slow.release();}
   await until('then the till has its tables',()=>column('md_tenants','more_c'));
   await shop.synced('after the change');
   online=true;
   await shop.synced('rush');await shop.synced('rush');
   assert.equal(made,48,refused.join('\n')+'\n'+log.slice(-3000));
   const count=async(pool:{query(sql:string,v?:unknown[]):Promise<{rows:Any[]}>})=>Number((await pool.query("SELECT count(*) AS n FROM md_records WHERE tenant_id=$1 AND object_api='Sale'",[tenant])).rows[0]!.n);
   assert.equal(await count(db.pool as never)>=48,true);
   assert.equal((await values(db.pool as never,'Product',tea))!.Stock,before);
  });
  await t.test('blocked: nothing goes either way, and it goes on when unblocked',async()=>{
   assert.equal((await ask(cloud.base,worker,'POST','/api/go/till-sync/block',{tillId:till,blocked:true})).status,403);
   const listed=(await ask(cloud.base,boss,'GET','/api/go/till-sync/tills')).body.tills as Any[];
   assert.deepEqual(listed.map(item=>item.tillId).sort(),[till,till2].sort());
   assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/block',{tillId:till,blocked:true})).status,200);
   assert.equal(((await ask(cloud.base,boss,'GET','/api/go/till-sync/tills')).body.tills as Any[]).find(item=>item.tillId===till).blocked,true);
   await until('it is told',async()=>(await shop.status()).blocked);
   const made=await shop.call('POST','/records/Sale',{Name:'While blocked'}),id=String(made.body.record?.Id??made.body.id);
   assert.equal(made.status<300,true);
   await new Promise(done=>setTimeout(done,3500));
   assert.equal(await values(db.pool as never,'Sale',id),undefined);
   assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/block',{tillId:till,blocked:false})).status,200);
   await until('it is sent',async()=>(await values(db.pool as never,'Sale',id))?.Name==='While blocked',90_000);
  });
  await t.test('a newly published version reaches the till, and is used at the update time (or kept off)',async()=>{
   const appId='a1a1a1a1-0000-4000-8000-000000000001',sample=fileURLToPath(new URL('../../go-runtime/engine/testdata/sample/',import.meta.url));
   const publish=(root:string,version:number)=>{
    const dir=join(root,'tenants',tenant,'apps',appId,'versions',String(version));mkdirSync(join(dir,'web'),{recursive:true});
    for(const name of ['ui.json','functions.json','data.json','permissions.json'])
     writeFileSync(join(dir,name),JSON.stringify({...JSON.parse(readFileSync(join(sample,name),'utf8')),tenantId:tenant,appId,version}));
    // The app's customer display (PAIRDISPLAY): the till pairs its own second screen with it.
    const functions=JSON.parse(readFileSync(join(dir,'functions.json'),'utf8'));
    writeFileSync(join(dir,'functions.json'),JSON.stringify({...functions,note:'$.ui("PAIRDISPLAY", "home")'}));
    writeFileSync(join(dir,'web','index.html'),'<p>same in every version</p>');
    const manifest=JSON.parse(readFileSync(join(sample,'manifest.json'),'utf8'));
    writeFileSync(join(dir,'manifest.json'),JSON.stringify({...manifest,tenantId:tenant,appId,appApiName:'TILL',version}));
    writeFileSync(join(root,'tenants',tenant,'apps',appId,'current.json'),JSON.stringify({version}));
   };
   const setting=async(autoUpdate:boolean,at:string)=>db.query(`INSERT INTO md_app_update_settings(tenant_id,app_api,auto_update,update_at) VALUES($1,'TILL',$2,$3)
    ON CONFLICT(tenant_id,app_api) DO UPDATE SET auto_update=$2,update_at=$3`,[tenant,autoUpdate,at]);
   const clock=(minutes:number)=>{const at=new Date(Date.now()+minutes*60_000);return String(at.getHours()).padStart(2,'0')+':'+String(at.getMinutes()).padStart(2,'0');};
   await setting(false,'03:00');
   publish(work,1);
   const third=await make('NamedDevice',{Name:'Till 3',DeviceType:'POS Terminal',Active:true}),key3=await enroll(third);
   await until('the platform has version 1',async()=>(await ask(cloud.base,'Till '+key3,'POST','/api/go/till-sync/apps',{})).body?.apps?.find((app:Any)=>app.appId===appId)?.version===1);
   assert.equal((await ask(cloud.base,'Till '+key3,'POST','/api/go/till-sync/file',{appId,version:1,path:'../manifest.json'})).status,404);
   const ownRoot=mkdtempSync(join(tmpdir(),'till-own-')),pointer=join(ownRoot,'tenants',tenant,'apps',appId,'current.json');
   const shop3=await open(names[3]!,key3,{GO_PUBLISH_ROOT:ownRoot});
   const using=()=>existsSync(pointer)?JSON.parse(readFileSync(pointer,'utf8')).version:0;
   // The first version goes in at once, even with updates off.
   await until('the first version is in',async()=>using()===1,60_000);
   assert.equal(readFileSync(join(ownRoot,'tenants',tenant,'apps',appId,'versions','1','web','index.html'),'utf8'),'<p>same in every version</p>');
   publish(work,2);
   await until('version 2 is downloaded and waits',async()=>(await shop3.status()).newVersions===1,400_000);
   assert.equal(using(),1);
   await setting(true,clock(1));
   await until('version 2 is used at the update time',async()=>using()===2,200_000);
   // Version 1 is put back on the platform: the till goes back too, and again at the update time, not at once.
   await setting(true,clock(-1));
   const restore=(version:number)=>writeFileSync(join(work,'tenants',tenant,'apps',appId,'current.json'),JSON.stringify({version}));
   restore(1);
   await until('the earlier version waits',async()=>(await shop3.status()).newVersions===1,400_000);
   assert.equal(using(),2);
   await setting(true,clock(1));
   await until('the earlier version is used at the update time',async()=>using()===1,200_000);
   restore(2);

   // A new program and a new app: the program first, and the app's version from its first moment.
   await setting(false,'03:00');
   const root8=mkdtempSync(join(tmpdir(),'till-own-')),pointer8=join(root8,'tenants',tenant,'apps',appId,'current.json'),file8=join(root8,'go-runtime'+exe);
   copyFileSync(older1,file8);
   const eighth=await make('NamedDevice',{Name:'Till 8',DeviceType:'POS Terminal',Active:true}),env8={GO_PUBLISH_ROOT:root8,INVOCATION_ID:'1',TILL_PLATFORM:platform,TILL_TOKEN:await enroll(eighth)};
   const using8=()=>existsSync(pointer8)?JSON.parse(readFileSync(pointer8,'utf8')).version:0;
   const old8=await start(names[7]!,env8,file8);
   await until('the till has version 2',async()=>using8()===2,60_000);
   publish(work,3);
   await until('version 3 waits',async()=>((await (await fetch(old8.base+'/api/go/till-sync/status')).json()) as Any).newVersions===1,120_000);
   const gone8=once(old8.run,'exit');
   assert.equal((await fetch(old8.base+'/till-local/update',{method:'POST',headers:{'x-till':'1'}})).status,200);
   await gone8;
   assert.equal(using8(),2,'the old program never runs the new app');
   assert.deepEqual(readFileSync(file8),readFileSync(program),'the new program is in its place');
   online=false;
   try{await start(names[7]!,env8,file8);assert.equal(using8(),3,'the new program runs the new app, also with no internet');}finally{online=true;}
  });
  await t.test('Named Devices makes a one-time link that sets a till up',async()=>{
   const third=(await db.query("SELECT r.id FROM md_records r WHERE r.tenant_id=$1 AND r.object_api='NamedDevice' ORDER BY r.created_at DESC LIMIT 1",[tenant])).rows[0].id as string;
   assert.equal((await ask(cloud.base,worker,'POST','/api/go/till-sync/install-link',{tillId:third,app:'TILL'})).status,403);
   assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/install-link',{tillId:third,app:'Nope'})).status,400);
   const made=await ask(cloud.base,boss,'POST','/api/go/till-sync/install-link',{tillId:third,app:'TILL'});
   assert.equal(made.status,200);
   assert.match(made.body.command,/^curl -fsSL http:\/\/127\.0\.0\.1:\d+\/api\/go\/till\/[a-z2-9]{10} \| sudo bash$/);
   const link=String(made.body.link).replace(/^http:\/\/[^/]+/,cloud.base);
   const script=await (await fetch(link)).text();
   assert.match(script,/^#!\/usr\/bin\/env bash/);
   const token=/TOKEN='([0-9a-f]{64})'/.exec(script)?.[1];
   assert.ok(token,'the till key is in the file');
   assert.equal((await ask(cloud.base,'Till '+token,'POST','/api/go/till-sync/apps',{})).status,200);
   const checked=join(work,'installer.sh');writeFileSync(checked,script);execFileSync('bash',['-n',checked]);
   const again=await fetch(link);
   assert.equal(again.status,404);
   assert.match(await again.text(),/used already/);
  });
  await t.test('a sign-in made on the platform works on the till, and goes on with no internet',async()=>{
   mainDb=db as never;
   const access=randomBytes(32).toString('base64url'),refresh=randomBytes(32).toString('base64url'),family=randomUUID();
   const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
   await db.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id,app_api) VALUES($1,$2,$3,now()+interval '15 minutes',true,$4,'quidtill')",[tenant,owner.id,hash(access),family]);
   await db.query("INSERT INTO md_refresh_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '7 days',true,$4)",[tenant,owner.id,hash(refresh),family]);
   // The till never saw this sign-in: it is copied the first time it is used.
   const products=await shop.call('GET','/records/Product?limit=5',undefined,access);
   assert.equal(products.status,200);
   const settings=await ask(shop.base,access,'GET','/api/apps/quidtill/runtime-metadata');
   assert.deepEqual(settings.body,{app:'quidtill',settings:{theme:'dark'}});
   const renewed=await fetch(shop.base+'/api/auth/app/refresh',{method:'POST',headers:{'content-type':'application/json',origin:shop.base},body:JSON.stringify({app:'quidtill',refresh_token:refresh})});
   assert.equal(renewed.status,200);
   // The platform refuses the till's own address as an origin: it is sent as the platform's.
   assert.equal(mainOrigins.at(-1),platform);
   assert.doesNotMatch(renewed.headers.get('set-cookie')??'',/secure/i);
   const online1=await renewed.json() as Any;
   assert.equal((await shop.call('GET','/records/Product?limit=5',undefined,online1.access_token)).status,200);
   online=false;
   try{
    const kept=await fetch(shop.base+'/api/apps/quidtill/runtime-metadata',{headers:{authorization:'Bearer '+access}});
    assert.equal(kept.status,200);
    assert.deepEqual(await kept.json(),{app:'quidtill',settings:{theme:'dark'}});
    const offline=await ask(shop.base,'Bearer x','POST','/api/auth/app/refresh',{app:'quidtill',refresh_token:refresh});
    assert.equal(offline.status,200);
    assert.equal(offline.body.offline,true);
    assert.equal(offline.body.refresh_token,refresh);
    assert.notEqual(offline.body.access_token,online1.access_token);
    assert.equal((await shop.call('GET','/records/Product?limit=5',undefined,offline.body.access_token)).status,200);
    assert.equal((await ask(shop.base,'Bearer x','POST','/api/auth/app/refresh',{app:'quidtill',refresh_token:'unknown'})).status,401);
    assert.equal((await ask(shop.base,'Bearer x','POST','/api/auth/app/sign-in',{app:'quidtill',email:'a@b.c',password:'x'})).status,503);
   }finally{online=true;}
  });
  await t.test('the one till file: a new till shows a code, Named Devices links it, nobody else can',async()=>{
   const fourth=await make('NamedDevice',{Name:'Till 4',DeviceType:'POS Terminal',Active:true});
   const keyFile=join(mkdtempSync(join(tmpdir(),'till-key-')),'till.key');
   const env={TILL_PLATFORM:platform,TILL_TOKEN_FILE:keyFile,GO_PUBLISH_ROOT:mkdtempSync(join(tmpdir(),'till-own-'))};
   const fresh=await start(names[4]!,env);
   const look=async()=>(await fetch(fresh.base+'/api/go/till-sync/status')).json() as Promise<Any>;
   const shown=await until('a code on the screen',async()=>{const now=await look();return now.paired===false&&now.code&&now;});
   assert.match(shown.code,/^[2-9A-HJKMNP-Z]{4}$/);
   assert.match(await (await fetch(fresh.base+'/till-pair')).text(),/Named Devices/);
   const pair=(who:string,code:string)=>ask(cloud.base,who,'POST','/api/go/till-sync/pair',{code,tillId:fourth,app:'TILL'});
   assert.equal((await pair(worker,shown.code)).status,403);
   assert.equal((await pair(boss,shown.code==='ZZZZ'?'YYYY':'ZZZZ')).status,400);
   // The code alone gives no key: only the till's own secret collects it.
   assert.equal((await ask(cloud.base,'Bearer x','POST','/api/go/till-pair/poll',{secret:'x'.repeat(43)})).body.paired,false);
   assert.equal((await pair(boss,shown.code.toLowerCase())).status,200);
   await once(fresh.run,'exit');
   if(!windows)assert.equal(statSync(keyFile).mode&0o777,0o600);
   assert.equal(JSON.parse(readFileSync(keyFile,'utf8')).app,'TILL');
   assert.equal((await pair(boss,shown.code)).status,400); // used
   const linked=await start(names[4]!,env);
   assert.match(await (await fetch(linked.base+'/till-pair')).text(),/Getting the app/); // what the window shows until the app is there
   await until('it is a till with the shop',async()=>{const now=await (await fetch(linked.base+'/api/go/till-sync/status')).json() as Any;return now.paired&&now.ready&&now.app==='TILL';},120_000);
   // Linked, the till has its own device key: the app never asks which till it is.
   assert.equal((await values(db.pool as never,'NamedDevice',fourth))?.DeviceId,'till-app-'+fourth);
   const linkedPool=new Pool({connectionString:address(names[4]!)});pools.push(linkedPool);
   const cashier4=await signIn(linkedPool,owner.id);
   await until('the till knows which till it is',async()=>{
    const answer=await ask(linked.base,cashier4,'POST','/api/go/apps/TILL/till',{values:{}});
    return answer.status===200&&answer.body?.till?.Id===fourth;
   },120_000);
   // The till window asks the main server's address which till it is: the till answers itself,
   // for any sign-in, even while an earlier sign-in still holds the till.
   for(const who of [cashier4,await signIn(linkedPool,owner.id)]){
    const own=await ask(linked.base,who,'POST','/api/till-device/current',{deviceKey:'browser-key-0123456789'});
    assert.equal(own.status,200);
    assert.equal(own.body?.till?.Id,fourth);
    assert.equal(own.body?.till?.Name,'Till 4');
   }
   // The till's own second screen got its code from the platform: the till pairs it there, by itself.
   const shown2=(await ask(cloud.base,'Bearer x','POST','/api/go/auth/screen/start',{screenKey:'scr_'+'a'.repeat(48)})).body as Any;
   assert.match(String(shown2.code),/^\d{4}$/);
   const cashierP=await signIn(db,owner.id); // signed in on the platform, as at the till's sign-in page
   assert.equal((await ask(linked.base,cashierP,'POST','/api/till-device/current',{})).status,200);
   const paired=await ask(linked.base,cashierP,'POST','/api/go/till-sync/pair-display',{code:shown2.code,app:'TILL'});
   assert.equal(paired.status,200,JSON.stringify(paired.body));
   // By the app's name, as the app itself pairs one: the screen then opens this app's own address.
   assert.equal(paired.body?.appId,'TILL',JSON.stringify(paired.body));
   assert.equal((await ask(linked.base,cashierP,'POST','/api/go/till-sync/pair-display',{code:'0000',app:'TILL'})).status>=400,true);
   // The UI's icons come from the platform (the dock and buttons show them).
   const icon=await fetch(linked.base+'/smart-icons/lock.svg');
   assert.equal(icon.status,200);assert.equal(await icon.text(),'<svg id="lock"/>');
   // Once here, the till shows its own copy: a page opens without waiting for the platform.
   const asked=mainCalls.filter(call=>call==='GET /smart-icons/lock.svg').length;
   assert.equal(await (await fetch(linked.base+'/smart-icons/lock.svg')).text(),'<svg id="lock"/>');
   assert.equal(mainCalls.filter(call=>call==='GET /smart-icons/lock.svg').length,asked);
   // Live changes come from the till itself: a sale saved here is told at once (the customer screen follows it).
   const stop=new AbortController(),live=await fetch(linked.base+'/api/live-changes',{headers:{authorization:'Bearer '+cashierP},signal:stop.signal});
   assert.equal(live.status,200);
   const reader=live.body!.getReader(),decoder=new TextDecoder();let heard='';
   const hear=async(what:string)=>{const from=Date.now();while(!heard.includes(what)){if(Date.now()-from>20_000)throw Error('not heard: '+what+' in '+heard);const {value,done}=await reader.read();if(done)throw Error('stream ended');heard+=decoder.decode(value);}};
   await hear('event: ready');
   const sold=await ask(linked.base,cashierP,'POST','/api/go/ui/records/Sale',{Name:'Heard at once'});
   assert.equal(sold.status<300,true,JSON.stringify(sold.body));
   await hear('"object":"Sale"');
   // The saved row comes with it: the screen reads nothing again.
   assert.match(heard,/"rows":\[\{[^\]]*Heard at once/);
   // The same sale comes back from the platform once it is sent. It is what the till has
   // already, so the screens are not told a second time (they flickered).
   const soldId=String(sold.body.record?.Id??sold.body.id),events=()=>heard.split('event: change').slice(1).filter(part=>part.includes(soldId)).length;
   await until('the sale is sent',async()=>(await values(db.pool as never,'Sale',soldId))?.Name==='Heard at once',10_000);
   await new Promise(done=>setTimeout(done,3000));
   const later=await ask(linked.base,cashierP,'POST','/api/go/ui/records/Sale',{Name:'Heard after'});
   await hear(String(later.body.record?.Id??later.body.id));
   assert.equal(events(),1,heard);
   // What the platform itself changes is still told.
   await records.update(tenant,owner.id,'Sale',soldId,{Name:'Changed there'} as never);
   await hear('Changed there');
   stop.abort();
  });
  const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
  await t.test('a PIN sign-in made on the till is known on the platform, also when it was made with no internet',async()=>{
   const ann=await make('StaffMember',{Name:'Ann',User:owner.id,Role:'Admin',Active:true,Pin:'7315'});
   await new StaffPinService(db).set(tenant,ann,'7315');
   await until('the staff member and the PIN are on the till',async()=>Number((await shop.pool.query('SELECT count(*) AS n FROM md_staff_pins WHERE staff_member_id=$1',[ann])).rows[0].n)===1);
   const access=randomBytes(32).toString('base64url'),refresh=randomBytes(32).toString('base64url'),family=randomUUID();
   await db.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '15 minutes',true,$4)",[tenant,owner.id,sha(access),family]);
   await db.query("INSERT INTO md_refresh_sessions(tenant_id,user_id,token_hash,expires_at,absolute_expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '7 days',now()+interval '7 days',true,$4)",[tenant,owner.id,sha(refresh),family]);
   const me=async(token:string)=>ask(shop.base,token,'GET','/api/auth/me');
   assert.deepEqual((await me(access)).body.user,{id:owner.id,staffName:''});
   // The second time the till answers itself.
   const asked=()=>mainCalls.filter(call=>call==='GET /api/auth/me').length,before=asked();
   assert.equal((await me(access)).status,200);assert.equal(asked(),before);
   // A staff member's PIN: the platform hears who works before it is asked.
   assert.equal((await shop.call('POST','/me/staff-signin',{userId:ann,secret:'0000'},access)).status,401);
   assert.equal((await shop.call('POST','/me/staff-signin',{userId:ann,secret:'7315'},access)).body.staff?.name,'Ann');
   assert.equal((await me(access)).body.user.staffName,'Ann');
   // The same PIN on another login of the shop: Ann works as her own user there, not as the cashier.
   const second=randomBytes(32).toString('base64url'),secondFamily=randomUUID();
   await db.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '15 minutes',true,$4)",[tenant,cashier.id,sha(second),secondFamily]);
   await db.query("INSERT INTO md_refresh_sessions(tenant_id,user_id,token_hash,expires_at,absolute_expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '7 days',now()+interval '7 days',true,$4)",[tenant,cashier.id,sha(randomUUID()),secondFamily]);
   await me(second);
   const staffList=async()=>(await shop.call('GET','/records/StaffMember?limit=1',undefined,second)).status;
   assert.notEqual(await staffList(),200,'a cashier login may not read staff');
   const other=await shop.call('POST','/me/staff-signin',{userId:ann,secret:'7315'},second);
   assert.deepEqual(other.body.staff,{id:ann,name:'Ann',userId:owner.id});
   assert.equal(await staffList(),200);
   await until('the platform hears who works on the other login',async()=>(await db.query('SELECT 1 FROM md_session_staff WHERE family_id=$1 AND staff_member_id=$2',[secondFamily,ann])).rows.length===1);
   assert.deepEqual((await shop.call('POST','/me/staff-signin',{userId:ann,secret:'0000'},second)).body,{error:'Wrong PIN or password',reason:'wrong',triesLeft:4,lockedMinutes:0});
   // A person's own PIN, with no internet: their sign-in works here now, and there when the line is back.
   online=false;
   const response=await fetch(shop.base+'/api/go/ui/me/staff-signin',{method:'POST',headers:{authorization:'Bearer '+access,'content-type':'application/json'},body:JSON.stringify({userId:owner.id,secret:'4821'})});
   assert.equal(response.status,200);
   const mine=await response.json() as Any,cookie=response.headers.getSetCookie()[0]!.split(';')[0]!;
   assert.equal((await shop.call('GET','/records/Product?limit=5',undefined,mine.access_token)).status,200);
   const renew=(jar:string)=>fetch(shop.base+'/api/auth/refresh?app=quidtill',{method:'POST',headers:{cookie:jar,'content-type':'application/json'}});
   const alone=await renew(cookie);
   assert.equal(alone.status,200);assert.ok((await alone.json() as Any).access_token);
   assert.equal((await db.query('SELECT 1 FROM md_sessions WHERE token_hash=$1',[sha(mine.access_token)])).rows.length,0);
   online=true;
   assert.equal((await me(mine.access_token)).status,200);
   const there=await until('the platform knows the sign-in',async()=>{const {rows}=await db.query('SELECT user_id,mfa_verified FROM md_sessions WHERE token_hash=$1',[sha(mine.access_token)]);return rows.length&&rows;});
   assert.deepEqual(there,[{user_id:owner.id,mfa_verified:false}]);
   assert.equal((await db.query("SELECT 1 FROM md_security_events WHERE action='till.signin'")).rows.length,1);
   const renewed=await renew(cookie);
   assert.equal(renewed.status,200);
   const now=await renewed.json() as Any,next=renewed.headers.getSetCookie()[0]!.split(';')[0]!;
   // The till renews by itself, online too: nothing waits for the platform, which hears of it behind.
   assert.equal(next,cookie);
   assert.equal(mainCalls.filter(call=>call.startsWith('POST /api/auth/refresh')).length,0);
   const known=(token:string)=>db.query('SELECT 1 FROM md_sessions WHERE token_hash=$1 AND revoked_at IS NULL',[sha(token)]).then(found=>found.rows.length===1);
   await until('the platform knows the renewal',()=>known(now.access_token));
   // The line stops right after: it goes on the same.
   online=false;
   const kept=await (await renew(next)).json() as Any;
   assert.equal((await me(kept.access_token)).status,200);
   online=true;
   await until('and hears of what was renewed meanwhile',()=>known(kept.access_token));
   // Not used for longer than a browser may be idle: a till goes on.
   for(const pool of [db,shop.pool] as Array<{query(sql:string,values:unknown[]):Promise<unknown>}>)await pool.query("UPDATE md_refresh_sessions SET last_seen_at=now()-interval '3 days' WHERE token_hash=$1",[sha(next.split('=')[1]!)]);
   const rested=await (await renew(next)).json() as Any;
   await until('after three quiet days too',()=>known(rested.access_token));
   // Ended on the platform: the next renewal there is refused, and it ends on the till.
   await db.query('UPDATE md_refresh_sessions SET revoked_at=now() WHERE family_id=$1',[family]);
   const ended=await renew('md_refresh='+refresh);
   assert.equal(ended.status,200);
   await until('it ends on the till',async()=>(await renew('md_refresh='+refresh)).status===401);
   // Somebody never seen on this till enters a PIN with no internet: the till says itself who they are,
   // with the sign-in's rights narrowed to what their own Permission Set allows.
   const bea=await make('StaffMember',{Name:'Bea',User:owner.id,Role:'Admin',Active:true,Pin:'2468'});
   await new StaffPinService(db).set(tenant,bea,'2468');
   const set=String((await db.query("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'Bea_Set') RETURNING id",[tenant])).rows[0]!.id);
   for(const [resource,action] of [['CustomPermission:Till_Void','read'],['Product','read'],['Product.Name','read']])
    await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,'allow')",[tenant,set,resource,action]);
   await records.update(tenant,owner.id,'StaffMember',bea,{PermissionSet:set} as never);
   await until('Bea and her set are on the till',async()=>(await shop.pool.query('SELECT md_staff_permission_set($1,$2)::text AS s FROM md_staff_pins WHERE staff_member_id=$2',[tenant,bea])).rows[0]?.s===set
    &&Number((await shop.pool.query('SELECT count(*) AS n FROM md_permission_rules WHERE permission_set_id=$1',[set])).rows[0].n)===3);
   whole=true;mainTenant=tenant;
   const base=randomBytes(32).toString('base64url'),baseFamily=randomUUID();
   await db.query("INSERT INTO md_sessions(tenant_id,user_id,token_hash,expires_at,mfa_verified,family_id) VALUES($1,$2,$3,now()+interval '15 minutes',true,$4)",[tenant,owner.id,sha(base),baseFamily]);
   await shop.pool.query("DELETE FROM till_answers WHERE key LIKE '/api/auth/me%'");
   assert.equal((await me(base)).body.user.staffId,'');
   online=false;
   assert.equal((await shop.call('POST','/me/staff-signin',{userId:bea,secret:'2468'},base)).body.staff?.name,'Bea');
   const seen=(await me(base)).body.user;
   assert.deepEqual([seen.staffId,seen.staffName],[bea,'Bea']);
   assert.deepEqual(seen.customPermissions,['Till_Void','Product.Read']);
   assert.deepEqual(seen.permissions,['flows:run']);
   assert.deepEqual(seen.fieldAccess,{'Product.Name':{read:true,edit:false},'Product.Price':{read:false,edit:false}});
   online=true;whole=false;
   // A till ahead of its platform: what it cannot tell waits, and the sales still go.
   online=true;older=true;
   assert.equal((await shop.call('POST','/me/staff-signin',{userId:ann,secret:'7315'},access)).status,200);
   const ahead=await shop.call('POST','/records/Sale',{Name:'Ahead'});
   await until('the sale goes',async()=>(await values(db.pool as never,'Sale',String(ahead.body.record?.Id??ahead.body.id)))?.Name==='Ahead');
   assert.equal(Number((await shop.pool.query('SELECT count(*) AS n FROM till_tell')).rows[0].n)>0,true);
   older=false;
   await until('and the news follows',async()=>Number((await shop.pool.query('SELECT count(*) AS n FROM till_tell')).rows[0].n)===0,90_000);
   online=false;
   // Signing out ends it here at once, and there when the line is back.
   const out=await fetch(shop.base+'/api/auth/logout',{method:'POST',headers:{authorization:'Bearer '+now.access_token,cookie:next}});
   assert.equal(out.status,204);
   assert.equal((await shop.call('GET','/records/Product?limit=5',undefined,now.access_token)).status,401);
   assert.equal((await renew(next)).status,401);
   assert.equal((await db.query('SELECT 1 FROM md_sessions WHERE token_hash=$1 AND revoked_at IS NULL',[sha(now.access_token)])).rows.length,1);
   online=true;
   await until('the platform ended it too',async()=>(await db.query('SELECT 1 FROM md_sessions WHERE token_hash=$1 AND revoked_at IS NULL',[sha(now.access_token)])).rows.length===0);
   // A till cannot make a sign-in for someone who has no PIN, nor take over another's.
   const forged=(user:string,extra:Any={})=>ask(cloud.base,'Till '+tillKey,'POST','/api/go/till-sync/tell',{kind:'signin',user,family:randomUUID(),access:sha(randomUUID()),refresh:sha(randomUUID()),
    accessExpires:new Date(Date.now()+9e9).toISOString(),refreshExpires:new Date(Date.now()+9e11).toISOString(),...extra});
   const tillKey=await enroll(till);
   assert.match((await forged(cashier.id)).body.refused,/PIN/);
   const long={family:randomUUID()};
   assert.equal((await forged(owner.id,long)).body.ok,true);
   const life=(await db.query("SELECT expires_at<=now()+interval '61 minutes' AS short FROM md_sessions WHERE family_id=$1",[long.family])).rows[0] as Any;
   assert.equal(life.short,true,'never longer than a sign-in made on the platform');
  });
  await t.test('card machines and network printers work through the platform; the keys stay there',async()=>{
   const hear:Any[]=[];
   const provider=createHttp(async(request,answer)=>{
    const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(chunk as Buffer);
    hear.push([request.url,request.headers.authorization,JSON.parse(Buffer.concat(chunks).toString()||'null')]);
    answer.writeHead(200,{'content-type':'application/json'});answer.end(JSON.stringify({id:'pay-1',state:'STARTED'}));
   }).listen(0,'127.0.0.1');
   await once(provider,'listening');
   try{
    const {NamedCredentialService}=await import('../src/system-support/named-credential-service.js');
    await new NamedCredentialService(db,rbac).create(tenant,owner.id,{name:'CardKey',label:'CardKey',protocol:'HTTPS',baseUrl:'http://127.0.0.1:'+(provider.address() as {port:number}).port+'/',authType:'Bearer',headerName:'',secret:'card-secret',configuration:{}} as never);
    await db.query("INSERT INTO md_system_definitions(tenant_id,kind,api_name,label,properties) VALUES($1,'connector-providers','CardConnector','Card',$2)",[tenant,JSON.stringify({credentialName:'CardKey',providerType:'Card Terminal',
     operations:{StartPayment:{method:'POST',path:'machines/{!DeviceId}/pay',body:'{"amount":"{!AmountMinor}"}',outputs:{PaymentId:'id',Status:'state'}}}})]);
    const linkKey=await enroll(till2);
    const paid=await ask(cloud.base,'Till '+linkKey,'POST','/api/go/till-sync/do',{kind:'callout',user:owner.id,operation:'Card.StartPayment',fields:{DeviceId:'M7',AmountMinor:1250},key:'sale-1'});
    assert.equal(paid.status,200,JSON.stringify(paid.body));
    assert.equal(paid.body.body?.PaymentId,'pay-1',JSON.stringify(paid.body));
    assert.deepEqual(hear,[['/machines/M7/pay','Bearer card-secret',{amount:1250}]]);
    // The person's own rights count: the cashier may not use the card machine.
    const refused=await ask(cloud.base,'Till '+linkKey,'POST','/api/go/till-sync/do',{kind:'callout',user:cashier.id,operation:'Card.StartPayment',fields:{DeviceId:'M7',AmountMinor:1},key:'sale-2'});
    assert.equal(refused.body.code,'permission_denied');assert.equal(hear.length,1);
    assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/do',{kind:'callout'})).status,401);
   }finally{provider.close();}
   // A receipt for a printer that fetches its jobs from the platform is left there, not on the till.
   const printer='p'.repeat(32);
   await make('NamedDevice',{Name:'Kitchen',DeviceType:'Printer',Active:true,DeviceId:printer});
   const last=await open(names[5]!,await enroll(await make('NamedDevice',{Name:'Till 5',DeviceType:'POS Terminal',Active:true})));
   const print=()=>last.call('POST','/action-formulas/device-job',{key:printer,command:'Print',text:'Tea x1'});
   assert.equal((await print()).status,200);
   const jobs=async(pool:{query(sql:string):Promise<{rows:Any[]}>})=>Number((await pool.query('SELECT count(*) AS n FROM md_device_print_jobs')).rows[0].n);
   assert.equal(await jobs(db as never),1);assert.equal(await jobs(last.pool),0);
   online=false;
   try{const none=await print();assert.equal(none.status,503);assert.match(none.body.error,/Go online/);}finally{online=true;}

   // A printer with an address on the shop's network is printed to straight away, with or without internet.
   const {escPos,escPosRaster,rasterBits}=await import('../src/expression-engine/ActionDevices.js');
   const heard:Buffer[]=[],paper=createServer(socket=>{const parts:Buffer[]=[];socket.on('data',data=>parts.push(data));socket.on('end',()=>{heard.push(Buffer.concat(parts));socket.end();});}).listen(0,'127.0.0.1');
   await once(paper,'listening');
   const wifi='w'.repeat(32),at='127.0.0.1:'+(paper.address() as {port:number}).port;
   const wifiId=await make('NamedDevice',{Name:'Wi-Fi',DeviceType:'Receipt Printer',Active:true,DeviceId:wifi,Address:at});
   await until('the printer reaches the till',async()=>(await values(last.pool,'NamedDevice',wifiId))?.Address===at);
   const {default:sharp}=await import('sharp');
   const wide=40,high=300,pixels=Buffer.from(Array.from({length:wide*high*4},(_,i)=>i%4===3?(i>>4)%3?255:90:(i*7919>>3)%256));
   const png=await sharp(pixels,{raw:{width:wide,height:high,channels:4}}).png().toBuffer(),before=await jobs(db as never);
   online=false;
   try{
    const wants:Array<[Any,Uint8Array]>=[[{command:'Print',text:'Tea £2 €1 ☕\r\nx'},escPos('PRINT','Tea £2 €1 ☕\r\nx')],[{command:'Open'},escPos('OPEN')],[{command:'Cut'},escPos('CUT')],
     [{command:'Print',image:png.toString('base64')},escPosRaster(rasterBits(pixels,wide,high),wide/8,high)]];
    for(const [body,want] of wants){
     assert.deepEqual(await last.call('POST','/action-formulas/device-job',{key:wifi,...body}),{status:200,body:{queued:true}});
     await until('it is printed',async()=>heard.length>0);
     assert.deepEqual(heard.shift(),Buffer.from(want),JSON.stringify(body).slice(0,60));
    }
    paper.close();await once(paper,'close');
    const off=await last.call('POST','/action-formulas/device-job',{key:wifi,command:'Print',text:'x'});
    assert.equal(off.status,400);assert.match(off.body.error,/The printer Wi-Fi did not answer at 127\.0\.0\.1/);
   }finally{online=true;paper.close();}
   assert.equal(await jobs(db as never),before,'nothing is left on the platform');
  });
  await t.test('reports, pictures and approvals: the till first, then the platform, else only that part says "Go online"',async()=>{
   mainDb=db as never;
   const shop=await open(names[8]!,await enroll(await make('NamedDevice',{Name:'Till 9',DeviceType:'POS Terminal',Active:true})));
   const {AppReportService}=await import('../src/system-support/app-reports.js');
   const reports=new AppReportService(db);
   await reports.save(tenant,'quidtill','Prices',{label:'Prices',kind:'summary',blocks:[{object:'Product',label:'',dateField:'',groupBy:'Name',filters:[],
    columns:[{field:'Price',summary:'SUM',label:'Price'}]}]},owner.id);
   const {TenantMediaService}=await import('../src/system-files/tenant-media-service.js');
   const {default:sharp}=await import('sharp');
   const picture=async(colour:string)=>sharp({create:{width:20,height:10,channels:3,background:colour}}).png().toBuffer();
   const red=await picture('red'),blue=await picture('blue'),media=new TenantMediaService(db,rbac);
   const saved=await media.upload(tenant,owner.id,{name:'red.png',contentType:'image/png',contentBase64:red.toString('base64')});
   const ask1=async(name:string)=>(await db.query<{id:string}>(`INSERT INTO md_approval_requests(tenant_id,object_api,object_label,record_id,record_name,flow_api_name,submitted_by,approver_id)
     VALUES($1,'Product','Product',$2,$3,'Check',$4,$4) RETURNING id`,[tenant,tea,name,owner.id])).rows[0]!.id;
   const first=await ask1('Tea'),second=await ask1('More tea');
   // The two requests hold up a flow each: the one decided on the till must go on as one decided on the main server.
   const waiting=async(id:string)=>{
    const group=(await db.query<{g:string}>('SELECT group_id::text AS g FROM md_approval_requests WHERE id=$1',[id])).rows[0]!.g;
    const flow=await one("INSERT INTO md_flow_definitions(tenant_id,api_name,label,flow_type,active,version) VALUES($1,$2,'Check','Autolaunched',true,3)",[tenant,'Check_'+id.slice(0,8)]);
    await db.query("INSERT INTO md_flow_editor_values(tenant_id,flow_id,property_path,value_kind,value_text) VALUES($1,$2,'/builder','object',NULL),($1,$2,'/builder/appApiName','string','quidtill')",[tenant,flow]);
    const run=await one("INSERT INTO md_flow_runs(tenant_id,flow_id,started_by,initiated_by,status,wait_kind) VALUES($1,$2,$3,$3,'waiting','orchestration')",[tenant,flow,owner.id]);
    await db.query("INSERT INTO md_flow_approval_stages(tenant_id,group_id,run_id,element_id,rule) VALUES($1,$2,$3,1,'ALL')",[tenant,group,run]);
    return {group,run,flow};
   };
   const flows=[await waiting(first),await waiting(second)];
   await reports.save(tenant,'quidtill','Old',{label:'Old',kind:'table',blocks:[{object:'Product',columns:[{field:'Name'}],filters:[{field:'Name',operator:'ne',value:'x'}]}]},owner.id);
   await reports.save(tenant,'quidtill','Both',{label:'Both',kind:'table',blocks:[{object:'Product',columns:[{field:'Name'}]}]},owner.id);
   const cleo=await make('StaffMember',{Name:'Cleo',User:owner.id,Role:'Admin',Active:true,Pin:'1357'});
   await new StaffPinService(db).set(tenant,cleo,'1357');
   await new TillPinService(db).set(tenant,owner.id,'4821');
   const web=createHttp((request,answer)=>{
    if(request.url==='/logo.png'){answer.writeHead(200,{'content-type':'image/png'});answer.end(red);return;}
    if(request.url==='/page'){answer.writeHead(200,{'content-type':'text/html'});answer.end('<p>no</p>');return;}
    answer.writeHead(404);answer.end();
   }).listen(0,'127.0.0.1');
   await once(web,'listening');
   const site='http://127.0.0.1:'+(web.address() as {port:number}).port;
   const get=async(path:string,as=shop.token)=>{const answer=await fetch(shop.base+path,{headers:{authorization:'Bearer '+as}});return {status:answer.status,type:answer.headers.get('content-type'),offline:answer.headers.get('x-till-offline'),bytes:Buffer.from(await answer.arrayBuffer())};};
   const here=(method:string,path:string,body?:unknown,as=shop.token)=>ask(shop.base,as,method,path,body);
   const linked=(path:string)=>get('/till-picture?u='+encodeURIComponent(site+path));
   // Nothing tells a till of an approval: it looks when somebody opens the list.
   await until('the approvals are listed',async()=>(await here('GET','/api/approvals/inbox')).body.requests.length===2);
   await until('the till has them',async()=>Number((await shop.pool.query('SELECT (SELECT count(*) FROM md_app_reports)+(SELECT count(*) FROM md_tenant_media_assets WHERE id=$1)+(SELECT count(*) FROM md_approval_requests) AS n',[saved.id])).rows[0].n)===6&&(await shop.pool.query('SELECT 1 FROM md_staff_pins WHERE staff_member_id=$1',[cleo])).rows.length>0);
   assert.deepEqual((await linked('/logo.png')).bytes,red);
   const asked=mainCalls.length;
   online=false;
   let added='',dora='',eliId='',photo={id:'',bytes:Buffer.alloc(0)};
   try{
    const list=await here('GET','/api/metadata/apps/quidtill/reports');
    assert.deepEqual(list.body.reports.map((item:Any)=>item.name),['Both','Old','Prices']);
    const run=await here('POST','/api/metadata/apps/quidtill/reports/Prices/run',{inputs:{},timeZone:'Europe/London'});
    assert.equal(run.status,200,JSON.stringify(run.body));
    const prices=(await shop.call('GET','/records/Product?limit=100')).body.records.reduce((sum:number,record:Any)=>sum+Number(record.Price??0),0);
    assert.ok(Object.values(run.body.result.totals).some(total=>Math.abs(Number(total)-prices)<0.001),JSON.stringify(run.body.result));
    // Saved, filed, shared, given away and deleted with no internet: it counts here at once.
    const at='/api/metadata/apps/quidtill/',good=async(method:string,path:string,body?:unknown)=>{const answer=await here(method,at+path,body);assert.equal(answer.status,200,method+' '+path+' '+JSON.stringify(answer.body));return answer.body;};
    const table=(label:string,...columns:string[])=>({label,kind:'table',blocks:[{object:'Product',columns:columns.map(field=>({field})),filters:[{field:'Name',operator:'ne',value:'nobody'}]}]});
    await good('PUT','reports/Mine',table('Mine','Name','Price'));
    await good('PUT','reports/Mine',{...table('Mine again','Price'),expectedVersion:1});
    await good('POST','report-folders',{name:'Daily'});
    await good('PUT','reports/Mine/folder',{folder:'Daily'});
    await good('PUT','reports/Mine/access',{visibility:'private',shares:[{type:'user',principal:cashier.id,access:'read'}]});
    await good('DELETE','reports/Old');
    await good('PUT','reports/Both',{...table('From the till','Name'),expectedVersion:1});
    assert.equal((await here('PUT',at+'reports/Bad',table('Bad','NoSuchField'))).status,400);
    assert.deepEqual((await good('GET','reports')).reports.map((item:Any)=>[item.name,item.label,item.folder]),[['Both','From the till',''],['Mine','Mine again','Daily'],['Prices','Prices','']]);
    assert.ok((await good('POST','reports/Mine/run',{inputs:{}})).result.rows.length>0);
    // PINs: a Staff Member's (an old one and a new one's first), and the person's own with the PIN they have.
    const signs=async(who:string,secret:string)=>(await shop.call('POST','/me/staff-signin',{userId:who,secret})).status;
    assert.equal((await shop.call('PATCH','/records/StaffMember/'+cleo,{Pin:'8642'})).status<300,true);
    const made=await shop.call('POST','/records/StaffMember',{Name:'Dora',User:owner.id,Role:'Admin',Active:true,Pin:'2580'});
    dora=String(made.body.record?.Id??made.body.id);
    assert.deepEqual([await signs(cleo,'1357'),await signs(cleo,'8642'),await signs(dora,'2580')],[401,200,200]);
    // Reset on the till, then a new one: both are told to the platform in order.
    assert.equal((await shop.call('PATCH','/records/StaffMember/'+cleo,{PinSet:false})).status<300,true);
    assert.equal(await signs(cleo,'8642'),401);
    assert.equal((await shop.call('PATCH','/records/StaffMember/'+cleo,{Pin:'8642'})).status<300,true);
    const own=(password:string,pin:string)=>here('POST','/api/me/till-pin',{password,pin});
    // With no internet too: new staff come with a PIN, from an Admin, who alone changes it on the record.
    const bare=await shop.call('POST','/records/StaffMember',{Name:'Eli',User:owner.id,Role:'Cashier',Active:true});
    assert.deepEqual([bare.status,/New staff need a PIN/.test(bare.body.error)],[400,true],JSON.stringify(bare));
    const eli=await shop.call('POST','/records/StaffMember',{Name:'Eli',User:owner.id,Role:'Cashier',Active:true,Pin:'1470'});
    eliId=String(eli.body.record?.Id??eli.body.id);
    const change=async(who:string,values:Any)=>(await shop.call('PATCH','/records/StaffMember/'+who,values)).status;
    assert.equal(await signs(eliId,'1470'),200);
    assert.deepEqual([await change(eliId,{Pin:'1471'}),await change(eliId,{PinSet:false}),await change(cleo,{Pin:'1471'}),(await shop.call('POST','/records/StaffMember',{Name:'Fay',User:owner.id,Active:true,Pin:'1472'})).status],[403,403,403,403]);
    assert.deepEqual([await signs(eliId,'1471'),await signs(eliId,'1470'),await signs(dora,'2580')],[401,200,200]);
    assert.equal((await own('1111','9753')).status,400);
    assert.match((await own('Till-Sync-E2E-1!','9753')).body.error,/current PIN instead/);
    assert.equal((await own('4821','9753')).status,204);assert.equal((await own('9753','7531')).status,204);
    // Opened before or not: the picture is in the till's database.
    const shown=await get('/api/media-assets/'+saved.id+'/raw?w=128');
    assert.deepEqual(shown,{status:200,type:'image/png',offline:null,bytes:red});
    assert.equal((await get('/api/media-assets/'+saved.id+'/raw',await signIn(shop.pool,cashier.id))).status,403);
    // Nowhere to be had: that picture says so, and nothing else on the page breaks.
    const none=await get('/api/media-assets/'+randomUUID()+'/raw');
    assert.equal(none.status,200);assert.equal(none.type,'image/png');assert.equal(none.offline,'1');
    // A picture from a web link, shown before; and one that was not.
    web.close();web.closeAllConnections();
    assert.deepEqual((await linked('/logo.png')).bytes,red);
    assert.equal((await linked('/other.png')).offline,'1');
    // A picture added with no internet.
    const up=await here('POST','/api/media-assets',{name:'blue.png',contentType:'image/png',contentBase64:blue.toString('base64')});
    assert.equal(up.status,201,JSON.stringify(up.body));added=up.body.id;
    assert.deepEqual((await get('/api/media-assets/'+added+'/raw')).bytes,blue);
    // A big photo is kept smaller, with the size it really has.
    const camera=await sharp({create:{width:3000,height:2000,channels:3,background:'grey',noise:{type:'gaussian',mean:128,sigma:8}}}).jpeg({quality:95}).toBuffer();
    const big=await here('POST','/api/media-assets',{name:'photo.jpg',contentType:'image/jpeg',contentBase64:camera.toString('base64')});
    assert.equal(big.status,201,JSON.stringify(big.body));
    photo={id:big.body.id,bytes:(await get('/api/media-assets/'+big.body.id+'/raw')).bytes};
    assert.ok(photo.bytes.length<camera.length&&big.body.size===photo.bytes.length,camera.length+' became '+photo.bytes.length);
    assert.equal((await sharp(photo.bytes).metadata()).width,2560);
    assert.equal((await here('POST','/api/media-assets',{name:'x.png',contentType:'image/png',contentBase64:Buffer.from('<svg/>').toString('base64')})).status,400);
    const inbox=await here('GET','/api/approvals/inbox');
    assert.deepEqual(inbox.body.requests.map((item:Any)=>item.id).sort(),[first,second].sort());
    const decided=await here('POST','/api/approvals/'+first+'/decision',{decision:'Approved',comments:'fine'});
    assert.equal(decided.status,200);assert.equal(decided.body.request.status,'Approved');
    assert.equal((await here('POST','/api/approvals/'+second+'/decision',{decision:'Maybe'})).status,400);
    assert.deepEqual((await here('GET','/api/approvals/inbox')).body.requests.map((item:Any)=>item.id),[second]);
    // Meanwhile somebody changed a report on the platform: theirs was first.
    await reports.save(tenant,'quidtill','Both',{label:'From the office',kind:'table',blocks:[{object:'Product',columns:[{field:'Price'}]}]},owner.id);
    assert.equal((await here('GET','/api/metadata/currencies')).body.corporateCurrency,'USD');
    assert.equal((await here('GET','/api/metadata/field-access/Product')).body.fields.Name.edit,true);
   }finally{online=true;}
   assert.equal(mainCalls.length,asked,'the main server was not asked');
   await until('the picture is on the platform',async()=>Number((await db.query('SELECT count(*) AS n FROM md_tenant_media_assets WHERE id=$1 AND content=$2',[added,blue])).rows[0]!.n)===1);
   await until('the photo is the same on the platform',async()=>Number((await db.query('SELECT count(*) AS n FROM md_tenant_media_assets WHERE id=$1 AND content=$2',[photo.id,photo.bytes])).rows[0]!.n)===1);
   await shop.synced('and stays on the till');
   assert.deepEqual((await get('/api/media-assets/'+photo.id+'/raw')).bytes,photo.bytes);
   assert.deepEqual((await get('/api/media-assets/'+added+'/raw')).bytes,blue);
   // The platform has every change, as if it had been made there.
   await until('all is told',async()=>(await shop.pool.query('SELECT kind,body FROM till_tell')).rows.length===0);
   const list=async()=>(await reports.list(tenant,'quidtill',{userId:owner.id,manager:true,creator:true,principals:new Set()} as never)).map((item:Any)=>[item.name,item.label,item.folder,item.visibility]);
   assert.deepEqual(await list(),[['Both','From the office','','app'],['Mine','Mine again','Daily','private'],['Prices','Prices','','app']]);
   const same=(report:Any)=>({...report,updatedAt:''});
   await until('the office\'s version is on the till',async()=>(await here('GET','/api/metadata/apps/quidtill/reports/Both')).body.report.label==='From the office');
   for(const name of ['Mine','Both'])assert.deepEqual(same((await here('GET','/api/metadata/apps/quidtill/reports/'+name)).body.report),JSON.parse(JSON.stringify(same(await reports.get(tenant,'quidtill',name)))),name);
   const staffPin=new StaffPinService(db);
   assert.deepEqual([await staffPin.verify(tenant,cleo,'8642',owner.id),await staffPin.verify(tenant,dora,'2580',owner.id),await staffPin.verify(tenant,eliId,'1470',owner.id),await new TillPinService(db).verify(tenant,owner.id,'7531')],['ok','ok','ok',true]);
   // The approval: the flow goes on just as after a decision on the main server.
   const {finishFlowOrchestrationDecision}=await import('../src/system-files/flow-orchestration-runtime.js');
   const {DurableJobService}=await import('../src/system-support/durable-job-service.js');
   await db.transaction(async client=>{
    await client.query("UPDATE md_approval_requests SET status='Approved',decision_comments='fine',decided_at=now(),decided_by=$2 WHERE id=$1",[second,owner.id]);
    const go=(await finishFlowOrchestrationDecision(client as never,tenant,flows[1]!.group))!;
    await new DurableJobService(db).enqueue(tenant,'flow.resume',{actorUserId:go.actorUserId,resourceId:go.runId,resourceVersion:go.version,appApiName:go.appApiName!,idempotencyKey:go.runId+':orchestration:'+flows[1]!.group},client as never);
   });
   const after=async(id:string,{group,run}:Any)=>(await db.query(`SELECT a.status,a.decision_comments,a.decided_at IS NOT NULL AS at,a.decided_by,s.status AS stage,s.finished_at IS NOT NULL AS finished,r.status AS run,r.wait_until<=now() AS due,
     j.job_type,j.actor_user_id,j.app_api_name,j.resource_version,j.status AS job,j.max_attempts,j.idempotency_key=r.id||':orchestration:'||s.group_id AS key,(SELECT count(*) FROM md_durable_jobs WHERE resource_id=r.id::text) AS jobs
    FROM md_approval_requests a JOIN md_flow_approval_stages s ON s.group_id=$2 JOIN md_flow_runs r ON r.id=$3 JOIN md_durable_jobs j ON j.resource_id=r.id::text WHERE a.id=$1`,[id,group,run])).rows;
   const onTill=await after(first,flows[0]!);
   assert.equal(onTill.length,1);assert.deepEqual(onTill,await after(second,flows[1]!));
   // The platform says a picture is not there: that is the answer.
   assert.equal((await get('/api/media-assets/'+randomUUID()+'/raw')).status,404);
  });
  await t.test('remote help: the number and password reach Named Devices, for a manager only',async()=>{
   const file=join(work,'remote.json');writeFileSync(file,JSON.stringify({id:'123456789',password:'abcdefgh23'}));
   const sixth=await make('NamedDevice',{Name:'Till 6',DeviceType:'POS Terminal',Active:true});
   const sixthKey=await enroll(sixth),own=await open(names[6]!,sixthKey,{TILL_REMOTE_FILE:file,TILL_VERSION:'1.0.9',GO_PUBLISH_ROOT:mkdtempSync(join(tmpdir(),'till-own-')),TILL_HELPER:'/bin/false'});
   const row=await until('it is told',async()=>((await ask(cloud.base,boss,'GET','/api/go/till-sync/tills')).body.tills as Any[]).find(item=>item.tillId===sixth&&item.remoteId));
   assert.equal(row.remoteId,'123456789');assert.match(row.program,/^1\.0\.9/);
   assert.doesNotMatch(JSON.stringify(row),/abcdefgh23/);
   assert.equal((await db.query('SELECT 1 FROM go_till_links WHERE position($1::bytea in remote_secret)>0',[Buffer.from('abcdefgh23')])).rows.length,0,'sealed');
   assert.equal((await ask(cloud.base,worker,'POST','/api/go/till-sync/remote',{tillId:sixth})).status,403);
   assert.deepEqual((await ask(cloud.base,boss,'POST','/api/go/till-sync/remote',{tillId:sixth})).body,{id:'123456789',password:'abcdefgh23'});
   assert.equal((await db.query("SELECT 1 FROM md_security_events WHERE action='till.remote_shown'")).rows.length,1);
   // Device settings: only a page of the till itself may ask, and Linux saying no is said in words.
   assert.equal((await fetch(own.base+'/till-local/about')).status,404);
   assert.equal((await fetch(own.base+'/till-local/about',{headers:{'x-till':'1',origin:'https://elsewhere.example'}})).status,404);
   const about=await (await fetch(own.base+'/till-local/about',{headers:{'x-till':'1'}})).json() as Any;
   assert.equal(about.remote,'123456789');assert.equal(JSON.stringify(about).includes('abcdefgh23'),false);
   const order=(part:string,body:Any)=>fetch(own.base+'/till-local/'+part,{method:'POST',headers:{'x-till':'1','content-type':'application/json'},body:JSON.stringify(body)});
   assert.equal((await order('wifi-join',{name:'Shop\nx',password:'12345678'})).status,400);
   assert.equal((await order('zone',{zone:'Europe/London; reboot'})).status,400);
   assert.equal((await order('restart',{})).status,503);
   assert.match(await (await fetch(own.base+'/till-device')).text(),/Device settings/);
   // The new till file takes RustDesk away: the platform forgets the number and password.
   rmSync(file);
   const second=await start(names[6]!,{TILL_PLATFORM:platform,TILL_TOKEN:sixthKey,TILL_REMOTE_FILE:file,GO_PUBLISH_ROOT:mkdtempSync(join(tmpdir(),'till-own-')),TILL_HELPER:'/bin/false'});
   await until('it is forgotten',async()=>((await ask(cloud.base,boss,'GET','/api/go/till-sync/tills')).body.tills as Any[]).some(item=>item.tillId===sixth&&!item.remoteId&&!item.remotePassword));
   assert.ok(second.base);
  });
  await t.test('help from afar: a support key opens a line to the till, and nothing else does',async()=>{
   const seventh=await make('NamedDevice',{Name:'Till 7',DeviceType:'POS Terminal',Active:true}),token=await enroll(seventh);
   const tenant=String((await db.query<{t:string}>('SELECT tenant_id::text AS t FROM go_till_links WHERE till_id=$1',[seventh])).rows[0]!.t);
   // In place of the till's SSH: it greets and answers.
   const ssh=createServer(socket=>{socket.write('SSH-2.0-till\r\n');socket.on('data',data=>socket.write('till:'+data));socket.on('error',()=>{});}).listen(0,'127.0.0.1');await once(ssh,'listening');
   const keyFile=join(work,'till.key');
   const own=spawn(join(work,'till-line'+exe),[],{env:{...process.env,TILL_PLATFORM:platform,TILL_TOKEN_FILE:keyFile,TILL_SSH:'127.0.0.1:'+(ssh.address() as {port:number}).port},stdio:'ignore'});
   processes.push(own);
   const help=(key:string,...words:string[])=>spawn(join(work,'tillhelp'+exe),words,{env:{...process.env,TILLHELP_KEY:key,TILLHELP_PLATFORM:platform,XDG_CONFIG_HOME:join(work,'config'),HOME:work},stdio:['pipe','pipe','pipe']});
   const said=async(run:ReturnType<typeof help>)=>{let text='';run.stdout.on('data',data=>{text+=data;});run.stderr.on('data',data=>{text+=data;});await once(run,'close');return text;};
   try{
    assert.match(await said(help(join(work,'helper'),'line',tenant+'/'+seventh)),/not reachable/);
    writeFileSync(keyFile,JSON.stringify({token,app:'quidtill'})); // linked now
    const listed=await until('the till is there',async()=>{const text=await said(help(join(work,'helper'),'list'));return /ready.*Till 7/.test(text)&&{text};},40_000);
    assert.match(listed.text,/till-[0-9a-f]{12}/);
    const run=help(join(work,'helper'),'line',tenant+'/'+seventh);let got='';
    run.stdout.on('data',data=>{got+=data;});run.stderr.on('data',data=>{got+=data;});
    await until('SSH greets',async()=>got.includes('SSH-2.0-till'));
    run.stdin.write('hello');await until('and answers',async()=>got.includes('till:hello'));
    assert.equal((await db.query("SELECT 1 FROM md_security_events WHERE action='till.help_opened'")).rows.length,1);
    run.kill();await once(run,'close');
    // A help code: a manager makes it, for this till only; it needs no key. Stopped, it opens nothing.
    const code=(who:string,body:Any)=>ask(cloud.base,who,'POST','/api/go/till-sync/help',body);
    assert.equal((await code(worker,{tillId:seventh})).status,403);
    const made=(await code(boss,{tillId:seventh})).body;
    assert.match(made.code,/^UNE-[\w-]{43}$/);
    assert.ok(Math.abs(Date.parse(made.until)-Date.now()-24*3600_000)<60_000);
    assert.equal((await db.query('SELECT 1 FROM go_till_help WHERE public_key LIKE $1',['%'+made.code.slice(4)+'%'])).rows.length,0,'the code is not kept');
    const row=((await ask(cloud.base,boss,'GET','/api/go/till-sync/tills')).body.tills as Any[]).find(item=>item.tillId===seventh)!;
    assert.ok(row.helpUntil);assert.equal(JSON.stringify(row).includes(made.code),false);
    const coded=(...words:string[])=>spawn(join(work,'tillhelp'+exe),words,{env:{...process.env,TILLHELP_CODE:made.code,TILLHELP_KEY:'/none',TILLHELP_PLATFORM:platform,XDG_CONFIG_HOME:join(work,'config2'),HOME:work},stdio:['pipe','pipe','pipe']});
    const only=await said(coded('list'));
    assert.match(only,/Till 7/);assert.equal(only.trim().split('\n').length,1,only);
    const other=String((await db.query<{t:string}>('SELECT till_id::text AS t FROM go_till_links WHERE till_id<>$1 LIMIT 1',[seventh])).rows[0]!.t);
    assert.match(await said(coded('line',tenant+'/'+other)),/does not open tills/);
    // The till's SSH asks whether a key counts: this one, for this till, now.
    const allow=async(line:string)=>said(spawn(join(work,'till-line'+exe),['allow',...line.split(' ').slice(0,2)],{env:{...process.env,TILL_PLATFORM:platform,TILL_TOKEN_FILE:keyFile},stdio:['pipe','pipe','pipe']}) as ReturnType<typeof help>);
    const line7=String((await db.query<{k:string}>('SELECT public_key AS k FROM go_till_help WHERE till_id=$1 AND ended_at IS NULL',[seventh])).rows[0]!.k);
    assert.equal((await allow(line7)).trim(),line7);
    assert.equal(await allow(helperKey),'','not a help code');
    const helped=coded('line',tenant+'/'+seventh);let seen='';
    helped.stdout.on('data',data=>{seen+=data;});helped.stderr.on('data',data=>{seen+=data;});
    await until('SSH greets with a code',async()=>seen.includes('SSH-2.0-till'));
    assert.equal((await code(boss,{tillId:seventh,stop:true})).body.stopped,true);
    await once(helped,'close');
    assert.equal(await allow(line7),'');assert.match(await said(coded('list')),/does not open tills/);
    const again=help(join(work,'helper'),'line',tenant+'/'+seventh);let last7='';
    again.stdout.on('data',data=>{last7+=data;});
    await until('the support key still works',async()=>last7.includes('SSH-2.0-till'));
    // Blocked: the line ends at once and none can be opened.
    assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-sync/block',{tillId:seventh,blocked:true})).status,200);
    await once(again,'close');
    assert.equal((await code(boss,{tillId:seventh})).status,400,'no code for a blocked till');
    assert.match(await said(help(join(work,'helper'),'line',tenant+'/'+seventh)),/blocked/);
    // Another key, a manager's sign-in, a till's own key: none is a support key.
    execFileSync('ssh-keygen',['-q','-t','ed25519','-N','','-f',join(work,'stranger')]);
    assert.match(await said(help(join(work,'stranger'),'line',tenant+'/'+seventh)),/does not open tills/);
    for(const who of [boss,'Till '+token])for(const path of ['list','open'])assert.equal((await ask(cloud.base,who,'POST','/api/go/till-line/'+path,{till:tenant+'/'+seventh})).status,403);
    assert.equal((await ask(cloud.base,boss,'POST','/api/go/till-line/wait',{})).status,401);
   }finally{ssh.close();own.kill();}
  });
 }catch(error){console.log(log.slice(-4000));throw error;}
 finally{
  line.close();line.closeAllConnections();main.close();main.closeAllConnections();
  for(const run of processes){run.kill();if(run.exitCode===null&&run.signalCode===null)await once(run,'exit');}
  for(const pool of pools)await pool.end();
  await db.close();
  for(const name of names)await admin.query('DROP DATABASE IF EXISTS '+name+' WITH (FORCE)');
  await admin.end();
  rmSync(work,{recursive:true,force:true});
 }
});
