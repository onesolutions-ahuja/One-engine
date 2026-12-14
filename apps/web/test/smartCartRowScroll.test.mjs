import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cartRowScrollTarget} from '../src/component-libraries/smart_cart/cartRowScroll.js';

// Rows of mixed height: 57px normal, 90px for a row with a note, 105px selected.
const layout=heights=>{let top=0;return heights.map(height=>{const row={top,height};top+=height+6;return row;});};

test('adding a row scrolls a whole row, so the top row is never cut',()=>{
 const rows=layout([57,57,90,57,57,105]);
 const target=cartRowScrollTarget({rows,selected:5,scrollTop:0,viewHeight:300});
 assert.ok(rows.some(r=>r.top===target),'scroll stops on a row start');
 const sel=rows[5];
 assert.ok(sel.top>=target,'selected row top is inside the box');
 assert.ok(sel.top+sel.height<=target+300,'selected row bottom is inside the box');
});

test('a selected row already in view does not scroll',()=>{
 const rows=layout([57,57,105]);
 assert.equal(cartRowScrollTarget({rows,selected:1,scrollTop:0,viewHeight:400}),null);
});

test('a selected row above the view scrolls to its top',()=>{
 const rows=layout([57,57,57,57,57]);
 assert.equal(cartRowScrollTarget({rows,selected:1,scrollTop:150,viewHeight:120}),rows[1].top);
});

test('a selected row taller than the box shows from its own top',()=>{
 const rows=layout([57,400]);
 assert.equal(cartRowScrollTarget({rows,selected:1,scrollTop:0,viewHeight:200}),rows[1].top);
});

test('cart uses the whole-row scroll and finger scrolling snaps to rows',()=>{
 const jsx=readFileSync(new URL('../src/component-libraries/smart_cart/SmartCart.jsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/component-libraries/smart_cart/SmartComponent.css',import.meta.url),'utf8');
 assert.match(jsx,/cartRowScrollTarget\(/);
 assert.doesNotMatch(jsx,/scrollTop=rowBottom-container\.clientHeight/);
 assert.match(css,/\.smart-cart-rows\{scroll-snap-type:y proximity\}/);
 assert.match(css,/\.smart-cart-row-wrap\{[^}]*scroll-snap-align:start/);
});
