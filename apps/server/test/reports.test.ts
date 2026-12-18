import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateRawSync} from 'node:zlib';
import {parseReportDefinition} from '../src/system-support/report-definition.js';
import {reportDateRange,runReport,zonedMidnight,type ReportObjectMeta,type ReportReader} from '../src/system-support/report-runner.js';
import {reportCsv,reportXlsx} from '../src/system-support/report-export.js';
import {isReservedRootName} from '../src/expression-engine/PageReferences.js';

/* A tiny in-memory tenant: Product -> Category, CartLine -> Product, Refund. */
const objects:ReportObjectMeta[]=[
 {apiName:'Category',label:'Category',fields:[{apiName:'Name',label:'Name',dataType:'Text'}]},
 {apiName:'Product',label:'Product',fields:[{apiName:'Name',label:'Name',dataType:'Text'},
  {apiName:'Category',label:'Category',dataType:'Lookup',relationship:{targetObject:'Category'}}]},
 {apiName:'CartLine',label:'Cart Line',fields:[{apiName:'Name',label:'Name',dataType:'Text'},
  {apiName:'Product',label:'Product',dataType:'Lookup',relationship:{targetObject:'Product'}},
  {apiName:'LineTotal',label:'Line total',dataType:'Currency(16, 2)'},{apiName:'Status',label:'Status',dataType:'Picklist'},
  {apiName:'SoldOn',label:'Sold on',dataType:'Date'}]},
 {apiName:'Refund',label:'Refund',fields:[{apiName:'Amount',label:'Amount',dataType:'Currency(16, 2)'},
  {apiName:'SoldOn',label:'Sold on',dataType:'Date'}]}
];
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const data:Record<string,Array<Record<string,unknown>>>={
 Category:[{Id:id(1),Name:'Burgers'},{Id:id(2),Name:'Drinks'}],
 Product:[{Id:id(11),Name:'BBQ Burger',Category:id(1)},{Id:id(12),Name:'Classic',Category:id(1)},{Id:id(13),Name:'Cola',Category:id(2)}],
 CartLine:[
  {Id:id(21),Name:'L1',Product:id(11),LineTotal:8.5,Status:'Paid',SoldOn:'2026-12-17'},
  {Id:id(22),Name:'L2',Product:id(12),LineTotal:7,Status:'Paid',SoldOn:'2026-12-18'},
  {Id:id(23),Name:'L3',Product:id(13),LineTotal:1.5,Status:'Paid',SoldOn:'2026-12-18'},
  {Id:id(24),Name:'L4',Product:id(13),LineTotal:1.5,Status:'Open',SoldOn:'2026-12-18'}],
 Refund:[{Id:id(31),Amount:2,SoldOn:'2026-12-18'}]
};
type Filter={field:string;operator:string;value:string|string[]};
function matches(object:string,row:Record<string,unknown>,filter:Filter):boolean{
 const [head,tail]=filter.field.split('.');
 let value=row[head];
 if(tail){
  const lookup=objects.find(o=>o.apiName===object)!.fields.find(f=>f.apiName===head)!.relationship!.targetObject!;
  value=data[lookup].find(r=>r.Id===value)?.[tail];
 }
 const v=filter.value;
 switch(filter.operator){
  case 'eq':return String(value)===v;
  case 'ne':return String(value)!==v;
  case 'gte':return String(value)>=String(v);
  case 'lt':return String(value)<String(v);
  case 'in':return (v as string[]).includes(String(value));
  default:throw Error('op '+filter.operator);
 }
}
const calls:string[]=[];
const reader:ReportReader={
 async list(_t,_u,object,limit,_o,options){
  calls.push('list:'+object);
  const rows=data[object].filter(row=>(options.filters??[]).every(f=>matches(object,row,f as Filter)));
  return {records:rows.slice(0,limit),total:rows.length};
 },
 async aggregate(_t,_u,object,options){
  calls.push('aggregate:'+object);
  const rows=data[object].filter(row=>(options.filters??[]).every(f=>matches(object,row,f as Filter)));
  const totals=(list:typeof rows)=>options.aggregates.map(a=>a.kind==='COUNT'?list.length
   :a.kind==='SUM'?list.reduce((s,r)=>s+Number(r[a.field!]),0)
   :a.kind==='MIN'?Math.min(...list.map(r=>Number(r[a.field!])))
   :a.kind==='MAX'?Math.max(...list.map(r=>Number(r[a.field!]))):0);
  if(options.aggregateGroups){
   const keyOf=(row:Record<string,unknown>)=>options.aggregateGroups!.map(g=>{
    const value=String(row[g.field]??'');
    return g.bucket==='month'?value.slice(0,8)+'01':value;
   });
   const cells=new Map<string,{keys:string[];list:typeof rows}>();
   for(const row of rows){const keys=keyOf(row),key=keys.join('\u001f');const held=cells.get(key);if(held)held.list.push(row);else cells.set(key,{keys,list:[row]});}
   return {values:totals([]),groups:[...cells].map(([key,cell])=>({key,keys:cell.keys,values:totals(cell.list)}))};
  }
  if(!options.aggregateGroupBy)return {values:totals(rows)};
  const groups=new Map<string,typeof rows>();
  for(const row of rows){const key=String(row[options.aggregateGroupBy]??'');groups.set(key,[...(groups.get(key)??[]),row]);}
  return {values:totals([]),groups:[...groups].map(([key,list])=>({key,values:totals(list)}))};
 }
};
const deps={records:reader,objects:async()=>objects};
const actor={tenant_id:'t',user_id:'u'};
const now=new Date('2026-12-18T12:00:00Z');

