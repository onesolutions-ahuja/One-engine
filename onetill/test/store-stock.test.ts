/** Stock per store on the till: the server's store figures kept on the device, and the store on invoices. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addProduct, openCart } from '../src/domain/cart';
import type { TillContext } from '../src/domain/context';
import { openShift } from '../src/domain/drawer';
import { currentStore, mainStock, moveStock, rackByCode, saveShelf, setShelfInventory, stockView } from '../src/domain/inventory';
import { completeSale } from '../src/domain/payment';
import { addReturnedProduct, applyReasonToAll, completeRefund, refundCart, startRefund } from '../src/domain/refund';
import { rememberStoreStock } from '../src/lib/app';
import { Session } from '../src/lib/session';
import { MemoryStorage } from '../src/lib/storage';
import { Store } from '../src/lib/store';

async function till(): Promise<TillContext> {
  const storage = new MemoryStorage();
  const store = new Store(storage);
  await store.load([]);
  const session = new Session(storage);
  await session.load();
  session.state = { ...session.state, deviceKey: 'dev1', saleKey: 'sale1', permissions: ['Till.Refund'], user: { id: 'u1', name: 'Ann' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  store.replaceFromServer('Location', [{ Id: 'l1', Name: 'Shop', Active: true }, { Id: 'l2', Name: 'Bar', Active: true }]);
  store.replaceFromServer('NamedDevice', [{ Id: 't1', Name: 'Till 1', DeviceId: 'dev1', DeviceType: 'POS Terminal', Location: 'l1' }]);
  store.replaceFromServer('Product', [{ Id: 'p1', Name: 'Coffee', Price: 3, VATRate: 20, TrackStock: true, StockLevel: 12 }]);
  return { store, session };
}

test('the store stock kept on the device is what the till shows, StockLevel until it is fetched', async () => {
  const ctx = await till();
  assert.equal(currentStore(ctx)!.Id, 'l1');
  // No answer for a store yet: the product's own StockLevel is shown.
  assert.equal(mainStock(ctx, 'l1', 'p1'), 12);
  await rememberStoreStock('l1', { p1: 4 });
  assert.equal(mainStock(ctx, 'l1', 'p1'), 4);
  assert.equal(stockView(ctx, 'l1', 'p1').total, 4);
  // Another store has no figure of its own yet: it falls back on StockLevel.
  assert.equal(stockView(ctx, 'l2', 'p1').total, 12);
  // On a shelf: the rack holds part of the store's stock, so Main is the rest.
  await setShelfInventory(ctx, 'l1', true);
  await saveShelf(ctx, 'l1', null, { name: 's1', racks: 1, x: 0, y: 0, width: 180, height: 70 });
  await moveStock(ctx, 'l1', 'put', [{ product: 'p1', name: 'Coffee', qty: 1, rack: rackByCode(ctx, 'l1', 'S1-A')!.Id }]);
  assert.equal(stockView(ctx, 'l1', 'p1').total, 4);
  assert.equal(mainStock(ctx, 'l1', 'p1'), 3);
});

test('a sale records the till store on its invoice', async () => {
  const ctx = await till();
  await openShift(ctx, { '£10': 1 });
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  const invoiceId = await completeSale(ctx, openCart(ctx)!, [{ method: 'Cash', amount: 3 }], 5);
  assert.equal(ctx.store.byId('Invoice', invoiceId)!.Location, 'l1');
});

test('a refund records the till store too', async () => {
  const ctx = await till();
  await addReturnedProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await applyReasonToAll(ctx, 'Faulty');
  const cart = refundCart(ctx)!;
  await startRefund(ctx, 'Gift card');
  const done = await completeRefund(ctx, cart.Id);
  assert.equal(ctx.store.byId('Invoice', done.invoiceId)!.Location, 'l1');
});
