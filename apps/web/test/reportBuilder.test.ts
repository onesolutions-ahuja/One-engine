import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {fieldChoices,parseInputs,formatCell,cutMessage,inputFilters,chartColumns,nameFromLabel,blankReport}
 from '../src/component-libraries/smart_report_builder/reportModel.mjs';
import {reportReference,reportFieldNames,reportCollection,type ReportResult} from '../src/core/pages/PageRuntime/pageReports';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const objects=[
 {apiName:'CartLine',label:'Cart Line',fields:[{apiName:'Name',label:'Name',dataType:'Text(80)'},
  {apiName:'Product',label:'Product',dataType:'Lookup',lookup:'Product'},{apiName:'LineTotal',label:'Line total',dataType:'Currency(16, 2)'},
  {apiName:'CreatedDate',label:'Created date',dataType:'Date/Time'}]},
 {apiName:'Product',label:'Product',fields:[{apiName:'Name',label:'Name',dataType:'Text(80)'},
  {apiName:'Category',label:'Category',dataType:'Lookup',lookup:'ProductCategory'},{apiName:'Price',label:'Price',dataType:'Currency(16, 2)'}]},
 {apiName:'ProductCategory',label:'Category',fields:[{apiName:'Name',label:'Name',dataType:'Text(80)'}]}
];

test('Smart Report Builder is registered like every Smart component',()=>{
 const manifest=JSON.parse(read('../src/component-libraries/manifest.json'));
 assert.ok(manifest.components.includes('smart_report_builder/component.json'));
 assert.equal(JSON.parse(read('../src/component-libraries/smart_report_builder/component.json')).apiName,'smart_report_builder');
 assert.match(read('../../server/src/app-seeders/smart-components.ts'),/"smart_report_builder"/);
 assert.match(read('../../server/src/system-support/system-migrations.ts'),/applySmartReportBuilder\(client\)/);
 assert.match(read('../../server/src/system-support/system-migrations.ts'),/await client\.query\(REPORT_DDL\)/);
});

test('field choices follow lookups up to three steps, and only own fields for totals and dates',()=>{
 const all=fieldChoices(objects,'CartLine');
 assert.ok(all.some(choice=>choice.path==='Product.Category.Name'&&choice.label==='Product › Category › Name'));
 assert.ok(all.some(choice=>choice.path==='Product'&&choice.lookup==='Product'));
 assert.deepEqual(fieldChoices(objects,'CartLine',{only:'number'}).map(choice=>choice.path),['LineTotal']);
 assert.deepEqual(fieldChoices(objects,'CartLine',{only:'date'}).map(choice=>choice.path),['CreatedDate']);
 assert.deepEqual(fieldChoices(objects,'CartLine',{only:'own'}).map(choice=>choice.path),['Name','Product','LineTotal','CreatedDate']);
});

test('inputs from the page, names, and how cells read',()=>{
 assert.deepEqual(parseInputs('Till=TILL1; Status = Paid&bad name=x\nFrom=2026-12-01'),{Till:'TILL1',Status:'Paid',From:'2026-12-01'});
 assert.equal(nameFromLabel('Sales by product (today)'),'SalesByProductToday');
 assert.equal(nameFromLabel('2026 sales'),'Report2026Sales');
 assert.equal(formatCell(1234.5,'number'),'1,234.50');
 assert.equal(formatCell(12,'number'),'12');
 assert.equal(formatCell('2026-12-18','date'),'18 Dec 2026');
 assert.equal(formatCell(true,'boolean'),'Yes');
 assert.equal(cutMessage({cut:true,kind:'table',rows:new Array(500),total:12340}),'Showing 500 of 12,340 rows. Add filters, or Export to get them all.');
 assert.equal(cutMessage({cut:false}),'');
 assert.equal(blankReport('CartLine').blocks[0].columns[0].summary,'COUNT');
 assert.deepEqual(inputFilters({blocks:[{filters:[{field:'TillId',input:'Till',value:''},{field:'Status',input:'',value:'Paid'}]},
  {filters:[{field:'TillId',input:'till',value:'x'}]}]}),[{name:'Till',field:'TillId',value:''}]);
});

