import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chartServerPlan,serverChartRows,formatBucketLabel} from '../src/component-libraries/smart_chart/chartData.mjs';
import ChartComponent from '../src/component-libraries/smart_chart/SmartComponent.jsx';
import SmartTable from '../src/component-libraries/smart_table/SmartTable.jsx';
import SmartScheduleCalendar,{calendarRangeFilters} from '../src/component-libraries/smart_calendar/SmartScheduleCalendar.jsx';
import {compiledSourceLoader,withRangeFilters} from '../src/core/pages/PageCompiler/compiledSourceLoader';
import {createCompiledDataLayer} from '../src/core/pages/PageCompiler/compiledPageStore';
import {referencedMentionPaths,resolveCollectionMentionRows,validateMentionPath}
 from '../src/component-libraries/shared/primitives/SmartFieldInput/smartFieldMentions';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
type Node={type:unknown;props:Record<string,unknown>&{children?:unknown[]}};
/** A tiny React stand-in: hooks keep their slots between renders and effects run after each one. */
function hookHost(){
 const slots:unknown[]=[];let index=0;let effects:Array<()=>void>=[];
 const R={
  useState(init:unknown){const k=index++;if(!(k in slots))slots[k]=typeof init==='function'?(init as ()=>unknown)():init;
   return [slots[k],(v:unknown)=>{slots[k]=typeof v==='function'?(v as (x:unknown)=>unknown)(slots[k]):v;}];},
  useRef(v:unknown){const k=index++;if(!(k in slots))slots[k]={current:v};return slots[k];},
  useEffect(run:()=>void,deps?:unknown[]){const k=index++;const prev=slots[k] as unknown[]|undefined;
   if(!prev||!deps||deps.length!==prev.length||deps.some((d,j)=>!Object.is(d,prev[j]))){slots[k]=deps??[];effects.push(run);}},
  useMemo:(run:()=>unknown)=>run(),useCallback:(run:unknown)=>run,
  createElement:(type:unknown,props:Record<string,unknown>|null,...children:unknown[])=>({type,props:{...(props??{}),children}}),
  Fragment:'fragment'
 };
 return {render(component:(p:never)=>unknown,props:unknown){
  index=0;effects=[];
  const before=(globalThis as {React?:unknown}).React;
  (globalThis as {React?:unknown}).React=R;
  try{const out=component(props as never);for(const run of effects)run();return out as Node;}
  finally{(globalThis as {React?:unknown}).React=before;}
 }};
}
const find=(node:unknown,match:(n:Node)=>boolean,out:Node[]=[]):Node[]=>{
 if(Array.isArray(node)){for(const item of node)find(item,match,out);return out;}
 if(!node||typeof node!=='object')return out;
 const n=node as Node;
 if(match(n))out.push(n);
 find(n.props?.children,match,out);
 return out;
};
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

const saleFields=[{apiName:'Name',dataType:'Text(80)'},{apiName:'Grp',dataType:'Picklist'},
 {apiName:'Amount',dataType:'Currency(12,2)'},{apiName:'SoldOn',dataType:'Date'},{apiName:'At',dataType:'Date/Time'},
 {apiName:'Product',dataType:'Lookup(Product)'},{apiName:'Margin',dataType:'Formula(Number)'}];

test('chart plan: simple label/value formulas go to the server, others stay in the browser',()=>{
 assert.deepEqual(chartServerPlan({textSource:'@Grp',column2Source:'=@Amount'},saleFields)?.request,
  {groupBy:'Grp',kind:'SUM',field:'Amount'});
 assert.deepEqual(chartServerPlan({textSource:'=FORMAT(@SoldOn,"DD MMM")',column2Source:'1'},saleFields)?.request,
  {groupBy:'SoldOn',kind:'COUNT',bucket:'day'});
 const month=chartServerPlan({textSource:'FORMAT(@At, "MMM YYYY")',column2Source:'@Amount'},saleFields);
 assert.deepEqual(month?.request,{groupBy:'At',kind:'SUM',field:'Amount',bucket:'month'});
 assert.equal(month?.dateTime,true);
 for(const p of [{textSource:'@Product',column2Source:'@Amount'},{textSource:'@Grp',column2Source:'@Margin'},
  {textSource:'@Grp & "!"',column2Source:'@Amount'},{textSource:'@At',column2Source:'@Amount'},
  {textSource:'FORMAT(@Grp,"DD MMM")',column2Source:'@Amount'},{textSource:'FORMAT(@SoldOn,"dddd")',column2Source:'@Amount'}])
  assert.equal(chartServerPlan(p,saleFields),null,JSON.stringify(p));
 assert.equal(formatBucketLabel('2026-11-03','DD MMM'),'03 Nov');
 assert.equal(formatBucketLabel('2026-11-01','MMM YYYY'),'Nov 2026');
 assert.deepEqual(serverChartRows([{key:'2026-11-03',value:'12.5'}],{format:'DD MMM'}),[{label:'03 Nov',value:12.5}]);
});

