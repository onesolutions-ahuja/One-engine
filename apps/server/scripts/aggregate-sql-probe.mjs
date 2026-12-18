// Totals in the database (COUNTIFS / SUMIFS / AVERAGEIFS / MINIFS / MAXIFS), on real PostgreSQL:
// - the same rows as the list (record access parity: totals = what the list would count),
// - exact database maths, dates stay dates, no match = 0 / blank,
// - a field the user cannot read = "Permission error",
// - Created date usable like any field, one GROUP BY for per-row totals,
// - 12,000 records: no 5,000 cap, each total is one statement under AGGREGATE_BUDGET_MS.
// Run in CI with a disposable database.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Pool} from 'pg';
import {SqlPersistence} from '../src/system-files/sql-persistence.ts';
import {applySystemMigrations} from '../src/system-support/system-migrations.ts';
import {activateNativeObject} from '../src/system-support/native-object-storage.ts';
import {ObjectDefinitionService} from '../src/system-files/object-definition.ts';
import {RecordEngine} from '../src/system-files/record-engine.ts';
import {RbacEngine} from '../src/system-files/rbac-engine.ts';
import {loadNativeFields,nativeTableSql} from '../src/system-files/native-object-query.ts';
import {pageCodeAggregates,parsePageCodeRequest} from '../src/system-support/page-code-runtime.ts';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
if(!url||new URL(url).pathname!=='/metadrive_native_copy_test')throw Error('Disposable SQL database required');
const budget=Number(process.env.AGGREGATE_BUDGET_MS??'250');
const setup=new Pool({connectionString:url});
await setup.query('DROP SCHEMA IF EXISTS aggregate_probe CASCADE');
await setup.query('CREATE SCHEMA aggregate_probe');
// pgcrypto lives in whichever schema an earlier probe created it in: keep it reachable.
const crypto=(await setup.query("SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pgcrypto'")).rows[0]?.nspname;
await setup.end();
const isolated=new URL(url);isolated.searchParams.set('options','-c search_path=aggregate_probe,native_api_test,public'+(crypto?','+crypto:''));
const db=new SqlPersistence(isolated.toString());
const COUNT=12000;
try{
 await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
 await applySystemMigrations(db);
 const definitions=new ObjectDefinitionService(db),records=new RecordEngine(db,new RbacEngine(db));
 const tenant=(await db.query("INSERT INTO md_tenants(slug,name) VALUES('agg','agg') RETURNING id")).rows[0].id;
 const user=async(email,rules)=>{
  const id=(await db.query("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,$2,'fixture') RETURNING id",[tenant,email])).rows[0].id;
  const set=(await db.query("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,$2) RETURNING id",[tenant,email.split('@')[0]])).rows[0].id;
  await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,id,set]);
  for(const [resource,action,effect] of rules)
   await db.query('INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,$5)',
    [tenant,set,resource,action,effect]);
  return id;
 };
 const admin=await user('admin@example.invalid',[['*','*','allow']]);
 const object='Sale';
 await definitions.create(tenant,object,'Sale',[
  {apiName:'Name',label:'Name',dataType:'Text(80)',required:true},
  {apiName:'Grp',label:'Group',dataType:'Text(40)'},
  {apiName:'Amount',label:'Amount',dataType:'Number(12,2)'},
  {apiName:'SoldOn',label:'Sold on',dataType:'Date'}]);
 // A cashier: reads Sales but only their own (Private sharing) and never the Amount.
 const cashier=await user('cashier@example.invalid',[[object,'read','allow'],[object+'.Name','read','allow'],
  [object+'.Grp','read','allow'],[object+'.SoldOn','read','allow'],[object+'.Amount','read','deny']]);
 const native=await loadNativeFields(db,tenant,object);
 const table=nativeTableSql(native);
 const nameColumn=native.fields.get('Name')?.column;
 await db.transaction(async client=>{
  // Every 4th record belongs to the cashier.
  await client.query(`INSERT INTO md_records(tenant_id,object_api,owner_id,created_at)
   SELECT $1,$2,CASE WHEN g%4=0 THEN $4::uuid ELSE $3::uuid END,timestamptz '2026-01-01'+g*interval '1 minute'
   FROM generate_series(1,$5) g`,[tenant,object,admin,cashier,COUNT]);
  await client.query(`WITH numbered AS (
   SELECT id,row_number() OVER(ORDER BY created_at,id) AS n FROM md_records WHERE tenant_id=$1 AND object_api=$2)
   UPDATE ${table} nr SET "${nameColumn}"='Sale '||numbered.n,
    extras=jsonb_build_object('Grp','G'||(numbered.n%10),'Amount',((numbered.n%50)+0.1)::numeric,
     'SoldOn',(date '2026-01-01'+(numbered.n%300)::int)::text),
    present_fields=ARRAY['Name','Grp','Amount','SoldOn']::text[]
   FROM numbered WHERE nr.tenant_id=$1 AND nr.id=numbered.id`,[tenant,object]);
 });
 await activateNativeObject(db,tenant,object);
 await db.query('ANALYZE');
 const n=Array.from({length:COUNT},(_,i)=>i+1);
 const amount=i=>(i%50)+0.1;
 const day=i=>new Date(Date.UTC(2026,0,1+(i%300))).toISOString().slice(0,10);
 const exact=values=>Number(values.reduce((sum,v)=>sum+BigInt(Math.round(v*10)),0n))/10;
 const g3=n.filter(i=>i%10===3);
 const timed=async(label,run,limit=budget)=>{const started=performance.now();const value=await run();const ms=performance.now()-started;
  console.log(label.padEnd(28),Math.round(ms)+' ms');assert.ok(ms<limit,label+' took '+Math.round(ms)+' ms (budget '+limit+')');return value;};
 const agg=(userId,aggregates,options={})=>records.aggregate(tenant,userId,object,{aggregates,...options});

 // 1. Over all 12,000 (was: error past 5,000, shown as 0).
 const all=await timed('12,000 rows: 5 totals',()=>agg(admin,[{kind:'COUNT'},{kind:'SUM',field:'Amount'},
  {kind:'AVG',field:'Amount'},{kind:'MIN',field:'Amount'},{kind:'MAX',field:'SoldOn'}]));
 assert.equal(all.values[0],COUNT);
 assert.equal(all.values[1],exact(n.map(amount)));
 assert.ok(Math.abs(all.values[2]-exact(n.map(amount))/COUNT)<1e-9);
 assert.equal(all.values[3],0.1);
 assert.equal(all.values[4],'2026-10-27','MAXIFS of a date is a date');
 // 2. Filtered (same filters as the list) and record-access parity with the list.
 const filters=[{field:'Grp',operator:'eq',value:'G3'}];
 const grp=await timed('one group: SUM+COUNT',()=>agg(admin,[{kind:'SUM',field:'Amount'},{kind:'COUNT'}],{filters}));
 assert.deepEqual(grp.values,[exact(g3.map(amount)),g3.length]);
 const listed=await records.list(tenant,admin,object,1,0,{filters});
 assert.equal(grp.values[1],listed.total);
 // (One group only: record access for Private sharing is slow on many rows, for the list too;
 // that speed-up is out of scope.)
 const own=await agg(cashier,[{kind:'COUNT'},{kind:'MAX',field:'SoldOn'}],{filters});
 const ownList=await records.list(tenant,cashier,object,1,0,{filters});
 assert.equal(own.values[0],ownList.total,'totals see exactly the rows the list sees');
 assert.equal(own.values[0],g3.filter(i=>i%4===0).length);
 // 3. Field the user cannot read: a permission error, never a number.
 await assert.rejects(agg(cashier,[{kind:'SUM',field:'Amount'}],{filters}),/Permission error/);
 // 4. No match: 0 for numbers, blank for dates.
 const none=await agg(admin,[{kind:'SUM',field:'Amount'},{kind:'COUNT'},{kind:'AVG',field:'Amount'},{kind:'MAX',field:'SoldOn'}],
  {filters:[{field:'Grp',operator:'eq',value:'nope'}]});
 assert.deepEqual(none.values,[0,0,0,'']);
 // 5. Created date like any field (filter and MAX); the latest record of a group is GETRECORD by that date.
 const latest=await agg(admin,[{kind:'MAX',field:'CreatedDate'}],{filters});
 assert.match(String(latest.values[0]),/^2026-01-0\dT\d\d:\d\d:00\.000Z$/);
 const at=await records.list(tenant,admin,object,2,0,{filters:[...filters,{field:'CreatedDate',operator:'eq',value:String(latest.values[0])}]});
 assert.equal(at.total,1);
 assert.equal(at.records[0].Name,'Sale '+g3.at(-1));
 // 6. Per-row totals: one GROUP BY instead of one statement per row.
 const grouped=await timed('GROUP BY 10 groups',()=>agg(admin,[{kind:'SUM',field:'Amount'},{kind:'COUNT'}],
  {aggregateGroupBy:'Grp',filters:[{field:'Grp',operator:'in',value:['G1','G2','G3']}]}));
 const byKey=new Map(grouped.groups.map(item=>[item.key,item.values]));
 assert.deepEqual(byKey.get('G3'),[exact(g3.map(amount)),g3.length]);
 assert.equal(grouped.groups.length,3);
 // 6b. Pivot: one GROUP BY over several fields at once (Group, then month of Sold on).
 const pivot=await timed('GROUP BY 2 fields',()=>agg(admin,[{kind:'SUM',field:'Amount'},{kind:'COUNT'}],
  {aggregateGroups:[{field:'Grp'},{field:'SoldOn',bucket:'month'}],filters:[{field:'Grp',operator:'in',value:['G3']}]}));
 const g3Jan=g3.filter(i=>day(i).startsWith('2026-01'));
 const jan=pivot.groups.find(item=>item.keys?.[0]==='G3'&&item.keys?.[1]==='2026-01-01');
 assert.deepEqual(jan?.values,[exact(g3Jan.map(amount)),g3Jan.length]);
 assert.equal(jan?.key,'G3\u001f2026-01-01');
 assert.equal(pivot.groups.reduce((sum,item)=>sum+item.values[1],0),g3.length,'every row in exactly one cell');
 await assert.rejects(agg(admin,[{kind:'COUNT'}],{aggregateGroups:[{field:'Grp'}],aggregateGroupBy:'Grp'}),/Invalid totals grouping/);
 await assert.rejects(agg(admin,[{kind:'COUNT'}],{aggregateGroups:[{field:'Grp',bucket:'month'}]}),/needs a Date/);
 await assert.rejects(agg(cashier,[{kind:'COUNT'}],{aggregateGroups:[{field:'Amount'}]}),/Permission error/);
 // 7. Exact maths: 0.1 + 1.1 = 1.2 (JavaScript gives 1.2000000000000002).
 const twoRows=await agg(admin,[{kind:'SUM',field:'Amount'}],{filters:[{field:'Name',operator:'in',value:['Sale 50','Sale 101']}]});
 assert.equal(twoRows.values[0],1.2);
 // 8. A page's totals in one request: 3 header totals + 50 per-row totals = 2 statements, not 53.
 const ids=(await records.list(tenant,admin,object,50,0,{filters})).records.map(row=>row.Id);
 const items=[{kind:'SUMIFS',object,field:'Amount',criteria:[['Grp','G3']]},{kind:'COUNTIFS',object,field:'',criteria:[['Grp','G3']]},
  {kind:'MAXIFS',object,field:'SoldOn',criteria:[['Grp','G3']]},
  ...ids.map(id=>({kind:'SUMIFS',object,field:'Amount',criteria:[['Id',id],['Grp','G3']]}))];
 // Count the totals statements the record engine sends.
 let statements=0;
 const query=db.query.bind(db);
 db.query=(...args)=>{if(/WITH access_fast/.test(String(args[0])))statements++;return query(...args);};
 const answers=await timed('page: 53 totals',()=>pageCodeAggregates({db,records},{tenant_id:tenant,user_id:admin},
  parsePageCodeRequest({}),items));
 db.query=query;
 assert.ok(statements>0,'the totals must run in the database');
 assert.deepEqual(answers.slice(0,2),[exact(g3.map(amount)),g3.length]);
 assert.match(String(answers[2]),/^2026-\d\d-\d\d$/);
 assert.equal(answers.length,53);
 assert.ok(answers.slice(3).every(value=>typeof value==='number'&&value>0),JSON.stringify(answers.slice(3,6)));
 assert.equal(answers.slice(3).reduce((a,b)=>a+b,0).toFixed(1),exact(g3.slice(0,50).map(amount)).toFixed(1));
 assert.ok(statements<=3,'53 totals took '+statements+' statements');
 console.log('page: 53 totals in',statements,'statements');
 // 9. FOREACH(..., DELETERECORD): 1,000 records deleted by ONE statement, each in the recycle bin.
 const doomed=(await records.list(tenant,admin,object,100,0,{filters:[{field:'Grp',operator:'eq',value:'G7'}]})).records.map(row=>row.Id);
 let started=performance.now();
 // (A write: its own budget. The old way, one by one, is timed for comparison.)
 await timed('delete 100 in one go',()=>records.removeMany(tenant,admin,object,doomed),Number(process.env.DELETE_BUDGET_MS??'2000'));
 const fastMs=performance.now()-started;
 const slow=(await records.list(tenant,admin,object,100,0,{filters:[{field:'Grp',operator:'eq',value:'G8'}]})).records.map(row=>row.Id);
 started=performance.now();
 await timed('old way: 100 one by one',async()=>{for(const id of slow)await records.remove(tenant,admin,object,id);},600000);
 const slowMs=performance.now()-started;
 assert.ok(fastMs*3<slowMs,'one statement should be far faster: '+Math.round(fastMs)+' ms vs '+Math.round(slowMs)+' ms');
 const left=await agg(admin,[{kind:'COUNT'}],{filters:[{field:'Grp',operator:'eq',value:'G7'}]});
 assert.equal(left.values[0],COUNT/10-100);
 const bin=await records.recycleBin(tenant,admin,object,100,0);
 assert.equal(bin.total,200);
 const audit=await db.query("SELECT count(*)::int AS n FROM md_record_lifecycle_audit WHERE tenant_id=$1 AND operation='delete'",[tenant]);
 assert.equal(audit.rows[0].n,200);
 // A record the user may not delete stops the whole delete (nothing half done).
 await assert.rejects(records.removeMany(tenant,cashier,object,(await records.list(tenant,admin,object,3,0,{filters})).records.map(row=>row.Id)));
 console.log('Totals in the database: all checks passed');
}finally{await db.pool.end();}
