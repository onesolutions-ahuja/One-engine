/**
 * Reports: one saved report of an app (per tenant), made with the Smart Report Builder and
 * shown on any page of that app (@Reports.<app>.<Name>).
 *
 * A report reads one or more Objects ("blocks"). Each block has its own Object, date field,
 * grouping, columns and filters; blocks of one report are put side by side by their group
 * (Sales and Refunds per day, say). Field paths follow lookups up to three steps
 * (Product.Category.Name).
 *
 *  - table:   the matching records, one row each (one block only).
 *  - summary: one row per group (or one row of grand totals when there is no grouping).
 *
 * Pivot (one Object, summary): rows grouped by up to three fields (groupBy, groupBy2, groupBy3) with
 * subtotals, and an optional Columns field (across) that spreads the values over its values
 * (Till 1, Till 2... or one column per month), with row and column totals.
 *
 * Plain SQL rows (no JSON columns): the report, its blocks, its columns and its filters.
 */
export const REPORT_DDL=`
CREATE TABLE IF NOT EXISTS md_app_reports(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 name text NOT NULL CHECK (name ~ '^[A-Za-z][A-Za-z0-9_]{0,59}$'),
 label text NOT NULL DEFAULT '' CHECK (length(label)<=120),
 description text NOT NULL DEFAULT '' CHECK (length(description)<=1000),
 kind text NOT NULL DEFAULT 'summary' CHECK (kind IN ('table','summary')),
 date_preset text NOT NULL DEFAULT 'all',
 date_from text NOT NULL DEFAULT '',
 date_to text NOT NULL DEFAULT '',
 bucket text NOT NULL DEFAULT '' CHECK (bucket IN ('','day','week','month')),
 sort_by text NOT NULL DEFAULT '',
 sort_dir text NOT NULL DEFAULT 'asc' CHECK (sort_dir IN ('asc','desc')),
 show_as text NOT NULL DEFAULT 'table' CHECK (show_as IN ('table','bar','line','donut','tiles')),
 version integer NOT NULL DEFAULT 1 CHECK (version>=1),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api,name));
CREATE UNIQUE INDEX IF NOT EXISTS md_app_reports_name ON md_app_reports(tenant_id,app_api,lower(name));
CREATE TABLE IF NOT EXISTS md_app_report_blocks(
 tenant_id uuid NOT NULL, app_api text NOT NULL, report_name text NOT NULL,
 block_no integer NOT NULL CHECK (block_no BETWEEN 0 AND 9),
 object_api text NOT NULL,
 label text NOT NULL DEFAULT '',
 date_field text NOT NULL DEFAULT '',
 group_by text NOT NULL DEFAULT '',
 PRIMARY KEY(tenant_id,app_api,report_name,block_no),
 FOREIGN KEY(tenant_id,app_api,report_name) REFERENCES md_app_reports(tenant_id,app_api,name) ON DELETE CASCADE ON UPDATE CASCADE);
CREATE TABLE IF NOT EXISTS md_app_report_columns(
 tenant_id uuid NOT NULL, app_api text NOT NULL, report_name text NOT NULL,
 block_no integer NOT NULL, position integer NOT NULL CHECK (position BETWEEN 0 AND 49),
 field_path text NOT NULL DEFAULT '',
 summary text NOT NULL DEFAULT '' CHECK (summary IN ('','SUM','COUNT','AVG','MIN','MAX')),
 label text NOT NULL DEFAULT '',
 PRIMARY KEY(tenant_id,app_api,report_name,block_no,position),
 FOREIGN KEY(tenant_id,app_api,report_name,block_no) REFERENCES md_app_report_blocks(tenant_id,app_api,report_name,block_no) ON DELETE CASCADE ON UPDATE CASCADE);
CREATE TABLE IF NOT EXISTS md_app_report_filters(
 tenant_id uuid NOT NULL, app_api text NOT NULL, report_name text NOT NULL,
 block_no integer NOT NULL, position integer NOT NULL CHECK (position BETWEEN 0 AND 49),
 field_path text NOT NULL,
 operator text NOT NULL,
 value text NOT NULL DEFAULT '',
 input_name text NOT NULL DEFAULT '',
 PRIMARY KEY(tenant_id,app_api,report_name,block_no,position),
 FOREIGN KEY(tenant_id,app_api,report_name,block_no) REFERENCES md_app_report_blocks(tenant_id,app_api,report_name,block_no) ON DELETE CASCADE ON UPDATE CASCADE);
-- Pivot: up to three row fields, one Columns field, subtotals and totals (idempotent).
ALTER TABLE md_app_report_blocks ADD COLUMN IF NOT EXISTS group_by_2 text NOT NULL DEFAULT '';
ALTER TABLE md_app_report_blocks ADD COLUMN IF NOT EXISTS group_by_3 text NOT NULL DEFAULT '';
ALTER TABLE md_app_report_blocks ADD COLUMN IF NOT EXISTS across text NOT NULL DEFAULT '';
ALTER TABLE md_app_reports ADD COLUMN IF NOT EXISTS across_bucket text NOT NULL DEFAULT '';
ALTER TABLE md_app_reports ADD COLUMN IF NOT EXISTS subtotals boolean NOT NULL DEFAULT true;
ALTER TABLE md_app_reports ADD COLUMN IF NOT EXISTS show_totals boolean NOT NULL DEFAULT true;
DO $$BEGIN
 ALTER TABLE md_app_reports ADD CONSTRAINT md_app_reports_across_bucket CHECK (across_bucket IN ('','day','week','month'));
EXCEPTION WHEN duplicate_object THEN NULL; END$$;
`;