test('date presets are local dates in the business time zone, from Monday',()=>{
 assert.deepEqual(reportDateRange('today','','','Europe/London',now),{from:'2026-12-18',to:'2026-12-19'});
 assert.deepEqual(reportDateRange('this_week','','','Europe/London',now),{from:'2026-12-14',to:'2026-12-21'});
 assert.deepEqual(reportDateRange('last_month','','','Europe/London',now),{from:'2026-11-01',to:'2026-12-01'});
 assert.deepEqual(reportDateRange('custom','2026-12-01','2026-12-05','UTC',now),{from:'2026-12-01',to:'2026-12-06'});
 assert.equal(reportDateRange('all','','','UTC',now),null);
 // Late evening in Sydney is already tomorrow there.
 assert.deepEqual(reportDateRange('today','','','Australia/Sydney',new Date('2026-12-18T20:00:00Z')),{from:'2026-12-19',to:'2026-12-20'});
 assert.equal(zonedMidnight('2026-07-01','Europe/London'),'2026-06-30T23:00:00.000Z');
 assert.equal(zonedMidnight('2026-12-01','Europe/London'),'2026-12-01T00:00:00.000Z');
});

test('a summary report groups through lookups and totals every matching row',async()=>{
 const definition=parseReportDefinition({kind:'summary',datePreset:'all',sortBy:'b0_c1',sortDir:'desc',blocks:[{object:'CartLine',
  groupBy:'Product.Category',columns:[{summary:'COUNT'},{field:'LineTotal',summary:'SUM'},{field:'LineTotal',summary:'AVG'}],
  filters:[{field:'Status',operator:'eq',value:'Paid',input:'Status'}]}]},'SalesByCategory');
 const result=await runReport(deps,actor,definition,{now});
 assert.deepEqual(result.rows.map(r=>[r.group,r.b0_c0,r.b0_c1,r.b0_c2]),[['Burgers',2,15.5,7.75],['Drinks',1,1.5,1.5]]);
 assert.deepEqual(result.totals,{b0_c0:3,b0_c1:17,b0_c2:17/3});
 assert.equal(result.columns[0].label,'Product › Category');
 // The page (or viewer) can widen the filter: blank = all.
 const all=await runReport(deps,actor,definition,{now,inputs:{Status:''}});
 assert.equal(all.totals.b0_c0,4);
});

