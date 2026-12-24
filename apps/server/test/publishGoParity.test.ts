/**
 * The Go server and the main server give one TS app the same answers: same database, same sign-in,
 * same page. Lists, filters, totals, saves and refusals are asked of both over HTTP; every button
 * runs once on each and must save the same rows and give the page the same steps.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway) and Go; it is skipped without them.
 */
import assert from 'node:assert/strict';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
const go=(()=>{try{execFileSync('go',['version']);return true;}catch{return false;}})();
const APP='shoptill',DEVICE='device-0123456789abcdef';
type Any=Record<string,any>;

let placed=0;
const place=()=>({x:20,y:20+44*placed++,width:200,height:40});
const button=(id:string,formula:string,objectApiName?:string)=>({id,type:'smart_button',label:id,visible:true,region:'main',position:place(),
 properties:{navigatorName:id,label:id,...(objectApiName?{objectApiName}:{}),actionFlows:{click:{actionType:'Formula',formula}}}});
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
];

async function freePort():Promise<number>{
 const server=createServer().listen(0,'127.0.0.1');
 await once(server,'listening');
 const {port}=server.address() as {port:number};
 server.close();await once(server,'close');
 return port;
}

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
 const {goTsApp}=await import('../src/system-support/go-ts-app.js');
 const {buildTsApp}=await import('../src/system-support/publish-go-routes.js');
 const {pageServerFiles}=await import('../src/page-compiler/standalone/pageServerFiles.js');
 const {parseServerActionRequest,runServerAction}=await import('../src/page-compiler/standalone/serverActionRuntime.js');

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
  };
  for(const [name,fields] of Object.entries(objects)){
   if(!(await db.query('SELECT 1 FROM md_object_definitions WHERE tenant_id=$1 AND api_name=$2',[tenant,name])).rows.length)
    await definitions.create(tenant,name,name,fields as never);
   await activateNativeObject(db,tenant,name);
  }
  const ids:Record<string,string>={};
  for(const [Name,Kind,Price,Stock,Active,Made,Sold] of [
   ['Tea','Drink',2.5,10,true,'2026-12-01','2026-12-24T09:30:00.000Z'],['Coffee','Drink',3.2,0,true,'2026-12-24','2026-12-24T23:59:00.000Z'],
   ['Cake','Food',4,8,false,'2026-11-05','2026-12-25T00:00:00.000Z'],['50% off_pie','Food',10.05,100,true,null,null],
   ['tea towel',null,7,null,null,'2026-12-24','2026-12-23T23:59:59.000Z'],
  ] as const)ids[Name]=await records.create(tenant,owner,'Item',{Name,Kind,Price,Stock,Active,Made,Sold} as never);

  // ---- the app: one version folder, and the same pages' code for the main server ----
  const page=(apiName:string,components:unknown[])=>({apiName,variant:'Desktop',label:apiName,pageType:'App Page',
   layoutMode:'free-canvas',canvasWidth:800,canvasHeight:600,components});
  const pages={'front.Desktop':page('front',[...BUTTONS.map(([id,formula,object])=>button(id,formula,object)),
   ...['NameBox','QtyBox'].map(id=>({id,type:'smart_textbox',label:id,visible:true,region:'main',position:place(),properties:{navigatorName:id}}))]),
   'pay.Desktop':page('pay',[{id:'t',type:'smart_label',label:'T',visible:true,position:{x:20,y:20,width:200,height:40},properties:{text:'Pay'}}])};
  const converted=convertApp({tenant:{id:tenant},app:{id:appId,apiName:APP,label:APP},...pages},{memory:true,version:1,tenantId:tenant,appId,
   schema:{objects:Object.fromEntries(Object.entries(objects).map(([name,fields])=>[name,{label:name,fields:['Id',...fields]}]))}} as never);
  assert.equal(converted.status,'ok',JSON.stringify(converted.report.unsupportedGrouped));
  assert.deepEqual(converted.report.warnings.filter(line=>line.startsWith('ERROR')),[]);
  const bindings=(converted.packages.functions as Any).bindings as Record<string,{events?:Any}>;
  const input={appApi:APP,title:APP,home:'front',pages:Object.values(pages),
   objects:Object.entries(objects).map(([apiName,fields])=>({apiName,label:apiName,fields})) as never,
   events:Object.fromEntries(Object.entries(bindings).filter(([,item])=>item.events).map(([key,item])=>[key,Object.keys(item.events!)]))};
  const folder=new GoAppFolder(work,tenant,appId),version=await folder.reserve(1);
  for(const name of ['manifest','ui','data','functions','permissions'] as const)await folder.write(version,name+'.json',JSON.stringify(converted.packages[name]));
  await buildTsApp(folder,version,input);
  await folder.finish(version,{version,appApi:APP,tenantId:tenant,appId,appVersion:1,builtAt:''});
  const app=goTsApp(input);
  assert.deepEqual(Object.keys(app.actions.front!).sort(),BUTTONS.map(([id])=>id+'.click').sort(),'every button runs on the server');
  const modules=await pageServerFiles(app.files);

  // ---- both servers ----
  main=createSystemServer(db).listen(0,'127.0.0.1');
  await once(main,'listening');
  const mainBase='http://127.0.0.1:'+(main.address() as {port:number}).port;
  const runtimeDir=new URL('../../go-runtime/',import.meta.url).pathname,program=join(work,'go-runtime'),port=await freePort();
  execFileSync('go',['build','-o',program,'./cmd/go-runtime'],{cwd:runtimeDir,stdio:'pipe'});
  runtime=spawn(program,[],{env:{...process.env,GO_PUBLISH_ROOT:work,DATABASE_URL:isolated.toString(),PORT:String(port)},stdio:['ignore','pipe','pipe']});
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
   const cookie=answer.headers.getSetCookie().map(item=>item.split(';')[0]).join('; ');
   // As the TS app does: an app token from the platform's cookie.
   const own=await fetch(mainBase+'/api/auth/app/session',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({app:APP})});
   assert.equal(own.status,200,await own.clone().text());
   return String((await own.json() as Any).access_token);
  };
  const token=await signIn('owner@example.test'),viewer=await signIn('viewer@example.test');
  const ask=async(base:string,method:string,path:string,body?:unknown,as=token)=>{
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

  const deps={db,records,rbac} as never,actor={tenant_id:tenant,user_id:owner};
  const tap=(action:string,recordId='',rowObject='',more:Any={})=>({page:'front',action:action+'.click',requestId:crypto.randomUUID(),clientId:'client-1234',
   input:{values:{NameBox_DOT_Value:'zed',QtyBox_DOT_Value:3,recordId:''},recordId,rowObject,event:{},sessionId:'99999999-9999-4999-8999-999999999999',deviceKey:DEVICE,answers:{},device:{}},...more});
  const stock=async()=>(await ask(mainBase,'GET','/api/records/Item?limit=100')).body.records as Any[];
  const reset=async(rows:Any[])=>{for(const row of rows)await records.update(tenant,owner,'Item',row.Id,{Price:row.Price,Stock:row.Stock??null});};
  for(const [name,,object] of BUTTONS.filter(([id])=>id!=='Ask'))await t.test('button '+name+' does the same on both',async()=>{
   const start=await stock(),request=tap(name,object?ids.Tea:'',object??'');
   const node=await runServerAction(deps,actor,'b',modules,parseServerActionRequest(request)) as Any,afterNode=await stock();
   await reset(start);
   const own=await ask(goBase,'POST','/api/go/ui/apps/'+APP+'/actions',{...request,requestId:crypto.randomUUID()}),afterGo=await stock();
   await reset(start);
   assert.equal(own.status===200&&own.body.ok,node.ok,JSON.stringify([node,own]));
   const rows=(list:Any[])=>list.map(known).map(({LastModifiedDate:_,...row})=>row);
   assert.deepEqual(rows(afterGo),rows(afterNode),'the same saves');
   if(!node.ok){assert.equal(typeof own.body.error,'string');return;}
   // New rows have their own Ids: a line's Basket is compared by its place in the answer.
   const shape=(changes:Any[])=>{const made=changes.map(change=>change.record.Id);
    return changes.map(({objectApiName,operation,record})=>[objectApiName,operation,plain(Object.fromEntries(Object.entries(known(record))
     .map(([key,value])=>[key,operation==='create'&&made.includes(value)?'#'+made.indexOf(value):value])))]);};
   assert.deepEqual(shape(own.body.changes),shape(node.changes));
   const steps=(effects:Any[])=>effects.map(effect=>effect.box?{dialog:{kind:'info',message:effect.box.message}}:effect);
   assert.deepEqual(steps(own.body.effects),steps(node.effects));
  });
  await t.test('a question: Yes and No each save their own part, on both',async()=>{
   for(const [answer,name] of [[true,'Yes'],[false,'No']] as const){
    const node=await runServerAction(deps,actor,'b',modules,parseServerActionRequest(tap('Ask'))) as Any;
    assert.deepEqual(node.needs,{kind:'confirm',message:'Sure?'});
    const again=tap('Ask');again.input.answers={confirm:answer};
    const said=await runServerAction(deps,actor,'b',modules,parseServerActionRequest(again)) as Any;
    const at='/api/go/ui/apps/'+APP+'/actions',asked=await ask(goBase,'POST',at,tap('Ask'));
    assert.deepEqual([asked.body.changes,asked.body.effects.length],[[],1]);
    const {box}=asked.body.effects[0];
    assert.deepEqual([box.kind,box.message],['confirm','Sure?']);
    const own=await ask(goBase,'POST',at,tap('Ask','','',{event:answer?box.yes:box.no}));
    assert.equal(own.body.changes[0].record.Name,name);
    assert.equal(said.changes[0].record.Name,name);
   }
   const other=await ask(goBase,'POST','/api/go/ui/apps/'+APP+'/actions',tap('Ask','','',{event:'other__box1__yes'}));
   assert.equal(other.status,400,'only an answer of this button');
  });
  await t.test('the same tap sent twice saves once',async()=>{
   const request=tap('Add'),count=async()=>(await ask(mainBase,'GET','/api/records/Basket?limit=1')).body.total as number,before=await count();
   const answers=await Promise.all([1,2,3].map(()=>ask(goBase,'POST','/api/go/ui/apps/'+APP+'/actions',request)));
   assert.equal(await count(),before+1);
   for(const answer of answers)assert.equal(answer.body.changes[0].record.Id,answers[0]!.body.changes[0].record.Id);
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
   stop.abort();
  });
  await t.test('the app opens from its folder',async()=>{
   const answer=await fetch(goBase+'/'+APP+'_go/',{headers:{cookie:'go_tenant='+tenant}}),html=await answer.text();
   assert.match(html,new RegExp('<base href="/'+APP+'_go/">'));
   const script=/src="([^"]+)"/.exec(html)![1]!;
   const code=await fetch(goBase+'/'+APP+'_go/'+script,{headers:{cookie:'go_tenant='+tenant}});
   assert.equal(code.status,200);
   assert.match(code.headers.get('content-type')??'',/javascript/);
   assert.match(await code.text(),/api\/go\/ui/);
   assert.equal((await fetch(goBase+'/'+APP+'_go/')).status,404,'no company, no app');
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
