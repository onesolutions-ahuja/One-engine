/**
 * models.ts: an interface per Object of the app, typed from its fields, so a page reads a
 * typed row instead of `Record<string, unknown>`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {fieldTypeOf,modelTypes,typeNameOf} from '../src/page-compiler/standalone/models.js';

const objects=[
 {apiName:'Cart',fields:[
  {apiName:'Id',dataType:'text'},
  {apiName:'Status',dataType:'picklist',label:'Order status'},
  {apiName:'Total',dataType:'currency'},
  {apiName:'Paid',dataType:'boolean'},
  {apiName:'Customer',dataType:'reference'},
  {apiName:'CreatedAt',dataType:'datetime'}]},
 {apiName:'CartLine',fields:[{apiName:'Cart',dataType:'reference'},{apiName:'Quantity',dataType:'number'}]},
];

test('an interface per Object, with the Id the page keys its rows by', () => {
 const {source}=modelTypes(objects);
 assert.match(source,/export interface Cart \{/);
 assert.match(source,/export interface CartLine \{/);
 assert.match(source,/^\s*Id: string;$/m);
 // A field keeps the type it declares, and appears once.
 assert.match(source,/Total\?: number;/);
 assert.match(source,/Status\?: string;/);
 assert.match(source,/Paid\?: boolean;/);
 assert.match(source,/Quantity\?: number;/);
 assert.equal((source.match(/Id: string;/g)??[]).length,2,'one Id per interface');
});

test('the app has one Models map and one row type, not a bag of unknown fields', () => {
 const {source}=modelTypes(objects);
 assert.match(source,/export type Models = \{/);
 assert.match(source,/"Cart": Cart;/);
 assert.match(source,/"CartLine": CartLine;/);
 assert.match(source,/export type ModelRows = \{ \[K in ModelName\]\?: Models\[K\]\[\] \};/);
 assert.match(source,/export function rowsOf<K extends ModelName>/);
 assert.doesNotMatch(source,/Record<string, unknown>/);
});

test('the index tells the page logic the TypeScript name and the type of every field', () => {
 const {index}=modelTypes(objects);
 assert.deepEqual(index.get('Cart'),{typeName:'Cart',
  fields:{Id:'string',Status:'string',Total:'number',Paid:'boolean',Customer:'string',CreatedAt:'string'}});
 assert.deepEqual(index.get('CartLine'),{typeName:'CartLine',
  fields:{Id:'string',Cart:'string',Quantity:'number'}});
});

test('a data type maps to the type a page can add up or compare', () => {
 assert.equal(fieldTypeOf('currency'),'number');
 assert.equal(fieldTypeOf('Number'),'number');
 assert.equal(fieldTypeOf('rollup-summary'),'number');
 assert.equal(fieldTypeOf('boolean'),'boolean');
 assert.equal(fieldTypeOf('date'),'string');
 assert.equal(fieldTypeOf('Date/Time'),'string');
 assert.equal(fieldTypeOf('reference'),'string');
 assert.equal(fieldTypeOf('picklist'),'string');
 assert.equal(fieldTypeOf('something-new'),'unknown');
});

test('an Object name and a field name become TypeScript that compiles', () => {
 assert.equal(typeNameOf('Cart Line'),'CartLine');
 assert.equal(typeNameOf('cart_line'),'CartLine');
 assert.equal(typeNameOf('cartLine'),'CartLine');
 assert.equal(typeNameOf('2 Cart'),'Row2Cart');
 const {source}=modelTypes([{apiName:'Cart',fields:[{apiName:'odd-field',dataType:'text'}]}]);
 assert.match(source,/"odd-field"\?: string;/);
});

test('two Objects that spell the same name keep two interfaces', () => {
 const {source,index}=modelTypes([{apiName:'cart_line'},{apiName:'cartLine'}]);
 const names=[index.get('cart_line')!.typeName,index.get('cartLine')!.typeName];
 assert.notEqual(names[0],names[1]);
 assert.match(source,new RegExp('export interface '+names[0]+' \\{'));
 assert.match(source,new RegExp('export interface '+names[1]+' \\{'));
});

test('an app with no Object still writes a models file a page can import', () => {
 const {source,index}=modelTypes([]);
 assert.equal(index.size,0);
 assert.match(source,/export type Models = Record<never, never>;/);
 assert.match(source,/export type ModelRows/);
 assert.match(source,/export function rowsOf/);
 assert.doesNotMatch(source,/GENERATED|\bUne\b/);
});