test('two Objects side by side by day, with a date range',async()=>{
 const definition=parseReportDefinition({kind:'summary',datePreset:'this_week',bucket:'',blocks:[
  {object:'CartLine',label:'Sales',dateField:'SoldOn',groupBy:'SoldOn',columns:[{field:'LineTotal',summary:'SUM'}],filters:[]},
  {object:'Refund',label:'Refunds',dateField:'SoldOn',groupBy:'SoldOn',columns:[{field:'Amount',summary:'SUM'}],filters:[]}]},'SalesVsRefunds');
 const result=await runReport(deps,actor,definition,{now,timeZone:'Europe/London'});
 assert.deepEqual(result.rows.map(r=>[r.group,r.b0_c0,r.b1_c0]),[['2026-12-17',8.5,0],['2026-12-18',10,2]]);
 assert.deepEqual(result.columns.map(c=>c.label),['Sold on','Sales: Sum of Line total','Refunds: Sum of Amount']);
 const today=await runReport(deps,actor,definition,{now,inputs:{DatePreset:'today'}});
 assert.deepEqual(today.rows.map(r=>r.group),['2026-12-18']);
 assert.equal(today.range.from,'2026-12-18');
});

test('a table report shows lookup names, caps the rows and totals all rows',async()=>{
 const definition=parseReportDefinition({kind:'table',blocks:[{object:'CartLine',
  columns:[{field:'Name'},{field:'Product'},{field:'Product.Category.Name'},{field:'LineTotal'}],filters:[]}]},'Lines');
 const result=await runReport(deps,actor,definition,{now,limit:2});
 assert.deepEqual(result.rows.map(r=>[r.c0,r.c1,r.c2,r.c3]),[['L1','BBQ Burger','Burgers',8.5],['L2','Classic','Burgers',7]]);
 assert.equal(result.total,4);
 assert.equal(result.cut,true);
 assert.deepEqual(result.totals,{c3:18.5});
 // Two lookup steps deep in a filter: the matching Products are found first.
 const burgers=parseReportDefinition({kind:'table',blocks:[{object:'CartLine',columns:[{field:'Name'}],
  filters:[{field:'Product.Category.Name',operator:'eq',value:'Burgers'}]}]},'Burgers');
 assert.deepEqual((await runReport(deps,actor,burgers,{now})).rows.map(r=>r.c0),['L1','L2']);
});

test('bad reports are refused with a plain message',()=>{
 assert.throws(()=>parseReportDefinition({kind:'summary',blocks:[{object:'CartLine',columns:[{field:'LineTotal'}]}]},'X'),/needs Sum, Count/);
 assert.throws(()=>parseReportDefinition({kind:'table',blocks:[{object:'A',columns:[{field:'Name'}]},{object:'B',columns:[{field:'Name'}]}]},'X'),/one Object/);
 assert.throws(()=>parseReportDefinition({blocks:[{object:'A',columns:[{summary:'COUNT'}]}]},'Total'),/another name/);
 assert.throws(()=>parseReportDefinition({blocks:[{object:'A',columns:[{summary:'COUNT'}],filters:[{field:'X',operator:'eq',value:'1',input:'From'}]}]},'Y'),/date range input/);
 assert.ok(isReservedRootName('Reports'),'no Object may be called Reports');
});

