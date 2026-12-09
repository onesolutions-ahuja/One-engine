/**
 * Print a receipt from the records on this device (works offline).
 * It draws a small HTML page in a hidden frame and asks the printer to print it.
 */
import type { TillContext } from '../domain/context';
import { money, num } from '../lib/money';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));

export function receiptHtml(ctx: TillContext, invoiceId: string): string {
  const invoice = ctx.store.byId('Invoice', invoiceId);
  if (!invoice) throw new Error('Receipt not found on this till');
  const company = ctx.session.state.company;
  const lines = ctx.store.list('InvoiceLine', { Invoice: invoiceId });
  const payments = ctx.store.list('CashLedger', { Invoice: invoiceId, Direction: 'IN' });
  const refund = invoice.InvoiceType === 'SRN';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:12px/1.35 monospace;width:72mm;margin:0 auto;padding:4mm 0}
    h1{font-size:15px;text-align:center;margin:0 0 2px}.c{text-align:center}
    table{width:100%;border-collapse:collapse}td.r{text-align:right}hr{border:0;border-top:1px dashed #000}
    .big td{font-size:14px;font-weight:bold}@page{margin:0}</style></head><body>
    <h1>${escape(company.Name ?? company.CompanyName ?? '')}</h1>
    <div class="c">${escape(company.Address ?? '')}${company.VATNumber ? '<br>VAT ' + escape(company.VATNumber) : ''}</div><hr>
    <div>${refund ? 'REFUND' : 'Receipt'} ${escape(invoice.InvoiceNumber ?? invoice.DocumentNumber ?? invoiceId.slice(-8))}<br>
    ${new Date(String(invoice.CreatedAt ?? Date.now())).toLocaleString('en-GB')} · ${escape(invoice.StaffName)}</div><hr>
    <table>${lines.map(line => `<tr><td>${num(line.Quantity)} × ${escape(line.Name)}</td><td class="r">${money(line.LineTotal)}</td></tr>`).join('')}</table><hr>
    <table>
      ${num(invoice.DiscountAmount) ? `<tr><td>Discount</td><td class="r">−${money(invoice.DiscountAmount)}</td></tr>` : ''}
      <tr class="big"><td>Total</td><td class="r">${money(invoice.Total)}</td></tr>
      <tr><td>VAT included</td><td class="r">${money(invoice.TaxAmount)}</td></tr>
      ${payments.map(payment => `<tr><td>${escape(payment.Name)}</td><td class="r">${money(payment.Amount)}</td></tr>`).join('')}
    </table><hr><div class="c">${escape(company.ReceiptMessage ?? 'Thank you')}</div></body></html>`;
}

export async function printHtml(html: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open(); doc.write(html); doc.close();
  await new Promise(resolve => setTimeout(resolve, 200));
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
}

export const printReceipt = (ctx: TillContext, invoiceId: string) => printHtml(receiptHtml(ctx, invoiceId));