test('chart uses the server groups (all rows), with its list, and falls back to loaded rows',async()=>{
 const asked:unknown[]=[];
 const p={objectApiName:'Sale',objects:[{apiName:'Sale',fields:saleFields}],textSource:'@Grp',column2Source:'@Amount',
  records:[{Id:'1',Grp:'A',Amount:1}],viewRevision:1,
  loadGroups:async(request:unknown)=>{asked.push(request);return {groups:[{key:'A',value:900},{key:'B',value:100}]};}};
 const host=hookHost();
 const first=host.render(ChartComponent as never,p);
 await tick();
 assert.deepEqual(asked,[{groupBy:'Grp',kind:'SUM',field:'Amount'}]);
 // Before the answer: the loaded rows (old in-browser grouping).
 assert.deepEqual((first.props.records as unknown[]).length,1);
 const second=host.render(ChartComponent as never,p);
 assert.deepEqual(second.props.records,[{label:'A',value:900},{label:'B',value:100}]);
 assert.equal(asked.length,1,'the same list version is not asked twice');
 host.render(ChartComponent as never,{...p,viewRevision:2});
 await tick();
 assert.equal(asked.length,2,'a re-read list asks again');
 // Server not possible: loaded rows.
 const failing=hookHost();
 const q={...p,loadGroups:async()=>{throw Error('no build');}};
 failing.render(ChartComponent as never,q);await tick();
 assert.equal(((failing.render(ChartComponent as never,q)).props.records as unknown[]).length,1);
});

test('source loader: chart groups carry the list filters; range filters are added after them',async()=>{
 const merged=withRangeFilters([{field:'Grp',operator:'eq',value:'A'},{field:'Grp',operator:'eq',value:'B'}],'1 OR 2',
  {filters:[{field:'StartAt',operator:'lt',value:'x'},{field:'EndAt',operator:'gte',value:'y'}],logic:'1 AND 2'});
 assert.equal(merged.filterLogic,'(1 OR 2) AND (3 AND 4)');
 assert.equal(merged.filters!.length,4);
 const pages:Array<Record<string,unknown>>=[];const groups:Array<Record<string,unknown>>=[];
 const loader=compiledSourceLoader([{apiName:'Sale',fields:saleFields} as never],()=>({sessionId:'s1'}),
  async(_object,options)=>{pages.push(options as never);return {records:[],total:0};},
  async(object,body)=>{groups.push({object,...body});return {groups:[{key:'A',value:3}]};});
 const source={id:'src',objectApiName:'Sale',components:['c'],scope:{kind:'none'},complete:false,filters:[],
  filterLogic:'AND',stateInputs:[],rangeFilters:{filters:[{field:'SoldOn',operator:'gte',value:'2026-03-01'}]}} as never;
 const answer=await loader.groups(source,{},{groupBy:'Grp',kind:'COUNT'});
 assert.deepEqual(answer.groups,[{key:'A',value:3}]);
 assert.deepEqual(groups[0],{object:'Sale',groupBy:'Grp',kind:'COUNT',
  filters:[{field:'SoldOn',operator:'gte',value:'2026-03-01'}],filterLogic:'1'});
 await loader(source,{},{offset:0,limit:50});
 assert.deepEqual(pages[0]!.filters,[{field:'SoldOn',operator:'gte',value:'2026-03-01'}]);
 // No server route on this page: the chart is told, and groups its loaded rows.
 const none=compiledSourceLoader([{apiName:'Sale',fields:saleFields} as never],()=>({sessionId:'s1'}),async()=>({records:[],total:0}));
 await assert.rejects(none.groups(source,{},{groupBy:'Grp',kind:'COUNT'}),/not available/);
});

test('data layer: setView re-reads the list with the server sort or range, once per change',async()=>{
 const reads:Array<Record<string,unknown>>=[];
 const loader=compiledSourceLoader([{apiName:'Sale',fields:saleFields} as never],()=>({sessionId:'s1'}),
  async(_object,options)=>{reads.push(options as never);return {records:[],total:0};});
 const source={id:'src',objectApiName:'Sale',components:['c'],scope:{kind:'none'},complete:false,filters:[],
  filterLogic:'AND',stateInputs:[]};
 const data=createCompiledDataLayer({apiName:'P',dataSources:[source],components:[]} as never,loader,()=>({}));
 await data.start();
 await data.setView('src',{sortField:'Amount',sortDirection:'desc'});
 assert.equal(reads.at(-1)!.sortField,'Amount');
 assert.equal(reads.at(-1)!.sortDirection,'desc');
 const count=reads.length;
 await data.setView('src',{sortField:'Amount',sortDirection:'desc'});
 assert.equal(reads.length,count,'the same view does not read again');
 await data.setView('src',{});
 assert.equal(reads.at(-1)!.sortField,undefined,'back to the compiled order');
});

