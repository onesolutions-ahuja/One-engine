import test from 'node:test';
import assert from 'node:assert/strict';
import {seedGiftCardProducts,giftCardProductsReceipt,GIFT_CARD_AMOUNTS}
 from '../src/app-seeders/gift-card-products.js';

const TENANT='11111111-1111-4111-8111-111111111111';
const table='md_object_'+'a'.repeat(32);
const fields=(names:string[])=>names.map(field_api=>({table_name:table,field_api,
 column_name:null,sql_type:field_api==='Price'||field_api==='GiftCardValue'||field_api==='SortOrder'
  ?'numeric':field_api.startsWith('Available')||field_api==='Active'||field_api==='VariablePrice'
   ||field_api==='SellByWeight'?'boolean':field_api==='Category'?'uuid':'text',
 data_type:'text'}));

/** Fake database with the till catalogue fields; records inserts and value writes. */
function fakeDb(state:{receipt?:boolean;fields?:boolean;existingCategory?:boolean;
 existingAmounts?:number[]}={}){
 const inserts:string[]=[];
 const writes:Array<{sql:string;params:unknown[]}>=[];
 let next=0;
 const client={query:async(sql:string,params:unknown[]=[] )=>{
  if(sql.includes('FROM md_system_migrations'))
   return {rows:state.receipt?[{}]:[],rowCount:state.receipt?1:0};
  if(sql.includes('object_api IN'))
   return {rows:[{object_api:'Product'},{object_api:'ProductCategory'}],rowCount:2};
  if(sql.includes('FROM md_native_objects o'))
   return {rows:state.fields===false?fields(['Name'])
    :params[1]==='Product'
     ?fields(['Name','ItemType','Price','Category','GiftCardValue','VatRate','Active',
       'AvailableOnPOS','AvailableOnKiosk','AvailableOnline','VariablePrice','SellByWeight','SortOrder'])
     :fields(['Name','Active','AvailableOnPOS','AvailableOnKiosk','AvailableOnline','SortOrder']),
    rowCount:1};
  if(sql.includes("object_api=$2")&&params[1]==='ProductCategory')
   return state.existingCategory
    ?{rows:[{id:'cat-existing'}],rowCount:1}:{rows:[],rowCount:0};
  if(sql.includes("object_api='Product'")&&sql.includes('Gift card'))
   return (state.existingAmounts??[]).includes(Number(params[1]))
    ?{rows:[{id:'prod-'+params[1],category:null}],rowCount:1}:{rows:[],rowCount:0};
  if(sql.includes('INSERT INTO md_records')){
   inserts.push(String(params[1]));
   return {rows:[{id:'rec-'+(++next)}],rowCount:1};
  }
  if(sql.startsWith('UPDATE')){writes.push({sql,params});return {rows:[{id:params[1]}],rowCount:1};}
  return {rows:[],rowCount:0};
 }};
 return {client:client as never,inserts,writes};
}

test('gift cards seed once: category plus five denominations, receipt stops repeats',async()=>{
 assert.equal(await seedGiftCardProducts(fakeDb({receipt:true}).client,TENANT),'done');
 assert.equal(await seedGiftCardProducts(fakeDb({fields:false}).client,TENANT.replace('1111','2222')),'waiting');
 const fresh=fakeDb();
 assert.equal(await seedGiftCardProducts(fresh.client,TENANT),'seeded');
 assert.deepEqual(fresh.inserts,['ProductCategory',...GIFT_CARD_AMOUNTS.map(()=>'Product')]);
 const written=JSON.stringify(fresh.writes.map(w=>w.params));
 for(const amount of GIFT_CARD_AMOUNTS){
  assert.ok(written.includes('Gift card £'+amount),String(amount));
  assert.ok(written.includes('"'+amount+'"'),String(amount));
 }
 assert.ok(written.includes('Gift Cards'));
 assert.equal(giftCardProductsReceipt(TENANT),'gift-card-products-v1:'+TENANT);
});

test('existing category and denomination are kept, not duplicated',async()=>{
 const db=fakeDb({existingCategory:true,existingAmounts:[10,50]});
 assert.equal(await seedGiftCardProducts(db.client,TENANT.replace('1111','3333')),'seeded');
 assert.deepEqual(db.inserts,['Product','Product','Product']);
});
