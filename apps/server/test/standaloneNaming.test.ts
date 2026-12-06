/**
 * A component of an exported page is named after what it shows, never after the builder's id:
 *
 *  - the label, the text or the Object it works on, plus its role (`PayButton`, `CartList`);
 *  - a name the developer gave is kept exactly (`payButton`);
 *  - two components with the same words still get two names (`PayButton`, `PayButton2`);
 *  - a `smartbutton59` is never a name, and every name is a CSS class and an identifier.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {classNames,componentId} from '../src/page-compiler/source/generatePageCss.js';
import type {PageComponentLike} from '../src/page-compiler/source/generatePageSource.js';
import {componentNameOf,componentNames,namedComponents}
 from '../src/page-compiler/standalone/naming.js';

const component=(id:string,type:string,properties:Record<string,unknown>={}):PageComponentLike=>
 ({id,type,properties,position:{x:10,y:10,width:100,height:40}});

test('a name comes from the label and the role: Pay + button -> PayButton', () => {
 assert.equal(componentNameOf(component('x','smart_button',{label:'Pay'})),'PayButton');
 assert.equal(componentNameOf(component('x','smart_button',{caption:'Add to cart'})),'AddToCartButton');
 assert.equal(componentNameOf(component('x','smart_text',{label:'Basket total'})),'BasketTotalText');
 assert.equal(componentNameOf(component('x','smart_textbox',{label:'Quantity'})),'QuantityInput');
 assert.equal(componentNameOf(component('x','smart_toggle',{label:'Loyalty'})),'LoyaltyToggle');
 assert.equal(componentNameOf(component('x','smart_image',{label:'Logo'})),'LogoImage');
});

test('a table or a cart is named after its Object: Cart -> CartList', () => {
 assert.equal(componentNameOf(component('x','smart_table',{objectApiName:'Cart'})),'CartList');
 assert.equal(componentNameOf(component('x','smart_table',{label:'Cart'})),'CartList');
 assert.equal(componentNameOf(component('x','smart_card_grid',{objectApiName:'Product'})),'ProductCards');
 assert.equal(componentNameOf(component('x','smart_cart',{objectApiName:'Order'})),'OrderCart');
 // The role is never said twice.
 assert.equal(componentNameOf(component('x','smart_table',{label:'Product list'})),'ProductList');
});

test('a name the developer gave is kept, exactly as they wrote it', () => {
 assert.equal(componentNameOf(component('x','smart_button',{navigatorName:'payButton',label:'Pay'})),
  'payButton');
 assert.equal(componentNameOf(component('x','smart_table',{navigatorName:'Cart_List'})),'Cart_List');
});

test('a builder id is never a name', () => {
 for(const id of ['smartbutton59','button12','text7','smarttable3','component14']){
  const name=componentNameOf(component(id,'smart_button',{navigatorName:id,label:'Pay'}));
  assert.equal(name,'PayButton','the builder id '+id+' became '+name);
  assert.doesNotMatch(name,/\d$/,id+' kept the builder number');
 }
 // With no label and no Object, the role is the name: still not the builder's id.
 assert.equal(componentNameOf(component('smartbutton59','smart_button')),'Button');
 assert.equal(componentNameOf(component('smartimage4','smart_image')),'Image');
});

test('two components with the same words get two names, in page order', () => {
 const names=componentNames([component('a','smart_button',{label:'Pay'}),
  component('b','smart_button',{label:'Pay'}),component('c','smart_button',{label:'Pay'})]);
 assert.deepEqual([...names.values()],['PayButton','PayButton2','PayButton3']);
});

test('every name is unique, a CSS class and an identifier', () => {
 const list=[component('a','smart_button',{label:'2 for 1'}),component('b','smart_button',{label:'£5'}),
  component('c','smart_text',{label:'Total (£)'}),component('d','smart_button')];
 const names=componentNames(list);
 const values=[...names.values()];
 assert.equal(new Set(values).size,values.length,'the names repeat: '+values.join(', '));
 for(const value of values){
  assert.match(value,/^[A-Za-z][A-Za-z0-9]*$/,value+' is not a name a class can use');
  assert.ok(value.length<=40,value+' is too long');
 }
});

test('the CSS generator writes the same name: the class and the component cannot drift', () => {
 const list=[component('a','smart_button',{label:'Pay'}),component('b','smart_button',{label:'Pay'}),
  component('c','smart_table',{objectApiName:'Cart'})];
 const named=namedComponents(list);
 const classes=classNames(named);
 assert.deepEqual(named.map(c=>classes.get(c)),['PayButton','PayButton2','CartList']);
 // The caller's components are not changed: the page gets its own copies.
 assert.equal(list[0]!.properties?.navigatorName,undefined);
 for(const item of named)assert.ok(componentId(item));
});

test('a component with no id is not named: the page cannot refer to it', () => {
 const names=componentNames([{type:'smart_button',properties:{label:'Pay'}}]);
 assert.equal(names.size,0);
});
