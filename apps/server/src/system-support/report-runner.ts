import type {RecordAggregate,RecordAggregateResult,RecordListOptions} from '../system-files/record-engine.js';
import {parseRecordCursor,type RecordCursor,type RecordFilter} from '../object-engine/QueryBuilder.js';
import {ReportError,type ReportBlock,type ReportDatePreset,type ReportDefinition,type ReportFilter,REPORT_DATE_PRESETS} from './report-definition.js';

/**
 * Runs a saved report for the signed-in user. Every read goes through the record engine
 * (the user's Object, field and record access), and every total is worked out by the
 * database over ALL matching rows: only the rows shown (at most 500) come back.
 */
type Row=Record<string,unknown>;
export type ReportFieldMeta={apiName:string;label:string;dataType:string;relationship?:{targetObject?:string}|null};
export type ReportObjectMeta={apiName:string;label:string;fields:ReportFieldMeta[]};
export type ReportReader={
 list(tenantId:string,userId:string,objectApi:string,limit:number,offset:number,options:RecordListOptions):
  Promise<{records:Row[];total:number;nextCursor?:string}>;
 aggregate(tenantId:string,userId:string,objectApi:string,options:RecordListOptions&{aggregates:RecordAggregate[]}):
  Promise<RecordAggregateResult>;
};
export type ReportRunDeps={records:ReportReader;objects:(tenantId:string)=>Promise<ReportObjectMeta[]>};
export type ReportActor={tenant_id:string;user_id:string};
export type ReportColumnType='text'|'number'|'date'|'datetime'|'boolean';
export type ReportResultColumn={key:string;label:string;type:ReportColumnType;block:number};
export type ReportResult={
 name:string;label:string;kind:ReportDefinition['kind'];showAs:ReportDefinition['showAs'];
 columns:ReportResultColumn[];rows:Row[];totals:Row;
 /** Rows (or groups) that match, of which `rows` holds the first `limit`. */
 total:number;cut:boolean;
 range:{preset:ReportDatePreset;from:string;to:string};
 inputs:Record<string,string>;
};
export type ReportRunOptions={inputs?:Record<string,unknown>;timeZone?:string;limit?:number;now?:Date};

/** Rows shown on screen; Export gives the rest. */
export const REPORT_SCREEN_ROWS=500;
/** Rows one export may hold (Excel keeps about a million; this keeps the server safe). */
export const REPORT_EXPORT_ROWS=100_000;
const PAGE=100;
const SYSTEM_DATE_FIELDS=new Set(['CreatedDate','LastModifiedDate']);
/** Groups a lookup grouping may map to their names in one run. */
const MAX_LOOKUP_GROUPS=5000;
const fail=(message:string):never=>{throw new ReportError(message);};

/* ---------------- dates ---------------- */
const pad=(n:number)=>String(n).padStart(2,'0');
const ymd=(date:Date)=>date.getUTCFullYear()+'-'+pad(date.getUTCMonth()+1)+'-'+pad(date.getUTCDate());
const fromYmd=(text:string)=>{const [y,m,d]=text.split('-').map(Number);return new Date(Date.UTC(y,m-1,d));};
const addDays=(text:string,days:number)=>{const date=fromYmd(text);date.setUTCDate(date.getUTCDate()+days);return ymd(date);};
const addMonths=(text:string,months:number)=>{const date=fromYmd(text);date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+months);return ymd(date);};
/** Today in the business's time zone, YYYY-MM-DD. */
export function localToday(timeZone:string,now=new Date()):string{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const get=(type:string)=>parts.find(part=>part.type===type)?.value??'';
 return get('year')+'-'+get('month')+'-'+get('day');
}
/** The date range of a preset as [from, to) local dates; null = all dates. */
export function reportDateRange(preset:ReportDatePreset,from:string,to:string,timeZone:string,now=new Date()):{from:string;to:string}|null{
 const today=localToday(timeZone,now);
 const weekday=(fromYmd(today).getUTCDay()+6)%7;
 const monday=addDays(today,-weekday);
 const month=today.slice(0,8)+'01';
 const year=today.slice(0,5)+'01-01';
 switch(preset){
  case 'all':return null;
  case 'today':return {from:today,to:addDays(today,1)};
  case 'yesterday':return {from:addDays(today,-1),to:today};
  case 'this_week':return {from:monday,to:addDays(monday,7)};
  case 'last_week':return {from:addDays(monday,-7),to:monday};
  case 'this_month':return {from:month,to:addMonths(month,1)};
  case 'last_month':return {from:addMonths(month,-1),to:month};
  case 'this_year':return {from:year,to:addMonths(year,12)};
  case 'last_year':return {from:addMonths(year,-12),to:year};
  case 'last_7_days':return {from:addDays(today,-6),to:addDays(today,1)};
  case 'last_30_days':return {from:addDays(today,-29),to:addDays(today,1)};
  case 'custom':
   if(!from&&!to)return null;
   if(from&&to&&from>to)fail('The From date is after the To date');
   return {from,to:to?addDays(to,1):''};
 }
 return null;
}
/** Offset of `timeZone` from UTC at `instant`, in ms (local = UTC + offset). */
function zoneOffset(instant:number,timeZone:string):number{
 const parts=new Intl.DateTimeFormat('en-US',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(instant));
 const get=(type:string)=>Number(parts.find(part=>part.type===type)?.value??0);
 return Date.UTC(get('year'),get('month')-1,get('day'),get('hour')%24,get('minute'),get('second'))-Math.floor(instant/1000)*1000;
}
/** The instant local midnight of `date` starts in `timeZone`, as ISO (daylight saving safe). */
export function zonedMidnight(date:string,timeZone:string):string{
 const guess=fromYmd(date).getTime();
 let instant=guess-zoneOffset(guess,timeZone);
 const second=guess-zoneOffset(instant,timeZone);
 if(second!==instant)instant=second;
 return new Date(instant).toISOString();
}

