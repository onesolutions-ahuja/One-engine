/** POST /page-code/groups: a chart's totals per bar, worked out by the database over ALL
 * matching rows (not only the rows the page has loaded). Same filters and record access as
 * the list it belongs to: RecordEngine.aggregate with aggregateGroupBy (and a date bucket).
 */
import {parseRecordFilters} from '../system-files/record-query.js';
import {RECORD_AGGREGATE_BUCKETS,validAggregateTimeZone,type RecordAggregate,type RecordAggregateBucket,
  type RecordAggregateResult,type RecordListOptions} from '../system-files/record-engine.js';

type Aggregate=(tenantId:string,userId:string,objectApi:string,
  options:RecordListOptions&{aggregates:RecordAggregate[]})=>Promise<RecordAggregateResult>;
const name=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const KINDS=new Set(['COUNT','SUM','AVG','MIN','MAX']);
/** More groups than this are cut (a chart shows at most 60 bars). */
export const MAX_GROUPS=1000;
export type PageCodeGroups={groups:Array<{key:string;value:number|string}>;cut:boolean};

export async function pageCodeGroups(records:{aggregate:Aggregate},actor:{tenant_id:string;user_id:string},
  raw:unknown):Promise<PageCodeGroups>{
  const body=(raw&&typeof raw==='object'?raw:{}) as Record<string,unknown>;
  const kind=String(body.kind??'SUM').toUpperCase();
  const {object,groupBy,field,bucket,timeZone,filterLogic}=body;
  if(typeof object!=='string'||!name.test(object)||typeof groupBy!=='string'||!name.test(groupBy)
    ||!KINDS.has(kind)||(kind!=='COUNT'&&(typeof field!=='string'||!name.test(field)))
    ||(bucket!==undefined&&bucket!==null&&bucket!==''&&!RECORD_AGGREGATE_BUCKETS.includes(bucket as RecordAggregateBucket))
    ||(timeZone!==undefined&&timeZone!==null&&timeZone!==''&&!validAggregateTimeZone(timeZone))
    ||(filterLogic!==undefined&&filterLogic!==null&&(typeof filterLogic!=='string'||filterLogic.length>256)))
    throw new Error('Invalid groups request');
  const filters=body.filters===undefined||body.filters===null?[]:parseRecordFilters(JSON.stringify(body.filters));
  if(filterLogic&&!filters.length)throw new Error('Filter logic requires filters');
  // The list's own parent scope (a related list) or single filter, as the record list route reads it.
  const options:RecordListOptions={filters};
  if(typeof filterLogic==='string'&&filterLogic)options.filterLogic=filterLogic;
  const one=body.filter as {field?:unknown;value?:unknown;related?:unknown}|undefined|null;
  if(one!==undefined&&one!==null){
    if(typeof one!=='object'||typeof one.field!=='string'||!name.test(one.field)
      ||typeof one.value!=='string'||one.value.length>2000)throw new Error('Invalid groups request');
    if(one.related===true){options.relatedField=one.field;options.relatedId=one.value;}
    else{options.filterField=one.field;options.filterValue=one.value;options.filterOperator='Equals';}
  }
  const aggregate:RecordAggregate=kind==='COUNT'?{kind:'COUNT'}:{kind:kind as RecordAggregate['kind'],field:field as string};
  const result=await records.aggregate(actor.tenant_id,actor.user_id,object,{...options,aggregates:[aggregate],
    aggregateGroupBy:groupBy,
    ...(bucket?{aggregateBucket:bucket as RecordAggregateBucket}:{}),
    ...(timeZone?{aggregateTimeZone:timeZone as string}:{})});
  const groups=(result.groups??[]).map(group=>({key:group.key,value:group.values[0]??0}));
  return {groups:groups.slice(0,MAX_GROUPS),cut:groups.length>MAX_GROUPS};
}
