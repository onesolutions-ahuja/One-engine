/**
 * Small paper slips: the kitchen ticket (when a ticket is completed or "Print" is tapped)
 * and the table bill. Built from the records on this device, so they print offline.
 */
import type { TillContext } from '../domain/context';
import { money, num } from '../lib/money';
import { printHtml } from './receipt';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));
const hhmm = (value: unknown) => (value ? new Date(String(value)).toTimeString().slice(0, 5) : '');

const STYLE = `body{font:13px/1.35 monospace;width:72mm;margin:0 auto;padding:4mm 0}h1{font-size:15px;text-align:center;margin:0}
  .bar{background:#000;color:#fff;text-align:center;font-weight:bold;padding:3px;margin:4px 0}.big{font-size:22px;font-weight:bold}
  table{width:100%;border-collapse:collapse}td.r{text-align:right}hr{border:0;border-top:2px solid #000}@page{margin:0}`;

/** What a line says after its name: a shortfall, or its options and note. */
function lineNote(line: { [key: string]: unknown }): string {
  if (line.KitchenStatus === 'Void') return '** NOT MADE (86) **';
  if (line.KitchenStatus === 'Short') return '** SHORT: made ' + num(line.MadeQty) + ' of ' + num(line.Quantity) + ' **';
  return [line.Options, line.Note].filter(Boolean).join(' ');
}

export function kitchenTicketHtml(ctx: TillContext, orderId: string): string {
  const order = ctx.store.byId('Order', orderId);
  if (!order) throw new Error('Order not found on this till');
  const lines = ctx.store.list('OrderLine', { Order: orderId });
  const status = order.KitchenStatus === 'Ready' ? 'COMPLETED' : String(order.KitchenStatus || 'New').toUpperCase();
  const meta = [order.OrderType, num(order.Covers) > 0 ? num(order.Covers) + ' covers' : '', order.Source && order.Source !== 'Till' ? order.Source : '']
    .filter(Boolean).join(' · ');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body>
    <h1>${escape(ctx.session.state.company.Name ?? '')}</h1>
    <div class="bar">KITCHEN · ${escape(status)}</div>
    <div class="big">${order.OrderNumber ? '#' + escape(order.OrderNumber) + '  ' : ''}${escape(String(order.Name ?? '').toUpperCase())}</div>
    <div>${escape(meta)}</div>
    <div>Placed ${hhmm(order.CreatedAt)}   Printed ${hhmm(new Date())}</div><hr>
    <table>${lines.map(line => `<tr><td>${num(line.Quantity)} x ${escape(line.Name)}${num(line.Course) > 1 ? ' (C' + num(line.Course) + ')' : ''}
      <br><small>${escape(lineNote(line))}</small></td></tr>`).join('')}</table><hr>
    ${order.Notes ? `<div><b>NOTE: ${escape(order.Notes)}</b></div>` : ''}</body></html>`;
}
export const printKitchenTicket = (ctx: TillContext, orderId: string) => printHtml(kitchenTicketHtml(ctx, orderId));

/** The bill for a table: items and total (the customer pays at the till afterwards). */
export function billHtml(ctx: TillContext, cartId: string): string {
  const cart = ctx.store.byId('Cart', cartId);
  if (!cart) throw new Error('Order not found on this till');
  const lines = ctx.store.list('CartLine', { Cart: cartId }).filter(line => line.Status === 'Open' || line.Status === 'Sold');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body>
    <h1>${escape(ctx.session.state.company.Name ?? '')}</h1><div class="bar">BILL · ${escape(cart.Name ?? '')}</div>
    <table>${lines.map(line => `<tr><td>${num(line.Quantity)} x ${escape(line.Name)}</td><td class="r">${money(line.LineTotal)}</td></tr>`).join('')}</table><hr>
    <table><tr class="big"><td>Total</td><td class="r">${money(cart.Total)}</td></tr></table></body></html>`;
}
export const printBill = (ctx: TillContext, cartId: string) => printHtml(billHtml(ctx, cartId));
