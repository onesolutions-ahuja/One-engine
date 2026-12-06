/** Tables (open, send, merge, move, serve) and the kitchen board on the local database. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addProduct, openCart } from '../src/domain/cart';
import type { TillContext } from '../src/domain/context';
import { board, bump, recallLast, setMade, toggleLine } from '../src/domain/kitchen';
import { ensureTableCart, mergeTables, moveTable, newTakeaway, openTable, sendTableToKitchen, serveAll, unsentLines } from '../src/domain/tables';
import { Session } from '../src/lib/session';
import { MemoryStorage } from '../src/lib/storage';
import { Store } from '../src/lib/store';

async function till(): Promise<TillContext> {
  const storage = new MemoryStorage();
  const store = new Store(storage);
  await store.load([]);
  const session = new Session(storage);
  await session.load();
  session.state = { ...session.state, deviceKey: 'dev1', saleKey: 'sale-1', user: { id: 'u1', name: 'Ann' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  store.replaceFromServer('Product', [{ Id: 'p1', Name: 'Pizza', Price: 10, VATRate: 20, KitchenSection: 'k1' }, { Id: 'p2', Name: 'Cola', Price: 2, VATRate: 20, KitchenSection: 'k2' }]);
  store.replaceFromServer('ServicePoint', [{ Id: 't1', Name: 'T1', Type: 'Table', Seats: 4 }, { Id: 't2', Name: 'T2', Type: 'Table', Seats: 2 }, { Id: 't3', Name: 'T3', Type: 'Table' }]);
  return { store, session };
}

test('open a table, add items on its cart, send to kitchen, bump by section', async () => {
  const ctx = await till();
  await ensureTableCart(ctx, 't1');
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await addProduct(ctx, ctx.store.byId('Product', 'p2')!);
  const cart = openCart(ctx)!;
  assert.equal(cart.ServicePoint, 't1');
  assert.equal(cart.Total, 12);
  assert.equal(ctx.store.byId('ServicePoint', 't1')!.Status, 'Seated');
  const orderId = await sendTableToKitchen(ctx, cart.Id);
  assert.equal(unsentLines(ctx, cart.Id).length, 0);
  await assert.rejects(sendTableToKitchen(ctx, cart.Id), /Nothing new/);
  assert.equal(board(ctx, 'k1').length, 1);
  assert.equal(board(ctx, 'k1')[0].lines.length, 1);

  const pizza = ctx.store.get('OrderLine', { Name: 'Pizza' })!;
  await toggleLine(ctx, pizza.Id);
  assert.equal(ctx.store.byId('Order', orderId)!.KitchenStatus, 'Preparing');
  await bump(ctx, orderId, 'k1');
  assert.equal(ctx.store.byId('Order', orderId)!.KitchenStatus, 'Preparing'); // cola still to do
  assert.equal(board(ctx, 'k1').length, 0);
  await bump(ctx, orderId, 'k2');
  assert.equal(ctx.store.byId('Order', orderId)!.KitchenStatus, 'Ready');
  await recallLast(ctx);
  assert.equal(ctx.store.byId('Order', orderId)!.KitchenStatus, 'Preparing');
  assert.equal(ctx.store.get('OrderLine', { Name: 'Cola' })!.KitchenStatus, 'Done');
});

test('made popup: short and not made', async () => {
  const ctx = await till();
  await ensureTableCart(ctx, 't1');
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await sendTableToKitchen(ctx, openCart(ctx)!.Id);
  const line = ctx.store.get('OrderLine', { Name: 'Pizza' })!;
  await setMade(ctx, line.Id, 1);
  assert.equal(ctx.store.byId('OrderLine', line.Id)!.KitchenStatus, 'Short');
  assert.equal(ctx.store.byId('OrderLine', line.Id)!.MadeQty, 1);
  await setMade(ctx, line.Id, 'none');
  assert.equal(ctx.store.byId('OrderLine', line.Id)!.KitchenStatus, 'Void');
});

test('lock, merge and move tables, takeaway tab', async () => {
  const ctx = await till();
  await ensureTableCart(ctx, 't1');
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await ensureTableCart(ctx, 't2');
  await addProduct(ctx, ctx.store.byId('Product', 'p2')!);
  await mergeTables(ctx, 't1', 't2');
  const into = ctx.store.byId('Cart', ctx.store.byId('ServicePoint', 't2')!.CurrentCart)!;
  assert.equal(into.Total, 12);
  assert.equal(into.MergedTables, 'T1');
  assert.equal(ctx.store.byId('ServicePoint', 't1')!.CurrentCart, null);
  await moveTable(ctx, 't2', 't3');
  assert.equal(ctx.store.byId('ServicePoint', 't3')!.CurrentCart, into.Id);
  await assert.rejects(moveTable(ctx, 't3', 't3'), /free table/);

  // another waiter's lock blocks for 10 minutes
  ctx.store.replaceFromServer('ServicePoint', [{ Id: 't9', Name: 'T9', Type: 'Table', LockedBy: 's2', LockedAt: new Date().toISOString() }]);
  await assert.rejects(openTable(ctx, 't9'), /Another waiter/);
  // reopening a table with an order makes it this till's sale
  assert.equal(await openTable(ctx, 't3'), into.Id);
  assert.equal(openCart(ctx)!.Id, into.Id);

  const tab = await newTakeaway(ctx, 'Sam');
  assert.equal(ctx.store.byId('ServicePoint', tab)!.Name, 'T1 Sam');
  assert.equal(openCart(ctx)!.OrderType, 'Take away');
});

test('serving everything on a paid order frees the table', async () => {
  const ctx = await till();
  await ensureTableCart(ctx, 't1');
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  const cart = openCart(ctx)!;
  await sendTableToKitchen(ctx, cart.Id);
  await ctx.store.transaction('paid', tx => { tx.update('Cart', cart.Id, { Status: 'Paid' }); });
  assert.equal(await serveAll(ctx, cart.Id), true);
  const point = ctx.store.byId('ServicePoint', 't1')!;
  assert.equal(point.CurrentCart, null);
  assert.equal(point.Status, 'Cleaning');
});
