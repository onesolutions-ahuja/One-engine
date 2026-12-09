/**
 * The reports tab: sales, VAT, refunds, cash paid in/out, gift cards owed, timesheet.
 * All of it is worked out from the records on this device (so only the days this till has loaded).
 */
import { num, round2, today } from '../lib/money';
import type { Row } from '../lib/store';
import type { TillContext } from './context';

export type SalesPeriod = 'Today' | 'Yesterday' | 'All';
export type SalesMethod = 'All' | 'Cash' | 'Card';
export type Period = 'Today' | '7 days' | '30 days';
export const SALES_PERIODS: SalesPeriod[] = ['Today', 'Yesterday', 'All'];
export const SALES_METHODS: SalesMethod[] = ['All', 'Cash', 'Card'];
export const PERIODS: Period[] = ['Today', '7 days', '30 days'];

export const addDays = (date: string, days: number): string => {
  const moved = new Date(date + 'T12:00:00Z');
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
};
/** First day (YYYY-MM-DD) a period covers. */
export const periodStart = (period: Period): string => addDays(today(), period === '30 days' ? -30 : period === '7 days' ? -7 : 0);
const sum = (rows: Row[], field: string): number => round2(rows.reduce((total, row) => total + num(row[field]), 0));

/** A grouped total with its share of the biggest one, for a simple bar. */
export type Bar = { label: string; value: number; share: number };
function bars(rows: Row[], label: (row: Row) => string, value: (row: Row) => number): Bar[] {
  const groups = new Map<string, number>();
  for (const row of rows) groups.set(label(row) || 'Other', (groups.get(label(row) || 'Other') ?? 0) + value(row));
  const largest = Math.max(0, ...[...groups.values()].map(Math.abs));
  return [...groups].map(([name, total]) => ({ label: name, value: round2(total), share: largest ? Math.abs(total) / largest : 0 }))
    .sort((a, b) => b.value - a.value);
}

// ---- sales -----------------------------------------------------------------------------------
export function salesReport(ctx: TillContext, period: SalesPeriod, method: SalesMethod) {
  const day = period === 'All' ? '' : period === 'Yesterday' ? addDays(today(), -1) : today();
  const rows = ctx.store.list('Invoice')
    .filter(invoice => invoice.Status !== 'Cancelled' && (invoice.InvoiceType === 'INV' || invoice.InvoiceType === 'SRN'))
    .filter(invoice => !day || invoice.InvoiceDate === day)
    .filter(invoice => method === 'All' || invoice.Payment_Method__c === method)
    .sort((a, b) => String(b.CreatedAt ?? b.InvoiceDate ?? '').localeCompare(String(a.CreatedAt ?? a.InvoiceDate ?? '')));
  return { rows, count: rows.length, total: sum(rows, 'Total'), tax: sum(rows, 'TaxAmount'), discount: sum(rows, 'DiscountAmount') };
}

// ---- VAT -------------------------------------------------------------------------------------
/** The rate of a sold line. Older lines have no VatRate saved: it is worked out from the tax in the price. */
function lineRate(line: Row): number {
  if (line.VatRate !== undefined && line.VatRate !== null && line.VatRate !== '') return num(line.VatRate);
  const net = num(line.LineTotal) - num(line.TaxAmount);
  return net ? Math.round((num(line.TaxAmount) / net) * 100) : 0;
}

export function vatReport(ctx: TillContext, period: Period) {
  const from = periodStart(period);
  const lines = ctx.store.list('InvoiceLine').filter(line => {
    const invoice = ctx.store.byId('Invoice', line.Invoice);
    return invoice && invoice.Status !== 'Cancelled' && String(invoice.InvoiceDate ?? '') >= from;
  });
  const byRate = new Map<number, { gross: number; tax: number }>();
  for (const line of lines) {
    const rate = lineRate(line);
    const entry = byRate.get(rate) ?? { gross: 0, tax: 0 };
    entry.gross += num(line.LineTotal);
    entry.tax += num(line.TaxAmount);
    byRate.set(rate, entry);
  }
  const rows = [...byRate].map(([rate, entry]) => ({ rate, gross: round2(entry.gross), tax: round2(entry.tax) })).sort((a, b) => b.rate - a.rate);
  return { rows, gross: round2(rows.reduce((t, r) => t + r.gross, 0)), tax: round2(rows.reduce((t, r) => t + r.tax, 0)) };
}

// ---- refunds ---------------------------------------------------------------------------------
export function refundsReport(ctx: TillContext, period: Period) {
  const from = periodStart(period);
  const rows = ctx.store.list('Invoice', { InvoiceType: 'SRN' }).filter(invoice => String(invoice.InvoiceDate ?? '') >= from);
  return { rows, total: sum(rows, 'Total'), byStaff: bars(rows, row => String(row.StaffName ?? ''), row => num(row.Total)) };
}

