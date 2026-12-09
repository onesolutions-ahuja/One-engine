/** End of Day slip, drawn from the closing count and the day's invoices on this device. */
import type { TillContext } from '../domain/context';
import { money, num } from '../lib/money';
import { printHtml } from './receipt';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));
const when = (iso: unknown) => new Date(String(iso ?? Date.now())).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function eodHtml(ctx: TillContext, countId: string): string {
  const count = ctx.store.byId('cash_count__c', countId);
  if (!count) throw new Error('End of Day not found on this till');
  const day = String(count.counted_at__c ?? '').slice(0, 10);
  const invoices = (type: string) => ctx.store.list('Invoice', { InvoiceType: type, InvoiceDate: day }).filter(invoice => invoice.Status !== 'Cancelled');
  const sales = invoices('INV'), refunds = invoices('SRN');
  const total = (rows: Array<Record<string, unknown>>, field: string) => rows.reduce((sum, row) => sum + num(row[field]), 0);
  const row = (label: string, value: string) => `<tr><td>${label}</td><td class="r">${value}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:12px/1.4 monospace;width:72mm;margin:0 auto;padding:4mm 0}h1{font-size:15px;text-align:center;margin:0}
    .c{text-align:center}table{width:100%;border-collapse:collapse}td.r{text-align:right}hr{border:0;border-top:1px dashed #000}
    @page{margin:0}</style></head><body>
    <h1>${escape(ctx.session.state.company.Name ?? '')}</h1><div class="c">End of Day</div><hr>
    <div>Till ${escape(count.till__c)}<br>Closed ${when(count.counted_at__c)}</div><hr>
    <table>
      ${row('Counted', money(count.counted_amount__c))}${row('Expected', money(count.expected_amount__c))}
      ${row('Difference', money(count.difference__c))}${row('Card counted', money(count.card_counted_amount__c))}
    </table><hr>
    <table>
      ${row(`Sales (${sales.length})`, money(total(sales, 'Total')))}${row(`Refunds (${refunds.length})`, money(total(refunds, 'Total')))}
      ${row('Discounts', money(total(sales, 'DiscountAmount')))}${row('VAT', money(total(sales, 'TaxAmount')))}
    </table>
    ${count.close_notes__c ? `<hr><div>Notes: ${escape(count.close_notes__c)}</div>` : ''}<hr>
    <div class="c">Printed ${when(new Date().toISOString())}</div></body></html>`;
}

export const printEod = (ctx: TillContext, countId: string) => printHtml(eodHtml(ctx, countId));
