import {originalMigration} from './helpers/originalMigration.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {loadComponentCatalog,buildBundledComponent} from '../../../scripts/component-catalog.mjs';
import {formulaFunction,formulaScope} from '../src/core/pages/PageCompiler/formulaText.ts';

const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');

async function cartMarkup(props){
 const catalog=await loadComponentCatalog();
 const descriptor=catalog.components.find(entry=>entry.apiName==='smart_cart');
 assert.ok(descriptor,'Smart Cart must be installed');
 const built=await buildBundledComponent(descriptor);
 const sandbox={React,module:{exports:{}},Date,Intl,URL,crypto:globalThis.crypto};
 // The app's formula converter (page code) reaches bundles through the page global.
 const converter=Symbol.for('une.formulaCompilers');
 if(globalThis[converter])sandbox[converter]=globalThis[converter];
 vm.runInNewContext(built.compiledJs,sandbox);
 return renderToStaticMarkup(React.createElement(sandbox.module.exports.default,props));
}

test('Data ribbon merges cart expressions and columns, with numbered editable summary labels',()=>{
 const sql=originalMigration('20270214-smart-cart-data-ribbon-summary-labels.sql');
 const ribbon=read('../src/core/builders/PageBuilder/SmartRibbon.tsx');
 const css=read('../src/core/builders/PageBuilder/SmartRibbonApprovedThreeRow.css');
 assert.match(sql,/SET section_group='Cart'/);
 for(const [field,slot] of [['subtotalValue',1],['totalValue',2],['taxValue',3],['discountValue',4]]){
  assert.ok(sql.includes("'"+field+"'"),field+' missing');
  assert.ok(sql.includes("'Summary "+slot+"'"),'Summary '+slot+' missing');
 }
 for(const source of ['column2Source','column3Source','column4Source','column5Source','columnVisibility'])
  assert.ok(sql.includes("'"+source+"'"),source+' missing');
 assert.equal((sql.match(/,227,'Summary [1-4]'/g)||[]).length,4,
  'summary formula widths must be 10% smaller than 252px');
 assert.match(ribbon,/\['Source','Values','Cart'/);
 assert.match(ribbon,/className="smart-summary-label"/);
 assert.match(ribbon,/maxLength=\{64\}/);
 assert.match(ribbon,/update\(summaryLabel\.key,event\.target\.value\)/);
 assert.match(css,/font:400 9px\/1 "Segoe UI"/);
 assert.match(css,/width:67px;min-width:67px;max-width:67px/);
 assert.match(css,/padding-left:75px!important/);
 assert.match(css,/input\.smart-summary-label:focus-visible/);
});

test('Cart renders saved summary labels and sums loaded item expressions without changing payments',async()=>{
 const html=await cartMarkup({objectApiName:'CartLine',
  records:[{Id:'a',Price:10,Quantity:2},{Id:'b',Price:4.5,Quantity:3}],
  subtotalLabel:'Goods subtotal',subtotalValue:'SUM(@CartLine.Price * @CartLine.Quantity)',
  discountLabel:'Promotions',discountValue:1,
  taxLabel:'VAT',taxValue:2,
  totalLabel:'Amount due',totalValue:34.5,
  currencyCode:'GBP'
 });
 assert.match(html,/>Goods subtotal<\/span><span>£33\.50<\/span>/);
 assert.match(html,/>Promotions<\/span><span>£1\.00<\/span>/);
 assert.match(html,/>VAT<\/span><span>£2\.00<\/span>/);
 assert.match(html,/>Amount due<\/span><span>£34\.50<\/span>/);
 assert.doesNotMatch(html,/onClick=|payment-confirmation/i);
});

test('Cart keeps historical labels and does not render partial or invalid sums',async()=>{
 const old=await cartMarkup({objectApiName:'CartLine',records:[],subtotalValue:15,discountValue:1,taxValue:2,totalValue:16});
 for(const label of ['Subtotal','Discount','Tax','Total'])assert.ok(old.includes('>'+label+'</span>'));
 const partial=await cartMarkup({objectApiName:'CartLine',
  records:Array.from({length:201},(_,i)=>({Id:String(i),Price:1})),
  subtotalValue:'SUM(@CartLine.Price)'
 });
 // Over 200 lines or a non-number: a visible formula error, never a partial total.
 assert.match(partial,/>Subtotal<\/span><span>FORMULAERROR<\/span>/);
 const bad=await cartMarkup({objectApiName:'CartLine',records:[{Id:'a',Price:10},{Id:'b',Price:'unknown'}],
  subtotalValue:'SUM(@CartLine.Price)'});
 assert.match(bad,/>Subtotal<\/span><span>FORMULAERROR<\/span>/);
});


test('Cart renders text-prefixed SUM as zero when all cart rows are loaded and empty',async()=>{
 const html=await cartMarkup({objectApiName:'CartLine',
  records:[],subtotalValue:'="£ " & SUM(@CartLine.LineTotal)',
  totalValue:'="£ " & SUM(@CartLine.LineTotal)',currencyCode:'GBP'
 });
 assert.match(html,/>Subtotal<\/span><span>£ 0<\/span>/);
 assert.match(html,/>Total<\/span><span>£ 0<\/span>/);
});

test('Cart uses the universal Formula Engine for =SUM of line totals and row expressions',async()=>{
 const html=await cartMarkup({objectApiName:'CartLine',
  records:[{Id:'a',LineTotal:6,Price:3,Quantity:2},{Id:'b',LineTotal:10,Price:5,Quantity:2}],
  subtotalValue:'=SUM(@CartLine.LineTotal)',
  discountValue:'SUM(@CartLine.Price * @CartLine.Quantity)',
  taxValue:0,totalValue:16,currencyCode:'GBP'
 });
 assert.match(html,/>Subtotal<\/span><span>£16\.00<\/span>/);
 assert.match(html,/>Discount<\/span><span>£16\.00<\/span>/);
 const cart=read('../src/component-libraries/smart_cart/SmartCart.jsx');
 assert.doesNotMatch(cart,/const sum=|for\(const record of records\)/);
});

test('Cart summary slots display formula text and respect bound Object field types',async()=>{
 const source={
  objectApiName:'CartLine',
  objects:[{apiName:'CartLine',fields:[
   {apiName:'LineTotal',dataType:'Currency'},
   {apiName:'CouponCode',dataType:'Text'}
  ]}],
  records:[{Id:'a',LineTotal:6,CouponCode:'0012'},{Id:'b',LineTotal:10,CouponCode:'0020'}],
  currencyCode:'GBP'
 };
 const free=await cartMarkup({...source,
  subtotalValue:'="Subtotal £" & SUM(@CartLine.LineTotal)',
  discountValue:'@CartLine.CouponCode',
  taxLabel:'VAT',taxValue:'="VAT included"',
  totalValue:'="£" & SUM(@CartLine.LineTotal)'
 });
 assert.match(free,/>Subtotal<\/span><span>Subtotal £16<\/span>/);
 assert.match(free,/>Discount<\/span><span>0012<\/span>/,
  'a text Object field must not be converted to currency even when numeric-looking');
 assert.match(free,/>VAT<\/span><span>VAT included<\/span>/);
 assert.match(free,/>Total<\/span><span>£16<\/span>/);
 const numeric=await cartMarkup({...source,
  subtotalValue:'@CartLine.LineTotal',discountValue:1,taxValue:'=SUM(@CartLine.LineTotal)',totalValue:16
 });
 assert.match(numeric,/>Subtotal<\/span><span>£6\.00<\/span>/,
  'a numeric Object field uses the default currency format');
 assert.match(numeric,/>Discount<\/span><span>£1\.00<\/span>/);
 assert.match(numeric,/>Tax<\/span><span>£16\.00<\/span>/,
  'existing purely numeric formulas keep their currency format');
 assert.match(numeric,/>Total<\/span><span>£16\.00<\/span>/);
});

test('Universal SUM handles authorised row expressions, explicit markers and bounded failures',async()=>{
 // SUM over a list's loaded rows: converted ONCE to plain code that takes the list's rows.
 const run=(formula,rows,row={})=>{
  try{return {value:formulaFunction(formula,'Sale')(row,formulaScope(),rows)};}
  catch(error){return {value:'',error:error.message};}
 };
 const rows=[{LineTotal:6,Price:3,Quantity:2},{LineTotal:10,Price:5,Quantity:2}];
 assert.equal(run('=SUM(@Sale.LineTotal)',rows).value,16);
 assert.equal(run('="£ " & SUM(@Sale.LineTotal)',rows).value,'£ 16');
 assert.equal(run('="£ " & SUM(@Sale.LineTotal)',[]).value,'£ 0');
 assert.match(run('="£ " & SUM(@Sale.LineTotal)',undefined).error,/rows are not here yet/);
 assert.equal(run('SUM(@Sale.Price * @Sale.Quantity)',rows).value,16);
 assert.match(run('SUM(@Sale.LineTotal)',[...rows,{LineTotal:'bad'}]).error,/SUM needs numbers/);
 assert.match(run('SUM(@Sale.LineTotal)',Array.from({length:201},()=>({LineTotal:1}))).error,/at most 200 rows/);
});
