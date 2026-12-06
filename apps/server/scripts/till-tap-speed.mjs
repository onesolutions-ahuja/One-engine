// SmartTill tap speed: add-item and pay, through the real prefix of the live path —
// POST /api/apps/:appId/actions -> runServerAction -> ONE transaction, one V8 isolate — on a real
// PostgreSQL database. Prints, per tap: the wall time, every record call with its own ms, and the
// number of SQL round trips.
//
//   METADRIVE_SQL_TEST_DATABASE_URL=postgres://…/metadrive_native_copy_test \
//   TAP_LATENCY_MS=20 node --import tsx apps/server/scripts/till-tap-speed.mjs
//
// TAP_LATENCY_MS emulates the database being a network hop away (one delay per statement): the
// per-tap ms then follow the number of round trips, which is what a till feels.
import {readFileSync} from 'node:fs';
import pg,{Pool} from 'pg';
import {SqlPersistence} from '../src/system-files/sql-persistence.ts';
import {applySystemMigrations} from '../src/system-support/system-migrations.ts';
import {activateNativeObject} from '../src/system-support/native-object-storage.ts';
import {ObjectDefinitionService} from '../src/system-files/object-definition.ts';
import {RecordEngine} from '../src/system-files/record-engine.ts';
import {RbacEngine} from '../src/system-files/rbac-engine.ts';
import {withAuditContext,auditContext} from '../src/system-support/audit-context.ts';
import {runServerAction} from '../src/page-compiler/standalone/serverActionRuntime.ts';
import {serverModuleJs} from '../src/page-compiler/standalone/serverActions.ts';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
if(!url||new URL(url).pathname!=='/metadrive_native_copy_test')throw Error('Disposable SQL database required');
const tapCount=Number(process.env.TAPS??20);
const latency=Number(process.env.TAP_LATENCY_MS??0);

// Every statement, with its own time: TAP_TRACE=1 prints the slowest of the tap.
const statements=[];
const originalQuery=pg.Client.prototype.query;
pg.Client.prototype.query=async function(...args){
 const started=performance.now();
 const result=await originalQuery.apply(this,args);
 const ms=performance.now()-started;
 statements.push([String(args[0]).replace(/\s+/g,' ').slice(0,90),ms]);
 // The same code on a database a network hop away.
 if(latency>0)await new Promise(resolve=>setTimeout(resolve,latency));
 return result;
};

const setup=new Pool({connectionString:url});
await setup.query('DROP SCHEMA IF EXISTS tap_speed CASCADE');
await setup.query('CREATE SCHEMA tap_speed');
await setup.end();
const isolated=new URL(url);isolated.searchParams.set('options','-c search_path=tap_speed,native_api_test,public');
const db=new SqlPersistence(isolated.toString());
const steps=[];

/** Every record call the action makes, with its own time. */
function timed(engine){
 const time=(name,run)=>async(...args)=>{
  const started=performance.now();
  try{return await run(...args);}
  finally{steps.push([name,performance.now()-started]);}
 };
 return new Proxy(engine,{get(target,key){
  const value=target[key];
  return typeof value==='function'?time(String(key),value.bind(target)):value;
 }});
}

