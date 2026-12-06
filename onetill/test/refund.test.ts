/** Refunds, customers and the catalogue on the local database. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGiftCardBatch, moveGiftCard, saveCategory, saveProduct, emptyCategory, emptyProduct } from '../src/domain/catalogue';
import type { TillContext } from '../src/domain/context';
import { emptyCustomer, findCustomers, saveCustomer } from '../src/domain/customers';
import {
  addInvoiceToRefund, addReturnedProduct, applyReasonToAll, completeRefund, refundCart, refundLines, refundTotals, setRefundCustomer, startRefund,
} from '../src/domain/refund';
import { Session } from '../src/lib/session';
import { MemoryStorage } from '../src/lib/storage';
import { Store } from '../src/lib/store';
import { today } from '../src/lib/money';

async function till(can = true): Promise<TillContext> {
  const storage = new MemoryStorage();
  const store = new Store(storage);
  await store.load([]);
  const session = new Session(storage);
  await session.load();
  session.state = { ...session.state, deviceKey: 'dev1', saleKey: 'sale1', permissions: can ? ['Till.Refund'] : [], user: { id: 'u1', name: 'Ann' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  store.replaceFromServer('NamedDevice', [{ Id: 't1', Name: 'Till 1', DeviceId: 'dev1', DeviceType: 'POS Terminal' }]);
  store.replaceFromServer('Product', [{ Id: 'p1', Name: 'Coffee', Price: 3, VATRate: 20, OpeningStock: 10 }, { Id: 'p2', Name: 'Beans', Price: 5, OpeningStock: 20 }]);
  store.replaceFromServer('ProductBOM', [{ Id: 'b1', Product: 'p1', ComponentProduct: 'p2', Quantity: 0.5, Active: true }]);
  store.replaceFromServer('Customer', [{ Id: 'c1', Name: 'Bob', AccountBalance: 0 }]);
  store.replaceFromServer('Invoice', [{ Id: 'i1', InvoiceNumber: 'INV-1', InvoiceType: 'INV', Status: 'Paid', InvoiceDate: today(), Subtotal: 6, Total: 6 }]);
  store.replaceFromServer('InvoiceLine', [{ Id: 'l1', Invoice: 'i1', Product: 'p1', Name: 'Coffee', Quantity: 2, UnitPrice: 3, LineTotal: 6, TaxAmount: 1 }]);
  return { store, session };
}

test('refund a whole sale to customer credit: invoice, stock parts, balance, sale marked Refunded', async () => {
  const ctx = await till();
  await addInvoiceToRefund(ctx, 'INV-1');
  const cart = refundCart(ctx)!;
  const lines = refundLines(ctx, cart);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].Quantity, -2);
  await assert.rejects(() => startRefund(ctx, 'Customer credit'), /Pick the customer first/);
  await setRefundCustomer(ctx, 'c1');
  await assert.rejects(() => startRefund(ctx, 'Customer credit'), /reason/);
  await applyReasonToAll(ctx, 'Faulty');
  assert.equal(refundTotals(refundLines(ctx, cart)).credit, 6);
  await startRefund(ctx, 'Customer credit');
  const done = await completeRefund(ctx, cart.Id);
  const srn = ctx.store.byId('Invoice', done.invoiceId)!;
  assert.equal(srn.InvoiceType, 'SRN');
  assert.equal(srn.Total, -6);
  assert.equal(ctx.store.byId('Customer', 'c1')!.AccountBalance, -6);
  assert.equal(ctx.store.byId('Product', 'p2')!.OpeningStock, 21); // 2 coffees back = 1 bag of beans
  assert.equal(ctx.store.byId('Invoice', 'i1')!.Status, 'Refunded');
  assert.equal(ctx.store.byId('Cart', cart.Id)!.Status, 'Closed');
});

test('refund to a gift card makes a card with a code and pin; not back to stock is recorded', async () => {
  const ctx = await till();
  await addReturnedProduct(ctx, ctx.store.byId('Product', 'p1')!);
  const cart = refundCart(ctx)!;
  const line = refundLines(ctx, cart)[0];
  await ctx.store.transaction('t', tx => { tx.update('CartLine', line.Id, { ReturnToStock: false, RefundReason: 'Damaged' }); });
  await startRefund(ctx, 'Gift card');
  const done = await completeRefund(ctx, cart.Id);
  assert.ok(done.giftCard?.code && done.giftCard.pin.length === 4);
  assert.equal(ctx.store.count('GiftCard', { OfflineCode: done.giftCard!.code }), 1);
  assert.equal(ctx.store.count('StockAdjustment', { Reason: 'Damaged' }), 1);
});

test('no refund without the permission', async () => {
  const ctx = await till(false);
  await addReturnedProduct(ctx, ctx.store.byId('Product', 'p1')!);
  await applyReasonToAll(ctx, 'Faulty');
  await assert.rejects(() => startRefund(ctx, 'Gift card'), /can't give refunds/);
});

test('customers: validation, add, search', async () => {
  const ctx = await till();
  await assert.rejects(() => saveCustomer(ctx, null, { ...emptyCustomer(), Phone: '12' }), /Phone/);
  await assert.rejects(() => saveCustomer(ctx, null, emptyCustomer()), /Enter a name/);
  await saveCustomer(ctx, null, { ...emptyCustomer(), Name: 'Cara', Phone: '0123456789', DateOfBirth: '05/03/1990' });
  assert.equal(findCustomers(ctx, '0123')[0].DateOfBirth, '1990-03-05');
});

test('catalogue: product, category, gift card batch and move', async () => {
  const ctx = await till();
  await saveProduct(ctx, null, { ...emptyProduct(), Name: 'Tea', Price: '2.5' });
  assert.equal(ctx.store.get('Product', { Name: 'Tea' })!.Price, 2.5);
  await saveCategory(ctx, null, { ...emptyCategory(), Name: 'Drinks' });
  assert.equal(await createGiftCardBatch(ctx, '2', '10', 'Xmas', '', ''), 2);
  const [a, b] = ctx.store.list('GiftCard');
  await moveGiftCard(ctx, a.Id as string, String(b.OfflineCode));
  assert.equal(ctx.store.byId('GiftCard', a.Id)!.Status, 'Blocked');
  assert.equal(ctx.store.sum('CashLedger', 'Amount', { GiftCard: b.Id, Direction: 'IN' }), 20);
});
