import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolveComponentProperties,resolvePageComponentProperties}
  from '../src/core/builders/PageBuilder/editor/resolveSavedProperties';

// Save, Publish and edits store only what was typed, so the page looks the same after Save as in Preview.
const library=[] as never;
const catalog={components:['smart_container','smart_dock'],properties:[{id:'shadow',components:['smart_container'],default:'medium'}]} as never;
const position={x:0,y:0,width:400,height:300};

test('save adds nothing to a component: no shadow, no colours, no sizes',()=>{
  assert.deepEqual(resolveComponentProperties('Custom:smart_container',{},position,'Desktop',library,catalog),{});
  assert.deepEqual(resolveComponentProperties('Custom:smart_dock',{},position,'Custom',library,catalog),{});
});

test('typed values and formulas stay exactly as they are',()=>{
  const typed={shadow:'none',backgroundColor:'#ff0000',label:'=Total'};
  assert.equal(resolveComponentProperties('Custom:smart_container',typed,position,'Desktop',library,catalog),typed);
});

test('a page is saved with the same components',()=>{
  const components=[{id:'1',type:'Custom:smart_dock',label:'Dock',properties:{},visible:true}] as never;
  assert.equal(resolvePageComponentProperties(components,'Desktop',library,catalog),components);
});

test('a new component is added with no defaults filled in',()=>{
  const source=fs.readFileSync(new URL('../src/core/builders/PageBuilder/editor/usePageComponentActions.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/fillComponentDefaults/);
});