const result:ReportResult={name:'SalesByProduct',label:'Sales by product',kind:'summary',showAs:'table',
 columns:[{key:'group',label:'Product',type:'text',block:-1},{key:'b0_c0',label:'Count',type:'number',block:0},
  {key:'b0_c1',label:'Sum of Line total',type:'number',block:0}],
 rows:[{_key:'BBQ',group:'BBQ Burger',b0_c0:2,b0_c1:17},{_key:'Cola',group:'Cola',b0_c0:1,b0_c1:1.5}],totals:{b0_c0:3,b0_c1:18.5},total:2,cut:false};

test('@Reports references: app and name, or this app; members are not lists of their own',()=>{
 assert.deepEqual(reportReference('=@Reports.quidtill.SalesByProduct','pos'),{app:'quidtill',name:'SalesByProduct'});
 assert.deepEqual(reportReference('@Reports.SalesByProduct','quidtill'),{app:'quidtill',name:'SalesByProduct'});
 assert.deepEqual(reportReference('@Reports.SalesByProduct.Total','quidtill'),{app:'quidtill',name:'SalesByProduct'});
 assert.equal(reportReference('@Reports.SalesByProduct',''),null);
 assert.equal(reportReference('=TABLE(Product)','quidtill'),null);
 assert.equal(reportReference('@Product.Name','quidtill'),null);
});

test('a report becomes a collection a Table or Chart can show with no setup',()=>{
 assert.deepEqual(reportFieldNames(result.columns),['Product','Count','SumOfLineTotal']);
 const {collection,object}=reportCollection(result);
 assert.deepEqual(collection.columns,['Product','Count','SumOfLineTotal']);
 assert.equal(collection.objectApiName,'Report_SalesByProduct');
 assert.deepEqual((collection.items[0] as {record:Record<string,unknown>}).record,
  {Id:'BBQ',Product:'BBQ Burger',Count:2,SumOfLineTotal:17,Name:'BBQ Burger',Value:2});
 assert.deepEqual(object.fields.map(field=>[field.apiName,field.label]),[['Product','Product'],['Count','Count'],['SumOfLineTotal','Sum of Line total']]);
 assert.deepEqual(chartColumns(result),{label:result.columns[0],value:result.columns[1]});
});

test('report library: folders, search and share choices',async()=>{
 const {reportsIn,folderCounts,principalChoices,sharingSummary,UNFILED}=await import('../src/component-libraries/smart_report_builder/reportModel.mjs');
 const list=[{name:'Sales',label:'Daily sales',folder:'Daily',description:'',visibility:'app'},
  {name:'Gold',label:'Gold customers',folder:'',description:'loyalty tier',visibility:'private'},
  {name:'Refunds',label:'Refunds',folder:'daily',description:'',visibility:'app'}];
 assert.deepEqual(reportsIn(list,'','').map(r=>r.name),['Sales','Gold','Refunds']);
 assert.deepEqual(reportsIn(list,'Daily','').map(r=>r.name),['Sales','Refunds'],'folders ignore letter case');
 assert.deepEqual(reportsIn(list,UNFILED,'').map(r=>r.name),['Gold']);
 assert.deepEqual(reportsIn(list,'','loyalty').map(r=>r.name),['Gold'],'search reads descriptions too');
 assert.deepEqual(reportsIn(list,'','daily sal').map(r=>r.name),['Sales'],'every word must match');
 const counts=folderCounts(list,['Daily','Finance']);
 assert.equal(counts[''],3);assert.equal(counts[UNFILED],1);assert.equal(counts.daily,2);assert.equal(counts.finance,0);
 const people={users:[{id:'u1',name:'Amir'}],roles:[{apiName:'Cashier',label:'Cashier'}],permissionSets:[{apiName:'Fin',label:''}]};
 assert.deepEqual(principalChoices(people,'user'),[{value:'u1',label:'Amir'}]);
 assert.deepEqual(principalChoices(people,'permission_set'),[{value:'Fin',label:'Fin'}]);
 assert.equal(sharingSummary(list[1]),'Only shared');
 const component=read('../src/component-libraries/smart_report_builder/SmartComponent.jsx');
 assert.match(component,/setTab\("builder"\)\}>Builder<\/button>/,'Builder is its own tab');
 assert.match(component,/list\.canBuild&&tab==="builder"/,'Builder only for people who can build');
});

