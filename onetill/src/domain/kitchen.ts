/**
 * The kitchen: tickets (one per Order), their lines (OrderLine) and the cook's taps.
 * OrderLine.KitchenStatus: New, Done (ticked), Short (made only some), Void (not made), Completed (bumped).
 * Order.KitchenStatus: New, Preparing, Ready (all bumped), Collected (served).
 */
import { num } from '../lib/money';
import type { Row, Tx } from '../lib/store';
import { TillMessage, type TillContext } from './context';

export type Source = 'All' | 'Tables' | 'Online';
export type Ticket = { order: Row; lines: Row[] };

/** Orders made on the till or by a customer at a table are "Tables"; everything else is "Online". */
const isTableSource = (order: Row | undefined): boolean => !order?.Source || order.Source === 'Till' || order.Source === 'Self order';

/** Which kitchen section makes this line: its own, else the product's, else the category's. */
export function lineSection(ctx: TillContext, line: Row): string {
  if (line.KitchenSection) return String(line.KitchenSection);
  const product = ctx.store.byId('Product', line.Product);
  if (!product) return '';
  if (product.KitchenSection) return String(product.KitchenSection);
  return String(ctx.store.byId('ProductCategory', product.Category)?.KitchenSection ?? '');
}

/** Tickets to cook: lines not yet bumped, for one section (or all) and one source, oldest first. */
export function board(ctx: TillContext, section = '', source: Source = 'All'): Ticket[] {
  const tickets = new Map<string, Ticket>();
  for (const line of ctx.store.list('OrderLine')) {
    const order = ctx.store.byId('Order', line.Order);
    if (!order || line.KitchenStatus === 'Completed') continue;
    if (source === 'Tables' && !isTableSource(order)) continue;
    if (source === 'Online' && isTableSource(order)) continue;
    if (section && lineSection(ctx, line) !== section) continue;
    const ticket = tickets.get(order.Id) ?? { order, lines: [] };
    ticket.lines.push(line);
    tickets.set(order.Id, ticket);
  }
  const time = (ticket: Ticket) => String(ticket.order.CreatedAt ?? '');
  return [...tickets.values()].sort((a, b) => time(a).localeCompare(time(b)));
}

/** Kitchen sections to filter by (only active ones). */
export const sections = (ctx: TillContext): Row[] =>
  ctx.store.list('KitchenSection').filter(row => row.Active === true || row.Active === undefined)
    .sort((a, b) => String(a.Name).localeCompare(String(b.Name)));

/** What the order's status should be after a change: Ready once every line is bumped. */
function refreshOrder(tx: Tx, orderId: string): void {
  const open = tx.list('OrderLine', { Order: orderId }).filter(line => line.KitchenStatus !== 'Completed');
  tx.update('Order', orderId, { KitchenStatus: open.length ? 'Preparing' : 'Ready' });
}

/** The last bumped ticket, so "Recall last" can bring it back. */
let lastBumped = '';
export const lastBumpedOrder = (): string => lastBumped;

/** "Complete": mark the ticket's lines for this section (all lines if no section) as made. */
export async function bump(ctx: TillContext, orderId: string, section = ''): Promise<void> {
  await ctx.store.transaction('Kitchen complete', tx => {
    for (const line of tx.list('OrderLine', { Order: orderId }))
      if (!section || lineSection(ctx, line) === section) tx.update('OrderLine', line.Id, { KitchenStatus: 'Completed' });
    refreshOrder(tx, orderId);
  });
  lastBumped = orderId;
}

/** Bring the last completed ticket back: its lines go back to ticked ("Done"). */
export async function recallLast(ctx: TillContext): Promise<string> {
  if (!lastBumped || !ctx.store.byId('Order', lastBumped)) throw new TillMessage('Nothing to bring back');
  const orderId = lastBumped;
  await ctx.store.transaction('Kitchen recall', tx => {
    for (const line of tx.list('OrderLine', { Order: orderId, KitchenStatus: 'Completed' }))
      tx.update('OrderLine', line.Id, { KitchenStatus: 'Done' });
    tx.update('Order', orderId, { KitchenStatus: 'Preparing' });
  });
  lastBumped = '';
  return orderId;
}

/** Tap a line: tick it as done, or untick it. The ticket starts "Preparing". */
export async function toggleLine(ctx: TillContext, lineId: string): Promise<void> {
  await ctx.store.transaction('Kitchen tick', tx => {
    const line = tx.get('OrderLine', { Id: lineId });
    if (!line) return;
    tx.update('OrderLine', lineId, { KitchenStatus: line.KitchenStatus === 'Done' ? 'New' : 'Done' });
    const order = tx.get('Order', { Id: line.Order });
    if (order?.KitchenStatus === 'New') tx.update('Order', order.Id, { KitchenStatus: 'Preparing' });
  });
}

/**
 * The "made" popup: how many of the line were made. All = Done, some = Short (shows "Made 2 of 3"),
 * none = Void ("not made, 86"). The ticket prints the shortfall.
 */
export async function setMade(ctx: TillContext, lineId: string, made: number | 'none'): Promise<void> {
  await ctx.store.transaction('Kitchen made', tx => {
    const line = tx.get('OrderLine', { Id: lineId });
    if (!line) return;
    const quantity = num(line.Quantity);
    if (made === 'none') tx.update('OrderLine', lineId, { KitchenStatus: 'Void', MadeQty: 0 });
    else if (made >= quantity) tx.update('OrderLine', lineId, { KitchenStatus: 'Done', MadeQty: quantity });
    else tx.update('OrderLine', lineId, { KitchenStatus: 'Short', MadeQty: Math.max(0, made) });
    const order = tx.get('Order', { Id: line.Order });
    if (order?.KitchenStatus === 'New') tx.update('Order', order.Id, { KitchenStatus: 'Preparing' });
  });
}

/** The ticket label: "#12 · Table 4 · Eat in · 2 covers". */
export function ticketTitle(order: Row): string {
  return String(order.Name ?? 'Order') + (order.OrderNumber ? '  #' + order.OrderNumber : '');
}
export function ticketInfo(order: Row): string {
  const covers = num(order.Covers);
  return [order.OrderType, order.SlotTime ? 'Slot ' + String(order.SlotTime).slice(11, 16) : '', covers > 0 ? covers + ' covers' : '',
    isTableSource(order) ? '' : order.Source].filter(Boolean).join(' · ');
}