try{
 await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
 await applySystemMigrations(db);
 const definitions=new ObjectDefinitionService(db);
 const engine=new RecordEngine(db,new RbacEngine(db));
 engine.setRecordTriggerHandler(async()=>undefined);
 const records=timed(engine);
 const tenant=(await db.query("INSERT INTO md_tenants(slug,name) VALUES('tapspeed','tapspeed') RETURNING id")).rows[0].id;
 const user=(await db.query("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,'tapspeed@example.invalid','fixture') RETURNING id",[tenant])).rows[0].id;
 const set=(await db.query("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'Taps') RETURNING id",[tenant])).rows[0].id;
 await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,user,set]);
 await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
 await definitions.create(tenant,'Product','Product',[
  {apiName:'Name',label:'Name',dataType:'Text(80)',required:true},
  {apiName:'Price',label:'Price',dataType:'Number(12,2)'}]);
 await definitions.create(tenant,'Cart','Cart',[
  {apiName:'Name',label:'Name',dataType:'Text(80)',required:true},
  {apiName:'Status',label:'Status',dataType:'Text(80)'},
  {apiName:'Total',label:'Total',dataType:'Number(12,2)'},
  {apiName:'SessionKey',label:'Session',dataType:'Text(80)'}]);
 await definitions.create(tenant,'CartLine','Cart line',[
  {apiName:'Product',label:'Product',dataType:'Lookup',relatedObject:'Product'},
  {apiName:'Cart',label:'Cart',dataType:'Lookup',relatedObject:'Cart'},
  {apiName:'Quantity',label:'Quantity',dataType:'Number(12,2)'},
  {apiName:'LineTotal',label:'Line total',dataType:'Number(12,2)'},
  {apiName:'UnitPrice',label:'Unit price',dataType:'Number(12,2)'}]);
 await definitions.create(tenant,'Bill','Bill',[
  {apiName:'Cart',label:'Cart',dataType:'Lookup',relatedObject:'Cart'},
  {apiName:'Total',label:'Total',dataType:'Number(12,2)'},
  {apiName:'Status',label:'Status',dataType:'Text(80)'}]);
 for(const object of ['Product','Cart','CartLine','Bill'])await activateNativeObject(db,tenant,object);
 const cart=await engine.create(tenant,user,'Cart',{Name:'Cart 1',Status:'Open',Total:0,SessionKey:'s-1'});
 const products=[];
 for(let at=0;at<40;at+=1)products.push(await engine.create(tenant,user,'Product',{Name:'P '+(at+1),Price:1.5+at}));
 for(let at=0;at<5;at+=1)await engine.create(tenant,user,'CartLine',
  {Cart:cart,Product:products[at],Quantity:2,LineTotal:(1.5+at)*2,UnitPrice:1.5+at});

 // The till's two taps, as the converter's page.server.js writes them (same record calls).
 const pageServer=`export const actions = {
 "grid.click": async (db, input) => {
  const product = await db.get("Product", {Id: input.event.value});
  const lines = await db.list("CartLine", {Cart: input.values.CartId, Product: input.event.value});
  const cart = await db.get("Cart", {Id: input.values.CartId});
  const line = lines[0];
  const price = Number(product.Price);
  if (line) await db.update("CartLine", line.Id, {Quantity: Number(line.Quantity) + 1,
   LineTotal: (Number(line.Quantity) + 1) * price});
  else await db.create("CartLine", {Cart: input.values.CartId, Product: input.event.value,
   Quantity: 1, LineTotal: price, UnitPrice: price});
  await db.update("Cart", cart.Id, {Total: Number(cart.Total) + price});
  return {effects: []};
 },
 "payButton.click": async (db, input) => {
  const cart = await db.get("Cart", {Id: input.values.CartId});
  const lines = await db.list("CartLine", {Cart: input.values.CartId});
  const total = lines.reduce((sum, line) => sum + Number(line.LineTotal), 0);
  const bill = await db.create("Bill", {Cart: cart.Id, Total: total, Status: "Paid"});
  await db.update("Cart", cart.Id, {Status: "Paid", Total: total});
  return {effects: [{set: {Paid: bill.Id}}]};
 }
};
`;
 const modules={'till':await serverModuleJs(pageServer)};
 const actor={tenant_id:tenant,user_id:user};
 const runs={add:[],pay:[]};

 const run=async(kind,action,values,event)=>{
  steps.length=0;statements.length=0;
  const request={page:'till',action,requestId:Math.random().toString(36).slice(2)+Date.now(),
   input:{values,recordId:'',rowObject:'Product',event,sessionId:'s-1',answers:{},device:{}}};
  let answer;
  const trips=await withAuditContext({actorUser:user,actorTenant:tenant,timing:{dbTrips:0,dbMs:0,started:performance.now()}},
   async()=>{
    const started=performance.now();
    answer=await runServerAction({db,records} ,actor,'',modules,request);
    runs[kind].push({ms:performance.now()-started,steps:[...steps],statements:[...statements],
     trips:auditContext().timing.dbTrips});
    return auditContext().timing.dbTrips;
   });
  if(!answer.ok)throw Error(kind+' failed: '+answer.error);
  return trips;
 };

 for(let at=0;at<tapCount;at+=1)
  await run('add','grid.click',{CartId:cart},{value:products[at%products.length]});
 for(let at=0;at<tapCount;at+=1)
  await run('pay','payButton.click',{CartId:cart},{value:''});

if(process.env.TAP_ORDER)for(const kind of ['add','pay']){
 const slowest=runs[kind].reduce((a,b)=>b.ms>a.ms?b:a);
 console.info('');
 const sum=slowest.statements.reduce((total,[,ms])=>total+ms,0);
 console.info(kind+' statements, in order (slowest tap, '+slowest.ms.toFixed(1)+' ms; '
  +slowest.statements.length+' statements = '+sum.toFixed(1)+' ms; '+slowest.steps.length+' record calls):');
 for(const [sql,ms] of [...slowest.statements].sort((a,b)=>b[1]-a[1]))
  console.info('  '+ms.toFixed(1).padStart(6)+' ms  '+sql);
}
 const report=(kind)=>{
  const taps=runs[kind];
  if(process.env.TAP_TRACE){
   const seen=new Map();
   for(const tap of taps)for(const [sql,ms] of (tap.statements??[])){
    const held=seen.get(sql)??{calls:0,ms:0};
    held.calls+=1;held.ms+=ms;seen.set(sql,held);
   }
   console.info('\n'+kind+' statements, per tap:');
   for(const [sql,held] of [...seen].sort((a,b)=>b[1].ms-a[1].ms).slice(0,10))
    console.info('  '+(held.ms/taps.length).toFixed(1).padStart(7)+' ms  '
     +(held.calls/taps.length).toFixed(1)+'x  '+sql);
  }
  const times=taps.map(tap=>tap.ms).sort((a,b)=>a-b);
  const median=times[Math.floor(times.length/2)];
  const names=new Map();
  for(const tap of taps)for(const [name,ms] of tap.steps){
   const held=names.get(name)??{calls:0,ms:0};
   held.calls+=1;held.ms+=ms;names.set(name,held);
  }
  const calls=taps.reduce((sum,tap)=>sum+tap.steps.length,0)/taps.length;
  const trips=taps.reduce((sum,tap)=>sum+tap.trips,0)/taps.length;
  console.info(`\n${kind}: median ${median.toFixed(1)} ms/tap, min ${times[0].toFixed(1)}, `+
   `max ${times[times.length-1].toFixed(1)} over ${taps.length} taps | `+
   `${calls.toFixed(1)} record calls, ${trips.toFixed(1)} SQL trips per tap`+
   (latency?` (database ${latency} ms away)${''}`:''));
  for(const [name,held] of [...names].sort((a,b)=>b[1].ms-a[1].ms))
   console.info(`  ${name.padEnd(14)} ${(held.ms/taps.length).toFixed(1).padStart(7)} ms/tap `+
    `${(held.calls/taps.length).toFixed(1).padStart(5)} calls\t${(held.ms/held.calls).toFixed(2)} ms each`);
 };
 report('add');
 report('pay');
}finally{
 await db.close();
}
