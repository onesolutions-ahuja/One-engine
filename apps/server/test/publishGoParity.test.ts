/**
 * The Go server and the main server give the live UI the same answers: same database, same sign-in,
 * same published pages. Pages, lists, filters, totals, saves and refusals are asked of both over
 * HTTP; every button runs once on each and must save the same rows and give the page the same steps.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway) and Go; it is skipped without them.
 */
import assert from 'node:assert/strict';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {formulaMix} from './fixtures/formulaMix.js';
import {RICH_TEXT} from './fixtures/richText.js';
import {actionMix,flowMix,waitMix} from './fixtures/actionMix.js';
import {formFlows,formRuns} from './fixtures/formFlows.js';
import {createServer as createHttp} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
const go=(()=>{try{execFileSync('go',['version']);return true;}catch{return false;}})();
const APP='shoptill';
type Any=Record<string,any>;

let placed=0;
const place=()=>({x:20,y:20+44*placed++,width:200,height:40});
const button=(id:string,formula:string,objectApiName?:string)=>({id,type:'Custom:smart_button',label:id,visible:true,region:'main',position:place(),
 properties:{libraryComponentId:'smart_button',navigatorName:id,label:id,...(objectApiName?{objectApiName}:{}),actionFlows:{click:{actionType:'Formula',formula}}}});
const BUTTONS:Array<[string,string,string?]>=[
 ['Add','=ACTIONS(CREATERECORD(Basket, Name, "New", Total, 4.5, Open, TRUE, AS(b)), CREATERECORD(BasketLine, Name, "Tea", Basket, b.Id, Qty, 2, Price, 2.25), INFOSCREEN("Added"))'],
 ['Tap','=ACTIONS(CREATERECORD(BasketLine, Name, @Item.Name, Qty, 1, Price, @Item.Price), SCREEN(pay, popup, @Item.Id))','Item'],
 ['Raise','=ACTIONS(FOREACH(Item, Kind, "Drink", AS(i), UPDATERECORD(Item, i.Id, Price, i.Price + 1)), SCREEN(pay))'],
 ['Look','=ACTIONS(GETRECORD(Item, Name, "Cake", AS(c)), UPDATERECORD(Item, c.Id, Stock, IF(c.Stock > 5, c.Stock - 1, 0)), CLOSESCREEN())'],
 ['Sums','=CREATERECORD(Basket, Name, "Sum " & TEXT(COUNTIFS(Item, Kind, "Food")), Total, ROUND(SUMIFS(Item, Price, Kind, "Food") * 1.2, 2))'],
 ['Sale','=CREATERECORD(Basket, Name, "Sale", SessionKey, @ThisPage.Session.Id)'],
 ['Typed','=IF(@ThisPage.QtyBox.Value > 2, CREATERECORD(Basket, Name, UPPER(@ThisPage.NameBox.Value), Total, @ThisPage.QtyBox.Value * 2), INFOSCREEN("Too few"))'],
 ['Put','=ACTIONS(@ThisPage.QtyBox.Value = 7, CREATERECORD(Basket, Name, "Put", Total, @ThisPage.QtyBox.Value))'],
 ['Ask','=ACTIONS(CONFIRMSCREEN("Sure?", CREATERECORD(Basket, Name, "Yes"), CREATERECORD(Basket, Name, "No")))'],
 ['Bad','=ACTIONS(CREATERECORD(Basket, Name, "Lost"), UPDATERECORD(Item, "00000000-0000-4000-8000-000000000000", Price, 1))'],
 ['State','=ACTIONS(@ThisPage.QtyBox.Value = 9, @ThisPage.NameBox.Disabled = TRUE, CREATERECORD(Basket, Name, "State"))'],
 ['Approve','=ACTIONS(@ThisPage.Approved.Value = "yes", CREATERECORD(Basket, Name, "Approved"))'],
 ['Guarded','=IF(@ThisPage.Approved.Value = "yes", CREATERECORD(Basket, Name, "Allowed"), INFOSCREEN("Ask a manager"))'],
 ['Rights','=ACTIONS(GETRECORD(PermissionSet, Name, "owner", AS(p)), CREATERECORD(Basket, Name, p.Name))'],
];

async function freePort():Promise<number>{
 const server=createServer().listen(0,'127.0.0.1');
 await once(server,'listening');
 const {port}=server.address() as {port:number};
 server.close();await once(server,'close');
 return port;
}

const text2=(value:unknown):string=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:1)):item);
const MIX=formulaMix(Number(process.env.FORMULA_MIX??1200)),MIX_SIZE=200;
const MIX_PAGES=Array.from({length:Math.ceil(MIX.length/MIX_SIZE)},(_,part)=>'sums'+part);

