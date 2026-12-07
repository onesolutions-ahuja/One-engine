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

test('Smart Scanner: the bundled reader decodes a QR (iPhone path), e.g. a rack sticker', async () => {
 const {encodeQr} = await import('../src/component-libraries/smart_qr/qrEncode.mjs');
 const {default: jsQR} = await import('../src/component-libraries/smart_scanner/jsqr.vendor.js');
 const matrix = encodeQr('S1-A'), cell = 8, quiet = 4, size = (matrix.length + quiet * 2) * cell;
 const data = new Uint8ClampedArray(size * size * 4).fill(255);
 matrix.forEach((row, y) => row.forEach((on, x) => {
  if (!on) return;
  for (let dy = 0; dy < cell; dy++) for (let dx = 0; dx < cell; dx++) {
   const at = (((y + quiet) * cell + dy) * size + (x + quiet) * cell + dx) * 4;
   data[at] = data[at + 1] = data[at + 2] = 0;
  }
 }));
 assert.equal(jsQR(data, size, size, {inversionAttempts: 'dontInvert'})?.data, 'S1-A');
});
