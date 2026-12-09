/**
 * Tables and takeaway tabs. A ServicePoint is a table (or a takeaway tab); it points at its
 * open order with CurrentCart. Status: Free, Seated, Ordered, Bill, Cleaning.
 *
 * A table's order is an ordinary Cart. To work on it, the cart's SessionKey is set to this
 * till's sale key: then the normal Sale and Pay screens (cart.ts, payment.ts) work on it.
 */
import { blank, now, num, round2 } from '../lib/money';
import type { Row, Tx } from '../lib/store';
import { recalc } from './cart';
import { TillMessage, type TillContext } from './context';
import { checkCanTakePayment } from './drawer';

export const LOCK_MINUTES = 10;
export const STATUS_COLOURS: Record<string, string> = {
  Seated: '#DCEBFF', Ordered: '#FFE7C7', Bill: '#EADCFB', Cleaning: '#E5E5EA',
};

export const isTakeaway = (point: Row): boolean => point.Type === 'Takeaway';
const staffId = (ctx: TillContext): string | null => ctx.session.state.staff?.id ?? null;

export const tables = (ctx: TillContext): Row[] => ctx.store.list('ServicePoint').filter(point => !isTakeaway(point));
export const takeaways = (ctx: TillContext): Row[] =>
  ctx.store.list('ServicePoint').filter(point => isTakeaway(point) && point.Active === true);
export const cartOf = (ctx: TillContext, point: Row | undefined): Row | undefined =>
  point?.CurrentCart ? ctx.store.byId('Cart', point.CurrentCart) : undefined;

/** Another waiter opened this table less than 10 minutes ago. */
export function lockedByOther(ctx: TillContext, point: Row): boolean {
  if (blank(point.LockedBy) || point.LockedBy === staffId(ctx)) return false;
  const at = Date.parse(String(point.LockedAt ?? ''));
  return Number.isFinite(at) && (Date.now() - at) / 60_000 < LOCK_MINUTES;
}

/** Make this the cart the till works on: only one open cart carries this till's sale key. */
function takeSaleKey(tx: Tx, ctx: TillContext, cartId: string): void {
  const key = ctx.session.state.saleKey;
  for (const other of tx.list('Cart', { SessionKey: key, Status: 'Open' }))
    if (other.Id !== cartId) tx.update('Cart', other.Id, { SessionKey: '' });
  tx.update('Cart', cartId, { SessionKey: key });
}

/** A new open order for a table or takeaway tab. */
function newCart(tx: Tx, ctx: TillContext, point: Row, covers: number, extra: Record<string, unknown> = {}): Row {
  const takeaway = isTakeaway(point);
  return tx.create('Cart', {
    SessionKey: ctx.session.state.saleKey, Status: 'Open', ServiceMode: takeaway ? 'Takeaway' : 'Eat In',
    OrderType: takeaway ? 'Take away' : 'Eat in', Name: point.Name, Note: point.Name, ServicePoint: point.Id, Covers: covers,
    DeviceKey: ctx.session.state.deviceKey, DeviceOnlineAt: now(), ...extra,
  });
}

/**
 * Tap a table: lock it for this waiter, and bring back its order (or a held one).
 * A table that was being cleaned becomes free. Returns the cart id, if the table has an order.
 */
export async function openTable(ctx: TillContext, pointId: string): Promise<string | undefined> {
  const point = ctx.store.byId('ServicePoint', pointId);
  if (!point) throw new TillMessage('Table not found');
  if (lockedByOther(ctx, point)) throw new TillMessage('Another waiter has this table open');
  return ctx.store.transaction('Open ' + String(point.Name), tx => {
    tx.update('ServicePoint', point.Id, { LockedBy: staffId(ctx), LockedAt: now() });
    let cartId = point.CurrentCart ? String(point.CurrentCart) : '';
    if (!cartId) {
      const held = tx.get('Cart', { ServicePoint: point.Id, Status: 'Held' });
      if (held) {
        tx.update('Cart', held.Id, { Status: 'Open' });
        for (const line of tx.list('CartLine', { Cart: held.Id, Status: 'Held' })) tx.update('CartLine', line.Id, { Status: 'Open' });
        tx.update('ServicePoint', point.Id, { CurrentCart: held.Id });
        cartId = held.Id;
      }
    }
    if (!cartId && point.Status === 'Cleaning') tx.update('ServicePoint', point.Id, { Status: 'Free' });
    if (cartId) takeSaleKey(tx, ctx, cartId);
    else for (const other of tx.list('Cart', { SessionKey: ctx.session.state.saleKey, Status: 'Open' })) tx.update('Cart', other.Id, { SessionKey: '' });
    return cartId || undefined;
  });
}