test('builder: moving columns keeps the sort on the same column; sort offers only what the server can sort',async()=>{
 const {moveColumn,sortChoices,fieldGroups,searchChoices}=await import('../src/component-libraries/smart_report_builder/reportModel.mjs');
 const draft={kind:'table',sortBy:'c2',sortDir:'asc',blocks:[{object:'CartLine',label:'',columns:[
  {field:'Name',summary:'',label:''},{field:'Product.Category.Name',summary:'',label:''},{field:'LineTotal',summary:'',label:''}]}]};
 const moved=moveColumn(draft,0,2,0);
 assert.deepEqual(moved.blocks[0].columns.map((c:{field:string})=>c.field),['LineTotal','Name','Product.Category.Name']);
 assert.equal(moved.sortBy,'c0');
 assert.equal(moveColumn(draft,0,0,9),draft,'out of range: unchanged');
 assert.deepEqual(sortChoices(draft,objects).map((c:{value:string})=>c.value),['c0','c2'],'table: own fields only, not lookups');
 const summary={kind:'summary',sortBy:'b0_c1',blocks:[{object:'CartLine',label:'',groupBy:'Product',columns:[
  {field:'',summary:'COUNT',label:''},{field:'LineTotal',summary:'SUM',label:''}]}]};
 assert.deepEqual(sortChoices(summary,objects).map((c:{label:string})=>c.label),['Group','Count of records','Sum of Line total']);
 assert.equal(moveColumn(summary,0,1,0).sortBy,'b0_c0');
 const groups=fieldGroups(fieldChoices(objects,'CartLine'),'Cart Line');
 assert.deepEqual(groups.map((g:{group:string})=>g.group),['Cart Line','Product','Product › Category']);
 assert.deepEqual(searchChoices(fieldChoices(objects,'CartLine'),'category name').map((c:{path:string})=>c.path),['Product.Category.Name']);
});

test('viewer: sort, filter and order only change what this person sees',async()=>{
 const {viewRows,viewColumns,columnValues,viewTotals,viewChanged,emptyView}=await import('../src/component-libraries/smart_report_builder/reportModel.mjs');
 const table={...result,kind:'table',columns:[{key:'c0',label:'Name',type:'text',block:0},{key:'c1',label:'Total',type:'number',block:0}],
  rows:[{_id:1,c0:'Cola',c1:2},{_id:2,c0:'ale',c1:9},{_id:3,c0:'Cola',c1:5},{_id:4,c0:'',c1:null}],totals:{c1:16}};
 assert.deepEqual(viewRows(table,{sort:{key:'c1',dir:'desc'},filters:{}}).map((r:{_id:number})=>r._id),[2,3,1,4],'blanks last');
 assert.deepEqual(viewRows(table,{sort:{key:'c0',dir:'asc'},filters:{}}).map((r:{_id:number})=>r._id),[2,1,3,4],'text sort ignores case');
 assert.deepEqual(viewRows(table,{filters:{c0:['Cola']}}).map((r:{_id:number})=>r._id),[1,3]);
 assert.deepEqual(viewRows(table,{filters:{c1:{min:'3',max:''}}}).map((r:{_id:number})=>r._id),[2,3]);
 assert.deepEqual(columnValues(table,'c0'),['','ale','Cola']);
 assert.deepEqual(viewTotals(table,viewRows(table,{filters:{c0:['Cola']}})),{c1:7});
 assert.deepEqual(viewColumns(table.columns,{order:['c1','c0']}).map((c:{key:string})=>c.key),['c1','c0']);
 assert.equal(viewChanged(emptyView()),false);
 assert.equal(table.rows.length,4,'the report itself is not changed');
});

test('pivot results: subtotal rows are for reading only',async()=>{
 const {viewRows,viewTotals}=await import('../src/component-libraries/smart_report_builder/reportModel.mjs');
 const pivot:ReportResult={...result,levels:1,columns:[{key:'group',label:'Category',type:'text',block:-1},{key:'b0_c0',label:'Count',type:'number',block:0}],
  rows:[{_key:'a',group:'Burgers',b0_c0:2},{_key:'a2',group:'Burgers total',b0_c0:2,_subtotal:1},{_key:'b',group:'Drinks',b0_c0:1}],totals:{b0_c0:3}};
 assert.equal(viewRows(pivot,{filters:{}}).length,3,'unsorted: subtotals stay in place');
 assert.deepEqual(viewRows(pivot,{sort:{key:'b0_c0',dir:'asc'},filters:{}}).map((r:{_key:string})=>r._key),['b','a'],'sorted: subtotals go');
 assert.deepEqual(viewTotals(pivot,pivot.rows),{b0_c0:3},'totals never count subtotal rows');
 assert.deepEqual(reportCollection(pivot).collection.items.map(item=>item.record.Name),['Burgers','Drinks'],'page lists get records only');
 const component=read('../src/component-libraries/smart_report_builder/SmartComponent.jsx');
 assert.match(component,/<label>Rows<FieldSelect/);
 assert.match(component,/<label>Columns<FieldSelect/);
 assert.match(component,/"Columns":"Values"/);
});

