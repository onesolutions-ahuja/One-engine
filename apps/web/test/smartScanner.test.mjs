import test from 'node:test';
import assert from 'node:assert/strict';
import {keyWedge,repeatGuard} from '../src/component-libraries/smart_scanner/scannerCore.mjs';

test('Smart Scanner: the same code is sent once per 1.5 s; a new code at once', () => {
 const fresh = repeatGuard(1500);
 assert.equal(fresh('5012345678900', 0), true);
 assert.equal(fresh('5012345678900', 500), false);
 assert.equal(fresh('S1-A', 600), true);
 assert.equal(fresh('5012345678900', 700), true);
 assert.equal(fresh('5012345678900', 2300), true);
});

test('Smart Scanner: fast keys ending in Enter are a scan; slow typing is not', () => {
 const codes = [];
 const feed = keyWedge(code => codes.push(code));
 let t = 0;
 for (const key of '501234') feed(key, t += 10);
 assert.equal(feed('Enter', t += 10), true);
 for (const key of 'abc') feed(key, t += 400);
 assert.equal(feed('Enter', t += 400), false);
 assert.deepEqual(codes, ['501234']);
});
