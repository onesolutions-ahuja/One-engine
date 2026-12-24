import test from 'node:test';
import assert from 'node:assert/strict';
import { convertApp } from '../src/go-converter/index.mjs';

const schema = { objects: { Visit: { apiName: 'Visit', fields: [
  { apiName: 'Id', label: 'Id', dataType: 'id' },
  { apiName: 'Name', label: 'Visit name', dataType: 'text' },
  { apiName: 'Room', label: 'Room (blank = any)', dataType: 'reference', relatedObject: 'Room' },
  { apiName: 'Price', label: 'Price', dataType: 'number' },
] }, Room: { apiName: 'Room', fields: [{ apiName: 'Name', label: 'Name', dataType: 'text' }] } } };

test('a table column with nothing typed shows the field label and the linked name', () => {
  const result = convertApp({
    tenant: { id: 't1' }, app: { id: 'a1', apiName: 'x', homePages: { desktop: 'home' } },
    pages: [{ apiName: 'home', pageType: 'App Page', layoutMode: 'free-canvas', components: [
      { id: 'list', type: 'Custom:smart_table', properties: { objectApiName: 'Visit',
        tableColumns: 'Name, Room, Gone, Price, Total', column4Header: 'Cost', column5Source: '=1 + 1' } },
    ] }],
  }, { memory: true, version: 1, schema });
  const { properties } = result.packages.ui.pages[0].components[0];
  assert.equal(properties.tableColumns, 'Name, Room, Price, Total');
  assert.equal(properties.column1Header, 'Visit name');
  assert.equal(properties.column2Header, 'Room (blank = any)');
  assert.match(JSON.stringify(properties.column2Source), /@Visit\.Room\.Name/);
  assert.equal(properties.column1Source, undefined);
});

test('a table with no chosen columns shows every field by its label', () => {
  const result = convertApp({
    tenant: { id: 't1' }, app: { id: 'a1', apiName: 'x', homePages: { desktop: 'home' } },
    pages: [{ apiName: 'home', pageType: 'App Page', layoutMode: 'free-canvas', components: [
      { id: 'list', type: 'Custom:smart_table', properties: { objectApiName: 'Visit', column1Header: 'Not used' } },
    ] }],
  }, { memory: true, version: 1, schema });
  const { properties } = result.packages.ui.pages[0].components[0];
  assert.equal(properties.tableColumns, 'Name, Room, Price');
  assert.equal(properties.column1Header, 'Visit name');
  assert.match(JSON.stringify(properties.column2Source), /@Visit\.Room\.Name/);
});
