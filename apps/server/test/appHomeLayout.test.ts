import test from 'node:test';
import assert from 'node:assert/strict';
import {pickHomeLayout} from '../src/app-runtime/homeLayout.js';

test('start page uses the layout asked for when the page has it',()=>{
  assert.equal(pickHomeLayout(['Desktop','Tablet'],'Desktop','Tablet',['Desktop','Tablet']),'Tablet');
});

test('a Custom-only page opens in Custom, never its empty Desktop layout',()=>{
  // Smart Till login: devices Custom; Desktop layout published but empty.
  assert.equal(pickHomeLayout(['Desktop','Custom'],null,'Desktop',['Custom']),'Custom');
  assert.equal(pickHomeLayout(['Desktop','Custom'],'Custom','Tablet',['Custom']),'Custom');
});

test('no layout for this device: the default layout, else the first one it has',()=>{
  assert.equal(pickHomeLayout(['Tablet','Custom'],'Custom','Desktop',['Tablet','Custom']),'Custom');
  assert.equal(pickHomeLayout(['Tablet'],null,'Desktop',['Tablet']),'Tablet');
  assert.equal(pickHomeLayout(['Mobile'],null,'Desktop',['Phone']),'Mobile');
});

test('older pages without devices or published layouts keep the layout asked for',()=>{
  assert.equal(pickHomeLayout([],null,'Mobile'),'Mobile');
  assert.equal(pickHomeLayout(['Desktop'],null,'Desktop'),'Desktop');
});
