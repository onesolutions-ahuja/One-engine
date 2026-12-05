/**
 * /api/records-transaction: a write names the Id an earlier write of the same action creates
 * ({"$ref": 0}), so a header and its lines are saved in ONE transaction.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {saveRecordWrites, type RecordWrite} from '../src/system-support/recordTransactionRefs.js';

test('a line names the Id its header creates, in one transaction', async () => {
  const writes: RecordWrite[] = [
    {op: 'create', object: 'Invoice', values: {Status: 'Paid'}},
    {op: 'create', object: 'InvoiceLine', values: {Invoice: {$ref: 0}, Quantity: 1}},
    {op: 'create', object: 'InvoiceLine', values: {Invoice: {$ref: 0}, Quantity: 2}},
  ];
  const seen: RecordWrite[] = [];
  const saved = await saveRecordWrites(writes, async write => {
    seen.push(write);
    return write.op === 'create' ? 'id-' + seen.length : null;
  });
  assert.deepEqual(saved, ['id-1', 'id-2', 'id-3']);
  assert.deepEqual(seen[1]!.values, {Invoice: 'id-1', Quantity: 1});
  assert.deepEqual(seen[2]!.values, {Invoice: 'id-1', Quantity: 2});
  assert.deepEqual(seen[0]!.values, {Status: 'Paid'}, 'a write with no marker is unchanged');
});

test('an update and a delete can name a created Id too', async () => {
  const writes: RecordWrite[] = [
    {op: 'create', object: 'Invoice', values: {Status: 'Open'}},
    {op: 'update', object: 'Invoice', id: {$ref: 0}, values: {Status: 'Paid'}},
    {op: 'remove', object: 'InvoiceLine', id: {$ref: 0}},
  ];
  const seen: RecordWrite[] = [];
  await saveRecordWrites(writes, async write => {
    seen.push(write);
    return 'id-' + seen.length;
  });
  assert.equal(seen[1]!.id, 'id-1');
  assert.equal(seen[2]!.id, 'id-1');
});

test('a reference nested in a list or an object is replaced too', async () => {
  const writes: RecordWrite[] = [
    {op: 'create', object: 'Cart', values: {}},
    {op: 'create', object: 'Invoice', values: {Lines: [{$ref: 0}, {Cart: {$ref: 0}}], Meta: {Of: {$ref: 0}}}},
  ];
  let values: Record<string, unknown> | undefined;
  await saveRecordWrites(writes, async write => {
    if (write.op === 'create' && write.object === 'Invoice') values = write.values;
    return 'cart-id';
  });
  assert.deepEqual(values, {Lines: ['cart-id', {Cart: 'cart-id'}], Meta: {Of: 'cart-id'}});
});

test('a forward, missing or self reference is refused', async () => {
  const save = async () => 'made';
  await assert.rejects(
    saveRecordWrites([{op: 'create', object: 'A', values: {B: {$ref: 1}}}], save),
    /earlier create/);
  await assert.rejects(
    saveRecordWrites([{op: 'create', object: 'A', values: {B: {$ref: 0}}}], save),
    /earlier create/);
  await assert.rejects(
    saveRecordWrites([{op: 'update', object: 'A', id: {$ref: 3}, values: {}}], save),
    /earlier create/);
});

test('a reference to a write that made no Id is refused', async () => {
  // Write 0 is a delete: it answers no Id, so write 1 cannot name it.
  await assert.rejects(saveRecordWrites([
    {op: 'remove', object: 'A', id: 'gone'},
    {op: 'create', object: 'B', values: {A: {$ref: 0}}},
  ], async () => null), /earlier create/);
});