export type ReportKind='table'|'summary';
export type ReportSummary='SUM'|'COUNT'|'AVG'|'MIN'|'MAX';
export type ReportBucket=''|'day'|'week'|'month';
export type ReportShowAs='table'|'bar'|'line'|'donut'|'tiles';
export type ReportOperator='eq'|'ne'|'lt'|'lte'|'gt'|'gte'|'contains'|'startsWith'|'in'|'isBlank'|'isNotBlank';
export type ReportColumn={field:string;summary:''|ReportSummary;label:string};
/** `input`: a name the viewer or the page may give a new value for (Till, Status...). */
export type ReportFilter={field:string;operator:ReportOperator;value:string;input:string};
export type ReportBlock={object:string;label:string;dateField:string;groupBy:string;
 /** Pivot rows after groupBy, and the Columns field ('' = none). One-Object summary reports only. */
 groupBy2?:string;groupBy3?:string;across?:string;
 columns:ReportColumn[];filters:ReportFilter[]};
export type ReportDefinition={
 name:string;label:string;description:string;kind:ReportKind;
 datePreset:ReportDatePreset;dateFrom:string;dateTo:string;bucket:ReportBucket;
 sortBy:string;sortDir:'asc'|'desc';showAs:ReportShowAs;blocks:ReportBlock[];
 /** Day / week / month for a date Columns field; subtotals per row group; a totals row and column. */
 acrossBucket?:ReportBucket;subtotals?:boolean;showTotals?:boolean;
 version?:number;updatedAt?:string;
 /** Set when read back: where it is filed, who can see it and who owns it (report-access.ts). */
 folder?:string;visibility?:'app'|'private';ownerId?:string;ownerName?:string;
};

export const REPORT_DATE_PRESETS=['all','today','yesterday','this_week','last_week','this_month','last_month',
 'this_year','last_year','last_7_days','last_30_days','custom'] as const;
export type ReportDatePreset=typeof REPORT_DATE_PRESETS[number];
export const REPORT_OPERATORS:readonly ReportOperator[]=['eq','ne','lt','lte','gt','gte','contains','startsWith','in','isBlank','isNotBlank'];
const SUMMARIES:readonly string[]=['','SUM','COUNT','AVG','MIN','MAX'];
const SHOW_AS:readonly string[]=['table','bar','line','donut','tiles'];