test('export: Excel keeps numbers as numbers; CSV is safe to open',async()=>{
 const definition=parseReportDefinition({kind:'table',label:'Sales / lines',blocks:[{object:'CartLine',
  columns:[{field:'Name'},{field:'LineTotal'}],filters:[]}]},'Lines');
 const result=await runReport(deps,actor,definition,{now});
 result.rows[0].c0='=HYPERLINK("x")';
 const csv=reportCsv(result);
 assert.match(csv,/^\ufeffName,Line total\r\n"'=HYPERLINK\(""x""\)",8\.5\r\n/);
 assert.match(csv,/Total,18\.5\r\n$/);
 const xlsx=reportXlsx(result);
 assert.equal(xlsx.readUInt32LE(0),0x04034b50);
 // Find the sheet entry and read it back.
 const text=entries(xlsx).get('xl/worksheets/sheet1.xml')!;
 assert.match(text,/<c r="B2"><v>8\.5<\/v><\/c>/);
 assert.match(text,/<c r="A6" s="1" t="inlineStr"><is><t xml:space="preserve">Total<\/t>/);
 assert.match(entries(xlsx).get('xl/workbook.xml')!,/sheet name="Sales   lines"/);
});
function entries(zip:Buffer):Map<string,string>{
 const out=new Map<string,string>();
 for(let at=0;zip.readUInt32LE(at)===0x04034b50;){
  const size=zip.readUInt32LE(at+18),nameLength=zip.readUInt16LE(at+26);
  const name=zip.subarray(at+30,at+30+nameLength).toString('utf8');
  const body=zip.subarray(at+30+nameLength,at+30+nameLength+size);
  out.set(name,inflateRawSync(body).toString('utf8'));
  at+=30+nameLength+size;
 }
 return out;
}

test('report access: owner, managers and edit shares change it; app-wide or read shares only view it',async()=>{
 const {reportAccess,parseShares,parseFolderName,parseVisibility}=await import('../src/system-support/report-access.js');
 const who=(userId:string,keys:string[]=[],manager=false)=>({userId,manager,creator:manager,principals:new Set(['user:'+userId,...keys])});
 const report=(visibility:'app'|'private',shares:Array<{type:'user'|'role'|'permission_set';principal:string;access:'read'|'edit'}>=[])=>
  ({ownerId:'OWNER-1',visibility,shares});
 assert.equal(reportAccess(who('owner-1'),report('private')),'edit','owner (any letter case)');
 assert.equal(reportAccess(who('x',[],true),report('private')),'edit','report manager');
 assert.equal(reportAccess(who('x'),report('app')),'read','everyone in the app views');
 assert.equal(reportAccess(who('x'),report('private')),'none','private and not shared');
 assert.equal(reportAccess(who('x',['role:Cashier']),report('private',[{type:'role',principal:'Cashier',access:'read'}])),'read');
 assert.equal(reportAccess(who('x',['permission_set:Finance']),report('app',[{type:'permission_set',principal:'Finance',access:'edit'}])),'edit');
 assert.equal(reportAccess(who('x',['role:Chef']),report('private',[{type:'role',principal:'Cashier',access:'edit'}])),'none');
 assert.equal(reportAccess(who('ab'),report('private',[{type:'user',principal:'AB',access:'edit'}])),'edit','user shares ignore letter case');
 assert.deepEqual(parseShares([{type:'user',principal:'0F8E2A1C-0000-4000-8000-000000000001',access:'edit'},{type:'role',principal:'Cashier'}]),
  [{type:'user',principal:'0f8e2a1c-0000-4000-8000-000000000001',access:'edit'},{type:'role',principal:'Cashier',access:'read'}]);
 assert.throws(()=>parseShares([{type:'role',principal:'Cashier'},{type:'role',principal:'Cashier'}]),/twice/);
 assert.throws(()=>parseShares([{type:'group',principal:'X'}]),/user, a role or a permission set/);
 assert.throws(()=>parseShares([{type:'user',principal:'not-a-user'}]),/Invalid user/);
 assert.throws(()=>parseShares(new Array(51).fill(0).map((_,i)=>({type:'role',principal:'R'+i}))),/at most 50/);
 assert.equal(parseFolderName('  Daily  ',false),'Daily');
 assert.equal(parseFolderName('',true),'');
 assert.throws(()=>parseFolderName('',false),/name/);
 assert.throws(()=>parseFolderName('<b>',false),/without/);
 assert.throws(()=>parseVisibility('team'),/app or private/);
});