/** The table's order, started now if it has none (the first item or "Send" needs it). */
export async function ensureTableCart(ctx: TillContext, pointId: string, covers?: number): Promise<string> {
  const point = ctx.store.byId('ServicePoint', pointId);
  if (!point) throw new TillMessage('Pick a table or takeaway first');
  if (point.CurrentCart && ctx.store.byId('Cart', point.CurrentCart)?.Status === 'Open') return String(point.CurrentCart);
  return ctx.store.transaction('New table order', tx => {
    const cart = newCart(tx, ctx, point, covers ?? (num(point.Seats) || 1));
    tx.update('ServicePoint', point.Id, { CurrentCart: cart.Id, Status: isTakeaway(point) ? 'Ordered' : 'Seated' });
    takeSaleKey(tx, ctx, cart.Id);
    return cart.Id;
  });
}

/** A new takeaway tab ("T3 Sam"). */
export async function newTakeaway(ctx: TillContext, customerName = ''): Promise<string> {
  const name = customerName.trim();
  return ctx.store.transaction('New takeaway', tx => {
    const label = 'T' + (tx.count('ServicePoint', { Type: 'Takeaway' }) + 1) + (name ? ' ' + name : '');
    const point = tx.create('ServicePoint', { Name: label, Type: 'Takeaway', Active: true, Status: 'Ordered' });
    const cart = newCart(tx, ctx, point, 0, { TabName: name });
    tx.update('ServicePoint', point.Id, { CurrentCart: cart.Id });
    takeSaleKey(tx, ctx, cart.Id);
    return point.Id;
  });
}

export async function setCovers(ctx: TillContext, cartId: string, covers: number): Promise<void> {
  await ctx.store.transaction('Covers', tx => { tx.update('Cart', cartId, { Covers: Math.max(0, Math.floor(covers)) }); });
}

export async function setLineNote(ctx: TillContext, lineId: string, note: string): Promise<void> {
  await ctx.store.transaction('Line note', tx => { tx.update('CartLine', lineId, { Note: note }); });
}

/** Lines the kitchen has not got yet (not sent, not served, not the card surcharge). */
export const unsentLines = (ctx: TillContext, cartId: string): Row[] =>
  ctx.store.list('CartLine', { Cart: cartId, Status: 'Open' })
    .filter(line => !['Sent', 'Served'].includes(String(line.KitchenStatus)) && line.Name !== 'Card surcharge');

/** "Send to kitchen": one Order for the new lines, a kitchen line each; the cart lines become Sent. */
export async function sendTableToKitchen(ctx: TillContext, cartId: string): Promise<string> {
  const cart = ctx.store.byId('Cart', cartId);
  if (!cart || !unsentLines(ctx, cartId).length) throw new TillMessage('Nothing new to send');
  return ctx.store.transaction('Send to kitchen', tx => {
    const lines = unsentLines(ctx, cartId);
    const order = tx.create('Order', {
      Name: cart.Note || 'Order', Cart: cart.Id, Source: 'Till', OrderType: cart.OrderType || 'Eat in',
      ServicePoint: cart.ServicePoint ?? null, Covers: num(cart.Covers), KitchenStatus: 'New',
    });
    for (const line of lines) {
      tx.create('OrderLine', {
        Name: line.Name, Order: order.Id, Product: line.Product ?? null, Quantity: line.Quantity, CartLine: line.Id,
        Course: line.Course || 1, Note: line.Note ?? '', KitchenStatus: 'New',
      });
      tx.update('CartLine', line.Id, { KitchenStatus: 'Sent' });
    }
    tx.update('Order', order.Id, { Total: round2(lines.reduce((sum, line) => sum + num(line.LineTotal), 0)) });
    if (cart.ServicePoint) tx.update('ServicePoint', String(cart.ServicePoint), { Status: 'Ordered' });
    return order.Id;
  });
}

/** Free the table once its order is paid and everything sent has been served. */
function closeIfDone(tx: Tx, cartId: string): boolean {
  const cart = tx.get('Cart', { Id: cartId });
  if (!cart || cart.Status !== 'Paid' || tx.count('CartLine', { Cart: cartId, KitchenStatus: 'Sent' })) return false;
  const point = cart.ServicePoint ? tx.get('ServicePoint', { Id: String(cart.ServicePoint) }) : undefined;
  if (point && point.CurrentCart === cartId)
    tx.update('ServicePoint', point.Id, { CurrentCart: null, LockedBy: null, Status: isTakeaway(point) ? 'Free' : 'Cleaning', Active: !isTakeaway(point) });
  return true;
}

/** Tables whose order was paid and fully served since we looked: free them (run when the screen opens). */
export async function releasePaidTables(ctx: TillContext): Promise<void> {
  const done = ctx.store.list('ServicePoint').filter(point => cartOf(ctx, point)?.Status === 'Paid');
  if (!done.length) return;
  await ctx.store.transaction('Free paid tables', tx => { for (const point of done) closeIfDone(tx, String(point.CurrentCart)); });
}

