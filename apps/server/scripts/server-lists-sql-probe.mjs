// Lists on the server over ALL matching rows, on real PostgreSQL (12,000 records):
// - chart totals per day / week / month (date_trunc) match a plain JS answer, for a Date field
//   and a Date/Time field cut in the business time zone, and through POST /page-code/groups,
// - a bad bucket, a non-date field or a bad time zone is refused,
// - table sort by a stored field is the server's order over every row,
// - calendar range (start < viewEnd AND end >= viewStart) returns exactly the overlapping rows.
// Each statement runs under LISTS_BUDGET_MS. Run in CI with a disposable database.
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
import {pageCodeGroups} from '../src/system-support/page-code-groups.ts';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
if(!url||new URL(url).pathname!=='/metadrive_native_copy_test')throw Error('Disposable SQL database required');
const budget=Number(process.env.LISTS_BUDGET_MS??'400');
const setup=new Pool({connectionString:url});
await setup.query('DROP SCHEMA IF EXISTS server_lists_probe CASCADE');
await setup.query('CREATE SCHEMA server_lists_probe');
// pgcrypto lives in whichever schema an earlier probe created it in: keep it reachable.
const crypto=(await setup.query("SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pgcrypto'")).rows[0]?.nspname;
await setup.end();
const isolated=new URL(url);isolated.searchParams.set('options','-c search_path=server_lists_probe,native_api_test,public'+(crypto?','+crypto:''));
const db=new SqlPersistence(isolated.toString());
const COUNT=12000;
try{
 await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
 await applySystemMigrations(db);
 const definitions=new ObjectDefinitionService(db),records=new RecordEngine(db,new RbacEngine(db));
 const tenant=(await db.query("INSERT INTO md_tenants(slug,name) VALUES('lists','lists') RETURNING id")).rows[0].id;
 const admin=(await db.query("INSERT INTO md_users(tenant_id,email,password_hash) VALUES($1,'admin@example.invalid','fixture') RETURNING id",[tenant])).rows[0].id;
 const set=(await db.query("INSERT INTO md_permission_sets(tenant_id,api_name) VALUES($1,'admin') RETURNING id",[tenant])).rows[0].id;
 await db.query('INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3)',[tenant,admin,set]);
 await db.query("INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,'*','*','allow')",[tenant,set]);
 const object='Visit';
 await definitions.create(tenant,object,'Visit',[
  {apiName:'Name',label:'Name',dataType:'Text(80)',required:true},
  {apiName:'Grp',label:'Group',dataType:'Text(40)'},
  {apiName:'Amount',label:'Amount',dataType:'Number(12,2)'},
  {apiName:'SoldOn',label:'Sold on',dataType:'Date'},
  {apiName:'StartAt',label:'Start',dataType:'Date/Time'},
  {apiName:'EndAt',label:'End',dataType:'Date/Time'}]);
 const native=await loadNativeFields(db,tenant,object);
 const table=nativeTableSql(native);
 const nameColumn=native.fields.get('Name')?.column;
 // Row n: SoldOn = 2026-01-01 + n%400 days; StartAt = 2026-01-01T00:00Z + n*37 minutes (about 10 months),
 // EndAt = StartAt + 45 minutes (blank for every 7th row).
 const amount=n=>(n%50)+0.1;
 const soldOn=n=>new Date(Date.UTC(2026,0,1+(n%400))).toISOString().slice(0,10);
 const startAt=n=>new Date(Date.UTC(2026,0,1)+n*37*60000);
 const endAt=n=>n%7===0?null:new Date(startAt(n).getTime()+45*60000);
 await db.transaction(async client=>{
  await client.query(`INSERT INTO md_records(tenant_id,object_api,owner_id,created_at)
   SELECT $1,$2,$3,timestamptz '2026-01-01'+g*interval '1 minute' FROM generate_series(1,$4) g`,[tenant,object,admin,COUNT]);
  await client.query(`WITH numbered AS (
   SELECT id,row_number() OVER(ORDER BY created_at,id) AS n FROM md_records WHERE tenant_id=$1 AND object_api=$2)
   UPDATE ${table} nr SET "${nameColumn}"='Visit '||numbered.n,
    extras=jsonb_strip_nulls(jsonb_build_object('Grp','G'||(numbered.n%10),'Amount',((numbered.n%50)+0.1)::numeric,
     'SoldOn',(date '2026-01-01'+(numbered.n%400)::int)::text,
     'StartAt',to_char((timestamptz '2026-01-01T00:00:00Z'+numbered.n*interval '37 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'EndAt',CASE WHEN numbered.n%7=0 THEN NULL ELSE to_char((timestamptz '2026-01-01T00:00:00Z'+numbered.n*interval '37 minutes'+interval '45 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END)),
    present_fields=ARRAY['Name','Grp','Amount','SoldOn','StartAt','EndAt']::text[]
   FROM numbered WHERE nr.tenant_id=$1 AND nr.id=numbered.id`,[tenant,object]);
 });
 await activateNativeObject(db,tenant,object);
 await db.query('ANALYZE');
 const n=Array.from({length:COUNT},(_,i)=>i+1);
 const exact=values=>Number(values.reduce((sum,v)=>sum+BigInt(Math.round(v*10)),0n))/10;
 const timed=async(label,run)=>{const started=performance.now();const value=await run();const ms=performance.now()-started;
  console.log(label.padEnd(34),Math.round(ms)+' ms');assert.ok(ms<budget,label+' took '+Math.round(ms)+' ms (budget '+budget+')');return value;};
 const ymd=date=>date.toISOString().slice(0,10);
 // Plain JS buckets of a UTC calendar date (YYYY-MM-DD): day, ISO week (Monday), month.
 const bucketOf=(day,bucket)=>{
  if(bucket==='day')return day;
  if(bucket==='month')return day.slice(0,8)+'01';
  const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return ymd(d);
 };
 // A Date/Time as the calendar day in a time zone.
 const zoneDay=(date,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
 const expected=(dayOf,valueOf,bucket,keep=()=>true)=>{
  const map=new Map();
  for(const i of n){if(!keep(i))continue;const key=bucketOf(dayOf(i),bucket);map.set(key,[...(map.get(key)??[]),valueOf(i)]);}
  return map;
 };
 const groups=(options)=>records.aggregate(tenant,admin,object,options);
 // 1. Date field: SUM per day / week / month over all 12,000 rows.
 for(const bucket of ['day','week','month']){
  const result=await timed('Date by '+bucket+' (SUM)',()=>groups({aggregates:[{kind:'SUM',field:'Amount'}],
   aggregateGroupBy:'SoldOn',aggregateBucket:bucket}));
  const want=expected(soldOn,amount,bucket);
  assert.equal(result.groups.length,want.size,bucket+' group count');
  for(const group of result.groups)assert.equal(group.values[0],exact(want.get(group.key)),bucket+' '+group.key);
 }
 // 2. Date/Time field, COUNT per day in the business time zone (London: summer time moves rows).
 for(const zone of ['UTC','Europe/London','America/New_York']){
  const result=await timed('Date/Time by day in '+zone,()=>groups({aggregates:[{kind:'COUNT'}],
   aggregateGroupBy:'StartAt',aggregateBucket:'day',aggregateTimeZone:zone}));
  const want=expected(i=>zoneDay(startAt(i),zone),()=>1,'day');
  assert.equal(result.groups.length,want.size,zone+' group count');
  for(const group of result.groups)assert.equal(group.values[0],want.get(group.key).length,zone+' '+group.key);
 }
 // 3. Through the route handler, with the list's filters (and a filter logic).
 const route=await timed('POST /page-code/groups (filtered)',()=>pageCodeGroups(records,{tenant_id:tenant,user_id:admin},
  {object,groupBy:'SoldOn',bucket:'month',kind:'SUM',field:'Amount',
   filters:[{field:'Grp',operator:'eq',value:'G3'},{field:'Grp',operator:'eq',value:'G4'}],filterLogic:'1 OR 2'}));
 const wantRoute=expected(soldOn,amount,'month',i=>i%10===3||i%10===4);
 assert.equal(route.groups.length,wantRoute.size);
 for(const group of route.groups)assert.equal(group.value,exact(wantRoute.get(group.key)));
 const byText=await pageCodeGroups(records,{tenant_id:tenant,user_id:admin},{object,groupBy:'Grp',kind:'COUNT'});
 assert.equal(byText.groups.length,10);
 assert.equal(byText.groups.reduce((sum,group)=>sum+group.value,0),COUNT);
 // 4. Refused: bad bucket, a text field with a bucket, a bad time zone, unknown kind.
 await assert.rejects(groups({aggregates:[{kind:'COUNT'}],aggregateGroupBy:'SoldOn',aggregateBucket:'year'}),/Invalid totals grouping/);
 await assert.rejects(groups({aggregates:[{kind:'COUNT'}],aggregateGroupBy:'Grp',aggregateBucket:'day'}),/needs a Date/);
 await assert.rejects(groups({aggregates:[{kind:'COUNT'}],aggregateGroupBy:'StartAt',aggregateBucket:'day',aggregateTimeZone:"UTC'; --"}),/Invalid time zone/);
 await assert.rejects(pageCodeGroups(records,{tenant_id:tenant,user_id:admin},{object,groupBy:'Grp',kind:'MEDIAN',field:'Amount'}),/Invalid groups request/);
 // 5. Table: sort by a stored field on the server, over every row (not the first page only).
 const sorted=await timed('sort by Amount desc (page 1)',()=>records.list(tenant,admin,object,50,0,{sortField:'Amount',sortDirection:'desc'}));
 assert.equal(sorted.total,COUNT);
 assert.ok(sorted.records.every(row=>Number(row.Amount)===49.1),'the 50 largest Amounts of all 12,000 rows');
 // 6. Calendar: rows overlapping a week (start < end of week AND (end >= start of week OR no end and start in the week)).
 const viewStart='2026-03-02T00:00:00.000Z',viewEnd='2026-03-09T00:00:00.000Z';
 const filters=[{field:'StartAt',operator:'lt',value:viewEnd},{field:'EndAt',operator:'gte',value:viewStart},
  {field:'EndAt',operator:'isBlank',value:''},{field:'StartAt',operator:'gte',value:viewStart}];
 const week=await timed('calendar week range',()=>records.list(tenant,admin,object,100,0,{filters,filterLogic:'1 AND (2 OR (3 AND 4))'}));
 const s=Date.parse(viewStart),e=Date.parse(viewEnd);
 const want=n.filter(i=>startAt(i).getTime()<e&&(endAt(i)?endAt(i).getTime()>=s:startAt(i).getTime()>=s));
 assert.equal(week.total,want.length,'calendar range count');
 assert.ok(week.total>100&&week.total<COUNT/10,'a week is a small part of the rows: '+week.total);
 console.log('Server lists: all checks passed');
}finally{await db.pool.end();}
