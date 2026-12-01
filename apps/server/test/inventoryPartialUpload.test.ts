import assert from 'node:assert/strict';
import test from 'node:test';
import {inventoryCsvPageGroups,withoutInventoryRows,originalInventoryIssue} from '../src/system-support/page-inventory-csv.js';

test('partial upload drops only the rows with errors and keeps the original row numbers',()=>{
 const csv='pageapi,component_type,component_name,propertyid,value\r\n'
  +'till,smart_button,Pay,label,Pay\r\n'
  +'till,smart_button,Bad,nothing,x\r\n'
  +'till,smart_button,Print,label,Print\r\n';
 const {groups}=inventoryCsvPageGroups(csv);
 assert.equal(groups.length,1);
 const rest=withoutInventoryRows(groups[0],[{row:3,component_name:'Bad',component_property:'nothing',remark:'x'}])!;
 assert.ok(rest);
 assert.ok(!rest.csv.includes('Bad')&&rest.csv.includes('Pay')&&rest.csv.includes('Print'));
 assert.equal(originalInventoryIssue(rest,{row:3,component_name:'Print',component_property:'label',remark:'y'}).row,4);
 assert.equal(withoutInventoryRows(rest,[{row:2,component_name:'',component_property:'',remark:''},
  {row:3,component_name:'',component_property:'',remark:''}]),null);
});

test('rows without a Layout cell go to the page default layout',()=>{
 const csv='pageapi,component_type,component_name,propertyid,value\r\n'
  +'till,smart_button,Pay,label,Pay\r\n'
  +'other,smart_button,Pay,label,Pay\r\n';
 const {groups}=inventoryCsvPageGroups(csv,page=>page==='till'?'Custom':'Desktop');
 assert.deepEqual(groups.map(g=>g.pageapi+':'+g.variant).sort(),['other:Desktop','till:Custom']);
});