test('table: a header sort on a stored field sends sortField; a formula column sorts loaded rows',()=>{
 const views:unknown[]=[];
 const objects=[{apiName:'Sale',fields:saleFields}];
 const records=[{Id:'1',Name:'b',Amount:2},{Id:'2',Name:'a',Amount:9}];
 const expression=(formula:string,row:Record<string,unknown>)=>formula==='=STATUS'?(Number(row.Amount)>5?'High':'Low'):'';
 const p={objectApiName:'Sale',objects,tableColumns:'Name, Amount, Status',column3Source:'=STATUS',
  recordPagination:{total:500},setListView:(view:unknown)=>{views.push(view);}};
 const host=hookHost();
 let tree=host.render(SmartTable as never,{p,records,expression});
 assert.deepEqual(views,[{}],'no sort: the compiled order');
 const header=(label:string)=>find(tree,n=>n.type==='th'&&JSON.stringify(n.props.children).includes(label))[0]!;
 (header('Amount').props.onClick as ()=>void)();
 tree=host.render(SmartTable as never,{p,records,expression});
 assert.deepEqual(views.at(-1),{sortField:'Amount',sortDirection:'asc'});
 (header('Amount').props.onClick as ()=>void)();
 tree=host.render(SmartTable as never,{p,records,expression});
 assert.deepEqual(views.at(-1),{sortField:'Amount',sortDirection:'desc'});
 // Server order kept (no browser sort), and no "sorted among the loaded" note.
 assert.ok(!JSON.stringify(find(tree,n=>n.type==='footer')).includes('sorted among'));
 (header('Status').props.onClick as ()=>void)();
 tree=host.render(SmartTable as never,{p,records,expression});
 assert.deepEqual(views.at(-1),{},'a formula column does not sort on the server');
 assert.match(JSON.stringify(find(tree,n=>n.type==='footer')),/sorted among the 2 loaded/);
});

test('calendar: only the visible range is read from the server, again when the week changes',()=>{
 const fields=[{apiName:'Name',dataType:'Text'},{apiName:'StartAt',dataType:'Date/Time'},{apiName:'EndAt',dataType:'Date/Time'}];
 const range=calendarRangeFilters({},fields,new Date(2026,2,2,12),new Date(2026,2,9,12));
 assert.deepEqual(range,{filters:[{field:'StartAt',operator:'lt',value:'2026-03-10T00:00:00.000Z'},
  {field:'EndAt',operator:'gte',value:'2026-03-01T00:00:00.000Z'},{field:'EndAt',operator:'isBlank',value:''},
  {field:'StartAt',operator:'gte',value:'2026-03-01T00:00:00.000Z'}],logic:'1 AND (2 OR (3 AND 4))'});
 const onlyStart=calendarRangeFilters({calendarStartSource:'@Day'},[{apiName:'Day',dataType:'Date'}],new Date(2026,2,1,12),new Date(2026,3,1,12));
 assert.deepEqual(onlyStart,{filters:[{field:'Day',operator:'gte',value:'2026-02-28'},{field:'Day',operator:'lt',value:'2026-04-02'}],logic:'1 AND 2'});
 assert.equal(calendarRangeFilters({calendarStartSource:'=@StartAt + 1'},fields,new Date(),new Date()),null,'a formula start stays in the browser');
 const views:Array<{rangeFilters:{filters:Array<{value:string}>}}>=[];
 const p={objectApiName:'Visit',objects:[{apiName:'Visit',fields}],calendarView:'week',selectedDate:'2026-03-04',firstDay:'mon',
  setListView:(view:never)=>{views.push(view);}};
 const host=hookHost();
 const tree=host.render(SmartScheduleCalendar as never,{p,fire:()=>{},records:[],resolve:()=>''});
 assert.equal(views.length,1);
 assert.equal(views[0]!.rangeFilters.filters[0]!.value,'2026-03-10T00:00:00.000Z');
 const next=find(tree,n=>n.type==='button'&&n.props['aria-label']==='Next calendar period')[0]!;
 (next.props.onClick as ()=>void)();
 host.render(SmartScheduleCalendar as never,{p,fire:()=>{},records:[],resolve:()=>''});
 assert.equal(views.length,2);
 assert.equal(views[1]!.rangeFilters.filters[0]!.value,'2026-03-17T00:00:00.000Z');
});