export const REPORT_NAME=/^[A-Za-z][A-Za-z0-9_]{0,59}$/;
/** Words a report name may not be: they are the members of @Reports.<app>.<Name>.<Member>. */
const RESERVED_REPORT_NAMES=/^(?:Total|Count|Rows)$/i;
const OBJECT_NAME=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** A field, or a lookup path of up to three steps: Product.Category.Name. */
export const REPORT_FIELD_PATH=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*){0,3}$/;
const INPUT_NAME=/^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
export const MAX_REPORT_BLOCKS=4;
export const MAX_REPORT_COLUMNS=20;
export const MAX_REPORT_FILTERS=10;
export const MAX_REPORTS_PER_APP=500;

export class ReportError extends Error{}
function fail(message:string):never{throw new ReportError(message);}
const text=(value:unknown,max:number,what:string)=>{
 if(value===undefined||value===null)return '';
 if(typeof value!=='string')fail(what+' must be text');
 const trimmed=value.trim();
 if(trimmed.length>max)fail(what+' is too long');
 return trimmed;
};
const pick=<T extends string>(value:unknown,allowed:readonly string[],fallback:T,what:string):T=>{
 if(value===undefined||value===null||value==='')return fallback;
 if(typeof value!=='string'||!allowed.includes(value))fail('Invalid '+what);
 return value as T;
};
const yesNo=(value:unknown,fallback:boolean,what:string)=>{
 if(value===undefined||value===null)return fallback;
 if(typeof value!=='boolean')fail(what+' must be on or off');
 return value;
};
const fieldPath=(value:unknown,what:string,optional=true)=>{
 const path=text(value,200,what);
 if(!path){if(optional)return '';fail(what+' is required');}
 if(!REPORT_FIELD_PATH.test(path))fail('Invalid '+what+': '+path);
 return path;
};

