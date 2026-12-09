/** The sale flow on the local database: add, change, discount, pay, and the batches sync sends. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addProduct, applyDiscount, changeQuantity, holdSale, openCart, resumeSale, heldSales } from '../src/domain/cart';
import type { TillContext } from '../src/domain/context';
import { openShift } from '../src/domain/drawer';
import { completeSale } from '../src/domain/payment';
import { Session } from '../src/lib/session';
import { MemoryStorage } from '../src/lib/storage';
import { Store } from '../src/lib/store';
import { toServerWrites } from '../src/lib/sync';

async function till(): Promise<TillContext> {
  const storage = new MemoryStorage();
  const store = new Store(storage);
  await store.load([]);
  const session = new Session(storage);
  await session.load();
  session.state = { ...session.state, deviceKey: 'dev1', user: { id: 'u1', name: 'Ann' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  store.replaceFromServer('NamedDevice', [{ Id: 't1', Name: 'Till 1', DeviceId: 'dev1', DeviceType: 'POS Terminal' }]);
  store.replaceFromServer('Product', [
    { Id: 'p1', Name: 'Coffee', Price: 3, VATRate: 20 },
    { Id: 'p2', Name: 'Bread', Price: 2.1, VATRate: 0, DepositAmount: 0 },
    { Id: 'p3', Name: 'Water', Price: 1, VATRate: 20, DepositAmount: 0.1 },
  ]);
  return { store, session };
}

test('adding products, quantities and totals with VAT inside the price', async () => {
  const ctx = await till();
  const coffee = ctx.store.byId('Product', 'p1')!, bread = ctx.store.byId('Product', 'p2')!;
  await addProduct(ctx, coffee);
  await addProduct(ctx, coffee);
  await addProduct(ctx, bread);
  let cart = openCart(ctx)!;
  assert.equal(cart.Subtotal, 8.1);
  assert.equal(cart.Total, 8.1);
  assert.equal(cart.Tax, 1); // 6 × 20/120
  const coffeeLine = ctx.store.get('CartLine', { Product: 'p1' })!;
  await changeQuantity(ctx, coffeeLine.Id, -1);
  cart = openCart(ctx)!;
  assert.equal(cart.Total, 5.1);
  assert.equal(cart.Tax, 0.5);
});

test('deposit line and a 10% sale discount', async () => {
  const ctx = await till();
  await addProduct(ctx, ctx.store.byId('Product', 'p3')!);
  assert.equal(ctx.store.count('CartLine', { Name: 'Deposit: Water' }), 1);
  await applyDiscount(ctx, { percent: 10, reason: 'Staff' });
  const cart = openCart(ctx)!;
  assert.equal(cart.Subtotal, 1.1);
  assert.equal(cart.discount__c, 0.11);
  assert.equal(cart.Total, 0.99);
});

test('hold and resume', async () => {
  const ctx = await till();
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await holdSale(ctx);
  assert.equal(openCart(ctx), undefined);
  await resumeSale(ctx, heldSales(ctx)[0].Id);
  assert.equal(openCart(ctx)!.Total, 3);
});

test('a sale needs an open drawer, then writes invoice, lines and ledger in one batch', async () => {
  const ctx = await till();
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  const cart = openCart(ctx)!;
  await assert.rejects(completeSale(ctx, cart, [{ method: 'Cash', amount: 3 }], 5), /Count the cash/);
  await openShift(ctx, { '£10': 2 });
  await assert.rejects(completeSale(ctx, cart, [{ method: 'Cash', amount: 3 }], 2), /less than/);
  const invoiceId = await completeSale(ctx, cart, [{ method: 'Cash', amount: 3 }], 5);
  assert.equal(ctx.store.byId('Invoice', invoiceId)!.Total, 3);
  assert.equal(ctx.store.byId('Cart', cart.Id)!.Status, 'Paid');
  // Earlier batches (cart, drawer) reach the server first; their records get server ids.
  let n = 0;
  while (ctx.store.pending().length > 1) {
    const earlier = ctx.store.pending()[0];
    const ids = toServerWrites(earlier).created.filter(Boolean) as string[];
    await ctx.store.sent(earlier.id, new Map(ids.map(id => [id, 'srv' + n++])));
  }
  const batch = ctx.store.pending()[0];
  const { writes } = toServerWrites(batch);
  const invoiceAt = writes.findIndex(write => write.object === 'Invoice');
  assert.deepEqual(writes.find(write => write.object === 'InvoiceLine')!.values!.Invoice, { $ref: invoiceAt });
});

test('server ids replace local ids everywhere after a batch is sent', async () => {
  const ctx = await till();
  await addProduct(ctx, ctx.store.byId('Product', 'p1')!);
  const first = ctx.store.pending()[0];
  const { created } = toServerWrites(first);
  const map = new Map(created.filter(Boolean).map((id, at) => [id!, 'srv' + at]));
  await ctx.store.sent(first.id, map);
  const cart = openCart(ctx)!;
  assert.match(cart.Id, /^srv/);
  assert.equal(ctx.store.list('CartLine')[0].Cart, cart.Id);
});
