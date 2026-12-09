import test from 'node:test';
import assert from 'node:assert/strict';
import {fillComponentDefaults,fillPageComponentDefaults} from '../src/core/builders/PageBuilder/editor/fillComponentDefaults';

const library=[{apiName:'smart_x',surfaces:['page'],propertyDefinitions:[
  {propertyKey:'radius',kind:'NUMBER',defaultValue:8},
  {propertyKey:'caption',kind:'TEXT',defaultValue:''},
  {propertyKey:'items',kind:'COLLECTION',defaultValue:['a']},
  {propertyKey:'nothing',kind:'TEXT'}]}] as never;
const catalog={components:['smart_x'],properties:[{id:'padding',components:['smart_x'],default:12}]} as never;

test('add: scalar, array, common and builder defaults are filled; empty string kept; undefined skipped',()=>{
  const p=fillComponentDefaults('Custom:smart_x',{},library,catalog);
  assert.equal(p.radius,8);assert.equal(p.caption,'');assert.deepEqual(p.items,['a']);
  assert.equal(p.padding,12);assert.equal(p.size,'medium');
  assert.ok(!('nothing' in p));
});
test('never overwrites a value already set',()=>{
  const p=fillComponentDefaults('Custom:smart_x',{radius:0,size:'large',padding:''},library,catalog);
  assert.equal(p.radius,0);assert.equal(p.size,'large');assert.equal(p.padding,'');
});
test('save: old pages are completed; other types untouched',()=>{
  const old=[{id:'1',type:'Custom:smart_x',label:'A',properties:{radius:3}},{id:'2',type:'Rich Text',label:'B',properties:{content:''}}] as never;
  const out=fillPageComponentDefaults(old,library,catalog) as any[];
  assert.equal(out[0].properties.radius,3);assert.equal(out[0].properties.caption,'');
  assert.equal(out[1],(old as any[])[1]);
});
