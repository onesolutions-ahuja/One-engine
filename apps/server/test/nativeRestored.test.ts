/** What was switched off when records moved to typed tables, working on them again (real database):
 * the outside call log, changing a field's type (and back), the Flow record checks, tenant usage and domains. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('call log, field type change and Flow checks on typed tables (PostgreSQL)',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {writeNativeValues}=await import('../src/system-files/native-values.js');
 const {resetRecordReadScope}=await import('../src/system-support/record-read-scope.js');
 const {createIntegrationCommunicationWriter,IntegrationCommunicationOutbox}=await import('../src/system-support/integration-api-log.js');
 const {seedCoreObjects}=await import('../src/app-seeders/core-objects.js');
 const {enforceRecordOverlap,enforceUniqueRecordInput}=await import('../src/system-files/nodes/RecordOverlapGuard.js');
 const {enforceRecordAvailability}=await import('../src/system-files/nodes/RecordAvailabilityGuard.js');
 const {prepareDocumentLineMutation,recalculateDocumentLineTotals,defaultDocumentLineTotalsConfig}=await import('../src/system-files/nodes/DocumentFinancialGuard.js');
 const schema='native_restored_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const tenant=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('shop','Shop') RETURNING id")).rows[0]!.id;
  const user=(await db.query<{id:string}>("INSERT INTO md_users(tenant_id,email,display_name,password_hash) VALUES($1,'a@b.c','A','x') RETURNING id",[tenant])).rows[0]!.id;
  await db.transaction(client=>seedCoreObjects(client,tenant));
  const definitions=new ObjectDefinitionService(db);
  const field=(apiName:string,dataType:string)=>({apiName,label:apiName,dataType});
  const add=(object:string,values:Record<string,string|null>)=>db.transaction(async client=>{
   resetRecordReadScope();
   const id=(await client.query<{id:string}>('INSERT INTO md_records(tenant_id,object_api) VALUES($1,$2) RETURNING id',[tenant,object])).rows[0]!.id;
   await writeNativeValues(client,tenant,object,id,new Map(Object.entries(values).map(([name,value])=>
    [name,{value_text:value,reference_record_id:null,is_unique:false,case_sensitive:false}])));
   return id;
  });
  const read=async(id:string,name:string)=>(await db.query<{v:string|null}>('SELECT md_record_field($1,$2,$3) AS v',[tenant,id,name])).rows[0]!.v;

  await t.test('a call to an outside service is kept, once, even when the caller is undone',async()=>{
   const outbox=new IntegrationCommunicationOutbox(db,createIntegrationCommunicationWriter(db));
   const call={tenantId:tenant,direction:'Outbound' as const,provider:'Stripe',endpoint:'https://api.stripe.com/v1/payment_intents?key=secret',
    method:'POST',statusCode:402,outcome:'http_error' as const,durationMs:12,communication:{externalMessageId:'pi_1',relatedObject:'NamedCredential'}};
   await assert.rejects(db.transaction(async()=>{await outbox.write(call);throw Error('sale undone');}),/sale undone/);
   await outbox.write(call);await outbox.settled();
   const {rows}=await db.query<{id:string}>("SELECT id FROM md_records WHERE tenant_id=$1 AND object_api='Communication'",[tenant]);
   assert.equal(rows.length,1);
   assert.equal(await read(rows[0]!.id,'Provider'),'Stripe');
   assert.equal(await read(rows[0]!.id,'Status'),'Failed');
   assert.equal(await read(rows[0]!.id,'Endpoint'),'https://api.stripe.com/v1/payment_intents');
   assert.equal((await db.query('SELECT 1 FROM md_communication_delivery_outbox')).rowCount,0);
  });

  await t.test('a field changes type with its values, and back',async()=>{
   await definitions.create(tenant,'Part','Part',[field('Name','Text(255)'),field('Size','Text(50)'),field('Code','Text(50)')] as never);
   const a=await add('Part',{Name:'a',Size:'12.50'}),b=await add('Part',{Name:'b',Size:null}),c=await add('Part',{Name:'c',Size:'7'});
   const change=(name:string,dataType:string,more:Record<string,unknown>={})=>definitions.updateField(tenant,'Part',name,{label:name,dataType,...more},user);
   await change('Size','Number(10,2)');
   assert.equal(Number(await read(a,'Size')),12.5);assert.equal(await read(b,'Size'),null);assert.equal(Number(await read(c,'Size')),7);
   // The new type is really stored: a number sorts and adds up, and a word no longer fits.
   await assert.rejects(add('Part',{Name:'d',Size:'big'}));
   const [migration]=(await db.query<{id:string}>("SELECT id FROM md_field_type_migrations WHERE field_api='Size'")).rows;
   await definitions.rollbackFieldTypeMigration(tenant,'Part','Size',migration!.id);
   assert.equal(await read(a,'Size'),'12.50');assert.equal(await read(b,'Size'),null);
   await add('Part',{Name:'e',Size:'big'});
   // Values that do not fit stop the change and nothing is lost.
   await assert.rejects(change('Size','Number(10,2)'));
   assert.equal(await read(a,'Size'),'12.50');
   await change('Name','Text Area');
   assert.equal(await read(c,'Name'),'c');
   await db.query("SELECT md_native_configure_field($1,'Part',api_name) FROM md_field_definitions WHERE tenant_id=$1 AND object_api='Part'",[tenant]);
  });

  await t.test('double bookings, busy staff and repeated requests are refused',async()=>{
   await definitions.create(tenant,'Slot','Slot',[field('Name','Text(255)'),field('StartsAt','Date/Time'),field('EndsAt','Date/Time'),
    field('Staff','Text(50)'),field('Room','Text(50)'),field('Status','Text(50)'),field('Ref','Text(50)')] as never);
   await definitions.create(tenant,'Shift','Shift',[field('Name','Text(255)'),field('Person','Text(50)'),field('Day','Text(20)'),
    field('FromTime','Text(5)'),field('ToTime','Text(5)'),field('On','Checkbox')] as never);
   await definitions.create(tenant,'Away','Away',[field('Name','Text(255)'),field('Person','Text(50)'),field('Room','Text(50)'),
    field('StartsAt','Date/Time'),field('EndsAt','Date/Time'),field('On','Checkbox')] as never);
   await db.query(`INSERT INTO md_tenant_settings(tenant_id,setting_key,properties) VALUES($1,'business-calendar','{"timezone":"Europe/London"}')
    ON CONFLICT(tenant_id,setting_key) DO UPDATE SET properties=EXCLUDED.properties`,[tenant]);
   await add('Slot',{Name:'1',StartsAt:'2027-01-04T10:00:00Z',EndsAt:'2027-01-04T11:00:00Z',Staff:user,Room:'R1',Status:'Booked',Ref:'x1'});
   await add('Slot',{Name:'2',StartsAt:'2027-01-04T14:00:00Z',EndsAt:'2027-01-04T15:00:00Z',Staff:user,Status:'Cancelled'});
   const overlap={startField:'StartsAt',endField:'EndsAt',groupFields:['Staff','Room'],statusField:'Status'};
   const slot=(from:string,to:string,more={})=>({StartsAt:'2027-01-04T'+from+':00Z',EndsAt:'2027-01-04T'+to+':00Z',Staff:user,Status:'Booked',...more});
   const book=(record:Record<string,unknown>)=>db.transaction(client=>enforceRecordOverlap(client,tenant,'Slot',overlap,record));
   await assert.rejects(book(slot('10:30','11:30')),/already booked/);
   await assert.rejects(book(slot('10:30','11:30',{Staff:'other',Room:'R1'})),/already booked/);
   await book(slot('11:00','12:00'));await book(slot('14:00','15:00'));
   const once=(ref:string)=>db.transaction(client=>enforceUniqueRecordInput(client,tenant,'Slot',{field:'Ref'},{Ref:ref}));
   await assert.rejects(once('x1'),/already processed/);await once('x2');
   const guard={startField:'StartsAt',endField:'EndsAt',staffFields:['Staff'],resourceField:'Room',
    schedule:{object:'Shift',staff:'Person',active:'On',weekday:'Day',start:'FromTime',end:'ToTime'},
    exception:{object:'Away',staff:'Person',active:'On',resource:'Room',start:'StartsAt',end:'EndsAt'}};
   const free=(record:Record<string,unknown>)=>db.transaction(client=>enforceRecordAvailability(client,tenant,guard,record));
   await free(slot('08:00','09:00'));
   await add('Shift',{Name:'m',Person:user,Day:'Monday',FromTime:'09:00',ToTime:'17:00',On:'true'});
   await assert.rejects(free(slot('08:00','09:00')),/outside assigned staff/);await free(slot('09:00','10:00'));
   await add('Away',{Name:'dentist',Person:user,StartsAt:'2027-01-04T12:00:00Z',EndsAt:'2027-01-04T13:00:00Z',On:'true'});
   await assert.rejects(free(slot('12:30','13:30')),/unavailable/);await free(slot('13:00','14:00'));
  });

  await t.test('invoice totals follow their lines and an issued invoice is locked',async()=>{
   const parent='00000000-0000-4000-8000-000000000001';
   const doc:Record<string,unknown>={Status:'Draft'},lines=[
    {Id:'l1',Invoice:parent,Quantity:2,UnitPrice:3.5,DiscountAmount:1,TaxAmount:1.2,LineTotal:0}];
   const config=defaultDocumentLineTotalsConfig('InvoiceLine')!;
   await db.transaction(async client=>{
    const context={tenantId:tenant,userId:user,client,node:{id:1,type:'',config:{object:'InvoiceLine'}},evaluate:(v:unknown)=>v,
     records:{get:async()=>doc,update:async(_t:string,_u:string,object:string,_id:string,values:Record<string,unknown>)=>{
      Object.assign(object==='Invoice'?doc:lines[0]!,values);}},recordQuery:{find:async()=>lines}} as never;
    const fields:Record<string,unknown>={Invoice:parent,Quantity:1,UnitPrice:10,DiscountAmount:0,TaxAmount:2};
    await prepareDocumentLineMutation(context,config,undefined,fields);
    assert.equal(fields.LineTotal,12);
    await recalculateDocumentLineTotals(context,config,parent);
    assert.equal(doc.Total,7.2);assert.equal(lines[0]!.LineTotal,7.2);
    doc.Status='Issued';
    await assert.rejects(prepareDocumentLineMutation(context,config,undefined,{...fields}),/after the financial document is issued/);
   });
  });

  await t.test('usage and domains are shown per tenant again',async()=>{
   const express=(await import('express')).default;
   const {registerTenantInspectionRoutes}=await import('../src/system-support/tenant-inspection-routes.js');
   const other=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('empty','Empty') RETURNING id")).rows[0]!.id;
   let actor={tenant_id:tenant,user_id:user};
   const app=express();app.use(express.json(),(req,_res,next)=>{(req as unknown as {actor:object}).actor=actor;next();});
   registerTenantInspectionRoutes(app,db,{require:async()=>{}} as never,{requirePlatform:async()=>{}} as never);
   const server=app.listen(0),base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/';
   const get=async(path:string)=>(await (await fetch(base+path)).json()) as Record<string,any>;
   try{
    const {usage}=await get('tenant/usage'),empty=(await get('platform/tenants/empty/usage')).usage;
    assert.ok(usage.counts.records>0);assert.equal(empty.counts.records,0);
    const records=(await db.query<{n:string}>('SELECT sum(pg_column_size(r))::text AS n FROM md_records r WHERE tenant_id=$1',[tenant])).rows[0]!.n;
    // More than the record list alone: the values in the typed tables are counted too.
    assert.ok(usage.storageBytes>Number(records));assert.equal(empty.storageBytes,0);
    const added=await fetch(base+'tenant/domains',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hostname:'https://Shop.Customer.com/'})});
    assert.equal(added.status,201);
    assert.deepEqual((await get('tenant/domains')).domains.map((d:{hostname:string;status:string})=>[d.hostname,d.status]),[['shop.customer.com','PENDING']]);
    actor={tenant_id:other,user_id:user};
    assert.deepEqual((await get('tenant/domains')).domains,[]);
   }finally{server.close();}
  });
 }finally{
  await db.close();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
