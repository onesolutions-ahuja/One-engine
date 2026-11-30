import assert from 'node:assert/strict';
import test from 'node:test';
import {collectAppRequiredFields,requiredFieldsPlan,type SourceObject} from '../src/system-support/app-required-fields.js';

const objects:SourceObject[]=[
 {apiName:'Product',label:'Product',kind:'Standard Object',fields:[
  {apiName:'Name',dataType:'Text(80)'},{apiName:'Barcode',dataType:'Text(40)'},{apiName:'Price',dataType:'Currency(16, 2)'},
  {apiName:'Category',dataType:'Lookup',relationship:{targetObject:'ProductCategory'}},
  {apiName:'Margin',dataType:'Formula(Number)',formula:{expression:'Price - Cost'}},
  {apiName:'Cost',dataType:'Currency(16, 2)'},{apiName:'Unused',dataType:'Text(10)'}]},
 {apiName:'ProductCategory',label:'Category',kind:'Standard Object',fields:[
  {apiName:'Name',dataType:'Text(80)'},{apiName:'Colour',dataType:'Text(20)'},{apiName:'Hidden',dataType:'Checkbox'}]},
 {apiName:'Cart',label:'Cart',kind:'Standard Object',fields:[
  {apiName:'Total',dataType:'Roll-Up Summary',rollup:{childObject:'CartLine',relationshipField:'Cart',sourceField:'Amount'}}]},
 {apiName:'CartLine',label:'Cart Line',kind:'Standard Object',fields:[
  {apiName:'Cart',dataType:'Master-Detail',relationship:{targetObject:'Cart'}},{apiName:'Amount',dataType:'Currency(16, 2)'},
  {apiName:'Note',dataType:'Text(80)'}]},
 {apiName:'Vendor',label:'Vendor',kind:'Standard Object',fields:[{apiName:'Name',dataType:'Text(80)'}]}
];
const pages=[{apiName:'till',pageType:'App Page',components:[
 {id:'grid',type:'smart_grid',properties:{objectApiName:'Product',columns:['Name','Barcode']}},
 {id:'cat',type:'smart_label',properties:{text:'=Product.Category.Colour'}},
 {id:'margin',type:'smart_label',properties:{text:'=@ThisTenant.Product.Margin'}},
 {id:'total',type:'smart_label',properties:{text:'=Cart.Total'}}]}];

test('lists the Objects and fields the app pages use, plus what those fields need',()=>{
 const required=collectAppRequiredFields({pages},objects);
 const map=Object.fromEntries(required.map(o=>[o.apiName,o.fields.map(f=>f.apiName)]));
 assert.deepEqual(map.Product,['Barcode','Category','Cost','Margin','Name','Price']);
 assert.deepEqual(map.ProductCategory,['Colour']);
 assert.deepEqual(map.Cart,['Total']);
 assert.deepEqual(map.CartLine,['Amount','Cart']);
 assert.equal(map.Vendor,undefined);
 assert.ok(!map.Product.includes('Unused'));
});

test('install plan: adds what is missing, keeps what exists, flags another type',()=>{
 const required=collectAppRequiredFields({pages},objects);
 const tenant:SourceObject[]=[{apiName:'Product',fields:[{apiName:'Name',dataType:'Text(255)'},{apiName:'Barcode',dataType:'Number(18, 0)'}]}];
 const plan=requiredFieldsPlan(required,tenant);
 assert.ok(plan.createObjects.includes('Cart')&&!plan.createObjects.includes('Product'));
 assert.ok(plan.addFields.includes('Product.Price')&&!plan.addFields.includes('Product.Name'));
 assert.deepEqual(plan.conflicts.map(c=>c.apiName),['Product.Barcode']);
});
