/**
 * The app link's build must run, and publishing must always build it.
 *
 * Two real failures on 7 Dec 2026 (Smart Till: publish returned 200 and the app still said
 * "This app has no standalone build yet"):
 *
 *  - GET /api/apps/:app/standalone rebuilt with the plain pool-backed db, outside any
 *    transaction, so `SAVEPOINT app_standalone` failed with PostgreSQL 25P01 and the swallowed
 *    error left no build row;
 *  - publishing an app whose page layouts were already live skipped the page publish — and the
 *    standalone build went with it, so an unchanged app could never get a build.
 *
 * These tests drive the real rebuild against a database that behaves like PostgreSQL where it
 * matters (SAVEPOINT outside a transaction fails; a row only survives a COMMIT), and inject the
 * converter so the failure is the one under test, not a fixture.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {publishAppVersion} from '../src/system-support/app-version-service.js';
import {rebuildStandalone,resolveStandaloneHome,type StandaloneBuilder,
 type StandaloneInput} from '../src/page-compiler/standalone/standaloneStore.js';

type Stored={appApi:string;version:number;issues:string[]};

/** The one row a build writes, and the transaction rules it must obey. */
class FakeDb{
 readonly committed:Stored[]=[];
 readonly queries:string[]=[];
 private depth=0;
 private pending:Stored[]=[];
 constructor(private readonly answer:(sql:string)=>unknown[]=()=>[]){}
 inTransaction():boolean{return this.depth>0;}
 async query<T=unknown>(sql:string,params:readonly unknown[]=[]):Promise<{rows:T[];rowCount:number}>{
  const text=sql.replace(/\s+/g,' ').trim();
  this.queries.push(text);
  // PostgreSQL: SAVEPOINT is only valid inside a transaction block (25P01).
  if(/^(?:SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)\b/i.test(text)&&!this.inTransaction())
   throw new Error('SAVEPOINT can only be used in transaction blocks');
  if(/^INSERT INTO md_app_standalone\b/i.test(text)){
   if(!this.inTransaction())throw new Error('the build row was stored outside a transaction');
   this.pending.push({appApi:String(params[1]),version:Number(params[2]),
    issues:JSON.parse(String(params[7]??'[]')) as string[]});
   return {rows:[],rowCount:1};
  }
  const rows=this.answer(text) as T[];
  return {rows,rowCount:rows.length};
 }
 async transaction<T>(run:(client:never)=>Promise<T>):Promise<T>{
  const outer=this.depth===0,mark=this.pending.length;
  this.depth++;
  try{
   const value=await run(this as never);
   if(outer){this.committed.push(...this.pending);this.pending=[];}
   return value;
  }catch(error){
   if(outer)this.pending=[];else this.pending.length=mark;
   throw error;
  }finally{this.depth--;}
 }
}

/** The converter as the build runs it: it stores what buildStandalone stores. */
const converter=(seen:{inTransaction:boolean}):StandaloneBuilder=>async(client,input)=>{
 seen.inTransaction=client.inTransaction();
 await client.query(`INSERT INTO md_app_standalone(tenant_id,app_api,version,hash,js,css,html,issues,file_count,server)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
  [input.tenantId,input.appApi,1,'hash','let app=1;','body{}','<!doctype html>',JSON.stringify([]),3,'{}']);
 return {appApi:input.appApi,version:1,hash:'hash',fileCount:3,issues:[],builtAt:new Date().toISOString()};
};

const TENANT='11111111-1111-4111-8111-111111111111';
const USER='22222222-2222-4222-8222-222222222222';
const input:StandaloneInput={tenantId:TENANT,appApi:'SMARTTILL'};

test('the app link rebuilds with the plain db and stores the build row',async()=>{
 const db=new FakeDb(),seen={inTransaction:false};
 const outcome=await rebuildStandalone(db as never,input,converter(seen));
 assert.equal(outcome.error,null,'the plain db build failed: '+outcome.error);
 assert.equal(seen.inTransaction,true,'the build must run inside a transaction (SAVEPOINT is invalid outside one)');
 assert.equal(outcome.build?.version,1);
 assert.deepEqual(db.committed,[{appApi:'SMARTTILL',version:1,issues:[]}],
  'no build row was committed');
});

test('a failed build is logged, rolled back and returned, never thrown',async()=>{
 const db=new FakeDb();
 const outcome=await rebuildStandalone(db as never,input,async()=>{
  throw new Error('Could not resolve "./pages/SMARTTILL_POS/page.tsx"');
 });
 assert.equal(outcome.build,null);
 assert.equal(outcome.error,'Could not resolve "./pages/SMARTTILL_POS/page.tsx"');
 assert.deepEqual(db.committed,[],'a failed build must not leave a row behind');
});

test('the app opens on its home page, never on an empty first page',async()=>{
 // A db that answers only the home-page questions, in the order they are asked.
 const homeDb=(versionHome:string,chosenHome:string)=>({query:async(sql:string)=>{
  if(sql.includes('FROM md_app_versions'))return {rows:versionHome?[{home_page:versionHome}]:[],rowCount:versionHome?1:0};
  if(sql.includes('FROM md_app_home_pages'))return {rows:chosenHome?[{api_name:chosenHome}]:[],rowCount:chosenHome?1:0};
  return {rows:[],rowCount:0};
 }});
 const pages=[{apiName:'kds',page:{components:[]}},{apiName:'smart_till_billing_mp',page:{components:[{}]}}];
 // The live version's home page wins when it is set.
 assert.equal(await resolveStandaloneHome(homeDb('login', 'smart_till_billing_mp') as never,
  TENANT,'SMARTTILL',pages),'login');
 // With no version home, the app's chosen home page wins (SmartTill: the till).
 assert.equal(await resolveStandaloneHome(homeDb('', 'smart_till_billing_mp') as never,
  TENANT,'SMARTTILL',pages),'smart_till_billing_mp');
 // With no home set anywhere, the first page that has components wins — never kds,
 // which has none, so the app does not open blank white.
 assert.equal(await resolveStandaloneHome(homeDb('', '') as never,
  TENANT,'SMARTTILL',pages),'smart_till_billing_mp');
 assert.equal(await resolveStandaloneHome(homeDb('', '') as never,
  TENANT,'SMARTTILL',[]),'');
});

test('publishing an app whose pages are already live still builds the standalone',async()=>{
 const livePage={page_api:'SMARTTILL_POS',layout_variant:'Custom',page_version:3,
  draft_version:3,published_version:3};
 const db=new FakeDb(sql=>{
  if(sql.startsWith('SELECT error_count FROM md_app_versions'))return [{error_count:0}];
  if(sql.includes('SELECT a.page_api,a.layout_variant,a.page_version,h.draft_version,h.published_version'))
   return [livePage];
  return [];
 });
 const built:string[]=[];
 const published=await publishAppVersion(db as never,
  {metadata:async()=>null,rebuildAppPackage:async()=>null,version:async()=>({components:[]}),publishIssues:async()=>[]} as never,TENANT,'SMARTTILL',7,USER,
  async (_client,page)=>{built.push(page.appApi);
   return {appApi:page.appApi,version:4,hash:'hash',fileCount:9,issues:[],builtAt:new Date().toISOString()};});
 // Every layout is already published, so no page publish ran: the build must still run.
 assert.equal(db.queries.some(sql=>/^INSERT INTO md_page_layout_versions\b/i.test(sql)),false);
 assert.deepEqual(built,['SMARTTILL'],'publishing an unchanged app did not build it');
 assert.deepEqual(published.standalone,{version:4,issues:[],error:null});
});
