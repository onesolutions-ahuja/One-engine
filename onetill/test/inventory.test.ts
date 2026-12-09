/** Shelf-wise inventory, taking over a drawer, moving a till. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TillContext } from '../src/domain/context';
import { openDrawer } from '../src/domain/drawer';
import { comesFromMain, mainStock, moveStock, rackByCode, saveShelf, setShelfInventory, stockView, takeFromShelves } from '../src/domain/inventory';
import { forcedOutToday, moveCountsTo } from '../src/domain/settings';
import { saveCount, takeOverDrawer } from '../src/domain/shift';
import { now } from '../src/lib/money';
import { Session } from '../src/lib/session';
import { MemoryStorage } from '../src/lib/storage';
import { Store, type Row } from '../src/lib/store';

async function till(): Promise<TillContext> {
  const storage = new MemoryStorage();
  const store = new Store(storage);
  await store.load([]);
  const session = new Session(storage);
  await session.load();
  session.state = { ...session.state, deviceKey: 'dev1', user: { id: 'u1', name: 'Ann' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  store.replaceFromServer('Location', [{ Id: 'l1', Name: 'Shop', Active: true }]);
  store.replaceFromServer('NamedDevice', [{ Id: 't1', Name: 'Till 1', DeviceId: 'dev1', DeviceType: 'POS Terminal', Location: 'l1' }]);
  store.replaceFromServer('StaffMember', [{ Id: 's1', Name: 'Ann', User: 'u1', Role: 'Cashier', Active: true }, { Id: 's2', Name: 'Bob', User: 'u2', Role: 'Cashier', Active: true }]);
  store.replaceFromServer('Product', [{ Id: 'p1', Name: 'Coke', TrackStock: true, StockLevel: 12, Active: true }]);
  return { store, session };
}

test('shelves: put away from Main, sale takes from the fullest rack, then from Main', async () => {
  const ctx = await till();
  await setShelfInventory(ctx, 'l1', true);
  await saveShelf(ctx, 'l1', null, { name: 's1', racks: 3, x: 0, y: 0, width: 180, height: 70 });
  const a = rackByCode(ctx, 'l1', 'S1-A')!, b = rackByCode(ctx, 'l1', 's1-b')!;
  assert.ok(a && b && rackByCode(ctx, 'l1', 'S1-C'));
  await moveStock(ctx, 'l1', 'put', [{ product: 'p1', name: 'Coke', qty: 5, rack: a.Id }, { product: 'p1', name: 'Coke', qty: 2, rack: b.Id }]);
  assert.equal(mainStock(ctx, 'l1', 'p1'), 5);
  await assert.rejects(moveStock(ctx, 'l1', 'put', [{ product: 'p1', name: 'Coke', qty: 6, rack: a.Id }]), /only 5/);
  let view = stockView(ctx, 'l1', 'p1');
  assert.deepEqual(view.racks.map(row => [row.rack.Code, row.qty]), [['S1-A', 5], ['S1-B', 2]]);
  assert.equal(comesFromMain(ctx, 'p1', 7), false);
  assert.equal(comesFromMain(ctx, 'p1', 8), true);
  let fromMain = 0;
  await ctx.store.transaction('sale', tx => { fromMain = takeFromShelves(tx, ctx, 'p1', 6); });
  assert.equal(fromMain, 0);
  view = stockView(ctx, 'l1', 'p1');
  assert.deepEqual(view.racks.map(row => [row.rack.Code, row.qty]), [['S1-B', 1]]);
  await moveStock(ctx, 'l1', 'back', [{ product: 'p1', name: 'Coke', qty: 1, rack: b.Id }]);
  assert.equal(stockView(ctx, 'l1', 'p1').racks.length, 0);
  // Moves add up to zero: the product's total is untouched by them.
  assert.equal(ctx.store.sum('StockAdjustment', 'Quantity', { Product: 'p1' }), 0);
  await assert.rejects(saveShelf(ctx, 'l1', null, { name: 'S1', racks: 2, x: 0, y: 0, width: 100, height: 50 }), /already exists/);
});

test('take over: the count closes the other cashier\'s drawer (difference on them) and opens mine', async () => {
  const ctx = await till();
  ctx.session.state = { ...ctx.session.state, user: { id: 'u2' }, staff: { id: 's2', name: 'Bob', userId: 'u2', role: 'Cashier', discountLimit: null } };
  await saveCount(ctx, { '£20': 5 });
  ctx.session.state = { ...ctx.session.state, user: { id: 'u1' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  const ask = await takeOverDrawer(ctx, { '£20': 4 });
  assert.ok('ask' in ask && ask.ask.includes('Goes on Bob'));
  await takeOverDrawer(ctx, { '£20': 4 }, { confirmed: true });
  const open = openDrawer(ctx)!;
  assert.equal(open.cashier__c, 'u1');
  assert.equal(open.counted_amount__c, 80);
  const bobClose = ctx.store.get('cash_count__c', { count_type__c: 'Closing', cashier__c: 'u2' })!;
  assert.equal(bobClose.difference__c, -20);
});

test('a renamed till takes its cash counts with it', async () => {
  const ctx = await till();
  // c1 is already on the device, c2 comes from the server read with the rename.
  ctx.store.replaceFromServer('cash_count__c', [{ Id: 'c1', till__c: 'Till 1', counted_amount__c: 10 }]);
  const rows: Row[] = [
    { Id: 'c1', till__c: 'Till 1', counted_amount__c: 10 },
    { Id: 'c2', till__c: 'Till 1', counted_amount__c: 20 },
  ];
  await moveCountsTo(ctx, rows, 'Bar');
  assert.deepEqual(ctx.store.list('cash_count__c').map(row => [row.Id, row.till__c]), [['c1', 'Bar'], ['c2', 'Bar']]);
  const batch = ctx.store.pending().slice(-1)[0];
  assert.equal(batch.label, 'Till renamed');
  assert.deepEqual(batch.writes.map(write => [write.op, write.id, write.values?.till__c]), [['update', 'c1', 'Bar'], ['update', 'c2', 'Bar']]);
});

test('a forced logout today blocks moving that till', () => {
  assert.equal(forcedOutToday([{ Id: 'c', close_notes__c: 'Forced logout, not counted', counted_at__c: now() }]), true);
  assert.equal(forcedOutToday([{ Id: 'c', close_notes__c: 'End shift', counted_at__c: now() }]), false);
});