test('live pages: the report builder gets its reports, however the page draws it',async()=>{
 const React=(await import('react')).default;
 const {renderToStaticMarkup}=await import('react-dom/server');
 // Built as the app builds it (the page runtime imports .css files, which Node cannot load).
 const {build}=await import('esbuild');
 const bundle=new URL('./.report-builder-runtime.'+process.pid+'.mjs',import.meta.url);
 await build({entryPoints:[fileURLToPath(new URL('../src/core/pages/PageRuntime/pageRuntimeViews.tsx',import.meta.url))],
  bundle:true,outfile:fileURLToPath(bundle),format:'esm',platform:'node',packages:'external',jsx:'automatic',logLevel:'silent',
  loader:{'.css':'empty','.svg':'empty','.png':'empty'},define:{'import.meta.env':'{}'}});
 const {createPageRuntimeViews}=await import(bundle.href).finally(()=>rmSync(bundle,{force:true}));
 const {LightningAppRuntime}=createPageRuntimeViews((async()=>({})) as never);
 // Stands in for the real component: says whether the page gave it the report api, and for which app.
 const definition=(apiName:string)=>({id:apiName,apiName,label:apiName,category:'Data',surfaces:['page'],version:1,status:'Active',
  trustedBundled:true,propertyDefinitions:[],eventDefinitions:[],scopedCss:'',
  compiledJs:'exports.default=function(p){return React.createElement("i",null,p.reportApi&&typeof p.reportApi.list==="function"?"api:"+p.reportApi.app:"sample");}'});
 const draw=(properties:Record<string,unknown>,apiName='smart_report_builder')=>{
  const page={id:'p',apiName:'reports_page',label:'Reports',pageType:'App Page',layoutMode:'free-canvas',canvasWidth:1920,canvasHeight:1080,
   status:'Active',components:[{id:'rb',type:'Custom:'+apiName,label:'Reports',region:'main',visible:true,
    position:{x:0,y:0,width:800,height:600},properties}]};
  return renderToStaticMarkup(React.createElement(LightningAppRuntime as never,{appId:'quidtill',objects:[],apps:[],pages:[],reports:[],
   libraryComponents:[definition(apiName)],availableFlows:[],formFactor:'Desktop',pageDefinitionCache:new Map(),
   onNavigate(){},onLaunchFlow(){},onStandaloneModeChange(){},previewPage:page} as never));
 };
 assert.match(draw({label:'Reports',backgroundColor:'#ffffff',radius:14}),/api:quidtill/,'only its look set (as on the live Reports page)');
 assert.match(draw({label:'Reports',filterFormula:'="Till=1"'}),/api:quidtill/,'with a filter formula');
 assert.match(draw({label:'x'},'smart_label'),/sample/,'other components do not get it');
 // The compiled page and Setup pages use the same helper.
 for(const file of ['PageCompiler/CompiledPageRuntime.tsx','MetadataBoundPageComponent/MetadataBoundPageComponent.tsx'])
  assert.match(read('../src/core/pages/'+file),/\.\.\.reportApiProps\(definition\.apiName,/);
});

test('a date range with no Date field says that it does nothing',async()=>{
 const {dateFieldWarning}=await import('../src/component-libraries/smart_report_builder/reportModel.mjs');
 const report={...blankReport('CartLine'),datePreset:'this_month'};
 assert.match(dateFieldWarning(report),/dates are ignored/);
 assert.equal(dateFieldWarning(report,'all'),'','all time needs no Date field');
 assert.equal(dateFieldWarning({...report,blocks:[{...report.blocks[0],dateField:'CreatedDate'}]}),'');
 assert.match(dateFieldWarning({...report,blocks:[{...report.blocks[0],dateField:'CreatedDate'},{object:'Refund',label:'Refunds',dateField:''}]}),/for Refunds,/);
 assert.equal(dateFieldWarning(blankReport('')),'');
});
