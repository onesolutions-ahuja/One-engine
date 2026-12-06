/** Shift, cash count, handover, cash in/out, reports and staff on the local database. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TillContext } from '../src/domain/context';
import { openDrawer } from '../src/domain/drawer';
import { salesReport, vatReport } from '../src/domain/reports';
import { closeDay, drawerState, forceLogout, moveCash, saveCount, startHandover, xReport } from '../src/domain/shift';
import { saveStaff, toggleClock } from '../src/domain/staff';
import { Session } from '../src/lib/session';
import { MemoryStorage } from '../src/lib/storage';
import { Store } from '../src/lib/store';

async function till(): Promise<TillContext> {
  const storage = new MemoryStorage();
  const store = new Store(storage);
  await store.load([]);
  const session = new Session(storage);
  await session.load();
  session.state = { ...session.state, deviceKey: 'dev1', user: { id: 'u1', name: 'Ann' }, staff: { id: 's1', name: 'Ann', userId: 'u1', role: 'Cashier', discountLimit: null } };
  store.replaceFromServer('NamedDevice', [{ Id: 't1', Name: 'Till 1', DeviceId: 'dev1', DeviceType: 'POS Terminal' }]);
  store.replaceFromServer('StaffMember', [{ Id: 's1', Name: 'Ann', User: 'u1', Role: 'Cashier', Active: true }]);
  return { store, session };
}

test('open, cash in/out, short count asks first, then closes the day', async () => {
  const ctx = await till();
  assert.equal(drawerState(ctx).kind, 'none');
  assert.deepEqual(await saveCount(ctx, { '£20': 5 }), { message: 'Drawer opened. Float £100.00' });
  assert.equal(drawerState(ctx).kind, 'mine');
  await moveCash(ctx, 'IN', 20, 'Change');
  await moveCash(ctx, 'OUT', 5, 'Milk');
  await assert.rejects(moveCash(ctx, 'OUT', 5, ''), /reason/);
  assert.equal(xReport(ctx).expected, 115);
  const short = await closeDay(ctx, { '£20': 5 });
  assert.ok('ask' in short && short.ask.startsWith('Short £15.00'));
  assert.ok(openDrawer(ctx)); // nothing was written yet
  const done = await closeDay(ctx, { '£20': 5 }, { confirmed: true });
  assert.ok('countId' in done && done.countId);
  assert.equal(openDrawer(ctx), undefined);
  const closing = ctx.store.byId('cash_count__c', (done as { countId: string }).countId)!;
  assert.equal(closing.difference__c, -15);
  assert.equal(ctx.store.count('cash_count_line__c', { cash_count__c: closing.Id }), 1);
});

test('the next opening is checked against the last close; forced logout closes at the books figure', async () => {
  const ctx = await till();
  await saveCount(ctx, { '£10': 10 });
  await moveCash(ctx, 'OUT', 10, 'Supplier');
  await forceLogout(ctx);
  const forced = ctx.store.get('cash_count__c', { close_notes__c: 'Forced logout, not counted' })!;
  assert.equal(forced.counted_amount__c, 90);
  const ask = await saveCount(ctx, { '£10': 8 });
  assert.ok('ask' in ask && ask.ask.includes('Goes on the cashier who left'));
  await saveCount(ctx, { '£10': 8 }, { confirmed: true });
  assert.equal(ctx.store.byId('cash_count__c', forced.Id)!.difference__c, -10);
});

test('hand over waits as a Pending count', async () => {
  const ctx = await till();
  await saveCount(ctx, { '£5': 4 });
  await assert.rejects(startHandover(ctx, {}), /Count the cash first/);
  const id = await startHandover(ctx, { '£5': 4 });
  assert.equal(ctx.store.byId('cash_count__c', id)!.Name, 'Pending');
});

test('reports: sales filter and VAT by rate (rate worked out when a line has none)', async () => {
  const ctx = await till();
  const day = new Date().toISOString().slice(0, 10);
  ctx.store.replaceFromServer('Invoice', [
    { Id: 'i1', InvoiceType: 'INV', Status: 'Paid', InvoiceDate: day, Total: 12, TaxAmount: 2, Payment_Method__c: 'Cash' },
    { Id: 'i2', InvoiceType: 'INV', Status: 'Paid', InvoiceDate: day, Total: 5, TaxAmount: 0, Payment_Method__c: 'Card' },
    { Id: 'i3', InvoiceType: 'INV', Status: 'Cancelled', InvoiceDate: day, Total: 99, Payment_Method__c: 'Cash' },
  ]);
  ctx.store.replaceFromServer('InvoiceLine', [{ Id: 'l1', Invoice: 'i1', LineTotal: 12, TaxAmount: 2 }, { Id: 'l2', Invoice: 'i2', LineTotal: 5, TaxAmount: 0 }]);
  assert.equal(salesReport(ctx, 'Today', 'All').total, 17);
  assert.equal(salesReport(ctx, 'Today', 'Cash').count, 1);
  const vat = vatReport(ctx, 'Today');
  assert.deepEqual(vat.rows.map(row => [row.rate, row.gross, row.tax]), [[20, 12, 2], [0, 5, 0]]);
});

test('staff: add needs a name; clock in needs the server to check the PIN', async () => {
  const ctx = await till();
  await assert.rejects(saveStaff(ctx, null, { name: '', phone: '', email: '', role: 'Cashier', active: true, store: '' }), /Enter a name/);
  await saveStaff(ctx, null, { name: 'Bob', phone: '', email: '', role: 'Manager', active: true, store: '' });
  assert.equal(ctx.store.count('StaffMember'), 2);
  await assert.rejects(toggleClock(ctx, 's1', '12'), /Enter your PIN/);
});