test('pivot: rows by Category then Product, columns by Status, with subtotals and totals',async()=>{
 const definition=parseReportDefinition({kind:'summary',sortBy:'b0_c1',sortDir:'desc',
  blocks:[{object:'CartLine',groupBy:'Product.Category',groupBy2:'Product',across:'Status',
   columns:[{summary:'COUNT'},{summary:'SUM',field:'LineTotal'}]}]},'Pivot');
 const result=await runReport(deps,actor,definition,{now});
 assert.equal(result.levels,2);
 assert.deepEqual(result.columns.map(c=>c.key),['group','group2','x0_c0','x0_c1','x1_c0','x1_c1','b0_c0','b0_c1']);
 assert.deepEqual(result.columns.map(c=>c.label).slice(2),['Open · Count','Open · Sum of Line total','Paid · Count',
  'Paid · Sum of Line total','Total · Count','Total · Sum of Line total']);
 const view=result.rows.map(row=>[row.group,row.group2,row.x0_c0,row.x1_c0,row.b0_c1,row._subtotal??0]);
 assert.deepEqual(view,[
  ['Burgers','BBQ Burger',0,1,8.5,0],['Burgers','Classic',0,1,7,0],['Burgers total','',0,2,15.5,1],
  ['Drinks','Cola',1,1,3,0],['Drinks total','',1,1,3,1]].map(([a,b,c,d,e,f])=>[a,b===''?undefined:b,c,d,e,f]));
 assert.deepEqual([result.totals.b0_c0,result.totals.b0_c1,result.totals.x0_c0,result.totals.x1_c1],[4,18.5,1,17]);
 assert.equal(result.showTotals,true);
 // No subtotals, no totals: only the rows, and no total columns.
 const plain=await runReport(deps,actor,parseReportDefinition({kind:'summary',subtotals:false,showTotals:false,
  blocks:[{object:'CartLine',groupBy:'Product.Category',across:'Status',columns:[{summary:'COUNT'}]}]},'Plain'),{now});
 assert.deepEqual(plain.columns.map(c=>c.label),['Product › Category','Open','Paid']);
 assert.deepEqual(plain.rows.map(row=>[row.group,row.x0_c0,row.x1_c0]),[['Burgers',0,2],['Drinks',1,1]]);
 assert.equal(plain.showTotals,false);
 // Columns by month of a date.
 const months=await runReport(deps,actor,parseReportDefinition({kind:'summary',acrossBucket:'month',
  blocks:[{object:'CartLine',groupBy:'Status',across:'SoldOn',columns:[{summary:'SUM',field:'LineTotal'}]}]},'Months'),{now});
 assert.deepEqual(months.columns.map(c=>c.label),['Status','Dec 2026','Total']);
});

test('pivot: settings are checked',()=>{
 const block={object:'CartLine',columns:[{summary:'COUNT'}]};
 assert.throws(()=>parseReportDefinition({kind:'summary',blocks:[{...block,groupBy2:'Status'}]},'X'),/first row field/);
 assert.throws(()=>parseReportDefinition({kind:'summary',blocks:[{...block,groupBy:'Status',across:'Status'}]},'X'),/used once/);
 assert.throws(()=>parseReportDefinition({kind:'summary',blocks:[{...block,groupBy:'Status',across:'SoldOn'},
  {object:'Refund',columns:[{summary:'COUNT'}]}]},'X'),/one Object/);
 assert.throws(()=>parseReportDefinition({kind:'summary',acrossBucket:'month',blocks:[{...block,groupBy:'Status'}]},'X'),/Columns field/);
 assert.throws(()=>parseReportDefinition({kind:'summary',subtotals:'yes',blocks:[block]},'X'),/on or off/);
 assert.equal(parseReportDefinition({kind:'summary',blocks:[block]},'X').showTotals,true);
});
