import test from 'node:test';
import assert from 'node:assert/strict';
import {createLateState} from '../src/core/pages/PageCompiler/lateState';

test('Pay, then Exact: the answer to Pay leaves the cash given alone',()=>{
 const late=createLateState(),load=late.begin(),opened={cash:0,componentValues:{Given:'',Tab:'Cash'}};
 late.shown(load,opened);
 const exact=late.begin();
 late.shown(exact,{cash:1.65,componentValues:{Given:'1.65'}});
 assert.deepEqual(late.answered(load,{cash:0,number:'A1',componentValues:{Given:'',Tab:'Card'}},opened),{number:'A1',componentValues:{Tab:'Card'}});
});
test('not foretold: the answer fills the page, but not what was tapped meanwhile',()=>{
 const late=createLateState(),load=late.begin(),exact=late.begin();
 late.shown(exact,{cash:1.65});
 assert.deepEqual(late.answered(load,{cash:0,due:1.65}),{due:1.65});
});
test('a typed value is not a tap: an answer that says what the tap showed changes nothing',()=>{
 const late=createLateState(),load=late.begin();
 late.shown(load,{cash:0});
 assert.deepEqual(late.answered(load,{cash:0},{cash:0}),{});
});
test('opened again later, the page starts empty as it should; another answer of the server counts',()=>{
 const late=createLateState();
 late.shown(late.begin(),{cash:1.65});
 const again=late.begin();
 assert.deepEqual(late.answered(again,{cash:0}),{cash:0});
 const tap=late.begin();
 late.shown(tap,{total:1});
 assert.deepEqual(late.answered(tap,{total:2},{total:1}),{total:2});
});
test('the looks of a component are kept one by one',()=>{
 const late=createLateState(),a=late.begin(),b=late.begin();
 late.shown(b,{componentProperties:{Pay:{set:{caption:'Done'}}}});
 assert.deepEqual(late.answered(a,{componentProperties:{Pay:{set:{caption:'Pay',disabled:false}}}}),{componentProperties:{Pay:{set:{disabled:false}}}});
});
