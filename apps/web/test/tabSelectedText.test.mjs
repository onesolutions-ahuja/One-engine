import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedTabText as fn} from '../src/component-libraries/smart/shared/SmartResolvedProperties.mjs';

test('a selected tab on iOS blue uses white text; light fills keep dark text; explicit colour wins',()=>{
 assert.equal(fn('#007AFF'),'#fff');
 assert.equal(fn('#2453D6'),'#fff');
 assert.equal(fn('#EAF0FD'),'#1d1d1f');
 assert.equal(fn('#007AFF','#000000'),'#000000');
});