/** Check a report sent by the Report Builder and give it back in its stored form. */
export function parseReportDefinition(raw:unknown,name:string):ReportDefinition{
 if(!REPORT_NAME.test(name))fail('A report name starts with a letter and has only letters, digits and _');
 if(RESERVED_REPORT_NAMES.test(name))fail(name+' is a word reports already use: give the report another name');
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('Invalid report');
 const body=raw as Record<string,unknown>;
 const kind=pick<ReportKind>(body.kind,['table','summary'],'summary','report type');
 const datePreset=pick<ReportDatePreset>(body.datePreset,REPORT_DATE_PRESETS,'all','date range');
 const dateFrom=text(body.dateFrom,10,'From date'),dateTo=text(body.dateTo,10,'To date');
 if(dateFrom&&!DATE.test(dateFrom))fail('From date must be YYYY-MM-DD');
 if(dateTo&&!DATE.test(dateTo))fail('To date must be YYYY-MM-DD');
 if(!Array.isArray(body.blocks)||!body.blocks.length)fail('Pick an Object for the report');
 if(body.blocks.length>MAX_REPORT_BLOCKS)fail('A report can combine at most '+MAX_REPORT_BLOCKS+' Objects');
 if(kind==='table'&&body.blocks.length>1)fail('A table report shows one Object: use a summary report to combine Objects');
 const blocks=body.blocks.map((value,index)=>parseBlock(value,index,kind));
 const acrossBucket=pick<ReportBucket>(body.acrossBucket,['','day','week','month'],'','column date grouping');
 for(const block of blocks){
  const rows=[block.groupBy,block.groupBy2??'',block.groupBy3??''];
  if(!rows[1]&&!rows[2]&&!block.across)continue;
  if(blocks.length>1)fail('More row fields, or a Columns field, work with one Object: remove the other Objects first');
  if(!rows[0]&&(rows[1]||rows[2]))fail('Pick the first row field before the next one');
  if(!rows[1]&&rows[2])fail('Pick the second row field before the third one');
  const used=[...rows,block.across??''].filter(Boolean).map(path=>path.toLowerCase());
  if(new Set(used).size!==used.length)fail('Each row and Columns field can be used once');
 }
 if(acrossBucket&&!blocks.some(block=>block.across))fail('Pick a Columns field before grouping its dates');
 const inputs=new Map<string,string>();
 for(const block of blocks)for(const filter of block.filters)if(filter.input){
  const key=filter.input.toLowerCase();
  if(['from','to','datepreset'].includes(key))fail(filter.input+' is the date range input: give the filter another input name');
  inputs.set(key,filter.input);
 }
 return {
  name,label:text(body.label,120,'Report label')||name,description:text(body.description,1000,'Description'),
  kind,datePreset,dateFrom,dateTo,
  bucket:pick<ReportBucket>(body.bucket,['','day','week','month'],'','date grouping'),
  sortBy:text(body.sortBy,80,'Sort column'),sortDir:pick<'asc'|'desc'>(body.sortDir,['asc','desc'],'asc','sort order'),
  showAs:pick<ReportShowAs>(body.showAs,SHOW_AS,'table','display'),
  blocks,acrossBucket,subtotals:yesNo(body.subtotals,true,'Subtotals'),showTotals:yesNo(body.showTotals,true,'Totals')
 };
}
function parseBlock(raw:unknown,index:number,kind:ReportKind):ReportBlock{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('Invalid report Object '+(index+1));
 const body=raw as Record<string,unknown>;
 const object=text(body.object,80,'Object');
 if(!OBJECT_NAME.test(object))fail('Pick an Object for part '+(index+1)+' of the report');
 const columns=Array.isArray(body.columns)?body.columns:[];
 if(columns.length>MAX_REPORT_COLUMNS)fail('A report can show at most '+MAX_REPORT_COLUMNS+' columns per Object');
 const filters=Array.isArray(body.filters)?body.filters:[];
 if(filters.length>MAX_REPORT_FILTERS)fail('A report can have at most '+MAX_REPORT_FILTERS+' filters per Object');
 const block:ReportBlock={
  object,label:text(body.label,120,'Label'),
  dateField:fieldPath(body.dateField,'Date field'),
  groupBy:kind==='summary'?fieldPath(body.groupBy,'Group by'):'',
  groupBy2:kind==='summary'?fieldPath(body.groupBy2,'Second row field'):'',
  groupBy3:kind==='summary'?fieldPath(body.groupBy3,'Third row field'):'',
  across:kind==='summary'?fieldPath(body.across,'Columns field'):'',
  columns:columns.map((value,position)=>{
   if(!value||typeof value!=='object')fail('Invalid column');
   const column=value as Record<string,unknown>;
   const summary=pick<''|ReportSummary>(column.summary,SUMMARIES,'','summary');
   if(kind==='table'&&summary)fail('A table report shows fields: totals are added for number columns');
   if(kind==='summary'&&!summary)fail('Each column of a summary report needs Sum, Count, Average, Min or Max');
   const field=fieldPath(column.field,'Column '+(position+1),summary==='COUNT');
   if(summary&&summary!=='COUNT'&&!field)fail('Pick a field for column '+(position+1));
   return {field:summary==='COUNT'?'':field,summary,label:text(column.label,120,'Column label')};
  }),
  filters:filters.map((value,position)=>{
   if(!value||typeof value!=='object')fail('Invalid filter');
   const filter=value as Record<string,unknown>;
   const operator=pick<ReportOperator>(filter.operator,REPORT_OPERATORS,'eq','filter operator');
   const input=text(filter.input,40,'Input name');
   if(input&&!INPUT_NAME.test(input))fail('An input name starts with a letter and has only letters, digits and _');
   return {field:fieldPath(filter.field,'Filter '+(position+1),false),operator,
    value:operator==='isBlank'||operator==='isNotBlank'?'':text(filter.value,2000,'Filter value'),input};
  })
 };
 if(!block.columns.length)fail(kind==='table'?'Pick the fields the report shows':'Add a total (for example Count of records)');
 return block;
}

/** Names this report lets the viewer or the page change: date range plus each filter input. */
export function reportInputs(definition:ReportDefinition):string[]{
 const names=['DatePreset','From','To'];
 for(const block of definition.blocks)for(const filter of block.filters)
  if(filter.input&&!names.some(name=>name.toLowerCase()===filter.input.toLowerCase()))names.push(filter.input);
 return names;
}
