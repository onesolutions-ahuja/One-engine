/** Installing a card connector on a real database: credential, Named Device and a safe reinstall. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
test('card connector install adds its device and keeps keys on reinstall (PostgreSQL)',{skip:!url,timeout:600_000},async()=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {ObjectDefinitionService}=await import('../src/system-files/object-definition.js');
 const {activateNativeObject}=await import('../src/system-support/native-object-storage.js');
 const {loadNativeFields,nativeTableSql,nativeValueSql}=await import('../src/system-files/native-object-query.js');
 const {seedConnectorAppCatalog,installConnectorApp}=await import('../src/app-seeders/connector-apps.js');
 const schema='connector_install_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  await seedConnectorAppCatalog(db);
  const tenant=(await db.query<{id:string}>("INSERT INTO md_tenants(slug,name) VALUES('shop','Shop') RETURNING id")).rows[0]!.id;
  const definitions=new ObjectDefinitionService(db);
  const text=(apiName:string)=>({apiName,label:apiName,dataType:'Text(255)'});
  const box=(apiName:string)=>({apiName,label:apiName,dataType:'Checkbox'});
  await definitions.create(tenant,'NamedDevice','Named Device',[...['Name','DeviceType','Connection','Connector','DeviceId'].map(text),box('Active'),box('IsDefault')] as never);
  await activateNativeObject(db,tenant,'NamedDevice');
  // As AppExchange does before it installs an app.
  await db.query(`INSERT INTO md_app_installations(tenant_id,app_id) SELECT $1,id FROM md_apps WHERE api_name IN ('StripeConnector','SquareConnector')`,[tenant]);
  const install=(name:'StripeConnector'|'SquareConnector')=>db.transaction(client=>installConnectorApp(client as never,tenant,name));
  const devices=async()=>db.transaction(async client=>{
   const meta=await loadNativeFields(client as never,tenant,'NamedDevice');
   const v=(field:string)=>nativeValueSql(meta,field,'nr',true)+'::text AS "'+field+'"';
   return (await client.query(`SELECT ${['Name','DeviceType','Connection','Connector','Active','IsDefault'].map(v).join(',')}
    FROM md_records r JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
    WHERE r.object_api='NamedDevice' ORDER BY r.created_at`)).rows as Record<string,string>[];
  });
  await install('StripeConnector');
  let rows=await devices();
  assert.equal(rows.length,1);
  assert.deepEqual({...rows[0]},{Name:'Stripe Terminal card reader',DeviceType:'Card Reader',Connection:'Cloud API',Connector:'StripeConnector',Active:'true',IsDefault:'true'});

  // A second provider must not take over the reader the till already uses.
  await install('SquareConnector');
  rows=await devices();
  assert.equal(rows.length,2);
  assert.equal(rows[1]!.Active,'false');assert.equal(rows[1]!.IsDefault,'false');

  // The shop pastes its key, moves to its own URL and adds an operation; the package gets an update.
  await db.query(`UPDATE md_named_credentials SET secret_ciphertext='\\x0102',base_url='https://connect.squareup.com/'
   WHERE tenant_id=$1 AND name='onesys_square'`,[tenant]);
  await db.query(`UPDATE md_system_definitions SET properties=jsonb_set(jsonb_set(properties,'{operations,StartPayment,path}','"old/path"'),
   '{operations,Mine}','{"method":"GET","path":"mine"}') WHERE tenant_id=$1 AND kind='connector-providers' AND api_name='SquareConnector'`,[tenant]);
  await install('SquareConnector');
  const credential=(await db.query<{secret:string;base_url:string}>(`SELECT encode(secret_ciphertext,'hex') secret,base_url
   FROM md_named_credentials WHERE tenant_id=$1 AND name='onesys_square'`,[tenant])).rows[0]!;
  assert.deepEqual({...credential},{secret:'0102',base_url:'https://connect.squareup.com/'});
  const operations=(await db.query<{operations:Record<string,{path:string}>}>(`SELECT properties->'operations' operations FROM md_system_definitions
   WHERE tenant_id=$1 AND kind='connector-providers' AND api_name='SquareConnector'`,[tenant])).rows[0]!.operations;
  assert.equal(operations.StartPayment!.path,'v2/terminals/checkouts');
  assert.equal(operations.Mine!.path,'mine');
  // A new release reaches an installed connector by itself, with the same care as a reinstall.
  await db.query(`UPDATE md_system_definitions SET properties=jsonb_set(properties,'{operations,StartPayment,path}','"old/path"')
   WHERE tenant_id=$1 AND kind='connector-providers' AND api_name='SquareConnector'`,[tenant]);
  await seedConnectorAppCatalog(db);
  const after=(await db.query<{start:string;mine:string;secret:string}>(`SELECT p.properties#>>'{operations,StartPayment,path}' start,p.properties#>>'{operations,Mine,path}' mine,
   (SELECT encode(secret_ciphertext,'hex') FROM md_named_credentials WHERE tenant_id=$1 AND name='onesys_square') secret
   FROM md_system_definitions p WHERE p.tenant_id=$1 AND p.kind='connector-providers' AND p.api_name='SquareConnector'`,[tenant])).rows[0]!;
  assert.deepEqual({...after},{start:'v2/terminals/checkouts',mine:'mine',secret:'0102'});
  assert.equal((await devices()).length,2);
 }finally{
  await db.close?.();
  await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
 }
});
