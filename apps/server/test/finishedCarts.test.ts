/** Finished carts go for good; open sales with items, held sales and unsettled money stay (PostgreSQL). */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
// An app's own fields are columns; fields a company added itself are kept together in one column.
for(const packaged of [false,true])test('only open and held carts are kept ('+(packaged?'app fields':'own fields')+')',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {RecordEngine}=await import('../src/system-files/record-engine.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {clearFinishedCarts}=await import('../src/system-support/finished-carts.js');
 const schema='carts_'+Date.now(),setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+schema+',public');
 const db=new SqlPersistence(isolated.toString());
 t.after(async()=>{await db.close();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();});
 await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
 await applySystemMigrations(db);await applySystemMigrations(db);
 const one=async(sql:string,values:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',values)).rows[0]!.id;
 const records=new RecordEngine(db,new RbacEngine(db)),definitions=new ObjectDefinitionService(db);
 const field=(apiName:string,dataType:string,more={})=>({apiName,label:apiName,dataType,...more});
 const link=(name:string,to:string)=>field(name,'Lookup('+to+')',{relatedObject:to});
 const text=(name:string)=>field(name,'Text(80)'),money=(name:string)=>field(name,'Currency(12,2)');
 const company=async(slug:string)=>{
  const tenant=await one("INSERT INTO md_tenants(slug,name,status) VALUES($1,$1,'ACTIVE')",[slug]);
  const user=await one("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,'a@b.test','x')",[tenant]);
  const set=await one("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'all')",[tenant]);
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
  await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
  return {tenant,user,make:(object:string,values:object)=>records.create(tenant,user,object,values as never)};
 };
 const define=async(tenant:string,objects:Array<[string,unknown[]]>)=>{
  if(packaged){
   const app=await one("INSERT INTO md_apps(api_name,label,enabled,tenant_owner_id) VALUES($1,$1,true,$2)",['app'+tenant.slice(0,6),tenant]);
   await db.query('INSERT INTO md_app_package_versions(app_id,version,published) VALUES($1,1,true)',[app]);
   for(const [name,fields] of objects)for(const {apiName} of fields as Array<{apiName:string}>)
    await db.query("INSERT INTO md_app_package_resources(app_id,version,resource_type,api_name,parent_api) VALUES($1,1,'Field',$2,$3)",[app,apiName,name]);
   await db.query('INSERT INTO md_app_installations(tenant_id,app_id) VALUES($1,$2)',[tenant,app]);
   await db.query('INSERT INTO md_tenant_app_installed_versions(tenant_id,app_id,version) VALUES($1,$2,1)',[tenant,app]);
  }
  for(const [name,fields] of objects){await definitions.create(tenant,name,name,fields as never);await activateNativeObject(db,tenant,name);}
 };
 const shop=await company('shop'),{tenant,user,make}=shop;
 await define(tenant,[
  ['StaffMember',[text('Name')]],['Invoice',[text('Name')]],
  ['InvoiceLine',[text('Name'),link('Invoice','Invoice'),link('SalesStaff','StaffMember'),money('LineTotal'),field('Quantity','Number(8,2)')]],
  ['Cart',[text('Name'),text('Status'),text('SessionKey'),text('DeviceKey'),money('Total'),link('Invoice','Invoice'),link('ParentCart','Cart')]],
  ['CartLine',[text('Name'),text('Status'),text('session_key__c'),link('Cart','Cart'),link('ParentLine','CartLine'),link('SalesStaff','StaffMember'),money('LineTotal'),field('Quantity','Number(8,2)')]],
  ['CardPayment',[text('Name'),text('Status'),link('Cart','Cart')]],['ServicePoint',[text('Name'),link('CurrentCart','Cart')]],
  ['Order',[text('Name'),link('Cart','Cart')]],['OrderLine',[text('Name'),link('CartLine','CartLine')]],
 ]);
 assert.equal((await db.query("SELECT 1 FROM md_native_fields WHERE tenant_id=$1 AND object_api='Cart' AND field_api='Status' AND column_name IS NOT NULL",[tenant])).rows.length,packaged?1:0);
 const staff=await make('StaffMember',{Name:'Ann'}),invoice=await make('Invoice',{Name:'INV-1'});
 const sold=await make('InvoiceLine',{Name:'Tea',Invoice:invoice,LineTotal:5,Quantity:2});
 const cart=async(Name:string,Status:string,more:object={},items=1)=>{
  const id=await make('Cart',{Name,Status,SessionKey:Name,DeviceKey:'till',...more});
  const first:string[]=[];
  for(let n=0;n<items;n++)first.push(await make('CartLine',{Name:'Tea',Status:'x',Cart:id,LineTotal:5,Quantity:2,...(Name==='closed'?{SalesStaff:staff}:{}),...(n?{ParentLine:first[0]}:{})}));
  return {id,lines:first};
 };
 const closed=await cart('closed','Closed',{Invoice:invoice,Total:5},2);
 const go=[closed,await cart('paid','Paid',{Invoice:invoice,Total:5}),await cart('voided','Voided',{},0),await cart('empty','Open',{},0),
  await cart('refund left','Refund',{Invoice:invoice}),await cart('merged','Merged',{Total:5},0),await cart('failed card','Voided')];
 const stay=[await cart('open','Open',{Total:5},2),await cart('held','Held',{Total:5}),await cart('no invoice','Closed',{Total:5}),
  await cart('paid no invoice','Paid',{Total:5}),await cart('card money','Voided'),await cart('on a table','Paid',{Invoice:invoice}),
  await cart('split paid','Closed',{Invoice:invoice})];
 stay.push(await cart('split unpaid','Held',{ParentCart:stay[6].id}));
 stay.push(await cart('refunding','Refund',{Invoice:invoice}));
 const paidCard=await make('CardPayment',{Name:'done',Status:'Paid',Cart:closed.id});
 await make('CardPayment',{Name:'failed',Status:'Failed',Cart:go[6].id});
 await make('CardPayment',{Name:'taken',Status:'Paid',Cart:stay[4].id});
 await make('CardPayment',{Name:'back',Status:'Refunding',Cart:stay[8].id});
 await make('ServicePoint',{Name:'T1',CurrentCart:stay[5].id});
 const order=await make('Order',{Name:'K1',Cart:closed.id}),ticket=await make('OrderLine',{Name:'Tea',CartLine:closed.lines[0]});
 const binned=await make('CartLine',{Name:'Cake',Status:'Open',Cart:stay[0].id});
 await records.remove(tenant,user,'CartLine',binned);
 const count=async(where:string,of=tenant)=>Number((await db.query<{n:string}>('SELECT count(*) AS n FROM md_records WHERE tenant_id=$1 AND '+where,[of])).rows[0].n);
 // Another company's own object that only shares the name is not a till cart.
 const other=await company('other');
 await define(other.tenant,[['Cart',[text('Name'),text('Status')]]]);
 await other.make('Cart',{Name:'mine',Status:'Closed'});

 const before=await count('true');
 assert.equal(await clearFinishedCarts(db),0,'nothing is touched while it is fresh');
 assert.equal(await count('true'),before);

 const age=(by:string)=>db.query("UPDATE md_records SET updated_at=now()-$1::interval,deleted_at=CASE WHEN is_deleted THEN now()-$1::interval END",[by]);
 await age('30 minutes');await clearFinishedCarts(db);
 assert.equal(await count("object_api='Cart' AND id='"+go[1].id+"'"),1,'the last paid cart is kept for the customer screen and receipt');
 assert.equal(await count("object_api='Cart' AND id='"+closed.id+"'"),0,'a closed cart goes at once');
 await age('2 days');await clearFinishedCarts(db);

 for(const item of go){assert.equal(await count("id='"+item.id+"'"),0);for(const id of item.lines)assert.equal(await count("id='"+id+"'"),0);}
 for(const item of stay){assert.equal(await count("id='"+item.id+"' AND NOT is_deleted"),1,'kept: '+stay.indexOf(item));
  for(const id of item.lines)assert.equal(await count("id='"+id+"' AND NOT is_deleted"),1);}
 assert.equal(await count('is_deleted'),0,'lines deleted while ringing up leave the bin');
 // The rows themselves are gone, not only their index.
 for(const name of ['Cart','CartLine']){
  const table=(await db.query<{table_name:string}>('SELECT table_name FROM md_native_objects WHERE tenant_id=$1 AND object_api=$2',[tenant,name])).rows[0].table_name;
  const rows=Number((await db.query<{n:string}>('SELECT count(*) AS n FROM '+table+' WHERE tenant_id=$1',[tenant])).rows[0].n);
  assert.equal(rows,await count("object_api='"+name+"'"));
 }
 // The sale, its card payment and the kitchen ticket stay, with an empty link; who sold it is on the sale.
 const get=async(object:string,id:string)=>await records.get(tenant,user,object,id) as unknown as Record<string,unknown>;
 assert.equal((await get('InvoiceLine',sold)).SalesStaff,staff);
 assert.equal((await get('CardPayment',paidCard)).Status,'Paid');
 assert.ok(!(await get('CardPayment',paidCard)).Cart);
 assert.ok(!(await get('Order',order)).Cart);assert.ok(!(await get('OrderLine',ticket)).CartLine);
 assert.equal(await count("object_api IN('Invoice','InvoiceLine')"),2);
 assert.equal(await count("object_api='Cart'",other.tenant),1);
 assert.equal(await clearFinishedCarts(db),0,'a second run finds nothing');

 // Many at once: all go in one call.
 for(let n=0;n<60;n++)await cart('bulk'+n,'Closed',{Invoice:invoice,Total:5},2);
 await age('2 days');const start=Date.now();
 assert.equal(await clearFinishedCarts(db),180);
 console.info('60 carts cleared in '+(Date.now()-start)+' ms');
});