/** Serve one line to the table: its kitchen line is done too. Returns true when the order closed. */
export async function serveLine(ctx: TillContext, lineId: string): Promise<boolean> {
  return ctx.store.transaction('Serve item', tx => {
    const line = tx.get('CartLine', { Id: lineId });
    if (!line) return false;
    tx.update('CartLine', lineId, { KitchenStatus: 'Served' });
    for (const kitchenLine of tx.list('OrderLine', { CartLine: lineId })) tx.update('OrderLine', kitchenLine.Id, { KitchenStatus: 'Done' });
    return closeIfDone(tx, String(line.Cart));
  });
}

/** "All served": every sent line is served and the kitchen tickets are collected. */
export async function serveAll(ctx: TillContext, cartId: string): Promise<boolean> {
  return ctx.store.transaction('Serve all', tx => {
    for (const line of tx.list('CartLine', { Cart: cartId, KitchenStatus: 'Sent' })) tx.update('CartLine', line.Id, { KitchenStatus: 'Served' });
    for (const order of tx.list('Order', { Cart: cartId })) tx.update('Order', order.Id, { KitchenStatus: 'Collected' });
    return closeIfDone(tx, cartId);
  });
}

/** Mark the table as "Bill" (the bill was printed). */
export async function markBill(ctx: TillContext, pointId: string): Promise<void> {
  await ctx.store.transaction('Bill', tx => { tx.update('ServicePoint', pointId, { Status: 'Bill' }); });
}

/** Merge: everything on table `from` moves onto table `into`; `from` becomes free. */
export async function mergeTables(ctx: TillContext, fromId: string, intoId: string): Promise<string> {
  const from = ctx.store.byId('ServicePoint', fromId), into = ctx.store.byId('ServicePoint', intoId);
  if (!from?.CurrentCart || !into?.CurrentCart || from.Id === into.Id) throw new TillMessage('Pick another table with an order');
  const fromCart = String(from.CurrentCart), intoCart = String(into.CurrentCart);
  await ctx.store.transaction('Merge tables', tx => {
    for (const line of tx.list('CartLine', { Cart: fromCart })) tx.update('CartLine', line.Id, { Cart: intoCart });
    for (const order of tx.list('Order', { Cart: fromCart })) tx.update('Order', order.Id, { Cart: intoCart, ServicePoint: into.Id });
    const target = tx.get('Cart', { Id: intoCart })!;
    tx.update('Cart', intoCart, { MergedTables: blank(target.MergedTables) ? from.Name : target.MergedTables + ', ' + from.Name });
    tx.update('Cart', fromCart, { Status: 'Merged', SessionKey: '' });
    tx.update('ServicePoint', from.Id, { CurrentCart: null, Status: 'Free' });
    recalc(tx, intoCart);
  });
  return 'Merged ' + String(from.Name) + ' into ' + String(into.Name);
}

/** Move: the order of table `from` goes to the free table `to`. */
export async function moveTable(ctx: TillContext, fromId: string, toId: string): Promise<string> {
  const from = ctx.store.byId('ServicePoint', fromId), to = ctx.store.byId('ServicePoint', toId);
  if (!from?.CurrentCart || !to || to.Id === from.Id || to.CurrentCart) throw new TillMessage('Pick a free table');
  const cartId = String(from.CurrentCart);
  await ctx.store.transaction('Move table', tx => {
    tx.update('Cart', cartId, { ServicePoint: to.Id, Name: to.Name, Note: to.Name });
    tx.update('ServicePoint', to.Id, { CurrentCart: cartId, Status: blank(from.Status) ? 'Seated' : from.Status });
    tx.update('ServicePoint', from.Id, { CurrentCart: null, Status: 'Free' });
    for (const order of tx.list('Order', { Cart: cartId })) tx.update('Order', order.Id, { ServicePoint: to.Id });
  });
  return 'Moved to ' + String(to.Name);
}

/** Before paying a table: this order becomes the till's sale, and the drawer must be open. */
export async function prepareCheckout(ctx: TillContext, cartId: string): Promise<void> {
  checkCanTakePayment(ctx);
  const cart = ctx.store.byId('Cart', cartId);
  if (!cart || !ctx.store.count('CartLine', { Cart: cartId, Status: 'Open' })) throw new TillMessage('Nothing to pay');
  await ctx.store.transaction('Checkout table', tx => {
    takeSaleKey(tx, ctx, cartId);
    tx.update('Cart', cartId, { payment_method__c: 'Cash' });
    for (const surcharge of tx.list('CartLine', { Cart: cartId, Status: 'Open', Name: 'Card surcharge' })) tx.remove('CartLine', surcharge.Id);
    recalc(tx, cartId);
  });
}