// ---- cash paid in and out --------------------------------------------------------------------
export function payReport(ctx: TillContext, period: Period) {
  const from = periodStart(period);
  const moves = ctx.store.list('CashLedger').filter(entry => String(entry.TransactionDate ?? '').slice(0, 10) >= from);
  const incoming = moves.filter(entry => entry.Direction === 'IN'), outgoing = moves.filter(entry => entry.Direction === 'OUT');
  return {
    paidIn: bars(incoming, row => String(row.Method ?? ''), row => num(row.Amount)), totalIn: sum(incoming, 'Amount'),
    paidOut: bars(outgoing, row => String(row.TransactionType ?? ''), row => num(row.Amount)), totalOut: sum(outgoing, 'Amount'),
  };
}

// ---- gift cards ------------------------------------------------------------------------------
/** What an active card still holds: money put on minus money spent (older cards keep a Balance instead). */
const cardBalance = (card: Row): number =>
  card.IncomingTotal === undefined && card.OutgoingTotal === undefined ? num(card.Balance) : num(card.IncomingTotal) - num(card.OutgoingTotal);

export function giftCardReport(ctx: TillContext, period: Period) {
  const from = periodStart(period);
  const active = ctx.store.list('GiftCard', { Status: 'Active' });
  const moves = ctx.store.list('CashLedger', { Method: 'Gift card' }).filter(entry => String(entry.TransactionDate ?? '').slice(0, 10) >= from);
  return {
    owed: round2(active.reduce((total, card) => total + cardBalance(card), 0)), activeCards: active.length,
    moves: bars(moves, row => String(row.TransactionType ?? row.Name ?? ''), row => num(row.Amount)),
  };
}

// ---- timesheet -------------------------------------------------------------------------------
export function timesheet(ctx: TillContext) {
  const rows = ctx.store.list('TimeEntry').sort((a, b) => String(b.ClockIn ?? '').localeCompare(String(a.ClockIn ?? '')));
  return {
    rows: rows.map(entry => ({
      id: entry.Id, name: String(ctx.store.byId('StaffMember', entry.StaffMember)?.Name ?? entry.Name ?? ''),
      clockIn: String(entry.ClockIn ?? ''), clockOut: String(entry.ClockOut ?? ''), hours: num(entry.Hours),
    })),
    totalHours: round2(rows.reduce((total, entry) => total + num(entry.Hours), 0)),
  };
}

// ---- dashboard (Smart Till's Dashboard tab) ---------------------------------------------------
const sales = (ctx: TillContext, day: string) => ctx.store.list('Invoice')
  .filter(invoice => invoice.Status !== 'Cancelled' && invoice.InvoiceType === 'INV' && invoice.InvoiceDate === day);

/** Today against yesterday, the last 7 days by day and by payment method, and stock running low. */
export function dashboard(ctx: TillContext) {
  const day = today(), yesterday = addDays(day, -1);
  const todays = sales(ctx, day), yesterdays = sales(ctx, yesterday);
  const days = Array.from({ length: 7 }, (_, back) => addDays(day, back - 6));
  const week = ctx.store.list('Invoice').filter(invoice => invoice.Status !== 'Cancelled' && invoice.InvoiceType === 'INV'
    && String(invoice.InvoiceDate ?? '') >= days[0]);
  const byDay = days.map(date => ({ label: new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }), value: sum(week.filter(invoice => invoice.InvoiceDate === date), 'Total') }));
  const top = Math.max(0, ...byDay.map(bar => bar.value));
  const lowStock = ctx.store.list('Product').filter(product => product.Active !== false && product.TrackStock === true)
    .map(product => {
      const level = num(product.StockLevel), reorder = num(product.ReorderLevel);
      return { id: product.Id, name: String(product.Name ?? ''), level, state: level <= 0 ? 'Out of stock' : level <= reorder ? 'Low' : 'OK' };
    })
    .sort((a, b) => a.level - b.level);
  return {
    gross: sum(todays, 'Total'), grossYesterday: sum(yesterdays, 'Total'),
    count: todays.length, countYesterday: yesterdays.length,
    average: todays.length ? round2(sum(todays, 'Total') / todays.length) : 0,
    held: ctx.store.count('Cart', { Status: 'Held' }),
    byDay: byDay.map(bar => ({ ...bar, share: top ? bar.value / top : 0 })),
    payMix: bars(week, row => String(row.Payment_Method__c ?? ''), row => num(row.Total)),
    lowStock,
  };
}
