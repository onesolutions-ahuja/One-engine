import test from 'node:test';
import assert from 'node:assert/strict';
import {pickHomeLayout} from '../src/app-runtime/homeLayout.js';

test('start page uses the layout asked for when the page has it', ()=>{
  assert.equal(pickHomeLayout(['Desktop','Tablet'],'Desktop','Tablet'),'Tablet');
});

test('start page with no layout for this device uses its default layout', ()=>{
  assert.equal(pickHomeLayout(['Tablet','Custom'],'Custom','Desktop'),'Custom');
});

test('start page with no default layout uses any layout it has', ()=>{
  assert.equal(pickHomeLayout(['Tablet'],null,'Desktop'),'Tablet');
  assert.equal(pickHomeLayout(['Mobile','Custom'],'Desktop','Tablet'),'Mobile');
});

test('older page with no published layouts keeps the layout asked for', ()=>{
  assert.equal(pickHomeLayout([],null,'Mobile'),'Mobile');
});
