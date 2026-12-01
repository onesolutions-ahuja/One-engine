import assert from 'node:assert/strict';
import test from 'node:test';
import {permissionCheck} from '../src/system-files/rbac-engine.js';

test('@ThisTenant.Permission: Object rights and custom permissions',()=>{
 assert.deepEqual(permissionCheck('Product.Create'),{resource:'Product',action:'create'});
 assert.deepEqual(permissionCheck('Customer.edit'),{resource:'Customer',action:'edit'});
 assert.deepEqual(permissionCheck('Till.Refund'),{resource:'CustomPermission:Till.Refund',action:'read'});
 assert.deepEqual(permissionCheck('Manager'),{resource:'CustomPermission:Manager',action:'read'});
});
