import test from 'node:test';
import assert from 'node:assert/strict';
import {compileRecordFilters} from '../../server/src/object-engine/QueryBuilder.ts';
import {pageComponentRecordQuery} from '../src/core/pages/PageRuntime/pageComponentBindings.ts';

test('a Date/Time list filter (e.g. DeviceOnlineAt < now) compiles to valid SQL',()=>{
 const fields=new Map([['OnlineAt',{api_name:'OnlineAt',data_type:'datetime',nativeValue:'nr."f_a"',nativeText:'nr."f_a"::text'}]]) as never;
 const {predicate}=compileRecordFilters([{field:'OnlineAt',operator:'lt',value:'2026-11-18T14:35:00.000Z'}] as never,'1',fields,4,new Set());
 // value_datetime used to be cut at value_date, leaving "time" behind: SQL syntax error (503).
 assert.match(predicate,/nr\."f_a"<\$5::timestamptz/);
 assert.doesNotMatch(predicate,/time</);
});

test('a list can filter on when a record was made, though the Object does not list that field',()=>{
 const fields=[{apiName:'Name',label:'Name',dataType:'Text',required:false,unique:false}] as never;
 const query=(formula:string)=>pageComponentRecordQuery([],fields,{pageState:{}},'AND',formula);
 for(const name of ['CreatedDate','CreatedAt']){
  const result=query('@Order.'+name+' >= DATE(2026, 12, 15)');
  assert.equal(result.error,undefined);
  assert.deepEqual(result.filters,[{field:'CreatedDate',operator:'gte',value:'2026-12-15'}]);
 }
 assert.equal(query('@Order.LastModifiedDate >= DATE(2026, 12, 15)').filters?.[0].field,'LastModifiedDate');
 assert.match(query('@Order.MadeUp >= DATE(2026, 12, 15)').error??'',/not a readable @Field/);
});
