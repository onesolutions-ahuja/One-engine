/**
 * After a tap the server reads again only the lists that tap could change. Checked against a full
 * read: whatever changed (the saved record, a roll-up, a formula over a lookup, records deleted with
 * their parent, a page value), every list the page ends up with is what a full read gives.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (a throwaway database); skipped without it.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
type Any=Record<string,any>;

test('a tap reads again exactly the lists it could change',{skip:!url,timeout:300_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {serverPageCode}=await import('../src/page-compiler/code/serverPageCode.js');
 const {executePageCodeAction,loadPageRecordSets,parsePageCodeRequest}=await import('../src/system-support/page-code-runtime.js');
 const setup=new Pool({connectionString:url}),schema='tap_reads_'+Date.now();
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
 await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);
 isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const one=async(sql:string,values:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',values)).rows[0]!.id;
  const tenant=await one("INSERT INTO md_tenants(slug,name,status) VALUES('taps','Taps','ACTIVE')",[]);
  const user=await one("INSERT INTO md_users(tenant_id,email,display_name,password_hash) VALUES($1,'a@b.c','A','x')",[tenant]);
  const set=await one("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'all')",[tenant]);
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
  const definitions=new ObjectDefinitionService(db),rbac=new RbacEngine(db),records=new RecordEngine(db,rbac);
  const field=(apiName:string,dataType:string,more:Any={})=>({apiName,label:apiName,dataType,...more});
  const objects:Array<[string,Any[]]>=[
   ['Guest',[field('Name','Text(80)'),field('City','Text(80)')]],
   ['Shift',[field('Name','Text(80)'),field('Status','Text(20)')]],
   ['Bill',[field('Name','Text(80)'),field('Status','Text(20)'),field('Guest','Lookup(Guest)',{relatedObject:'Guest'}),
    field('GuestCity','Formula(Text)',{formula:{expression:'Guest.City',returnType:'Text'}})]],
   ['BillLine',[field('Name','Text(80)'),field('Bill','Master-Detail(Bill)',{relatedObject:'Bill'}),field('Amount','Currency(12,2)')]],
  ];
  for(const [name,fields] of objects){await definitions.create(tenant,name,name,fields as never);await activateNativeObject(db,tenant,name);}
  await definitions.addField(tenant,'Bill','Total','Roll-Up Summary',undefined,'Total',
   {rollup:{childObject:'BillLine',relationshipField:'Bill',operation:'SUM',sourceField:'Amount'}} as never);
  await activateNativeObject(db,tenant,'Bill');
  const make=async(object:string,values:Any)=>String(await records.create(tenant,user,object,values as never));
  const guest=await make('Guest',{Name:'Ann',City:'Leeds'}),shift=await make('Shift',{Name:'Day',Status:'Open'});
  const bill=await make('Bill',{Name:'B1',Status:'Open',Guest:guest}),other=await make('Bill',{Name:'B2',Status:'Open'});
  const line=await make('BillLine',{Name:'Tea',Bill:bill,Amount:2});
  await make('BillLine',{Name:'Cake',Bill:other,Amount:5});

  const sets:Any[]=[
   {key:'Bill|Status="Open"',object:'Bill',criteria:[{field:'Status',js:'"Open"'}]},
   {key:'BillLine||Bill<Bill|Status="Open"',object:'BillLine',criteria:[],parent:{key:'Bill|Status="Open"',field:'Bill'}},
   {key:'Shift|Status="Open"',object:'Shift',criteria:[{field:'Status',js:'"Open"'}]},
   {key:'Guest|City="Leeds"',object:'Guest',criteria:[{field:'City',js:'"Leeds"'}]},
   {key:'Shift|Name=$.state("name")',object:'Shift',criteria:[{field:'Name',js:'$.state("name")'}]},
   {key:'Shift|Name=$.componentState("box","Value")',object:'Shift',criteria:[{field:'Name',js:'$.componentState("box","Value")'}]},
  ];
  const action=(key:string,writes:string[],text:string)=>({key,component:key.split(':')[0],event:'click',objectApiName:'',data:true,reads:writes,writes,ui:[],js:'async ($) => { '+text+' }'});
  const actions=[
   action('addLine:click',['BillLine'],`await $.create("BillLine", {Name: "Scone", Bill: "${bill}", Amount: 3});`),
   action('price:click',['BillLine'],`await $.update("BillLine", "${line}", {Amount: 9});`),
   action('city:click',['Guest'],`await $.update("Guest", "${guest}", {City: "York"});`),
   action('shift:click',['Shift'],`await $.update("Shift", "${shift}", {Status: "Closed"}); $.setState("name", "Day");`),
   action('state:click',['Guest'],`await $.update("Guest", "${guest}", {Name: "Anna"}); $.setState("name", "None");`),
   action('drop:click',['Bill'],`await $.remove("Bill", "${bill}");`),
  ];
  const code=serverPageCode({version:2,formulas:[],issues:[],actions,recordSets:sets} as never);
  const deps={db,records,rbac} as never,actor={tenant_id:tenant,user_id:user} as never;
  const ask=(state:Any)=>parsePageCodeRequest({sessionId:'11111111-1111-4111-8111-111111111111',state},{});
  const plain=(value:unknown)=>JSON.parse(JSON.stringify(value)) as Any;
  const rows=(value:Any)=>value.rows.map((row:Any)=>JSON.stringify(row)).sort();
  let state:Any={},held=plain(await loadPageRecordSets(deps,actor,code,ask(state)));
  assert.equal(Object.keys(held).length,sets.length);
  const expected:Record<string,string[]>={
   // The line, and the Bill whose roll-up it changed. Not the shifts and guests.
   'addLine:click':['Bill|Status="Open"','BillLine||Bill<Bill|Status="Open"'],
   'price:click':['Bill|Status="Open"','BillLine||Bill<Bill|Status="Open"'],
   // Bill.GuestCity is a formula over the guest: the bills too, with their lines.
   'city:click':['Bill|Status="Open"','BillLine||Bill<Bill|Status="Open"','Guest|City="Leeds"'],
   'shift:click':['Shift|Name=$.state("name")','Shift|Status="Open"'],
   'state:click':['Bill|Status="Open"','BillLine||Bill<Bill|Status="Open"','Guest|City="Leeds"','Shift|Name=$.state("name")'],
   // The lines went with their bill.
   'drop:click':['Bill|Status="Open"','BillLine||Bill<Bill|Status="Open"'],
  };
  const followsBox='Shift|Name=$.componentState("box","Value")';
  for(const item of actions)await t.test(item.key,async()=>{
   const result=await executePageCodeAction(deps,actor,code,item.key,ask(state),item.js);
   assert.equal(result.ok,true,result.error);
   state={...state,...result.state};
   const full=plain(await loadPageRecordSets(deps,actor,code,ask(state)));
   const sent=plain(result.sets);
   // A list that follows what is typed on the page is read at every tap.
   assert.deepEqual(Object.keys(sent).sort(),[...expected[item.key]!,followsBox].sort());
   held={...held,...sent};
   for(const key of Object.keys(full))assert.deepEqual(rows(held[key]),rows(full[key]),item.key+': '+key);
  });
  await t.test('asked for every list (no live stream), it sends every list',async()=>{
   const item=actions[2]!;
   const result=await executePageCodeAction(deps,actor,code,item.key,ask(state),item.js,{allSets:true});
   assert.deepEqual(Object.keys(result.sets).sort(),sets.map(entry=>entry.key).sort());
  });
  await t.test('lists over some Objects: those, what is worked out from them, and nothing else',async()=>{
   const read=async(objects:string[])=>Object.keys(await loadPageRecordSets(deps,actor,code,ask(state),{objects})).sort();
   assert.deepEqual(await read(['billline']),['BillLine||Bill<Bill|Status="Open"','Bill|Status="Open"']);
   assert.deepEqual(await read(['Nothing']),[]);
  });
  await t.test('a popup opened for one record reads only the lists that record can be in',async()=>{
   const id='$.state("recordId")';
   const popup=serverPageCode({version:2,formulas:[],issues:[],actions:[],recordSets:[
    ...['Bill','Guest','Shift'].map(object=>({key:object+'|Id='+id,object,criteria:[{field:'Id',js:id}]})),
    {key:'BillLine|Bill='+id,object:'BillLine',criteria:[{field:'Bill',js:id}]},
   ]} as never);
   const asked:string[]=[];
   const watched=new Proxy(records,{get(target,name){
    const value=Reflect.get(target,name) as unknown;
    if(typeof value!=='function')return value;
    return (...args:unknown[])=>{if(name==='list')asked.push(String(args[2]));return (value as (...given:unknown[])=>unknown).apply(target,args);};
   }});
   const opened=async(recordId:string)=>{asked.length=0;
    const answer=plain(await loadPageRecordSets({db,records:watched,rbac} as never,actor,popup,ask({recordId})));
    return [asked.slice().sort(),Object.fromEntries(Object.entries(answer).map(([key,value])=>[key.split('|')[0],value.rows.map((row:Any)=>row.Name)]))];};
   assert.deepEqual(await opened(other),[['Bill','BillLine'],{Bill:['B2'],Guest:[],Shift:[],BillLine:['Cake']}]);
   assert.deepEqual(await opened(guest),[['Guest'],{Bill:[],Guest:['Anna'],Shift:[],BillLine:[]}]);
   assert.deepEqual(await opened(''),[['BillLine'],{Bill:[],Guest:[],Shift:[],BillLine:[]}]);
   assert.deepEqual(await opened('00000000-0000-4000-8000-000000000000'),[['BillLine'],{Bill:[],Guest:[],Shift:[],BillLine:[]}]);
  });
 }finally{
  await db.pool.end();
  await setup.query('DROP SCHEMA '+schema+' CASCADE');
  await setup.end();
 }
});