test('the Go server answers a TS app as the main server does',{skip:!url||!go,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {AuthenticationService}=await import('../src/system-files/authentication.js');
 const {createSystemServer}=await import('../src/system-support/server.js');
 const {convertApp}=await import('../src/go-converter/index.mjs');
 const {GoAppFolder}=await import('../src/system-support/go-publish-folder.js');
 const {buildLiveApp}=await import('../src/system-support/publish-go-routes.js');
 const {NamedCredentialService,CalloutRefused}=await import('../src/system-support/named-credential-service.js');
 const {bindPublicHttpCredentialVariables,prepareFlowHttpRequest}=await import('../src/system-files/flow-http-mapping.js');
 const {FlowRuntime}=await import('../src/flow-engine/FlowEngineCore.js');
 const {TillPinService,StaffPinService}=await import('../src/system-support/till-pin-service.js');
 const {registerScheduledActionWorker}=await import('../src/system-support/scheduled-action-service.js');
 const {PageRuntime}=await import('../src/system-files/page-runtime.js');
 const {AppRuntime}=await import('../src/system-files/app-runtime.js');

 const work=mkdtempSync(join(tmpdir(),'go-parity-')),schema='go_parity_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
 await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);
 isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 let main:ReturnType<ReturnType<typeof createSystemServer>['listen']>|undefined,runtime:ChildProcess|undefined,log='';
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  await applySystemMigrations(db);
  const one=async(sql:string,values:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',values)).rows[0]!.id;
  const auth=new AuthenticationService(db),password='Parity-E2E-1!';
  const tenant=await one("INSERT INTO md_tenants(slug,name,status) VALUES('parity','Parity','ACTIVE')",[]);
  const person=async(email:string,rules:Array<[string,string]>)=>{
   const id=await one('INSERT INTO md_users(tenant_id,email,password_hash,display_name) VALUES($1,$2,$3,$2)',[tenant,email,await auth.hashPassword(password)]);
   const set=await one('INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,$2)',[tenant,email.split('@')[0]]);
   await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,id,set]);
   for(const [resource,action] of rules)
    await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,'allow')",[tenant,set,resource,action]);
   return id;
  };
  const owner=await person('owner@example.test',[['*','*']]);
  await person('viewer@example.test',[['App:'+APP,'read'],['Item','read'],['Item.Name','read']]);
  const appId=await one('INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES($1,$1,true,$2)',[APP,tenant]);
  await db.query('INSERT INTO md_app_entitlements(tenant_id,app_id,active) VALUES($1,$2,true)',[tenant,appId]);
  await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[tenant,appId]);
  await db.query('INSERT INTO md_tenant_app_metadata(tenant_id,app_id,api_name,label) VALUES($1,$2,$3,$3)',[tenant,appId,APP]);

  const rbac=new RbacEngine(db),records=new RecordEngine(db,rbac),definitions=new ObjectDefinitionService(db);
  const field=(apiName:string,dataType:string,more:Any={})=>({apiName,label:apiName,dataType,...more});
  const objects:Record<string,Any[]>={
   Item:[field('Name','Text(80)'),field('Kind','Text(40)'),field('Price','Currency(12,2)'),field('Stock','Number(8,0)'),
    field('Active','Checkbox'),field('Made','Date'),field('Sold','Date/Time')],
   Basket:[field('Name','Text(80)'),field('Total','Currency(12,2)'),field('Open','Checkbox'),field('SessionKey','Text(80)')],
   BasketLine:[field('Name','Text(80)'),field('Basket','Lookup(Basket)',{relatedObject:'Basket'}),field('Qty','Number(8,0)'),field('Price','Currency(12,2)')],
   StaffMember:[field('Name','Text(80)'),field('User','Lookup(User)',{relatedObject:'User'}),field('Active','Checkbox'),field('Role','Text(40)'),field('Pin','Text(8)'),field('PinSet','Checkbox'),
    field('PermissionSet','Lookup(PermissionSet)',{relatedObject:'PermissionSet'})],
   Kinds:[field('Name','Text(12)',{required:true,unique:true}),field('Note','Long Text Area'),field('Rich','Rich Text Area'),field('Mail','Email'),field('Phone','Phone'),
    field('Site','URL'),field('Colour','Picklist',{picklistValues:['Red','Green']}),field('Free','Picklist',{picklistValues:['A'],picklistRestricted:false}),
    field('Tags','Multi-Select Picklist',{picklistValues:['x','y','z']}),field('Num','Number(6,2)'),field('Whole','Number(4,0)',{defaultValue:7}),field('Pct','Percent(5,2)'),
    field('Yes','Checkbox',{defaultValue:true}),field('Day','Date'),field('At','Date/Time'),field('Hour','Time'),field('Item','Lookup(Item)',{relatedObject:'Item'}),
    field('Who','Lookup(User)',{relatedObject:'User'}),field('No','Auto Number',{autoNumberFormat:'K-{0000}'}),field('YearNo','Auto Number',{autoNumberFormat:'{Colour}/{YYYY}/{00}'}),
    field('SeriesNo','Auto Number',{autoNumberFormat:'{Colour}-{0}'}),field('Place','Geolocation'),field('Home','Address'),field('Secret','Text (Encrypted)'),
    field('Pic','Image'),field('Doc','File'),field('Double','Formula(Number)',{formula:{expression:'BLANKVALUE(Num,0) * 2',returnType:'Number'}})],
   KindsLine:[field('Name','Text(80)'),field('Kinds','Master-Detail(Kinds)',{relatedObject:'Kinds'}),field('Qty','Number(8,2)')],
   StockLine:[field('Name','Text(80)'),field('Item','Lookup(Item)',{relatedObject:'Item'}),field('Expected','Number(8,2)'),field('Counted','Number(8,2)'),field('Day','Date'),field('At','Date/Time'),
    field('Variance','Formula(Number)',{formula:{expression:'Counted - Expected',returnType:'Number'}})],
   NamedDevice:[field('Name','Text(80)'),field('DeviceType','Text(40)'),field('DeviceId','Text(128)'),field('Connection','Text(40)'),field('Active','Checkbox')],
  };
  // People and rights are system objects of every company.
  for(const name of ['User','PermissionSet'])await db.query('INSERT INTO md_object_definitions(tenant_id,api_name,label,is_system) VALUES($1,$2,$2,true) ON CONFLICT DO NOTHING',[tenant,name]);
  for(const [name,fields] of Object.entries(objects)){
   if(!(await db.query('SELECT 1 FROM md_object_definitions WHERE tenant_id=$1 AND api_name=$2',[tenant,name])).rows.length)
    await definitions.create(tenant,name,name,fields as never);
   await activateNativeObject(db,tenant,name);
  }
  const ids:Record<string,string>={};
  const ITEMS=([
   ['Tea','Drink',2.5,10,true,'2026-12-01','2026-12-24T09:30:00.000Z'],['Coffee','Drink',3.2,0,true,'2026-12-24','2026-12-24T23:59:00.000Z'],
   ['Cake','Food',4,8,false,'2026-11-05','2026-12-25T00:00:00.000Z'],['50% off_pie','Food',10.05,100,true,null,null],
   ['tea towel',null,7,null,null,'2026-12-24','2026-12-23T23:59:59.000Z'],
  ] as const).map(([Name,Kind,Price,Stock,Active,Made,Sold])=>({Name,Kind,Price,Stock,Active,Made,Sold}));
  for(const item of ITEMS)ids[item.Name]=await records.create(tenant,owner,'Item',item as never);

  // ---- a pretend provider: mail, text messages and a card machine ----
  const heard:string[]=[];
  let asked=0;
  const provider=createHttp((request,answer)=>{
   let body='';
   request.on('data',chunk=>{body+=chunk;}).on('end',()=>{
    heard.push(JSON.stringify([request.method,request.url,request.headers.authorization,request.headers['content-type'],
     request.headers['idempotency-key']?'once':'',body.startsWith('{')?JSON.parse(body):body]));
    const send=(status:number,value:unknown)=>{answer.writeHead(status,{'content-type':'application/json'});answer.end(JSON.stringify(value));};
    if(body.includes('refuse')||request.url!.includes('refuse'))return send(400,{error:{message:'The machine said "no"',code:'refused'}});
    if(body.includes('broken')||request.url!.includes('broken'))return send(500,{message:'Down'});
    if(request.url!.includes('/status/')){asked++;return send(200,{state:asked<3?'WAITING':'DONE',tries:asked});}
    send(200,{data:{id:'pay-1',state:'STARTED'}});
   });
  }).listen(0,'127.0.0.1');
  await once(provider,'listening');
  t.after(()=>provider.close());
  const providerUrl='http://127.0.0.1:'+(provider.address() as {port:number}).port+'/api/';
  process.env.METADRIVE_CREDENTIAL_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');
  const vault=new NamedCredentialService(db,rbac);
  for(const [name,authType,configuration] of [
   ['TestMail','Bearer',{public_emailPath:'mail/send',public_emailBody:'{"to":[{"email":"{!to}"}],"subject":"{!subject}","html":"<p>{!body}</p>","from":"{!public_sender}"}',public_sender:'shop@example.test'}],
   ['TestText','Basic',{username:'me',public_smsPath:'text?from={!public_sender}',public_smsBody:'{"to":"{!to}","text":"{!message}"}',public_sender:'Shop'}],
   ['TestChat','API Key',{public_whatsappPath:'chat',public_whatsappBody:'{"to":"{!recipient}","name":"{!message}","one":"{!attachment1}"}'}],
   ['TestPayKey','Bearer',{public_merchant:'M1'}]] as const)
   await vault.create(tenant,owner,{name,label:name,protocol:'HTTPS',baseUrl:providerUrl,authType,headerName:authType==='API Key'?'X-Key':'',secret:'secret-'+name,configuration});
  await db.query("INSERT INTO md_system_definitions(tenant_id,kind,api_name,label,properties) VALUES($1,'connector-providers','TestPayConnector','Test Pay',$2)",[tenant,JSON.stringify({
   credentialName:'TestPayKey',providerType:'Card Terminal',operations:{
    Token:{method:'POST',path:'token',body:'{"merchant":"{!public_merchant}"}',outputs:{Session:'data.id'}},
    StartPayment:{before:'Token',method:'POST',path:'machines/{!DeviceId}/pay',body:'{"amount":"{!AmountMinor}","text":"{!AmountDecimal} {!Note}","note":"{!Note}","session":"{!Session}"}',
     headers:'X-Machine: {!DeviceId}',outputs:{PaymentId:'data.id',Status:'data.state'},results:{Paid:['DONE'],Failed:['STOPPED']}},
    CheckStatus:{method:'GET',path:'status/{!PaymentId}',outputs:{Status:'state',Tries:'tries'},results:{Paid:['DONE'],Failed:['STOPPED']}}}})]);
  // The main server only calls public https addresses: here its request is made as it makes it, and sent to the pretend one.
  t.mock.method(NamedCredentialService.prototype,'callout',async function(this:NamedCredentialService,_tenant:string,_user:string,config:Any,variables:Any,key:string){
   const item=(await vault.list(tenant,owner)).find(one=>one.id===config.namedCredentialId)!,bound=bindPublicHttpCredentialVariables(variables,item.configuration,[config.path,config.body,config.headers]);
   const ready=prepareFlowHttpRequest(config,bound);
   const secret='secret-'+item.name,headers:Record<string,string>=item.authType==='Bearer'?{authorization:'Bearer '+secret}
    :item.authType==='Basic'?{authorization:'Basic '+Buffer.from('me:'+secret).toString('base64')}:{[item.headerName]:secret};
   const method=String(config.method??'GET'),answer=await fetch(new URL(ready.path,providerUrl),{method,headers:{...headers,
    ...(method!=='GET'?{'idempotency-key':key}:{}),...(ready.body?{'content-type':'application/json'}:{})},...(ready.body?{body:ready.body}:{})});
   const body=await answer.text();
   if(!answer.ok)throw new CalloutRefused(answer.status,config.connectorOperation===true?body:'');
   return {status:answer.status,body};
  });
  // ---- guests ----
  await db.query("INSERT INTO md_profiles(tenant_id,api_name,label) VALUES($1,'Guest','Guest')",[tenant]);
  await db.query("UPDATE md_tenant_app_metadata SET guest_enabled=true,guest_page='pay',guest_profile='Guest' WHERE tenant_id=$1",[tenant]);

  // ---- the app: published pages, and one version folder made from them ----
  const own=(id:string,type:string,visible=true,properties:Any={})=>({id,type:'Custom:'+type,label:id,visible,region:'main',position:place(),
   properties:{libraryComponentId:type,navigatorName:id,...properties}});
  const page=(apiName:string,components:unknown[],pageType='App Page')=>({apiName,label:apiName,pageType,targetObject:'',recordMode:'View',
   layoutMode:'free-canvas',template:'Header and Main',canvasWidth:800,canvasHeight:2000,canvasFillColor:'#ffffff',status:'Active',devices:['Desktop'],
   activationAssignments:[{id:apiName,scope:'App Default',appId:APP,formFactors:['Desktop']}],components});
  const pageRuntime=new PageRuntime(db),ACTIONS=actionMix(APP,ids);
  await new TillPinService(db).set(tenant,owner,'4821');
  for(const item of [page('front',[...BUTTONS.map(([id,formula,object])=>button(id,formula,object)),own('NameBox','smart_textbox'),own('QtyBox','smart_textbox'),
    own('Approved','smart_label',false),own('Total','smart_label',true,{label:'=SUMIFS(BasketLine, Qty, Name, "Tea")'})]),
   ...MIX_PAGES.map((name,part)=>page(name,MIX.slice(part*MIX_SIZE,(part+1)*MIX_SIZE).map((formula,index)=>button('F'+(part*MIX_SIZE+index),
    '=ACTIONS(GETRECORD(Item, Name, "Tea", AS(i)), GETRECORD(Item, Name, "Coffee", AS(c)), GETRECORD(Item, Name, "tea towel", AS(n)), GETRECORD(Item, Name, "50% off_pie", AS(p)), INFOSCREEN('+formula+'))','Item')))),
   page('acts',[...[...ACTIONS,...waitMix].map(([id,formula,object])=>button(id,formula,object)),own('NameBox','smart_textbox'),own('QtyBox','smart_textbox'),own('Approved','smart_label',false)]),
   page('rows',[button('Point','=ACTIONS(GETRECORD(Item, Id, @record.Item, AS(p)), GETRECORD(KindsLine, Kinds, @recordId, AS(l)), CREATERECORD(Basket, Name, p.Name & l.Name, Total, p.Price))','Kinds')]),
   page('slip',[own('t','smart_label',true,{text:'Slip'})],'Print Template'),
   page('pay',[own('t','smart_label',true,{text:'Pay'})],'In-Screen Page')]){
   await pageRuntime.save(tenant,item.apiName,item,true);
   await pageRuntime.saveLayoutDraft(tenant,item.apiName,'Desktop',{...item,draftRevision:0},owner);
   await pageRuntime.publishLayout(tenant,item.apiName,'Desktop',undefined,owner,true);
  }
  const pages=Object.fromEntries(await Promise.all(['front','pay','acts','rows','slip',...MIX_PAGES].map(async name=>
   [name+'.Desktop',{...(await pageRuntime.metadata(tenant,name,'Desktop')),variant:'Desktop'}]as const))) as Record<string,Any>;
  const flowRuntime=new FlowRuntime(db,rbac,records),flows:Any[]=[];
  await db.query("INSERT INTO md_tenant_settings(tenant_id,setting_key,properties) VALUES($1,'business-calendar',$2) ON CONFLICT DO NOTHING",[tenant,JSON.stringify({timezone:'Europe/London',
   holidays:[{date:'2026-12-25'}],weeklyHours:{wednesday:{open:'09:00',close:'17:00'},friday:{open:'09:00',close:'17:00'},sunday:{closed:true}}})]);
  for(const draft of [...flowMix(),...formFlows()]){
   // A search the Flow Builder refuses to save can never reach a GO app.
   const saved=await flowRuntime.saveEditor(tenant,owner,draft.apiName,draft).then(()=>true,error=>{if(!draft.apiName.startsWith('Find'))throw Error(draft.apiName+': '+error.message);});
   if(!saved)continue;
   flows.push({...await flowRuntime.loadEditor(tenant,draft.apiName),active:true});
  }
  const converted=convertApp({tenant:{id:tenant},app:{id:appId,apiName:APP,label:APP},flows,...pages},{memory:true,version:1,tenantId:tenant,appId,
   schema:{objects:Object.fromEntries([...Object.entries(objects),['PermissionSet',[field('Name','Text(80)')]] as const]
    .map(([name,fields])=>[name,{label:name,fields:['Id',...fields]}]))}} as never);
  assert.equal(converted.status,'ok',JSON.stringify(converted.report.unsupportedGrouped));
  assert.deepEqual(converted.report.warnings.filter(line=>line.startsWith('ERROR')),[]);
  const bindings=(converted.packages.functions as Any).bindings as Record<string,{events?:Any}>;
  const ui=join(work,'ui');
  mkdirSync(join(ui,'assets'),{recursive:true});
  writeFileSync(join(ui,'index.html'),'<html data-go-app=""><base href="/"><title>App</title><script src="./assets/start.js"></script></html>');
  writeFileSync(join(ui,'assets','start.js'),'start()');
  const root=join(work,'apps'),folder=new GoAppFolder(root,tenant,appId),version=await folder.reserve(1);
  for(const name of ['manifest','ui','data','functions','permissions'] as const)await folder.write(version,name+'.json',JSON.stringify(converted.packages[name]));
  const built=await buildLiveApp(folder,version,{tenantId:tenant,appApi:APP,title:APP,pages:Object.values(pages),objects:await definitions.list(tenant) as never,
   events:Object.fromEntries(Object.entries(bindings).filter(([,item])=>item.events).map(([key,item])=>[key,item.events!]))},
   {uiDir:ui,live:{pages:pageRuntime,apps:new AppRuntime(db),db}} as never);
  await folder.finish(version,{version,appApi:APP,tenantId:tenant,appId,appVersion:1,builtAt:''});
  assert.deepEqual(built.issues,[]);

  // ---- both servers ----
  main=createSystemServer(db).listen(0,'127.0.0.1');
  await once(main,'listening');
  const mainBase='http://127.0.0.1:'+(main.address() as {port:number}).port;
  const runtimeDir=new URL('../../go-runtime/',import.meta.url).pathname,program=join(work,'go-runtime'),port=await freePort();
  execFileSync('go',['build','-ldflags','-X github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine.testCallouts=on','-o',program,'./cmd/go-runtime'],{cwd:runtimeDir,stdio:'pipe'});
  runtime=spawn(program,[],{env:{...process.env,GO_PUBLISH_ROOT:root,DATABASE_URL:isolated.toString(),PORT:String(port)},stdio:['ignore','pipe','pipe']});
  for(const stream of [runtime.stdout!,runtime.stderr!])stream.on('data',chunk=>{log+=chunk;});
  const goBase='http://127.0.0.1:'+port;
  for(const end=Date.now()+30_000;;await new Promise(done=>setTimeout(done,100))){
   const health=await fetch(goBase+'/healthz').then(answer=>answer.json() as Promise<Any>,()=>null);
   if(health){assert.equal(health.apps,1,'the app did not load\n'+log);break;}
   assert.ok(Date.now()<end&&runtime.exitCode===null,'the Go server did not start\n'+log);
  }
  const signIn=async(email:string)=>{
   const answer=await fetch(mainBase+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({tenantSlug:'parity',email,password})});
   assert.equal(answer.status,200,await answer.clone().text());
   return String((await answer.json() as Any).access_token);
  };
  const token=await signIn('owner@example.test'),viewer=await signIn('viewer@example.test');
  // The database may give a page's settings in another order, and then the same page has another build number:
  // each server is asked with its own (node's number -> Go's).
  const goBuild=new Map<string,string>();
  const ask=async(base:string,method:string,path:string,given?:unknown,as=token)=>{
   const own=base===goBase&&goBuild.get(String((given as Any)?.buildId)),body=own?{...given as Any,buildId:own}:given;
   const answer=await fetch(base+path,{method,headers:{authorization:'Bearer '+as,'content-type':'application/json'},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:answer.status,body:await answer.json().catch(()=>null) as Any};
  };
  const both=async(method:string,path:string,body?:unknown,as=token)=>Promise.all([
   ask(mainBase,method,'/api'+path,body,as),ask(goBase,method,'/api/go/ui'+path,body,as)]);
  /** Ids and times differ between two saves of the same thing; everything else must not. */
  const plain=(value:unknown):unknown=>JSON.parse(JSON.stringify(value,(name,item)=>
   ['CreatedAt','LastModifiedDate'].includes(name)?typeof item:item??null));
  const known=(row:Any)=>Object.fromEntries(Object.entries(row).filter(([,value])=>value!==null&&value!=='').sort(([a],[b])=>a.localeCompare(b)));

  await t.test('lists: every filter gives the same rows, in the same order',async()=>{
   const filters:Any[][]=[[],...([['Name','eq','Tea'],['Name','ne','Tea'],['Name','contains','tea'],['Name','startsWith','50%'],['Name','contains','_'],
    ['Kind','isBlank',''],['Kind','isNotBlank',''],['Kind','in',['Food','Drink']],['Price','gt','3.2'],['Price','lte','3.2'],['Price','eq','4'],
    ['Stock','lt','10'],['Stock','isBlank',''],['Active','eq','true'],['Active','eq','false'],['Active','ne','true'],
    ['Made','eq','2026-12-24'],['Made','lt','2026-12-01'],['Made','isBlank',''],
    ['Sold','eq','2026-12-24'],['Sold','ne','2026-12-24'],['Sold','lt','2026-12-24'],['Sold','lte','2026-12-24'],['Sold','gt','2026-12-24'],['Sold','gte','2026-12-24'],
    ['Id','eq',ids.Cake],['Id','in',[ids.Tea,ids.Cake]]] as const).map(([field_,operator,value])=>[{field:field_,operator,value}]),
    [{field:'Kind',operator:'eq',value:'Drink'},{field:'Price',operator:'gt',value:'3'}]];
   for(const list of filters){
    const query='limit=100'+(list.length?'&filters='+encodeURIComponent(JSON.stringify(list)):'');
    const [node,own]=await both('GET','/records/Item?'+query);
    const what=JSON.stringify(list);
    assert.equal(own.status,node.status,what+' '+JSON.stringify(own.body));
    assert.equal(own.body.total,node.body.total,what);
    assert.deepEqual(own.body.records.map(known).map(plain),node.body.records.map(known).map(plain),what);
   }
  });
  await t.test('lists: logic, search, sorting, related lists, saved views and rights as records',async()=>{
   const f=(field_:string,operator:string,value:unknown)=>({field:field_,operator,value}),json=(value:unknown)=>JSON.stringify(value);
   await db.query("INSERT INTO md_search_layout_fields(tenant_id,object_api,field_api) SELECT $1,'Item',x FROM unnest(ARRAY['Name','Kind']) x ON CONFLICT DO NOTHING",[tenant]);
   const three=json([f('Kind','eq','Drink'),f('Price','gt','5'),f('Name','contains','tea')]);
   const view=(await ask(mainBase,'POST','/api/records/Item/list-views',{label:'Dear drinks',visibility:'all',scope:'my',columns:['Name','Price'],
    filters:[f('Price','gt','2'),f('Kind','in',['Drink','Food'])],filterLogic:'1 AND 2',sortField:'Price',sortDirection:'desc'})).body;
   const lists:Array<[string,Record<string,string>]>=[
    ...['1 AND 2 OR 3','1 AND (2 OR 3)','(1 OR 2) AND 3','1 or 2 or 3','1 AND 2','1 AND 1 AND 2','(1 AND 2','1 XOR 2 AND 3','4 AND 1 AND 2',''].map(filterLogic=>['Item',{filters:three,filterLogic}]as[string,Record<string,string>]),
    ['Item',{filterLogic:'1'}],['Item',{filters:'nope'}],['Item',{filters:json([f('Name','like','x')])}],['Item',{filters:json([f('Nope','eq','x')])}],['Item',{filters:json([f('Kind','isBlank','x')])}],
    ...['Name','Price','Stock','Active','Made','Sold','Kind'].flatMap(sortField=>['asc','desc'].map(sortDirection=>['Item',{sortField,sortDirection}]as[string,Record<string,string>])),
    ['Item',{sortField:'Nope'}],['Item',{sortDirection:'up'}],['Item',{limit:'0'}],['Item',{limit:'2',offset:'1'}],['Item',{limit:'x'}],
    ['Item',{search:'tea'}],['Item',{search:'te',searchPrefix:'1'}],['Item',{search:'dr co',searchPrefix:'1'}],['Item',{search:'drink -coffee'}],['Item',{search:'zzz'}],['Item',{search:'tea',sortField:'Price'}],['Item',{search:'tea',searchPrefix:'2'}],['Item',{search:'!!',searchPrefix:'1'}],
    ['Item',{filterField:'Kind',filterValue:'Food'}],['Item',{filterField:'Price',filterValue:'4'}],['Item',{filterField:'Price',filterValue:'x'}],['Item',{filterField:'Kind'}],['Item',{filterField:'Kind',filterValue:'Food',filterOperator:'Includes'}],
    ['Item',{viewId:view.id??view.view?.id}],['Item',{viewId:view.id??view.view?.id,sortField:'Name'}],['Item',{viewId:'x'}],['Item',{viewId:ids.Tea}],
    ...['@today','@yesterday','@this_week','@last_month','@this_month','@next_year','@this_year','@someday'].flatMap(day=>['eq','gte','ne','contains'].map(operator=>['Item',{filters:json([f('Made',operator,day)])}]as[string,Record<string,string>])),
    ['Item',{filters:json([f('Name','eq','@today')])}],['Item',{filters:json([f('Price','eq','@today')])}],['Item',{filters:json([f('Name','matches','*tea*')])}],['Item',{filters:json([f('Name','matches','50% off~_pie')])}],['Item',{filters:json([f('Price','matches','4*')])}],
    ['Item',{filters:json([f('Price','eq','abc')])}],['Item',{filters:json([f('Made','lt','abc')])}],['Item',{filters:json([f('Price','in',['4','7'])])}],['Item',{filters:json([f('Kind','in',[])])}],['Item',{filters:json([f('Kind','eq',['Food'])])}],
    ['Item',{filters:json([f('Id','eq','x')])}],['Item',{filters:json([f('Id','ne',ids.Tea!)])}],['Item',{filters:json([f('Id','gt',ids.Tea!)])}],['Item',{filters:json([f('Id','isBlank','')])}],['Item',{filters:json([f('CreatedAt','gte','@today')])}],
    ['Kinds',{filters:json([f('Double','gt','3')])}],['Kinds',{filters:json([f('Double','isBlank','')])}],['Kinds',{filters:json([f('Tags','includes','x')])}],['Kinds',{filters:json([f('Tags','excludes','x;z')])}],['Kinds',{filters:json([f('Tags','includes','x;x')])}],
    ['Kinds',{filters:json([f('Secret','eq','hush')])}],['Kinds',{filters:json([f('Item.Kind','eq','Drink')])}],['Kinds',{filters:json([f('Item.Price','lt','3'),f('Yes','eq','true')]),filterLogic:'1 OR 2'}],['Kinds',{filters:json([f('Mail.Name','eq','x')])}],
    ['Kinds',{relatedField:'Item',relatedId:ids.Tea!}],['Kinds',{relatedField:'Item',relatedId:ids.Cake!,sortField:'No',sortDirection:'desc'}],['Kinds',{relatedField:'Item'}],['Kinds',{relatedField:'Mail',relatedId:ids.Tea!}],['Kinds',{relatedField:'Item',relatedId:'00000000-0000-4000-8000-000000000000'}],
    ['Kinds',{filterField:'Tags',filterValue:'x;z',filterOperator:'Includes'}],['Kinds',{filterField:'Tags',filterValue:'q',filterOperator:'Includes'}],['Kinds',{filterField:'Tags',filterValue:'x',filterOperator:'Excludes'}],['Kinds',{sortField:'Hour'}],['Kinds',{sortField:'Item'}],['Kinds',{sortField:'Place'}],
    ['PermissionSet',{}],['PermissionSet',{sortField:'Name',sortDirection:'desc'}],['PermissionSet',{search:'own'}],['PermissionSet',{filters:json([f('Name','eq','owner')])}],['PermissionSet',{sortField:'Nope'}],
    ['CustomPermission',{}],['UserPermissionSet',{}],['UserPermissionSet',{relatedField:'User',relatedId:owner}],['PermissionSetCustomPermission',{}],
    ['ObjectAccess',{filters:json([f('Object','eq','Item')])}],['ObjectAccess',{filters:json([f('Object','startsWith','I'),f('Read','eq','true')]),sortField:'PermissionSet'}],['FieldAccess',{filters:json([f('Object','eq','Item'),f('Edit','eq','false')]),limit:'100'}],['FieldAccess',{limit:'3',offset:'2'}],
    ['User',{}],['Nope',{}]];
   const differs:string[]=[];
   for(const [object,query] of lists)for(const as of [token,viewer]){
    const [node,own]=await both('GET','/records/'+object+'?'+new URLSearchParams(query),undefined,as);
    const said=({status,body}:{status:number;body:Any})=>status===200?JSON.stringify([body.total,body.records.map(known).map(plain)]):'refused';
    if(said(node)!==said(own))differs.push([as===token?'owner':'viewer',object,json(query)].join(' ')+'\n   node '+node.status+' '+(node.body?.detail??'')+said(node).slice(0,600)+'\n   go   '+own.status+' '+(own.body?.error??'')+said(own).slice(0,600));
   }
   // Page after page, from the last row seen, in every order. (Without a sort the main server gives the last row of a page twice.)
   for(const [object,query] of [['Item',{sortField:'Price'}],['Item',{sortField:'Kind',sortDirection:'desc'}],['Item',{sortField:'Sold',sortDirection:'desc'}],['Item',{search:'tea'}],['FieldAccess',{}],['FieldAccess',{sortField:'Field'}],['PermissionSet',{}]] as Array<[string,Record<string,string>]>){
    const pages=await Promise.all([[mainBase,'/api'],[goBase,'/api/go/ui']].map(async([base,start])=>{
     const seen:string[]=[];
     for(let cursor='',round=0;round<60;round++){
      const {body}=await ask(base!,'GET',start+'/records/'+object+'?'+new URLSearchParams({limit:object==='Item'?'2':'9',...query,...(cursor?{cursor}:{})}));
      seen.push(...(body.records??[]).map((row:Any)=>row.Id));
      if(!(cursor=body.records?.length?body.nextCursor??'':''))break;
     }
     return seen.join();
    }));
    if(pages[0]!==pages[1])differs.push('pages of '+object+' '+json(query)+'\n   node '+pages[0]+'\n   go   '+pages[1]);
   }
   if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT.replace('.txt','-lists.txt'),differs.join('\n')+'\n'+log);
   assert.deepEqual(differs,[],differs.length+' lists differ');
  });
  await t.test('a filter through a lookup compares numbers as numbers',async()=>{
   for(const [Name,Total] of [['Nine',9],['Ten',10],['Hundred',100.5]] as const){
    const basket=await records.create(tenant,owner,'Basket',{Name,Total,Open:Total>9});
    await records.create(tenant,owner,'BasketLine',{Name,Basket:basket,Qty:1} as never);
   }
   for(const [name,operator,value] of [['Basket.Total','gt','9'],['Basket.Total','lte','10'],['Basket.Total','eq','10.0'],['Basket.Total','ne','10'],
    ['Basket.Name','eq','Ten'],['Basket.Name','contains','n'],['Basket.Open','eq','true'],['Basket.Name','isBlank','']]){
    const [node,own]=await both('GET','/records/BasketLine?limit=100&filters='+encodeURIComponent(JSON.stringify([{field:name,operator,value}])));
    assert.equal(own.status,node.status,name+JSON.stringify([node.body,own.body]));
    if(node.status===200)assert.deepEqual(own.body.records.map((row:Any)=>row.Name),node.body.records.map((row:Any)=>row.Name),[name,operator,value].join(' '));
   }
  });
  await t.test('paging goes through every row once',async()=>{
   const seen:string[]=[];
   let cursor='';
   for(let round=0;round<5;round++){
    const {body}=await ask(goBase,'GET','/api/go/ui/records/Item?limit=2'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
    seen.push(...body.records.map((row:Any)=>row.Name));
    cursor=body.nextCursor??'';
    if(!cursor)break;
   }
   assert.deepEqual(seen,(await ask(mainBase,'GET','/api/records/Item?limit=100')).body.records.map((row:Any)=>row.Name));
  });
  await t.test('one page open: reads and totals together',async()=>{
   const [node,own]=await both('POST','/records-batch',{reads:[{object:'Item',query:'limit=1'},{object:'Nope',query:'limit=1'},{object:'Basket',query:'limit=5'}],
    totals:[{kind:'SUMIFS',object:'Item',field:'Price',criteria:[['Kind','Food']]},{kind:'COUNTIFS',object:'Item',field:'',criteria:[]},
     {kind:'AVERAGEIFS',object:'Item',field:'Price',criteria:[['Active','true']]},{kind:'MINIFS',object:'Item',field:'Price',criteria:[]},
     {kind:'MAXIFS',object:'Item',field:'Price',criteria:[['Kind','']]},{kind:'COUNTIFS',object:'Item',field:'',criteria:[['Name','*tea*']]},
     {kind:'COUNTIFS',object:'Item',field:'',criteria:[['Sold','2026-12-24']]},{kind:'NOPE',object:'Item',field:'',criteria:[]}]});
   assert.deepEqual(own.body.answers.map((answer:Any)=>[answer.ok,answer.data?.total]),node.body.answers.map((answer:Any)=>[answer.ok,answer.data?.total]));
   const round=(value:unknown)=>typeof value==='number'?Number(value.toFixed(6)):Object.keys(value as object);
   assert.deepEqual(own.body.totals.map(round),node.body.totals.map(round));
   for(const path of ['/records/Item/typed-aggregate/Price','/records/Item/aggregate?field=Price&filters='+encodeURIComponent('[{"field":"Kind","operator":"eq","value":"Drink"}]')]){
    const [a,b]=await both('GET',path);
    assert.equal(Number(b.body.sum),Number(a.body.sum),path);
   }
  });
  await t.test('saves: every kind of field, right and wrong values, new and changed',async()=>{
   await db.query("UPDATE md_field_definitions SET auto_number_scope_field='Item,Colour',auto_number_format='{Colour}-{Item.Name}-{0}' WHERE tenant_id=$1 AND object_api='Kinds' AND api_name='SeriesNo'",[tenant]);
   const asset=async(type:string,content:string)=>'asset:'+(await ask(mainBase,'POST','/api/media-assets',{name:'f',contentType:type,contentBase64:content})).body.id;
   const pdf=await asset('application/pdf',Buffer.from('%PDF-1.4\n1 0 obj\nendobj\n%%EOF').toString('base64'));
   const good:Any={Note:'Long\nnote',Rich:'<p onclick="x">Hi <b>you</b><script>bad()</script></p>',Mail:'a@b.co',Phone:'+44 20 7946 0958 x12',Site:'https://a.example/x',
    Colour:'Red',Free:'Other',Tags:'x;z',Num:12.345,Whole:3,Pct:12.5,Yes:false,Day:'2026-02-28',At:'2026-12-24T10:00:00+02:00',Hour:'09:30',Item:ids.Tea,Who:owner,
    Place:{latitude:51.5,longitude:-0.1},Home:{street:' 1 High St ',city:'London',postalCode:'N1'},Secret:'hush',Doc:pdf};
   const wrong:Array<[string,unknown]>=[['Name',null],['Name','longer than twelve'],['Name',5],['Note',7],['Mail','nope'],['Mail',''],['Phone','call me'],['Site','ftp://x'],['Colour','Blue'],
    ['Colour',''],['Tags','x;x'],['Tags','q'],['Tags',''],['Num','12'],['Num',123456],['Num',1.005],['Num',''],['Whole',2.5],['Pct',-3.333],['Yes','true'],['Yes',''],['Day','2026-02-30'],['Day','24/12/2026'],
    ['Day',''],['At','2026-12-24T10:00:00'],['At','2026-12-24'],['At','2026-12-24T10:00:00.5Z'],['Hour','25:00'],['Hour','23:59:59.5'],['Item','x'],['Item','00000000-0000-4000-8000-000000000000'],
    ['Who','00000000-0000-4000-8000-000000000000'],['No','K-1'],['Double',4],['Nope',1],['Place',{latitude:95,longitude:0}],['Place',{latitude:null,longitude:null}],['Place','x'],
    ['Home',{street:'x',planet:'Mars'}],['Home',{}],['Home',null],['Secret',''],['Secret',3],['Pic',pdf],['Pic','x'],['Doc','asset:00000000-0000-4000-8000-000000000000'],['OwnerId','x'],['OwnerId',owner],
    ['RecordTypeId','x'],['Rich','<img src="http://x/y.png">plain'],['Rich','a < b & c'],['Tags','z;x'],['Tags',null],['Free',''],['Num',-0.001],['Num',1e21]];
   const seen=(answer:{status:number;body:Any})=>{
    const row=answer.body?.record;
    return row?JSON.stringify(plain({...known(row),Id:'id',...(row.Home?{Home:known(row.Home)}:{})})):JSON.stringify([answer.body?.detail?400:answer.status,answer.body?.detail??answer.body?.error]);
   };
   const differs:string[]=[];
   // The two servers count on in one series: the second number is one more than the first.
   const next=(text:string)=>text.replace(/(\d+)$/,digits=>String(Number(digits)+1).padStart(digits.length,'0'));
   const numbers=async(name:string,values:Any)=>{
    const made=[await ask(mainBase,'POST','/api/records/Kinds',{Name:name+' m',...values}),await ask(goBase,'POST','/api/go/ui/records/Kinds',{Name:name+' g',...values})];
    const [a,b]=made.map(answer=>answer.body?.record);
    if(a&&b){for(const no of ['No','YearNo','SeriesNo'])if(next(String(a[no]))!==String(b[no]))differs.push(name+' '+no+': '+a[no]+' then '+b[no]);b.Name=a.Name;for(const no of ['No','YearNo','SeriesNo'])b[no]=a[no];}
    const [x,y]=made.map(answer=>seen(answer));
    if(x!==y)differs.push('new '+name+' '+JSON.stringify(values)+'\n   node '+x+'\n   go   '+y);
    return made;
   };
   await numbers('all',good);
   // {Item.Name}: a field of the linked record in the number (the till's code on a sale).
   const linked=(await numbers('link',good)).map(answer=>String(answer.body?.record?.SeriesNo));
   assert.match(linked[0]!,/^Red-Tea-\d+$/);
   await numbers('few',{});
   await numbers('green',{Colour:'Green',Item:ids.Cake});
   await numbers('green2',{Colour:'Green',Item:ids.Cake});
   for(const [index,[name,value]] of wrong.entries())await numbers('w'+index,{[name]:value});
   for(const [index,text] of RICH_TEXT.entries())await numbers('r'+index,{Rich:text});
   for(const base of [mainBase+'/api',goBase+'/api/go/ui']){ // a second record of the same name is refused
    const [first,second]=[await ask(base,'POST','/records/Kinds',{Name:'twice'+base.length}),await ask(base,'POST','/records/Kinds',{Name:'TWICE'+base.length})];
    differs.push(...first.status===200||first.status===201?[]:['first '+JSON.stringify(first.body)],...second.status===409?[]:['second '+second.status+JSON.stringify(second.body)]);
   }
   const [main_,go_]=await numbers('change',good);
   for(const [name,value] of [...wrong,...Object.entries(good)]){
    const one=await ask(mainBase,'PATCH','/api/records/Kinds/'+main_!.body.id,{[name]:value}),two=await ask(goBase,'PATCH','/api/go/ui/records/Kinds/'+go_!.body.id,{[name]:value});
    for(const answer of [one,two])if(answer.body?.record)for(const no of ['Name','No','YearNo','SeriesNo'])answer.body.record[no]=no;
    const [x,y]=[one,two].map(answer=>seen(answer));
    if(x!==y)differs.push('change '+name+' to '+JSON.stringify(value)+'\n   node '+x+'\n   go   '+y);
   }
   if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT.replace('.txt','-kinds.txt'),differs.join('\n')+'\n'+log);
   assert.deepEqual(differs,[],differs.length+' saves differ');
  });
  await t.test('a person sees and changes only what their rights allow, on both',async()=>{
   for(const [method,path,body] of [['GET','/records/Item?limit=5'],['GET','/records/Basket?limit=5'],['GET','/records/Item/typed-aggregate/Price'],
    ['POST','/records/Item',{Name:'x'}],['PATCH','/records/Item/'+ids.Tea,{Name:'x'}],['DELETE','/records/Item/'+ids.Tea],
    ['POST','/records-transaction',{writes:[{op:'create',object:'Basket',values:{Name:'x'}}]}]] as Array<[string,string,unknown?]>){
    const [node,own]=await both(method,path,body,viewer);
    assert.equal(own.status<300,node.status<300,method+' '+path+' '+node.status+' '+own.status+' '+JSON.stringify(own.body));
    if(node.status<300)assert.deepEqual(own.body.records.map(known).map(plain),node.body.records.map(known).map(plain));
    else assert.equal(typeof own.body.error,'string','the app shows the words');
   }
   assert.equal((await ask(goBase,'GET','/api/go/ui/records/Item',undefined,'nobody')).status,401);
  });
  await t.test('saves: one record, and many together or not at all',async()=>{
   const values={Name:'Pen',Price:1.2,Stock:3,Active:true,Made:'2026-12-24',Sold:'2026-12-24T10:00:00.000Z'};
   const [node,own]=await both('POST','/records/Item',values);
   const bare=(row:Any)=>plain({...known(row),Id:'id'});
   assert.deepEqual(bare(own.body.record),bare(node.body.record));
   for(const [answer,base] of [[node,mainBase+'/api'],[own,goBase+'/api/go/ui']] as const){
    const at='/records/Item/'+answer.body.id;
    const changed=await ask(base,'PATCH',at,{Price:2,Kind:null});
    assert.equal(changed.body.record.Price,2);
    assert.equal((await ask(base,'DELETE',at)).status,204);
   }
   const before=(await ask(mainBase,'GET','/api/records/Basket?limit=1')).body.total;
   const writes=[{op:'create',object:'Basket',values:{Name:'B'}},{op:'create',object:'BasketLine',values:{Name:'L',Basket:{$ref:0},Qty:1}},
    {op:'update',object:'Basket',id:{$ref:0},values:{Total:9}}];
   for(const answer of await both('POST','/records-transaction',{writes})){
    assert.equal(answer.status,200,JSON.stringify(answer.body));
    const line=(await ask(mainBase,'GET','/api/records/BasketLine/'+answer.body.ids[1])).body.record;
    assert.equal(line.Basket,answer.body.ids[0]);
   }
   for(const answer of await both('POST','/records-transaction',{writes:[...writes,{op:'update',object:'Item',id:'00000000-0000-4000-8000-000000000000',values:{Price:1}}]}))
    assert.ok(answer.status>=400);
   assert.equal((await ask(mainBase,'GET','/api/records/Basket?limit=1')).body.total,before+2,'the failed saves left nothing');
  });

  const at='/apps/'+APP,SESSION='99999999-9999-4999-8999-999999999999';
  const opened=async(path:string)=>{
   const [node,go]=await both('GET',at+path);
   assert.equal(go.status,node.status,path+JSON.stringify(go.body).slice(0,300));
   return [node.body,go.body] as const;
  };
  let buildId='';
  await t.test('the same page, layout and code file on both',async()=>{
   for(const path of ['/pages/front?formFactor=Desktop&viewportWidth=1440&script=1','/pages/front?formFactor=Mobile&viewportWidth=390&script=1',
    '/home-page?formFactor=Desktop&viewportWidth=1440&script=1','/in-screen-pages/pay?formFactor=Desktop&viewportWidth=900&script=1']){
    const [node,go]=await opened(path);
    assert.deepEqual(go.page,node.page,path);
    assert.ok(go.script&&node.script,path+JSON.stringify(node).slice(0,300));
    goBuild.set(node.script.buildId,go.script.buildId);
    assert.match(go.script.ticket,/^[A-Za-z0-9_-]{43}$/);
    const code=await Promise.all([fetch(mainBase+'/api/page-builds/'+APP+'/'+node.script.buildId+'.js'),
     fetch(goBase+'/api/go/ui/page-builds/'+APP+'/'+go.script.buildId+'.js')]);
    const sorted=(text:string)=>[...text].sort().join('');
    assert.equal(sorted(await code[1]!.text()),sorted(await code[0]!.text()));
    if(path.startsWith('/pages/front'))buildId=node.script.buildId;
   }
   for(const path of ['/pages/none?formFactor=Desktop','/in-screen-pages/pay?formFactor=Tablet','/in-screen-pages/front?formFactor=Desktop','/pages/front?formFactor=Watch']){
    const [node,go]=await both('GET',at+path);
    assert.ok(node.status>=400&&go.status>=400,path);
   }
   assert.equal((await ask(goBase,'GET','/api/go/ui'+at+'/pages/front',undefined,'nobody')).status,401);
  });
  const picked=(name:string,Value:unknown)=>({[name]:{Id:'',Name:String(Value),Text:String(Value),Field:'',Value}});
  const tap=(name:string,recordId?:string,rowObject='',more:Any={})=>({buildId,key:name+':click',live:{batch:'0000abcd'},
   request:{sessionId:SESSION,state:{collectionSelections:{...picked('NameBox','zed'),...picked('QtyBox',3)},...more},rowObject,
    event:{recordId},timeZone:'UTC'}});
  const stock=async()=>(await ask(mainBase,'GET','/api/records/Item?limit=100')).body.records as Any[];
  const reset=async(rows:Any[])=>{for(const row of rows)await records.update(tenant,owner,'Item',row.Id,{Price:row.Price,Stock:row.Stock??null});};
  const forget=()=>db.query('DELETE FROM md_page_session_values');
  const run=async(request:unknown)=>{
   const start=await stock();
   await forget();
   const node=await ask(mainBase,'POST','/api'+at+'/page-code/execute',request),afterNode=await stock();
   await reset(start);await forget();
   const go=await ask(goBase,'POST','/api/go/ui'+at+'/page-code/execute',request),afterGo=await stock();
   await reset(start);
   const rows=(list:Any[])=>list.map(known).map(({LastModifiedDate:_,...row})=>row);
   assert.deepEqual(rows(afterGo),rows(afterNode),'the same saves');
   return [node.body,go.body] as const;
  };
  // New rows have their own Ids: a line's Basket is compared by its place in the answer.
  const shape=(changes:Any[])=>{const made=changes.map(change=>change.record.Id);
   return changes.map(({objectApiName,operation,record})=>[objectApiName,operation,plain(Object.fromEntries(Object.entries(known(record))
    .map(([key,value])=>[key,operation==='create'&&made.includes(value)?'#'+made.indexOf(value):value])))]);};
  for(const [name,,object] of BUTTONS)await t.test('button '+name+' does the same on both',async()=>{
   const [node,go]=await run(tap(name,object?ids.Tea:undefined,object??''));
   assert.equal(go.ok,node.ok,JSON.stringify([node,go]));
   if(!node.ok){assert.equal(typeof go.error,'string');return;}
   assert.deepEqual(shape(go.changes),shape(node.changes));
   assert.deepEqual(go.effects,node.effects);
   assert.deepEqual(go.state,node.state);
  });
  await t.test('rows held for what is on screen: read by name, and left alone by a tap',async()=>{
   const [node,own]=await opened('/pages/rows?formFactor=Desktop&viewportWidth=1440&script=1');
   goBuild.set(node.script.buildId,own.script.buildId);
   // The item is set afterwards: this object numbers its records per item.
   const shownRow=async(Name:string,Item:string)=>{const id=String(await records.create(tenant,owner,'Kinds',{Name} as never));await records.update(tenant,owner,'Kinds',id,{Item} as never);return id;};
   const first=await shownRow('ShownA',ids.Tea!),second=await shownRow('ShownB',ids.Cake!);
   await records.create(tenant,owner,'KindsLine',{Name:'a line',Kinds:first,Qty:1} as never);
   const shown={Kinds:[first,second],'Kinds.Item':[ids.Tea,ids.Cake]},request={sessionId:'11111111-2222-4333-8444-555555555555',state:{},rowObject:'Kinds',shown};
   const full=await ask(mainBase,'POST','/api'+at+'/page-code/sets',{buildId:node.script.buildId,request}),keys=Object.keys(full.body.sets);
   assert.equal(keys.length,2,JSON.stringify(keys));
   const said=(answer:{body:Any})=>text2(plain(Object.fromEntries(Object.entries(answer.body.sets as Record<string,Any>).map(([key,set])=>[key,{complete:set.complete,rows:set.rows.map(known)}]))));
   const sets=keys.map(key=>({key,criteria:[]}));
   for(const [what,body] of [['all',{request}],['one object',{shownOnly:true,request:{...request,shown:{Kinds:[first]}}}],['what they point at',{shownOnly:true,request:{...request,shown:{'Kinds.Item':[ids.Cake]}}}],
    ['none',{shownOnly:true,request:{...request,shown:{}}}]] as const){
    const [a,b]=await both('POST',at+'/page-code/sets',{buildId:node.script.buildId,sets,...body});
    assert.equal(said(b),said(a),what);
   }
   const point={buildId:node.script.buildId,key:'Point:click',live:{batch:'0000abcd'},sets,request:{...request,shown:{Kinds:[first,second]},event:{recordId:first}}};
   // The main server's answer carries only the lists a tap could change (none here: a Basket is no list of this page); the Go
   // server still sends every list, changed or not. What the page then holds is the same; asked for every list, so are the answers.
   const short=await ask(mainBase,'POST','/api'+at+'/page-code/execute',point);
   assert.deepEqual([short.body.ok,Object.keys(short.body.sets)],[true,[]]);
   const answers=[await ask(mainBase,'POST','/api'+at+'/page-code/execute',{...point,allSets:true}),await ask(goBase,'POST','/api/go/ui'+at+'/page-code/execute',point)];
   assert.deepEqual(answers.map(answer=>[answer.body.ok,Object.keys(answer.body.sets).length]),[[true,1],[true,1]],JSON.stringify(answers.map(answer=>answer.body)));
   assert.equal(said(answers[1]!),said(answers[0]!));
   await records.removeMany(tenant,owner,'KindsLine',((await records.list(tenant,owner,'KindsLine',100,0) as Any).records as Any[]).filter(row=>row.Name==='a line').map(row=>row.Id));
   await records.removeMany(tenant,owner,'Kinds',[first,second]);
  });
  await t.test('every action formula, alone and inside others, does the same on both',async()=>{
   const [node]=await opened('/pages/acts?formFactor=Desktop&viewportWidth=1440&script=1'),wrong:string[]=[];
   goBuild.set(node.script.buildId,(await opened('/pages/acts?formFactor=Desktop&viewportWidth=1440&script=1'))[1].script.buildId);
   const empty=async()=>{
    for(const object of ['BasketLine','Basket']){
     const rows=(await records.list(tenant,owner,object,100,0) as Any).records as Any[];
     if(rows.length)await records.removeMany(tenant,owner,object,rows.map(row=>row.Id));
    }
    const names=new Set(Object.values(ids)),extra=((await records.list(tenant,owner,'Item',100,0) as Any).records as Any[]).filter(row=>!names.has(row.Id));
    if(extra.length)await records.removeMany(tenant,owner,'Item',extra.map(row=>row.Id));
    await db.query('UPDATE md_users SET till_pin_failures=0,till_pin_locked_until=NULL WHERE tenant_id=$1',[tenant]);
    await db.query("DELETE FROM md_permission_rules WHERE tenant_id=$1 AND resource='CustomPermission:Mix_Right'",[tenant]);
    await db.query("DELETE FROM md_custom_permission_definitions WHERE tenant_id=$1 AND name='Mix_Right'",[tenant]);
    for(const item of ITEMS)await records.update(tenant,owner,'Item',ids[item.Name],{...item} as never);
    await forget();
   };
   /** The same text for the same value: names in order, ids and times out. */
   const text=(value:unknown):string=>JSON.stringify(plain(value),(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)
    ?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:1)):item);
   let before=new Set<string>();
   const kept=async()=>(await Promise.all(['Item','Basket','BasketLine'].map(object=>records.list(tenant,owner,object,100,0) as Promise<Any>)))
    .flatMap(list=>list.records.map(({Id:_,OwnerId:_o,Basket:_b,...row}:Any)=>text(row))).filter(row=>!before.has(row)).sort();
   /** Made and removed in the same tap: nothing for the page to show. */
   const lasting=(changes:Any[])=>{
    const gone=new Set(changes.filter(change=>change.operation==='delete').map(change=>change.record.Id));
    return changes.filter(change=>!gone.has(change.record.Id)||change.operation==='delete'&&there.has(change.record.Id))
     .map(change=>change.operation==='delete'?{...change,record:{}}:change);
   };
   // A guest link is new each time: its place and its form are what must be the same.
   const there=new Set(Object.values(ids));
   const told=(body:Any)=>texts(body).replaceAll(mainBase,'SITE').replaceAll(goBase,'SITE').replace(/\/guest\/[0-9a-f]{32}\.[\w-]{43}/g,'/guest/ID.SECRET');
   const texts=(body:Any)=>text(body?.ok?{changes:shape(lasting(body.changes)),effects:body.effects,state:body.state,error:body.error}
    :{ok:body?.ok,error:body?.error,needs:body?.needs});
   for(const [name,formula,object,more] of ACTIONS){
    if(process.env.ACTION&&!name.startsWith(process.env.ACTION))continue;
    const one=tap(name,object?ids.Tea:undefined,object??''),request={...one,buildId:node.script.buildId,request:{...one.request,...more}};
    const said:string[]=[];
    for(const [base,prefix] of [[mainBase,'/api'],[goBase,'/api/go/ui']] as const){
     await empty();before=new Set();before=new Set(await kept());heard.length=0;asked=0;
     const answer=await ask(base,'POST',prefix+at+'/page-code/execute',request);
     said.push(told(answer.body)+(answer.body?.main?' LEFT TO THE MAIN SERVER':'')+' saved '+(await kept()).join()
      +(heard.length?' sent '+heard.map(one=>text(JSON.parse(one))).join():''));
    }
    if(said[0]!==said[1])wrong.push(name+' '+formula+'\n   node '+said[0]+'\n   go   '+said[1]);
   }
   await empty();
   // The steps after WAIT: each server keeps its own list of them; here their time comes at once.
   let later:((job:Any)=>Promise<unknown>)|undefined;
   registerScheduledActionWorker({register:(_type:string,run:(job:Any)=>Promise<unknown>)=>{later=run;}} as never,db,rbac,records,vault,flowRuntime);
   const passed=async()=>{
    const {rows}=await db.query<Any>("UPDATE md_scheduled_actions SET execute_at=now() WHERE tenant_id=$1 AND status='Pending' RETURNING job_id,scheduled_by",[tenant]);
    for(const row of rows)await later!({id:row.job_id,tenant_id:tenant,actor_user_id:row.scheduled_by,job_type:'scheduled.action'});
    if(!(await db.query("SELECT to_regclass('go_publish_scheduled_actions') AS made")).rows[0]!.made)return;
    await db.query('UPDATE go_publish_scheduled_actions SET run_at=now() WHERE done_at IS NULL');
    for(const end=Date.now()+15_000;Date.now()<end;await new Promise(done=>setTimeout(done,200))){
     const waiting=await db.query<Any>('SELECT error FROM go_publish_scheduled_actions WHERE done_at IS NULL OR error IS NOT NULL');
     if(!waiting.rows.length)return;
     const {error}=waiting.rows[0]!;
     if(error){await db.query('DELETE FROM go_publish_scheduled_actions');throw Error(error);}
    }
    throw Error('Go did not run the later steps');
   };
   for(const [name,formula,object] of waitMix){
    const one=tap(name,object?ids.Tea:undefined,object??''),request={...one,buildId:node.script.buildId,request:{...one.request,state:{}}};
    const said:string[]=[];
    for(const [base,prefix] of [[mainBase,'/api'],[goBase,'/api/go/ui']] as const){
     await empty();before=new Set();before=new Set(await kept());heard.length=0;
     const answer=await ask(base,'POST',prefix+at+'/page-code/execute',request),first=told(answer.body)+' saved '+(await kept()).join();
     const failed=await passed().then(()=>'',error=>' FAILED '+error.message);
     said.push(first+'\n        later '+(await kept()).join()+(heard.length?' sent '+heard.map(item=>text(JSON.parse(item))).join():'')+failed);
    }
    if(said[0]!==said[1])wrong.push(name+' '+formula+'\n   node '+said[0]+'\n   go   '+said[1]);
   }
   for(const {apiName} of flowMix()){
    const said:string[]=[];
    for(const [base,path] of [[mainBase,'/api/flows/'+apiName+'/execute'],[goBase,'/api/go/ui'+at+'/flows/'+apiName+'/execute']] as const){
     await empty();before=new Set();before=new Set(await kept());
     const {status,body}=await ask(base,'POST',path,{});
     said.push(text({ok:status<400,status:body?.status,error:body?.error})+' saved '+(await kept()).join());
    }
    if(said[0]!==said[1]||apiName==='NightlyTidy'&&!said[0]!.includes('Coffee'))wrong.push('FLOW '+apiName+'\n   node '+said[0]+'\n   go   '+said[1]);
   }
   await empty();
   if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT.replace('mix','acts'),wrong.join('\n'));
   assert.equal(wrong.length,0,wrong.length+' of '+ACTIONS.length+' differ:\n'+wrong.join('\n'));
  });
  await t.test('flows with forms: every form, answer and mistake gives the same on both',async()=>{
   const text=(value:unknown):string=>JSON.stringify(value,(name,item)=>['CreatedAt','LastModifiedDate','CreatedDate'].includes(name)?typeof item:item&&typeof item==='object'&&!Array.isArray(item)
    ?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:1)):item??null);
   /** An item's Id by its name, any other Id by the order it was first seen. */
   const names=()=>{const seen:string[]=[],items=new Map(Object.entries(ids).map(([name,id])=>[id,'@'+name]));
    return (said:string)=>said.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,id=>id===owner?'@owner':/^(?:0{8}|1{8})/.test(id)?id
     :items.get(id)??'#'+(seen.includes(id)?seen.indexOf(id):seen.push(id)-1)).replace(/"(?:waitUntil)":"[^"]+"/g,'"waitUntil":"a time"').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z(?<!T(?:09:30|23:59|00:00):\S+)/g,'a time');};
   // What the database itself says about a wrong number is its own wording, not the app's.
   const reason=(body:Any)=>String(body?.detail??body?.error).replace(/^(?:division by zero|invalid input syntax for type numeric.*|Expected a finite number)$/is,'not a number');
   const given=(value:unknown):unknown=>JSON.parse(JSON.stringify(value??{}).replace(/"@([^"]+)"/g,(all,name)=>ids[name]?JSON.stringify(ids[name]):all));
   const clear=async()=>{
    for(const object of ['BasketLine','Basket']){
     const rows=(await records.list(tenant,owner,object,100,0) as Any).records as Any[];
     if(rows.length)await records.removeMany(tenant,owner,object,rows.map(row=>row.Id));
    }
    for(const item of ITEMS)await records.update(tenant,owner,'Item',ids[item.Name],{...item} as never);
    await forget();
   };
   const kept=async(runId:string)=>{
    const rows=async(sql:string)=>(await db.query<Any>(sql,[tenant,runId])).rows;
    return {run:await rows('SELECT status,error_code,execution_context,wait_kind,wait_until IS NOT NULL AS waits,finished_at IS NOT NULL AS ended FROM md_flow_runs WHERE tenant_id=$1 AND id=$2'),
     inputs:await rows('SELECT api_name,value_text,data_type FROM md_flow_run_inputs WHERE tenant_id=$1 AND run_id=$2 ORDER BY 1'),
     at:await rows('SELECT current_element,history_elements,step_count FROM md_flow_interview_state WHERE tenant_id=$1 AND run_id=$2'),
     values:await rows('SELECT api_name,value_text,data_type FROM md_flow_interview_values WHERE tenant_id=$1 AND run_id=$2 ORDER BY 1'),
     loops:await rows('SELECT element_id,next_index FROM md_flow_interview_loop_state WHERE tenant_id=$1 AND run_id=$2 ORDER BY 1'),
     records:await rows('SELECT api_name,object_api,sort_order,record_id,is_collection FROM md_flow_interview_records WHERE tenant_id=$1 AND run_id=$2 ORDER BY 1,3'),
     fields:(await rows('SELECT api_name,sort_order,field_api,value_text,data_type FROM md_flow_interview_record_fields WHERE tenant_id=$1 AND run_id=$2 ORDER BY 1,2,3'))
      .map(row=>/^(?:CreatedAt|LastModifiedDate)$/.test(row.field_api)?{...row,value_text:'a time'}:row)};
   };
   // The main server's own worker would go on with a waiting flow; here its time comes at once.
   const waking=new FlowRuntime(db,rbac,records,undefined,async()=>{});
   const passed=async(base:string,runId:string)=>{
    await db.query("UPDATE md_flow_runs SET wait_until=now() WHERE tenant_id=$1 AND id=$2 AND status='waiting'",[tenant,runId]);
    if(base===mainBase){
     const {rows}=await db.query<Any>("SELECT started_by FROM md_flow_runs WHERE tenant_id=$1 AND id=$2",[tenant,runId]);
     await waking.resumeWaitingInterview(tenant,rows[0]!.started_by,runId,1);
     return;
    }
    await db.query("UPDATE go_publish_scheduled_actions SET run_at=now() WHERE done_at IS NULL");
    for(const end=Date.now()+15_000;Date.now()<end;await new Promise(done=>setTimeout(done,100))){
     const {rows}=await db.query<Any>('SELECT error FROM go_publish_scheduled_actions WHERE done_at IS NULL OR error IS NOT NULL');
     if(!rows.length)return;
     if(rows[0]!.error){await db.query('DELETE FROM go_publish_scheduled_actions');throw Error(rows[0]!.error);}
    }
    throw Error('Go did not go on');
   };
   let faults=0;
   const wrong:string[]=[],pin=(await import('../src/system-support/till-pin-service.js')).TillPinService;
   await new pin(db).set(tenant,owner,'4321');
   for(const run of formRuns){
    if(process.env.FLOW&&!run.flow.startsWith(process.env.FLOW)||run.flow.startsWith('Find')&&!flows.some(one=>one.apiName===run.flow))continue;
    const told:string[][]=[[],[]];
    for(const [server,[base,prefix]] of ([[mainBase,'/api'],[goBase,'/api/go/ui'+at]] as const).entries()){
     await clear();
     await db.query('UPDATE md_users SET till_pin_failures=0,till_pin_locked_until=NULL WHERE tenant_id=$1',[tenant]);
     const clean=names(),said=told[server]!;
     // A request number is used once: each server gets its own.
     const [mine,theirs]=['11111111-1111-4111-8111-11111111110','11111111-1111-4111-8111-11111111112'] as const;
     const own=JSON.parse(JSON.stringify(given(run.inputs)).replaceAll(mine,server?theirs:mine));
     const note=(what:string,answer:{status:number;body:Any})=>said.push(what+' '+(answer.status===200?text(answer.body):'refused '+reason(answer.body)));
     let answer=await ask(base,'POST',prefix+'/flows/'+run.flow+'/execute',own);
     // Only a flow this version does not have is left to the main server, as the page does.
     if(answer.body?.main&&run.flow==='NoSuchFlow')answer=await ask(mainBase,'POST','/api/flows/'+run.flow+'/execute',own);
     note('start',answer);
     const runId=String(answer.body?.interviewId??answer.body?.id??(await db.query<Any>('SELECT id FROM md_flow_runs WHERE tenant_id=$1 ORDER BY started_at DESC LIMIT 1',[tenant])).rows[0]?.id);
     for(const step of run.steps??[]){
      if(step==='later'){said.push('later '+await passed(base,runId).then(()=>'',error=>'FAILED '+error.message));}
      else{answer=await ask(base,'POST',prefix+'/flow-interviews/'+runId+'/next',given(step));note('next '+JSON.stringify(step).slice(0,90),answer);}
      said.push('  kept '+text(await kept(runId)));
     }
     if(run.flow!=='NoSuchFlow'&&run.flow!=='MyPin')said.push('  ended '+text(await kept(runId)));
     said.push('  saved '+(await Promise.all(['Item','Basket'].map(async object=>((await records.list(tenant,owner,object,100,0) as Any).records as Any[]).map(({Id:_,OwnerId:_o,...row})=>text(row)).sort().join())))
      .join(' | '));
     for(let index=0;index<said.length;index++)said[index]=clean(said[index]!).replace(/"error_code":"(?:invalid input syntax for type numeric[^}]*?|Expected a finite number|division by zero)",/gi,'"error_code":"not a number",').replaceAll(theirs,mine);
    }
    if(process.env.FLOW_SAY)console.log(run.flow+'\n'+told[0]!.join('\n').slice(0,90000));
    const first=told[0]!.findIndex((line,index)=>line!==told[1]![index]);
    // The main server cannot keep a picked record from one form to the next (it stores a date and an
    // internal mark it then refuses). A GO app goes on there.
    if(told[0]![first]?.endsWith('refused Invalid Flow record field value')){faults++;continue;}
    if(first>=0||told[0]!.length!==told[1]!.length)wrong.push(run.flow+' '+JSON.stringify(run.inputs??{}).slice(0,120)+' step '+first+'\n   before '+(told[0]![first-1]??'').slice(0,300)+'\n   node '+told[0]![first]+'\n   go   '+told[1]![first]);
   }
   // Someone without the right to a flow, and someone else's open form.
   for(const [server,[base,prefix]] of ([[mainBase,'/api'],[goBase,'/api/go/ui'+at]] as const).entries()){
    const refused=await ask(base,'POST',prefix+'/flows/Pages/execute',{},viewer),opened=(await ask(base,'POST',prefix+'/flows/Pages/execute',{})).body.interviewId;
    const other=await ask(base,'POST',prefix+'/flow-interviews/'+opened+'/next',{values:{A:'x'}},viewer);
    assert.deepEqual([refused.body?.detail??refused.body?.error,other.status===200],['Permission denied',false],'server '+server);
    if(server)assert.equal((await ask(base,'POST',prefix+'/flow-interviews/'+opened+'/next',{values:{A:'x'}})).status,200,'the form stays open for its owner');
    for(const id of ['x','00000000-0000-4000-8000-000000000000'])assert.notEqual((await ask(base,'POST',prefix+'/flow-interviews/'+id+'/next',{})).status,200);
   }
   if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT.replace('mix','flows'),wrong.join('\n'));
   assert.ok(process.env.FLOW||faults===3,'main server faults: '+faults);
   assert.equal(wrong.length,0,wrong.length+' of '+formRuns.length+' differ:\n'+wrong.join('\n').slice(0,20000));
  });
  await t.test('what a formula asks for after the tap: a person, a printer, a PDF, another screen',async()=>{
   const servers=[[mainBase,'/api'],[goBase,'/api/go/ui']] as const,said:unknown[][]=[[],[]];
   // The main server hides why a printer job is refused behind "SQL service unavailable" (503) and says it in
   // "detail"; Go says it plainly. The reason is what must be the same.
   const note=(server:number,what:string,answer:{status:number;body:Any},body:unknown=answer.body)=>said[server]!
    .push(answer.body?.detail?[what,400,{error:answer.body.detail}]:[what,answer.status,body]);
   // ---- SIGNIN ----
   const cook=await person('cook@example.test',[['App:'+APP,'read'],['Item','read']]);
   await new TillPinService(db).set(tenant,cook,'2468');
   const staffId=String(await records.create(tenant,owner,'StaffMember',{Name:'Sam',User:owner,Role:'Admin',Active:true,Pin:'1357'} as never));
   await new StaffPinService(db).set(tenant,staffId,'1357');
   const noRole=String(await records.create(tenant,owner,'StaffMember',{Name:'Nora',User:owner,Active:true,Pin:'1357'} as never));
   await new StaffPinService(db).set(tenant,noRole,'1357');
   const cookToken=String((await ask(mainBase,'POST','/api/me/staff-signin',{userId:cook,secret:'2468'})).body.access_token);
   for(const [server,[base,prefix]] of servers.entries()){
    const signIn=(userId:unknown,secret:unknown)=>ask(base,'POST',prefix+'/me/staff-signin',{userId,secret});
    for(const [who,secret] of [[cook,'1111'],[cook,'no such password'],['nobody','2468'],[ids.Tea,'2468'],[staffId,'0000'],[staffId,'word'],[cook,'']])
     note(server,'wrong '+secret,await signIn(who,secret));
    for(const secret of ['2468',password]){
     const answer=await signIn(cook,secret),me=await ask(mainBase,'GET','/api/auth/me',undefined,String(answer.body.access_token));
     note(server,'person',answer,{expires:Math.round(answer.body.expires_in/60),me:me.body?.email??me.body?.user?.email??Object.keys(me.body??{}),status:me.status});
     assert.equal((await ask(goBase,'GET','/api/go/ui/records/Item?limit=1',undefined,String(answer.body.access_token))).status,200,'a new sign-in works on both');
    }
    const staff=await signIn(staffId,'1357');
    note(server,'staff',staff,{...staff.body,kept:(await db.query('SELECT staff_name FROM md_session_staff WHERE tenant_id=$1',[tenant])).rows});
    await db.query('DELETE FROM md_session_staff WHERE tenant_id=$1',[tenant]);
    // Another login of the shop, and a person who may not sign in.
    const onCook=(id:string,secret:string)=>ask(base,'POST',prefix+'/me/staff-signin',{userId:id,secret},cookToken);
    for(const [id,secret] of [[staffId,'0000'],[staffId,'1357'],[noRole,'1357']] as const)note(server,'other login '+secret,await onCook(id,secret));
    assert.equal((await ask(mainBase,'GET','/api/auth/me',undefined,cookToken)).body.user.id,owner,'works as their own user');
    note(server,'a right of the owner',{status:(await ask(base,'GET',prefix+'/records/StaffMember?limit=1',undefined,cookToken)).status,body:null});
    await db.query('DELETE FROM md_session_staff WHERE tenant_id=$1',[tenant]);
    for(const values of [{Pin:'9999'},{PinSet:false},{Role:'Admin',User:cook}])
     note(server,'a cook changes '+JSON.stringify(values),await ask(base,'PATCH',prefix+'/records/StaffMember/'+staffId,values,cookToken));
    for(let wrong=0;wrong<6;wrong++)note(server,'locks',await signIn(cook,'1111'));
    for(let wrong=0;wrong<6;wrong++)note(server,'locks',await signIn(staffId,'1111'));
    await db.query('UPDATE md_users SET till_pin_failures=0,till_pin_locked_until=NULL WHERE tenant_id=$1',[tenant]);
    await db.query('UPDATE md_staff_pins SET failures=0,locked_until=NULL WHERE tenant_id=$1',[tenant]);
   }
   // ---- DEVICE on a network printer, CREATEPDF ----
   const printerKey='p'.repeat(30),tillKey='till-device-key-0001';
   await records.create(tenant,owner,'NamedDevice',{Name:'Kitchen',DeviceType:'Printer',DeviceId:printerKey,Connection:'Network',Active:true} as never);
   const pdf=Buffer.from('%PDF-1.4 a small one %%EOF').toString('base64');
   for(const [server,[base,prefix]] of servers.entries()){
    for(const body of [{key:printerKey,command:'Print',text:'Hello £5'},{key:printerKey,command:'open'},{key:printerKey,command:'dance'},{key:'short',command:'print'},
     {key:'q'.repeat(30),command:'print',text:'x'},{key:printerKey,command:'print',image:'AAAA'}])
     note(server,'printer '+body.command,await ask(base,'POST',prefix+'/action-formulas/device-job',body));
    note(server,'jobs',{status:0,body:(await db.query('DELETE FROM md_device_print_jobs WHERE tenant_id=$1 RETURNING key_hash,content,media_type,drawer,created_by',[tenant])).rows
     .map(row=>JSON.stringify(row)).sort()});
    for(const body of [{name:'slip/1.pdf',contentType:'application/pdf',contentBase64:pdf},{name:'x.pdf',contentType:'application/pdf',contentBase64:'AAAA'},{name:' ',contentType:'application/pdf',contentBase64:pdf}]){
     const answer=await ask(base,'POST',prefix+'/media-assets',body);
     note(server,'file',answer,{...answer.body,id:typeof answer.body.id,assetRef:answer.body.assetRef===('asset:'+answer.body.id)});
     if(answer.body.id){const kept=await ask(mainBase,'GET','/api/media-assets/'+answer.body.id);assert.equal(kept.body.contentBase64,pdf);}
    }
   }
   // ---- PAIRDISPLAY, PAIRGUEST, @Pages.Page.Component.Value, @Pages.Page.Sub, SCREEN(page, MultiPage, n) ----
   await records.create(tenant,owner,'NamedDevice',{Name:'Till 1',DeviceType:'POS Terminal',DeviceId:tillKey,Active:true} as never);
   for(const [server,[base,prefix]] of servers.entries()){
    const post=(path:string,body:unknown)=>ask(base,'POST',prefix+'/screens/'+path,body),screenKey='screen-key-number-000'+server;
    const started=await ask(mainBase,'POST','/api/auth/screen/start',{screenKey});
    assert.equal(started.status,200,JSON.stringify(started.body));
    const once=(body:Any)=>JSON.parse(JSON.stringify(body??null,(key,value)=>/^(id|.*At|expires.*)$/i.test(key)?typeof value:value));
    const steps:Array<[string,unknown]>=[['approve',{code:'0000',deviceKey:tillKey,appId:APP,pageApiName:'pay',name:'Front'}],
     ['approve',{code:started.body.code,deviceKey:tillKey,appId:APP,pageApiName:'pay',name:'Front'}],
     ['approve',{code:started.body.code,deviceKey:tillKey,appId:APP,pageApiName:'pay',name:'Front'}],['list',{deviceKey:tillKey}],['list',{deviceKey:'unknown-device-key-9'}],
     ['session',{deviceKey:tillKey,sessionId:SESSION}],['session',{deviceKey:tillKey,sessionId:'x'}],['tab',{deviceKey:tillKey,page:'pay',multiPage:'Pages',tab:2}],
     ['tab',{deviceKey:tillKey,page:'pay',multiPage:'Pages',tab:'x'}],['value',{deviceKey:tillKey,page:'pay',component:'t',property:'Value',value:'£5'}],
     ['value',{deviceKey:tillKey,page:'pay',component:'t',property:'Visible',value:false}],['value',{deviceKey:tillKey,page:'no page',component:'t',property:'Value',value:1}],
     ['run',{deviceKey:tillKey,page:'pay',sub:'ShowIt'}],['run',{deviceKey:tillKey,page:'pay',sub:'ShowIt'}],['current-session',{mirrorKey:tillKey}],['current-session',{mirrorKey:'none'}]];
    for(const [path,body] of steps){const answer=await post(path,body);note(server,path,answer,once(answer.body));}
    const shown=await ask(mainBase,'POST','/api/auth/screen/poll',{poll:started.body.poll});
    note(server,'the screen opens',shown,Object.keys(shown.body??{}).filter(key=>key!=='refresh_token').sort());
    const paired=(await post('list',{deviceKey:tillKey})).body.screens[0];
    for(const [path,body] of [['rename',{id:paired.id,name:'Window',deviceKey:tillKey}],['list',{deviceKey:tillKey}],['revoke',{id:paired.id,deviceKey:tillKey}],['revoke',{id:paired.id,deviceKey:tillKey}],['list',{deviceKey:tillKey}]] as const){
     const answer=await post(path,body);note(server,path,answer,once(answer.body));}
    const table=await ask(mainBase,'POST','/api/auth/screen/start',{screenKey:screenKey+'g'});
    const guest=await post('approve',{code:table.body.code,guestRecordId:ids.Tea,appId:APP,name:'Table 1'});
    note(server,'guest',guest,once(guest.body));
    const guests=await post('list',{guestRecordId:ids.Tea});note(server,'guests',guests,once(guests.body));
    await db.query('DELETE FROM md_screen_pairings WHERE tenant_id=$1',[tenant]);await db.query('DELETE FROM md_screen_devices WHERE tenant_id=$1',[tenant]);
   }
   const differ=said[0]!.flatMap((one,index)=>text2(one)===text2(said[1]![index])?[]:['node '+text2(one)+'\n go   '+text2(said[1]![index])]);
   assert.deepEqual([differ.length,said[1]!.length],[0,said[0]!.length],differ.join('\n'));
  });
  await t.test('every formula, alone and inside others, gives the same value on both',async()=>{
   const wrong:string[]=[],builds=await Promise.all(MIX_PAGES.map(async name=>
    {
    const [node,go]=await opened('/pages/'+name+'?formFactor=Desktop&viewportWidth=1440&script=1');
    goBuild.set(node.script.buildId,go.script.buildId);
    return node.script.buildId as string;
   }));
   // In three places of the world: a day starts and the clock moves at another moment. FORMULA_ZONES=all: each formula in each.
   const zones=['UTC','Europe/London','America/New_York'],every=process.env.FORMULA_ZONES==='all';
   const compare=async(place:number,round:number)=>{
    const formula=MIX[place]!,timeZone=zones[(place+round)%zones.length]!,one=tap('F',ids.Tea,'Item'),sumTap={...one,request:{...one.request,timeZone}};
    const [a,b]=await both('POST',at+'/page-code/execute',{...sumTap,key:'F'+place+':click',buildId:builds[Math.floor(place/MIX_SIZE)]});
    const said=(answer:Any)=>JSON.stringify(answer.body?.ok?answer.body.effects.map((effect:Any)=>[effect.name,...effect.args]):{ok:answer.body?.ok,main:answer.body?.main,error:!!answer.body?.error});
    if(said(a)!==said(b))wrong.push(formula+' ('+timeZone+')\n     node '+said(a)+' '+(a.body?.error??'')+'\n     go   '+said(b)+' '+(b.body?.error??''));
   };
   const places=MIX.map((_,place)=>place),pins=places.filter(place=>MIX[place]!.includes('VERIFYPIN')),others=places.filter(place=>!pins.includes(place));
   for(let round=0;round<(every?zones.length:1);round++){
    for(let start=0;start<others.length;start+=8)await Promise.all(others.slice(start,start+8).map(place=>compare(place,round)));
    // Five wrong PINs lock the person on both servers: one at a time, from a clean count.
    for(const place of pins){
     await db.query('UPDATE md_users SET till_pin_failures=0,till_pin_locked_until=NULL WHERE tenant_id=$1',[tenant]);
     await compare(place,round);
    }
   }
   if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT,wrong.join('\n'));
   assert.equal(wrong.length,0,wrong.length+' of '+MIX.length+' differ:\n'+wrong.slice(0,40).join('\n'));
  });
  await t.test('a question: Yes and No each save their own part, on both',async()=>{
   for(const [answer,name] of [['yes','Yes'],['no','No']] as const){
    const [asked]=await run(tap('Ask')),[,yes,no]=asked.effects[0].args;
    const [node,go]=await run({...tap('Ask'),key:answer==='yes'?yes:no});
    assert.deepEqual(shape(go.changes),shape(node.changes));
    assert.equal(go.changes[0].record.Name,name);
   }
   const [,none]=await both('POST',at+'/page-code/execute',{...tap('Ask'),key:'Ask:other'});
   assert.equal(none.body.main,true,'an action this page does not have is never run by Go');
  });
  await t.test('a value only page code writes is the server\'s own, whatever the browser says',async()=>{
   const lied=tap('Guarded',undefined,'',{collectionSelections:picked('Approved','yes')});
   for(const go of await run(lied))assert.deepEqual([go.changes,go.effects[0].args[0]],[[],'Ask a manager']);
   // Approved on one server, the other one knows.
   for(const [first,second] of [['/api',goBase+'/api/go/ui'],['/api/go/ui',mainBase+'/api']] as const){
    await forget();
    await ask(first==='/api'?mainBase:goBase,'POST',first+at+'/page-code/execute',tap('Approve'));
    const done=await ask(second,'POST',at+'/page-code/execute',tap('Guarded'));
    assert.equal(done.body.changes[0]?.record.Name,'Allowed',JSON.stringify(done.body));
   }
  });
  await t.test('people, rights, staff and tills: each change is allowed, refused and written down the same',async()=>{
   const viewerId=(await db.query<{id:string}>("SELECT id FROM md_users WHERE email='viewer@example.test'")).rows[0]!.id;
   const setId=async(name:string)=>(await db.query<{id:string}>('SELECT id FROM md_permission_sets WHERE tenant_id=$1 AND api_name=$2',[tenant,name])).rows[0]!.id;
   const [ownerSet,viewerSet]=[await setId('owner'),await setId('viewer')];
   await db.query("INSERT INTO md_field_definitions(tenant_id,object_api,api_name,label,data_type) VALUES($1,'User','RefundLimit','Refund limit','currency'),($1,'User','Nickname','Nickname','text') ON CONFLICT DO NOTHING",[tenant]);
   const said:string[][]=[[],[]];
   for(const table of ['md_staff_pins','md_security_events'])await db.query('DELETE FROM '+table+' WHERE tenant_id=$1',[tenant]);
   for(const [server,base] of [mainBase+'/api',goBase+'/api/go/ui'].entries()){
    const wide=(await db.query<{id:string}>("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'wide') RETURNING id",[tenant])).rows[0]!.id;
    await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,wide]);
    const names=new Map<string,string>([[owner,'owner'],[viewerId,'viewer'],[ownerSet,'ownerSet'],[viewerSet,'viewerSet'],[wide,'wideSet'],[tenant,'tenant']]);
    const clear=(value:unknown)=>JSON.stringify(plain(value)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,id=>names.get(id)??'id');
    const send=async(what:string,method:string,path:string,body?:unknown,as=token,headers:Record<string,string>={})=>{
     const answer=await fetch(base+path,{method,headers:{authorization:'Bearer '+as,'content-type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
     const value=await answer.json().catch(()=>null) as Any,ok=answer.status<300;
     // The main server says 503 "SQL service unavailable" for a refusal it has no words for: the reason is in "detail".
     said[server]!.push(what+' '+(ok?clear(value?.records?[path.startsWith('/records/User')?value.total-server:value.total,value.records.map(known)]:value?.record?[known(value.record),value.recordPermissions&&known(value.recordPermissions)]:value?.ids?value.ids.length:value):'refused '+(value?.detail??value?.error)));
     if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT.replace('.txt','-said'+server+'.txt'),said[server]!.join('\n'));
     return value;
    };
    const row=async(object:string,filters:Any)=>(await ask(mainBase,'GET','/api/records/'+object+'?filters='+encodeURIComponent(JSON.stringify(Object.entries(filters).map(([field_,value])=>({field:field_,operator:'eq',value})))))).body.records?.[0]?.Id as string;
    // custom permissions
    for(const values of [{Name:'Till_Refund'},{Name:'Till_Refund'},{Name:'no good'},{Name:'Other',App:'Nope'},{Name:'Other',Label:'x',App:APP.toUpperCase()},{App:APP},{Name:'X',Nope:1}])await send('new right '+JSON.stringify(values),'POST','/records/CustomPermission',values);
    const refund=await row('CustomPermission',{Name:'Till_Refund'});
    for(const values of [{App:APP},{App:''},{Label:'x'},{App:'Nope'}])await send('right '+JSON.stringify(values),'PATCH','/records/CustomPermission/'+refund,values);
    await send('no such right','PATCH','/records/CustomPermission/'+ids.Tea,{App:APP});
    await send('set is read only','POST','/records/PermissionSet',{Name:'x'});await send('set is read only 2','PATCH','/records/PermissionSet/'+viewerSet,{Name:'x'});
    // a set's custom permission
    for(const values of [{PermissionSet:viewerSet,CustomPermission:refund},{PermissionSet:viewerSet,CustomPermission:refund},{PermissionSet:viewerSet},{PermissionSet:ids.Tea,CustomPermission:refund},{PermissionSet:viewerSet,CustomPermission:ids.Tea}])
     await send('grant '+clear(values),'POST','/records/PermissionSetCustomPermission',values);
    const grant=await row('PermissionSetCustomPermission',{CustomPermission:refund});
    await send('take back','DELETE','/records/PermissionSetCustomPermission/'+grant);await send('take back twice','DELETE','/records/PermissionSetCustomPermission/'+grant);
    // a person's set
    for(const values of [{User:viewerId,PermissionSet:wide},{User:viewerId,PermissionSet:wide},{User:owner,PermissionSet:viewerSet},{User:5,PermissionSet:viewerSet}])await send('give '+clear(values),'POST','/records/UserPermissionSet',values);
    await send('viewer has it now','GET','/records/Basket?limit=1&filters='+encodeURIComponent('[{"field":"Name","operator":"eq","value":"none"}]'),undefined,viewer);
    await send('viewer gives himself','POST','/records/UserPermissionSet',{User:viewerId,PermissionSet:ownerSet},viewer);
    await send('take away','DELETE','/records/UserPermissionSet/'+await row('UserPermissionSet',{User:viewerId,PermissionSet:wide}));
    await new Promise(done=>setTimeout(done,2100)); // Go keeps an answer about rights for two seconds
    await send('viewer has it no more','GET','/records/Basket?limit=1',undefined,viewer);
    // toggles
    for(const [object,find] of [['ObjectAccess',{PermissionSet:viewerSet,Object:'Basket'}],['ObjectAccess',{PermissionSet:wide,Object:'Item'}],['FieldAccess',{PermissionSet:wide,Object:'Item',Field:'Price'}]] as const){
     const at=await row(object,find);
     for(const values of [{Read:true,Edit:true},{Read:false},{Read:false,Edit:false},{Edit:true},{Read:'yes'},{Nope:true},{},...(object==='ObjectAccess'?[{Create:true,Delete:false}]:[{Create:true}])])await send(object+' '+clear(find)+JSON.stringify(values),'PATCH','/records/'+object+'/'+at,values);
     await send(object+' by viewer','PATCH','/records/'+object+'/'+at,{Read:true},viewer);
    }
    // people and the company
    for(const as of [token,viewer]){
     await send('people','GET','/records/User?limit=2',undefined,as);await send('person','GET','/records/User/'+viewerId,undefined,as);await send('nobody','GET','/records/User/'+ids.Tea,undefined,as);
     await send('company','GET','/records/Tenant',undefined,as);await send('company?','GET','/records/Tenant?search=zzz',undefined,as);await send('company 1','GET','/records/Tenant/'+tenant,undefined,as);await send('other company','GET','/records/Tenant/'+ids.Tea,undefined,as);
    }
    for(const values of [{Name:'Vi'},{Email:'bad'},{Email:'viewer@example.test'},{RefundLimit:'12.5',Nickname:'V'},{RefundLimit:'x'},{Nickname:5},{Nickname:''},{Nope:1},{Enabled:'x'},{Enabled:true,IsActive:false},{ReportsToId:owner},{ReportsToId:'x'},{ReportsToId:null},{LandingApp:APP},{LandingApp:'Nope'},{LandingApp:'Setup'},{Password:'x'},{Tenant:ids.Tea},{OwnerId:owner},{Name:''}])
     await send('person '+clear(values),'PATCH','/records/User/'+viewerId,values);
    await send('person by viewer','PATCH','/records/User/'+viewerId,{Name:'x'},viewer);await send('self off','PATCH','/records/User/'+owner,{Enabled:false});await send('self away','DELETE','/records/User/'+owner);
    for(const values of [{Email:'new@example.test'},{Email:'new@example.test',Password:'short'},{Name:'New',Email:'new@example.test',Password:'Long-Enough-1!'},{Email:'new@example.test',Password:'Long-Enough-1!'}])await send('new person '+Object.keys(values),'POST','/records/User',values);
    const made=(await db.query<{id:string}>("SELECT id FROM md_users WHERE email='new@example.test'")).rows[0]?.id;
    await send('person away','DELETE','/records/User/'+made);
    // staff
    for(const values of [{Name:'Ann',User:owner,Role:'Admin',Active:true,Pin:'2468'},{Name:'Bob',User:owner,Active:true,Pin:'12'},{Name:'Cid',User:owner,Active:true,Pin:''},{Name:'Cy',User:owner,Active:false},{Name:'Dan',User:owner,Active:true,PermissionSet:viewerSet},{Name:'Eve',PermissionSet:ids.Tea}])await send('staff '+clear(values),'POST','/records/StaffMember',values);
    const ann=(await ask(mainBase,'GET','/api/records/StaffMember?filters='+encodeURIComponent('[{"field":"Name","operator":"eq","value":"Ann"}]'))).body.records[0].Id;
    names.set(ann,'ann');
    for(const values of [{Pin:'1357'},{Pin:'x'},{PermissionSet:viewerSet},{PermissionSet:null}])await send('staff '+clear(values),'PATCH','/records/StaffMember/'+ann,values);
    for(const secret of ['2468','1357'])await send('sign in '+secret,'POST','/me/staff-signin',{userId:ann,secret});
    await send('staff reset','PATCH','/records/StaffMember/'+ann,{PinSet:false});await send('sign in reset','POST','/me/staff-signin',{userId:ann,secret:'1357'});
    await send('staff new pin','PATCH','/records/StaffMember/'+ann,{Pin:'1357'});await send('sign in new','POST','/me/staff-signin',{userId:ann,secret:'1357'});
    // tills
    const till=await send('till','POST','/records/NamedDevice',{Name:'Till 9',DeviceType:'POS Terminal',DeviceId:'dev-9999-aaaa-bbbb',Active:true});
    await send('till moves','PATCH','/records/NamedDevice/'+(till.id??till.record?.Id),{DeviceId:'dev-8888-aaaa-bbbb'});await send('till free','PATCH','/records/NamedDevice/'+(till.id??till.record?.Id),{DeviceId:''});
    // only if nobody else changed it, and a batch that is sent twice
    const basket=(await send('basket','POST','/records/Basket',{Name:'Guard'})).id,at='/records/Basket/'+basket;
    for(const [what,time] of [['old','2020-01-01T00:00:00.000Z'],['now',new Date(Date.now()+5000).toISOString()],['bad','x']] as const)await send('save if '+what,'PATCH',at,{Total:3},token,{'if-unmodified-since':time});
    for(const [what,time] of [['old','2020-01-01T00:00:00.000Z'],['now',new Date(Date.now()+5000).toISOString()]] as const)await send('away if '+what,'DELETE',at,undefined,token,{'if-unmodified-since':time});
    const batch={batchId:'offline-batch-'+server,writes:[{op:'create',object:'Basket',values:{Name:'Batch'}}]},first=await send('batch','POST','/records-transaction',batch),second=await send('batch again','POST','/records-transaction',batch);
    assert.deepEqual(second.ids,first.ids);
    await send('bad batch','POST','/records-transaction',{...batch,batchId:'x'});
    // what is left in the database
    for(const sql of ["SELECT p.api_name,r.resource,r.action,r.effect FROM md_permission_rules r JOIN md_permission_sets p ON p.id=r.permission_set_id WHERE r.tenant_id=$1 AND p.api_name IN('viewer','wide') ORDER BY 1,2,3,4",
     'SELECT name,app_api FROM md_custom_permission_definitions WHERE tenant_id=$1 ORDER BY 1',"SELECT email,display_name,enabled,landing_app_api,reports_to_user_id,custom_fields FROM md_users WHERE tenant_id=$1 AND email NOT LIKE 'zz-gone%' ORDER BY 1",
     "SELECT created_at>now()-interval '20 seconds' AS fresh,count(*)::int FROM md_records WHERE tenant_id=$1 AND object_api='Basket' AND NOT is_deleted GROUP BY 1 ORDER BY 1",'SELECT count(*)::int FROM md_staff_pins WHERE tenant_id=$1',
     "SELECT action,subject_user_id,details FROM md_security_events WHERE tenant_id=$1 AND action LIKE ANY(ARRAY['rbac%','user.%']) "]){
     const {rows}=await db.query(sql,[tenant]);said[server]!.push(clear(sql.includes('count(')?rows:rows.map(item=>JSON.stringify(item)).sort()).replace(/([{,]\\"[a-zA-Z]+\\":)/g,'$1'));
    }
    await db.query("DELETE FROM md_records WHERE tenant_id=$1 AND (object_api IN('StaffMember','NamedDevice') OR object_api='Basket' AND id IN(SELECT jsonb_array_elements_text(ids::jsonb)::uuid FROM md_record_batches))",[tenant]);
    for(const sql of ['DELETE FROM md_session_staff WHERE tenant_id=$1',"DELETE FROM md_permission_rules r USING md_permission_sets p WHERE p.id=r.permission_set_id AND r.tenant_id=$1 AND p.api_name='wide'","DELETE FROM md_permission_assignments a USING md_permission_sets p WHERE p.id=a.permission_set_id AND a.tenant_id=$1 AND p.api_name='wide'","DELETE FROM md_permission_sets WHERE tenant_id=$1 AND api_name='wide'","DELETE FROM md_permission_rules r USING md_permission_sets p WHERE p.id=r.permission_set_id AND r.tenant_id=$1 AND p.api_name='viewer' AND r.resource NOT LIKE 'App:%' AND r.resource NOT IN('Item','Item.Name')",
     'DELETE FROM md_custom_permission_definitions WHERE tenant_id=$1','DELETE FROM md_staff_pins WHERE tenant_id=$1',"DELETE FROM md_security_events WHERE tenant_id=$1",
     "UPDATE md_users SET display_name=email,custom_fields='{}',landing_app_api='Setup',reports_to_user_id=NULL WHERE tenant_id=$1 AND email LIKE 'viewer%'","UPDATE md_users SET email='zz-gone'||id WHERE tenant_id=$1 AND email='new@example.test'"])await db.query(sql,[tenant]);
    await new Promise(done=>setTimeout(done,2100));
   }
   const differ=said[0]!.flatMap((one,index)=>one===said[1]![index]?[]:['node '+one+'\n go   '+said[1]![index]]);
   if(process.env.FORMULA_MIX_OUT)writeFileSync(process.env.FORMULA_MIX_OUT.replace('.txt','-people.txt'),differ.join('\n')+'\n'+log);
   assert.deepEqual([differ.length,said[1]!.length],[0,said[0]!.length],differ.join('\n'));
  });
  await t.test('totals of a page, one by one and per row, and a chart\'s groups',async()=>{
   const rows=await stock();
   const items=[...rows.map(row=>({kind:'COUNTIFS',object:'Item',field:'',criteria:[['Id',row.Id]]})),
    ...rows.map(row=>({kind:'SUMIFS',object:'Item',field:'Price',criteria:[['Id',row.Id],['Kind','Drink']]})),
    {kind:'SUMIFS',object:'Item',field:'Price',criteria:[]},{kind:'AVERAGEIFS',object:'Item',field:'Price',criteria:[]},
    {kind:'MAXIFS',object:'Item',field:'Made',criteria:[]},{kind:'MINIFS',object:'Item',field:'Sold',criteria:[]},{kind:'MINIFS',object:'Item',field:'Made',criteria:[['Name','none']]},
    {kind:'MINIFS',object:'Item',field:'Price',criteria:[['Name','none']]},{kind:'COUNTIFS',object:'BasketLine',field:'',criteria:[['Basket.Name','Ten']]}];
   const [node,go]=await both('POST',at+'/page-code/aggregates',{buildId,request:tap('Add').request,items});
   const round=(value:unknown)=>typeof value==='number'?Number(value.toFixed(6)):value;
   assert.deepEqual(go.body.values.map(round),node.body.values.map(round));
   for(const field of ['Name','Kind']){
    const [bad,own]=await both('POST',at+'/page-code/aggregates',{buildId,request:{},items:[{kind:'SUMIFS',object:'Item',field,criteria:[]}]});
    assert.ok(bad.body.values[0].error&&own.body.values[0].error,'a text has no total');
   }
   for(const body of [{object:'Item',kind:'SUM',field:'Price',groupBy:'Kind'},{object:'Item',kind:'COUNT',groupBy:'Sold',bucket:'day',timeZone:'Europe/London'},
    {object:'Item',kind:'MAX',field:'Price',groupBy:'Made',bucket:'week',filters:[{field:'Price',operator:'gt',value:'3'}]},
    {object:'Item',kind:'AVG',field:'Stock',groupBy:'Active'}]){
    const [a,b]=await both('POST',at+'/page-code/groups',{buildId,...body}),sorted=(answer:Any)=>answer.body.groups
     .map((group:Any)=>[group.key,round(group.value)]).sort((x:Any,y:Any)=>String(x[0]).localeCompare(String(y[0])));
    assert.deepEqual(sorted(b),sorted(a),JSON.stringify([body,a.body,b.body]));
   }
  });
  await t.test('reports: lists, tables, totals, grids, dates, formulas and files are the same on both',async()=>{
   for(const [Name,item,Expected,Counted,Day,At] of [['Mon','Tea',10,8,'2026-12-21','2026-12-21T10:00:00.000Z'],['Tue','Tea',5,5,'2026-12-22','2026-12-22T00:30:00.000Z'],
    ['Wed','Cake',4,6.5,'2026-12-23','2026-12-23T12:00:00.000Z'],['Not counted','Coffee',7,null,'2026-11-30','2026-11-30T23:30:00.000Z'],['Lost','50% off_pie',null,2,null,null],
    ['Loose',null,1,0,'2026-06-30','2026-06-30T23:30:00.000Z']] as const)
    await records.create(tenant,owner,'StockLine',{Name,Item:item?ids[item]:null,Expected,Counted,Day,At} as never);
   const line=(more:Any)=>({object:'StockLine',label:'',dateField:'',groupBy:'',filters:[],columns:[{field:'Variance',summary:'SUM'},{field:'',summary:'COUNT'}],...more});
   const reports:Record<string,Any>={
    Lines:{kind:'table',sortBy:'Name',blocks:[line({dateField:'Day',columns:[{field:'Name'},{field:'Item.Name'},{field:'Item.Price'},{field:'Counted'},{field:'Variance'},{field:'At'}]})]},
    Short:{kind:'table',blocks:[line({filters:[{field:'Variance',operator:'lt',value:'0'}],columns:[{field:'Name'},{field:'Variance'}]})]},
    ByItem:{blocks:[line({groupBy:'Item.Name',columns:[{field:'Variance',summary:'SUM'},{field:'Expected',summary:'AVG'},{field:'Day',summary:'MAX'},{field:'At',summary:'MIN'},{field:'',summary:'COUNT'}]})]},
    ByWeek:{bucket:'week',blocks:[line({dateField:'At',groupBy:'At'})]},
    Grid:{acrossBucket:'month',blocks:[line({groupBy:'Item.Kind',groupBy2:'Item.Name',across:'Day'})]},
    GridPlain:{subtotals:false,showTotals:false,blocks:[line({groupBy:'Item.Name',across:'Name'})]},
    Over:{blocks:[line({filters:[{field:'Variance',operator:'gt',value:'0'}]})]},
    Two:{blocks:[line({groupBy:'Item.Name'}),{object:'Item',label:'Items',groupBy:'Name',columns:[{field:'Price',summary:'SUM'}],filters:[{field:'Kind',operator:'eq',value:'Drink',input:'Kind'}]}]},
    Wrong:{blocks:[line({columns:[{field:'Name',summary:'SUM'}]})]}};
   const twice=(method:string,path:string,body?:unknown,as=token)=>Promise.all([ask(mainBase,method,'/api/metadata/apps/'+APP+path,body,as),ask(goBase,method,'/api/go/apps/'+APP+path,body,as)]);
   // The Go server's own calls say {error:{message}}; a till gives them on in the main server's words.
   const words=(answer:{status:number;body:Any})=>({status:answer.status,body:answer.body?.error?.message?{error:answer.body.error.message}:answer.body});
   const {AppReportService}=await import('../src/system-support/app-reports.js');
   const service=new AppReportService(db),as=async(what:string,answer:Promise<Array<{status:number;body:Any}>>)=>{const [node,go]=await answer;assert.deepEqual(words(go!),words(node!),what);return node!;};
   for(const [name,report] of Object.entries(reports))await service.save(tenant,APP,name,{label:name,...report},owner);
   assert.equal((await as('the list',twice('GET','/reports'))).body.reports.length,Object.keys(reports).length);
   for(const path of ['/report-folders','/report-principals','/report-catalog','/reports/NoSuch'])await as(path,twice('GET',path));
   for(const name of Object.keys(reports)){
    const opened=await as(name,twice('GET','/reports/'+name));await as(name+' access',twice('GET','/reports/'+name+'/access'));
    for(const inputs of [{},{DatePreset:'this_year'},{From:'2026-12-01',To:'2026-12-22'},{Kind:'Food'}]){
     const run=await as(name+JSON.stringify(inputs),twice('POST','/reports/'+name+'/run',{inputs,timeZone:'Europe/London'}));
     assert.equal(run.status,name==='Wrong'?400:200,JSON.stringify(run.body));
    }
    await as(name+' preview',twice('POST','/report-preview',{report:opened.body.report,name,inputs:{},timeZone:'Europe/London'}));
    await as(name+' for the viewer',twice('POST','/reports/'+name+'/run',{inputs:{}},viewer));
    // Two differences meant: a day in a file is a day, not "Mon Dec 21 2026 00:00:00 GMT+0000 …", and nothing is not "NaN".
    const [node,go]=await twice('POST','/reports/'+name+'/export',{inputs:{},timeZone:'Europe/London',format:'csv'});
    const days=(answer:Any)=>answer.body.base64&&Buffer.from(answer.body.base64,'base64').toString().replace(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\w{3} \d\d \d{4}) 00:00:00 GMT\+0000 \([^)]*\)/g,(_,day)=>new Date(day+' UTC').toISOString().slice(0,10)).replaceAll('NaN','');
    assert.equal(days(go),days(node),name+' file');
   }
   // What was worked out by hand: a line with a blank has no variance.
   assert.equal((await twice('POST','/reports/ByItem/run',{inputs:{}}))[1]!.body.result.totals.b0_c0,-0.5);
  });
  await t.test('a condition on a field this person may not read is refused, on both',async()=>{
   const hidden=encodeURIComponent('[{"field":"Price","operator":"gt","value":"3"}]');
   for(const answer of await both('GET','/records/Item?limit=5&filters='+hidden,undefined,viewer))assert.ok(answer.status>=400,JSON.stringify(answer.body));
   const items=[{kind:'COUNTIFS',object:'Item',field:'',criteria:[['Price',4]]},{kind:'COUNTIFS',object:'Item',field:'',criteria:[['Name','Tea']]}];
   const pair=await both('POST',at+'/page-code/aggregates',{buildId,request:{},items},viewer);
   for(const answer of pair){
    assert.ok(answer.body.values[0].error,JSON.stringify(answer.body));
    assert.equal(answer.body.values[1],pair[0].body.values[1]);
   }
  });
  await t.test('a save anywhere reaches the open app at once',async()=>{
   const stop=new AbortController();
   const stream=await fetch(goBase+'/api/go/ui/live-changes',{headers:{authorization:'Bearer '+token},signal:stop.signal});
   assert.match(stream.headers.get('content-type')??'',/event-stream/);
   const reader=stream.body!.pipeThrough(new TextDecoderStream()).getReader();
   let text='';
   const until=async(pattern:RegExp)=>{while(!pattern.test(text)){const part=await reader.read();assert.ok(!part.done);text+=part.value;}};
   await until(/event: ready/);
   // The first listener may still be joining the database: it then tells the app to read again.
   await Promise.race([until(/event: resync/),new Promise(done=>setTimeout(done,1500))]);
   const saved=await ask(mainBase,'POST','/api/records/Basket',{Name:'Live'});
   await until(new RegExp('event: change\\ndata: [^\\n]*'+saved.body.id));
   const change=JSON.parse(/event: change\ndata: (.*)/.exec(text)![1]!);
   assert.deepEqual([change.object,change.operation,change.count],['Basket','INSERT'.toLowerCase(),1]);
   // The saved row comes with it, as the main server reads it for this person.
   const page=await ask(mainBase,'GET','/api/records/Basket?limit=5&filters='+encodeURIComponent(JSON.stringify([{field:'Id',operator:'in',value:[saved.body.id]}])));
   assert.deepEqual(change.rows,page.body.records);
   // The till opens another tab on its customer screen: that screen hears it at once.
   const till='live-till-key-0123456789';
   await ask(goBase,'POST','/api/go/ui/screens/tab',{deviceKey:till,page:'front',multiPage:'Pages',tab:1});
   await until(/event: screen\ndata: .*live-till-key-0123456789/);
   stop.abort();
  });
  await t.test('a tap reaches this login\'s other screens before it is saved, then its answer; nobody else\'s',async()=>{
   const stop=new AbortController(),device='screen-key-0123456789';
   const listen=async(as:string)=>{
    const stream=await fetch(goBase+'/api/go/ui/live-changes',{headers:{authorization:'Bearer '+as},signal:stop.signal});
    const reader=stream.body!.pipeThrough(new TextDecoderStream()).getReader(),heard={text:''};
    void (async()=>{for(;;){const part=await reader.read();if(part.done)return;heard.text+=part.value;}})().catch(()=>undefined);
    for(const end=Date.now()+5000;!heard.text.includes('event: ready');)assert.ok(await new Promise(done=>setTimeout(()=>done(Date.now()<end),50)));
    return heard;
   };
   const mine=await listen(token),theirs=await listen(viewer);
   const wait=async(pattern:RegExp)=>{for(const end=Date.now()+5000;;){const hit=pattern.exec(mine.text);if(hit)return hit;assert.ok(await new Promise(done=>setTimeout(()=>done(Date.now()<end),20)),String(pattern)+mine.text);}};
   const sale=tap('Add',ids.Tea,'Item');
   const guess=[{objectApiName:'Basket',operation:'create',record:{Id:'00000000-0000-4000-8000-00000abc0001',Name:'Guess'}}];
   const answer=await ask(goBase,'POST','/api/go/ui'+at+'/page-code/execute',{buildId,key:'Wrong:click',live:{batch:'0a0b0c0d',changes:guess},request:{sessionId:'s1',deviceKey:device,event:{}}});
   // A tap the page does not know is not saved, and nothing is shown of it.
   assert.ok(!answer.body.ok);assert.ok(!mine.text.includes('0a0b0c0d'));
   const known=await ask(goBase,'POST','/api/go/ui'+at+'/page-code/execute',{...sale,live:{batch:'0a0b0c0e',changes:guess},request:{...sale.request,deviceKey:device}});
   const preview=JSON.parse((await wait(/event: preview\ndata: (.*)/))[1]!),settled=JSON.parse((await wait(/event: settled\ndata: (.*)/))[1]!);
   assert.deepEqual(preview,{batch:'0a0b0c0e',device,session:SESSION,changes:guess});
   assert.deepEqual([settled.batch,settled.ok,settled.device,settled.session],['0a0b0c0e',true,device,SESSION]);
   assert.deepEqual(settled.changes,known.body.changes);
   assert.ok(!theirs.text.includes('0a0b0c0e'));
   stop.abort();
  });
  await t.test('the app opens from its folder',async()=>{
   const answer=await fetch(goBase+'/'+APP+'_go/',{headers:{cookie:'go_tenant='+tenant}}),html=await answer.text();
   assert.match(html,new RegExp('<base href="/'+APP+'_go/">'));
   assert.match(html,new RegExp('data-go-app="'+APP+'"'));
   const code=await fetch(goBase+'/'+APP+'_go/assets/start.js',{headers:{cookie:'go_tenant='+tenant}});
   assert.equal(code.status,200);
   assert.match(code.headers.get('content-type')??'',/javascript/);
   assert.equal(await code.text(),'start()');
   // No company known (a typed address): a page that finds it with the person's sign-in.
   const typed=await fetch(goBase+'/'+APP+'_go/');
   assert.equal(typed.status,404,'no company, no app');assert.match(await typed.text(),/go-publish\/apps/);
   assert.doesNotMatch(await (await fetch(goBase+'/'+APP+'_go/assets/gone.js')).text(),/<script>/);
  });
 }catch(error){
  if(log)console.error(log.slice(-4000));
  throw error;
 }finally{
  if(runtime&&runtime.exitCode===null){runtime.kill();await once(runtime,'exit');}
  main?.closeAllConnections();main?.close();
  await db.close().catch(()=>undefined);
  await setup.query('DROP SCHEMA '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
  rmSync(work,{recursive:true,force:true});
 }
});
