import test from 'node:test';
import assert from 'node:assert/strict';
import {planTotals,rowMentionPaths} from '../../server/src/system-support/page-code-runtime';
import {aggregateRows} from '../../server/src/page-compiler/code/formulaLibrary';
import {buildPageCode} from '../../server/src/page-compiler/code/pageCode';
import {withFieldTypes} from '../../server/src/page-compiler/code/generateCode';

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

test('60 per-card totals are ONE GROUP BY; same filters share one statement',()=>{
 const items=[
  {kind:'SUMIFS',object:'Invoice',field:'Total',criteria:[['InvoiceType','INV']] as Array<[string,unknown]>},
  {kind:'COUNTIFS',object:'Invoice',field:'',criteria:[['InvoiceType','INV']] as Array<[string,unknown]>},
  {kind:'MAXIFS',object:'Invoice',field:'Total',criteria:[['InvoiceType','INV']] as Array<[string,unknown]>},
  ...Array.from({length:60},(_,n)=>({kind:'SUMIFS',object:'InvoiceLine',field:'Quantity',criteria:[['Product',id(n)]] as Array<[string,unknown]>}))];
 const plans=planTotals(items);
 assert.equal(plans.length,2);
 const grouped=plans.find(plan=>plan.groupBy)!;
 assert.equal(grouped.groupBy,'Product');
 assert.deepEqual(grouped.filters,[{field:'Product',operator:'in',value:Array.from({length:60},(_,n)=>id(n))}]);
 assert.equal(grouped.members.length,60);
 const header=plans.find(plan=>!plan.groupBy)!;
 assert.deepEqual(header.aggregates,[{kind:'SUM',field:'Total'},{kind:'COUNT'},{kind:'MAX',field:'Total'}]);
 assert.deepEqual(header.members.map(m=>m.column),[0,1,2]);
 // Over 100 rows: 100 per statement.
 assert.equal(planTotals(Array.from({length:250},(_,n)=>({kind:'COUNTIFS',object:'X',field:'',criteria:[['P',id(n)]] as Array<[string,unknown]>}))).length,3);
});

test('related values of the tapped row are read on the server (they were saved blank)',()=>{
 const code=buildPageCode({apiName:'cart',components:[{id:'line',objectApiName:'CartLine',formulas:[],
  actions:[{event:'click',kind:'Formula',formula:'=CREATERECORD(Note, Text, @CartLine.Product.Name)'}]}]} as never);
 const js=code.actions.find(a=>a.key==='line:click')!.js;
 assert.deepEqual(rowMentionPaths(js),['CartLine.Product.Name']);
});

test('MINIFS / MAXIFS of dates give the date (not a number, not blank)',()=>{
 const rows=[{SoldOn:'2026-03-01'},{SoldOn:'2026-11-02'},{SoldOn:'2026-01-15'}];
 assert.equal(aggregateRows('MAXIFS',rows,'SoldOn'),'2026-11-02');
 assert.equal(aggregateRows('MINIFS',rows,'SoldOn'),'2026-01-15');
 const stamps=[{At:'2026-03-01T10:00:00.000Z'},{At:'2026-03-01T12:30:00.000Z'}];
 assert.equal(aggregateRows('MAXIFS',stamps,'At'),'2026-03-01T12:30:00.000Z');
 assert.equal(aggregateRows('MAXIFS',[{N:3},{N:9}],'N'),9);
 // The converter types MAXIFS of a Date field as a date (comparisons with TODAY() are date logic).
 const typed=withFieldTypes([{apiName:'Invoice',fields:[{apiName:'InvoiceDate',dataType:'Date'}]}],()=>
  buildPageCode({apiName:'p',components:[{id:'t',objectApiName:'',formulas:[{property:'label',source:'=MAXIFS(Invoice, InvoiceDate, TillId, "T1") = TODAY()'}],actions:[]}]} as never));
 assert.deepEqual(typed.issues,[]);
});