/* ---------------- metadata ---------------- */
type FieldKind='lookup'|'number'|'date'|'datetime'|'boolean'|'text';
function kindOf(field:ReportFieldMeta):FieldKind{
 if(field.relationship?.targetObject)return 'lookup';
 const type=String(field.dataType??'');
 if(/^(?:Number|Currency|Percent|Roll-Up Summary|number|currency|percent|rollup)\b/.test(type)
  ||/^Formula\((?:Number|Currency|Percent)/i.test(type))return 'number';
 if(/^(?:Date\/Time|datetime)$/i.test(type)||/^Formula\(Date\/?Time/i.test(type))return 'datetime';
 if(/^(?:Date|date)$/.test(type)||/^Formula\(Date\)/i.test(type))return 'date';
 if(/^(?:Checkbox|boolean)$/i.test(type)||/^Formula\((?:Checkbox|Boolean)/i.test(type))return 'boolean';
 return 'text';
}
type PathStep={object:string;field:string;kind:FieldKind;target?:string;label:string};
class Catalog{
 private readonly byName:Map<string,ReportObjectMeta>;
 constructor(objects:readonly ReportObjectMeta[]){this.byName=new Map(objects.map(object=>[object.apiName.toLowerCase(),object]));}
 object(name:string):ReportObjectMeta{
  return this.byName.get(name.toLowerCase())??fail('Object '+name+' is not available to you');
 }
 field(object:string,name:string):PathStep{
  if(SYSTEM_DATE_FIELDS.has(name))return {object,field:name,kind:'datetime',label:name==='CreatedDate'?'Created date':'Last modified date'};
  if(name==='Id')return {object,field:'Id',kind:'text',label:'Id'};
  const meta=this.object(object);
  const field=meta.fields.find(item=>item.apiName===name)??fail('Field '+object+'.'+name+' is not available to you');
  const kind=kindOf(field);
  return {object:meta.apiName,field:field.apiName,kind,label:field.label||field.apiName,
   ...(kind==='lookup'?{target:field.relationship!.targetObject!}:{})};
 }
 /** Each step of Product.Category.Name from `object`; every step but the last is a lookup. */
 path(object:string,path:string):PathStep[]{
  const names=path.split('.');
  const steps:PathStep[]=[];
  let at=object;
  names.forEach((name,index)=>{
   const step=this.field(at,name);
   steps.push(step);
   if(index<names.length-1){
    if(step.kind!=='lookup')fail(path+': '+name+' is not a lookup, so it cannot be followed');
    at=step.target!;
   }
  });
  return steps;
 }
 /** The field a lookup shows as its name (Name when there is one). */
 nameField(object:string):string|null{
  const meta=this.object(object);
  return meta.fields.some(field=>field.apiName==='Name')?'Name':null;
 }
}
const typeOf=(kind:FieldKind):ReportColumnType=>kind==='lookup'?'text':kind;

/* ---------------- record reads ---------------- */
/** Related records by Id, read 100 at a time through the record engine. */
class Related{
 private readonly cache=new Map<string,Map<string,Row|null>>();
 constructor(private readonly deps:ReportRunDeps,private readonly actor:ReportActor){}
 async load(object:string,ids:Iterable<string>):Promise<Map<string,Row|null>>{
  const held=this.cache.get(object)??new Map<string,Row|null>();
  this.cache.set(object,held);
  const missing=[...new Set([...ids].filter(id=>typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id)&&!held.has(id)))];
  for(let at=0;at<missing.length;at+=PAGE){
   const chunk=missing.slice(at,at+PAGE);
   const page=await this.deps.records.list(this.actor.tenant_id,this.actor.user_id,object,PAGE,0,
    {filters:[{field:'Id',operator:'in',value:chunk}]});
   for(const id of chunk)held.set(id,null);
   for(const record of page.records)held.set(String(record.Id),record);
  }
  return held;
 }
}
/** Follow a lookup path for many rows: the value at the end of the path for each row. */
async function followPaths(rows:readonly Row[],steps:readonly PathStep[],related:Related,catalog:Catalog):Promise<unknown[]>{
 let values:unknown[]=rows.map(row=>row[steps[0].field]);
 for(let index=1;index<steps.length;index++){
  const lookup=steps[index-1];
  const records=await related.load(lookup.target!,values.filter((value):value is string=>typeof value==='string'));
  values=values.map(value=>typeof value==='string'?records.get(value)?.[steps[index].field]??null:null);
 }
 const last=steps[steps.length-1];
 if(last.kind!=='lookup')return values;
 // A lookup shows its record's name.
 const nameField=catalog.nameField(last.target!);
 const records=await related.load(last.target!,values.filter((value):value is string=>typeof value==='string'));
 return values.map(value=>{
  if(typeof value!=='string')return null;
  const record=records.get(value);
  return record?(nameField?record[nameField]??value:value):null;
 });
}

/* ---------------- filters ---------------- */
type BlockFilters={filters:RecordFilter[]};
const inputValue=(inputs:Map<string,string>,name:string):string|undefined=>inputs.get(name.toLowerCase());
async function blockFilters(block:ReportBlock,catalog:Catalog,range:{from:string;to:string}|null,
 inputs:Map<string,string>,timeZone:string,deps:ReportRunDeps,actor:ReportActor):Promise<BlockFilters>{
 const filters:RecordFilter[]=[];
 if(range&&block.dateField){
  const step=catalog.path(block.object,block.dateField);
  if(step.length!==1)fail('The date field must be a field of '+block.object);
  const kind=step[0].kind;
  if(kind!=='date'&&kind!=='datetime')fail(block.dateField+' is not a date field');
  const bound=(date:string)=>kind==='date'?date:zonedMidnight(date,timeZone);
  if(range.from)filters.push({field:step[0].field,operator:'gte',value:bound(range.from)});
  if(range.to)filters.push({field:step[0].field,operator:'lt',value:bound(range.to)});
 }
 for(const filter of block.filters){
  const given=filter.input?inputValue(inputs,filter.input):undefined;
  const value=given??filter.value;
  // A blank (or *) value means "all": the filter is off (Till = all tills).
  if(filter.operator!=='isBlank'&&filter.operator!=='isNotBlank'&&(value===''||value==='*'))continue;
  filters.push(await oneFilter(block.object,filter,value,catalog,deps,actor));
 }
 if(filters.length>20)fail('Too many filters on '+block.object);
 return {filters};
}
async function oneFilter(object:string,filter:ReportFilter,value:string,catalog:Catalog,
 deps:ReportRunDeps,actor:ReportActor):Promise<RecordFilter>{
 const steps=catalog.path(object,filter.field);
 const listValue=filter.operator==='in'?value.split(',').map(item=>item.trim()).filter(Boolean).slice(0,100):value;
 // Field, or one lookup step: the record engine checks it (and the related record's access).
 if(steps.length<=2)return {field:filter.field,operator:filter.operator,value:listValue};
 // Deeper (Product.Category.Name = Burgers): find the matching records one level down first.
 const head=steps[0];
 const rest=filter.field.split('.').slice(1).join('.');
 const inner=await oneFilter(head.target!,{...filter,field:rest},value,catalog,deps,actor);
 const page=await deps.records.list(actor.tenant_id,actor.user_id,head.target!,PAGE,0,{filters:[inner]});
 if(page.total>PAGE)fail('The filter on '+filter.field+' matches more than '+PAGE+' records: make it narrower');
 const ids=page.records.map(record=>String(record.Id));
 // No match: a filter no record passes.
 return ids.length?{field:head.field,operator:'in',value:ids}:{field:'Id',operator:'eq',value:'00000000-0000-4000-8000-000000000000'};
}

/* ---------------- run ---------------- */
function parseInputs(raw:unknown):Map<string,string>{
 const out=new Map<string,string>();
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return out;
 for(const [key,value] of Object.entries(raw as Record<string,unknown>).slice(0,40)){
  if(!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key))continue;
  if(value===undefined||value===null)continue;
  if(typeof value!=='string'&&typeof value!=='number'&&typeof value!=='boolean')continue;
  const text=String(value);
  if(text.length>2000)fail('Input '+key+' is too long');
  out.set(key.toLowerCase(),text);
 }
 return out;
}
function effectiveRange(definition:ReportDefinition,inputs:Map<string,string>,timeZone:string,now:Date){
 const givenPreset=inputValue(inputs,'DatePreset');
 const preset=(givenPreset&&(REPORT_DATE_PRESETS as readonly string[]).includes(givenPreset)?givenPreset:
  (inputValue(inputs,'From')||inputValue(inputs,'To'))?'custom':definition.datePreset) as ReportDatePreset;
 const from=inputValue(inputs,'From')??definition.dateFrom;
 const to=inputValue(inputs,'To')??definition.dateTo;
 for(const date of [from,to])if(date&&!/^\d{4}-\d{2}-\d{2}$/.test(date))fail('Dates must be YYYY-MM-DD');
 return {preset,from,to,range:reportDateRange(preset,from,to,timeZone,now)};
}

export async function runReport(deps:ReportRunDeps,actor:ReportActor,definition:ReportDefinition,
 options:ReportRunOptions={}):Promise<ReportResult>{
 const timeZone=options.timeZone||'UTC';
 const limit=Math.max(1,Math.min(options.limit??REPORT_SCREEN_ROWS,REPORT_EXPORT_ROWS));
 const inputs=parseInputs(options.inputs);
 const catalog=new Catalog(await deps.objects(actor.tenant_id));
 const {preset,from,to,range}=effectiveRange(definition,inputs,timeZone,options.now??new Date());
 const related=new Related(deps,actor);
 const base={name:definition.name,label:definition.label,kind:definition.kind,showAs:definition.showAs,
  range:{preset,from:range?.from??'',to:range?.to?addDays(range.to,-1):''},
  inputs:Object.fromEntries([...inputs].map(([key,value])=>[key,value]))};
 return definition.kind==='table'
  ?{...base,...await runTable(deps,actor,definition,catalog,related,range,inputs,timeZone,limit)}
  :{...base,...await runSummary(deps,actor,definition,catalog,related,range,inputs,timeZone,limit)};
}

async function runTable(deps:ReportRunDeps,actor:ReportActor,definition:ReportDefinition,catalog:Catalog,
 related:Related,range:{from:string;to:string}|null,inputs:Map<string,string>,timeZone:string,limit:number){
 const block=definition.blocks[0];
 const {filters}=await blockFilters(block,catalog,range,inputs,timeZone,deps,actor);
 const paths=block.columns.map(column=>catalog.path(block.object,column.field));
 const columns:ReportResultColumn[]=block.columns.map((column,index)=>({key:'c'+index,
  label:column.label||paths[index].map(step=>step.label).join(' › '),type:typeOf(paths[index][paths[index].length-1].kind),block:0}));
 // Sort by a column of this Object (a field of the record itself); others keep the database order.
 const sortIndex=definition.sortBy?columns.findIndex(column=>column.key===definition.sortBy):-1;
 const sortField=sortIndex>=0&&paths[sortIndex].length===1&&paths[sortIndex][0].kind!=='lookup'?paths[sortIndex][0].field:undefined;
 const listOptions:RecordListOptions={...(filters.length?{filters}:{}),
  ...(sortField&&sortField!=='Id'?{sortField,sortDirection:definition.sortDir}:{})};
 const records:Row[]=[];
 let total=0;
 let cursor:RecordCursor|undefined;
 do{
  const page=await deps.records.list(actor.tenant_id,actor.user_id,block.object,Math.min(PAGE,limit-records.length),0,
   {...listOptions,...(cursor?{cursor}:{})});
  if(!cursor)total=page.total;
  records.push(...page.records);
  cursor=page.nextCursor?parseRecordCursor(page.nextCursor):undefined;
 }while(cursor&&records.length<limit&&records.length<total);
 const values=await Promise.all(paths.map(steps=>followPaths(records,steps,related,catalog)));
 const rows=records.map((record,rowIndex)=>{
  const row:Row={_id:record.Id};
  columns.forEach((column,index)=>{row[column.key]=values[index][rowIndex]??null;});
  return row;
 });
 // Totals of the number columns of this Object, over every matching record.
 const numeric=columns.map((column,index)=>({column,steps:paths[index]}))
  .filter(item=>item.column.type==='number'&&item.steps.length===1);
 const totals:Row={};
 if(numeric.length){
  const answer=await deps.records.aggregate(actor.tenant_id,actor.user_id,block.object,
   {...(filters.length?{filters}:{}),aggregates:numeric.map(item=>({kind:'SUM' as const,field:item.steps[0].field}))});
  numeric.forEach((item,index)=>{totals[item.column.key]=Number(answer.values[index]??0);});
 }
 return {columns,rows,totals,total,cut:total>rows.length};
}

type GroupValues={key:string;label:string;values:number[]};
const NO_GROUP='\u0000all';
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function bucketLabel(key:string,bucket:string):string{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(key))return key;
 const [y,m,d]=key.split('-').map(Number);
 if(bucket==='month')return MONTHS[m-1]+' '+y;
 const day=d+' '+MONTHS[m-1]+' '+y;
 return bucket==='week'?'w/c '+day:day;
}
/** Database totals per group for one block, as plain numbers (AVG via SUM and COUNT). */
async function blockGroups(deps:ReportRunDeps,actor:ReportActor,definition:ReportDefinition,block:ReportBlock,
 catalog:Catalog,related:Related,filters:RecordFilter[],timeZone:string):Promise<{groups:GroupValues[];totals:number[]}>{
 const fields=block.columns.map(column=>{
  if(!column.field)return null;
  const steps=catalog.path(block.object,column.field);
  if(steps.length!==1)fail('Totals use fields of '+block.object+' itself: '+column.field+' follows a lookup');
  if((column.summary==='SUM'||column.summary==='AVG')&&steps[0].kind!=='number')
   fail(column.field+' is not a number field, so it cannot be summed or averaged');
  return steps[0].field;
 });
 // The database is asked for SUM and COUNT for an average, so groups can be combined.
 const asks:RecordAggregate[]=[];
 const plan=block.columns.map((column,index)=>{
  const field=fields[index]??undefined;
  const at=(item:RecordAggregate)=>{asks.push(item);return asks.length-1;};
  if(column.summary==='COUNT')return {kind:'COUNT',a:at({kind:'COUNT'}),b:-1};
  if(column.summary==='AVG')return {kind:'AVG',a:at({kind:'SUM',field}),b:at({kind:'COUNT'})};
  return {kind:column.summary,a:at({kind:column.summary as RecordAggregate['kind'],field}),b:-1};
 });
 const options:RecordListOptions={...(filters.length?{filters}:{})};
 const finish=(raw:number[])=>plan.map(item=>item.kind==='AVG'?(raw[item.b]?raw[item.a]/raw[item.b]:0):raw[item.a]??0);
 const overall=await deps.records.aggregate(actor.tenant_id,actor.user_id,block.object,{...options,aggregates:asks});
 const totals=finish(overall.values.map(Number));
 if(!block.groupBy)return {groups:[{key:NO_GROUP,label:block.label||'Total',values:totals}],totals};
 const steps=catalog.path(block.object,block.groupBy);
 const first=steps[0];
 if(definition.bucket&&(steps.length!==1||(first.kind!=='date'&&first.kind!=='datetime')))
  fail('Day, week or month grouping needs a date field of '+block.object);
 const answer=await deps.records.aggregate(actor.tenant_id,actor.user_id,block.object,{...options,aggregates:asks,
  aggregateGroupBy:first.field,
  ...(definition.bucket?{aggregateBucket:definition.bucket,...(first.kind==='datetime'?{aggregateTimeZone:timeZone}:{})}:{})});
 const raw=(answer.groups??[]).map(group=>({key:group.key,values:group.values.map(Number)}));
 if(first.kind!=='lookup'){
  return {totals,groups:raw.map(group=>({key:group.key,
   label:definition.bucket?bucketLabel(group.key,definition.bucket):first.kind==='boolean'
    ?(group.key==='true'?'Yes':group.key==='false'?'No':group.key):group.key||'(blank)',
   values:finish(group.values)}))};
 }
 // Grouped by a lookup (Product), or a value further along it (Product.Category):
 // the database groups by the lookup, then each group is named and combined here.
 if(raw.length>MAX_LOOKUP_GROUPS)fail('Grouping by '+block.groupBy+' gives more than '+MAX_LOOKUP_GROUPS+' groups: add filters');
 const ids=raw.map(group=>({Id:group.key,[first.field]:group.key}));
 const labels=await followPaths(ids,steps,related,catalog);
 const merged=new Map<string,{label:string;raw:number[]}>();
 raw.forEach((group,index)=>{
  const label=labels[index]===null||labels[index]===undefined||labels[index]===''?'(blank)':String(labels[index]);
  const held=merged.get(label);
  if(!held){merged.set(label,{label,raw:[...group.values]});return;}
  asks.forEach((ask,at)=>{
   const a=held.raw[at]??0,b=group.values[at]??0;
   held.raw[at]=ask.kind==='MIN'?Math.min(a,b):ask.kind==='MAX'?Math.max(a,b):a+b;
  });
 });
 return {totals,groups:[...merged.values()].map(group=>({key:group.label,label:group.label,values:finish(group.raw)}))};
}