test('server route and runtime wiring exist',()=>{
 assert.match(read('../../server/src/api/PageScriptController.ts'),/prefix\+'\/page-code\/groups'/);
 const runtime=read('../src/core/pages/PageCompiler/CompiledPageRuntime.tsx');
 assert.match(runtime,/'\/page-code\/groups'/);
 assert.match(runtime,/setListView:\(view:ListView\)=>runtime\.data\.setView/);
 assert.match(read('../../../.github/workflows/verify-oci-build.yml'),/server-lists-sql-probe\.mjs/);
});

const categoryObjects=[{apiName:'ProductCategory',label:'Category',fields:[
 {apiName:'Name',label:'Name',dataType:'Text'},
 {apiName:'ParentCategory',label:'Parent Category',dataType:'reference',
  relationship:{type:'Lookup',targetObject:'ProductCategory',relationshipName:'ParentCategory',
   childRelationshipName:'Children'}}]},
 {apiName:'Product',label:'Product',fields:[
 {apiName:'Name',label:'Name',dataType:'Text'},
 {apiName:'Category',label:'Category',dataType:'reference',
  relationship:{type:'Lookup',targetObject:'ProductCategory',relationshipName:'Category',
   childRelationshipName:'Products'}}]}] as never;

test('table lookup column: self-lookup parent name per row, batched, blank when none/missing',async()=>{
 // Traversal through a self-referencing lookup is a real path.
 assert.ok(validateMentionPath('ProductCategory.ParentCategory.Name',categoryObjects,'ProductCategory'));
 // A direct lookup column asks for the linked Name too.
 assert.equal(referencedMentionPaths({tableColumns:'Name,ParentCategory'},categoryObjects,'ProductCategory').length,1);
 const parents=[{Id:'p1',Name:'QA17Dec Cat'},{Id:'p2',Name:'Drinks'}];
 const batches:string[][]=[];
 const rows=await resolveCollectionMentionRows(categoryObjects,'ProductCategory',[
  {Id:'c1',Name:'QA18Dec Cat',ParentCategory:'p1'},
  {Id:'c2',Name:'Cola Cat',ParentCategory:'p2'},
  {Id:'c3',Name:'Top',ParentCategory:''},
  {Id:'c4',Name:'Orphan',ParentCategory:'gone'}],
  {tableColumns:'Name,ParentCategory'},
  async(_target,id)=>parents.find(parent=>parent.Id===id),
  async(_target,ids)=>{batches.push([...ids]);return parents.filter(parent=>ids.includes(parent.Id));});
 assert.deepEqual(batches,[['p1','p2','gone']],'one batched read, not one per row');
 const host=hookHost();
 const p={objectApiName:'ProductCategory',objects:categoryObjects,tableColumns:'Name,ParentCategory'};
 const tree=host.render(SmartTable as never,{p,records:rows,expression:()=>'WRONG'});
 const cells=find(tree,n=>n.type==='td').map(n=>JSON.stringify(n.props.children));
 assert.ok(cells.some(cell=>cell.includes('QA17Dec Cat')),cells.join(' '));
 assert.ok(cells.some(cell=>cell.includes('Drinks')),cells.join(' '));
 assert.ok(!cells.some(cell=>cell.includes('p1')||cell.includes('p2')||cell.includes('gone')),
  'no raw lookup Id shown: '+cells.join(' '));
 // Traversal and plain lookup sources show the same Name.
 for(const source of ['@ProductCategory.ParentCategory.Name','@ParentCategory.Name','@ProductCategory.ParentCategory']){
  const t=host.render(SmartTable as never,
   {p:{...p,column2Source:source},records:rows,expression:()=>'WRONG'});
  assert.ok(JSON.stringify(find(t,n=>n.type==='td')).includes('QA17Dec Cat'),source);
 }
});

test('table lookup column: other-object lookup shows linked Name',async()=>{
 const rows=await resolveCollectionMentionRows(categoryObjects,'Product',[
  {Id:'pr1',Name:'Cola',Category:'p2'}],{tableColumns:'Name,Category'},
  async()=>undefined,async()=>[{Id:'p2',Name:'Drinks'}]);
 const host=hookHost();
 const tree=host.render(SmartTable as never,{records:rows,expression:()=>'WRONG',
  p:{objectApiName:'Product',objects:categoryObjects,tableColumns:'Name,Category'}});
 const cells=JSON.stringify(find(tree,n=>n.type==='td'));
 assert.ok(cells.includes('Drinks'),cells);
 assert.ok(!cells.includes('"p2"'),cells);
});