async function runSummary(deps:ReportRunDeps,actor:ReportActor,definition:ReportDefinition,catalog:Catalog,
 related:Related,range:{from:string;to:string}|null,inputs:Map<string,string>,timeZone:string,limit:number){
 const grouped=definition.blocks.some(block=>block.groupBy);
 const groupLabel=grouped?definition.blocks.map(block=>block.groupBy?catalog.path(block.object,block.groupBy).map(step=>step.label).join(' › '):'')
  .find(Boolean)??'Group':'';
 const columns:ReportResultColumn[]=grouped?[{key:'group',label:groupLabel,type:'text',block:-1}]:[];
 const byKey=new Map<string,Row>();
 const order:string[]=[];
 const totals:Row={};
 const multiple=definition.blocks.length>1;
 for(const [blockIndex,block] of definition.blocks.entries()){
  const {filters}=await blockFilters(block,catalog,range,inputs,timeZone,deps,actor);
  const answer=await blockGroups(deps,actor,definition,block,catalog,related,filters,timeZone);
  const objectLabel=block.label||catalog.object(block.object).label||block.object;
  block.columns.forEach((column,index)=>{
   const named=column.summary==='COUNT'?'Count':
    ({SUM:'Sum',AVG:'Average',MIN:'Min',MAX:'Max'} as Record<string,string>)[column.summary]+' of '
     +catalog.path(block.object,column.field).map(step=>step.label).join(' › ');
   const key='b'+blockIndex+'_c'+index;
   const fieldKind=column.field?catalog.path(block.object,column.field)[0].kind:'number';
   const type:ReportColumnType=column.summary==='MIN'||column.summary==='MAX'?typeOf(fieldKind):'number';
   columns.push({key,label:column.label||(multiple?objectLabel+': ':'')+named,type,block:blockIndex});
   totals[key]=answer.totals[index]??0;
  });
  for(const group of answer.groups){
   const key=grouped?group.key:NO_GROUP;
   let row=byKey.get(key);
   if(!row){row={_key:key,...(grouped?{group:group.label}:{})};byKey.set(key,row);order.push(key);}
   block.columns.forEach((_,index)=>{row![`b${blockIndex}_c${index}`]=group.values[index]??0;});
  }
 }
 // A group one Object has and another has not shows 0 for the other.
 for(const row of byKey.values())for(const column of columns)if(column.key!=='group'&&row[column.key]===undefined)
  row[column.key]=column.type==='number'?0:'';
 const rows=order.map(key=>byKey.get(key)!);
 const sortKey=definition.sortBy&&columns.some(column=>column.key===definition.sortBy)?definition.sortBy:grouped?'_key':'';
 if(sortKey){
  const direction=definition.sortDir==='desc'?-1:1;
  rows.sort((a,b)=>{
   const x=a[sortKey],y=b[sortKey];
   if(typeof x==='number'&&typeof y==='number')return (x-y)*direction;
   return String(x??'').localeCompare(String(y??''),undefined,{numeric:true})*direction;
  });
 }
 return {columns,rows:rows.slice(0,limit),totals,total:rows.length,cut:rows.length>limit};
}
