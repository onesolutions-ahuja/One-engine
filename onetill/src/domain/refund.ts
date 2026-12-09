/**
 * Refunds.
 * - Refund tab: a "Refund" cart whose lines have Status "Refund" (negative = returned, positive = new goods
 *   in an exchange). Paid back as customer credit or a new gift card.
 * - Past sale: refund lines of a sale on this till, with a manager PIN.
 * Both write a Refund invoice (InvoiceType SRN) with Return lines.
 */
import * as api from '../lib/api';
import { money, now, num, round2, today } from '../lib/money';
import type { Row, Tx } from '../lib/store';
import { TillMessage, tillOf, type TillContext } from './context';
import { checkCanTakePayment } from './drawer';
import { currentStore } from './inventory';

const REFUND = 'Refund';
export type RefundMethod = 'Customer credit' | 'Gift card';
export const REFUND_REASONS = ['Faulty', 'Wrong item', 'Changed mind', 'Damaged', 'Other'];

const vatOf = (row: Row): number => (row.VatRate === undefined || row.VatRate === null || row.VatRate === '' ? 20 : num(row.VatRate));
/** VAT inside a gross amount. */
const vatIn = (gross: number, rate: number): number => (gross * rate) / (100 + rate);

export function refundCart(ctx: TillContext): Row | undefined {
  return ctx.store.get('Cart', { Status: REFUND, SessionKey: ctx.session.state.saleKey });
}
export const refundLines = (ctx: TillContext, cart: Row | undefined): Row[] =>
  cart ? ctx.store.list('CartLine', { Cart: cart.Id, Status: REFUND }) : [];
export const isReturned = (line: Row): boolean => num(line.LineTotal) < 0;

function ensureRefundCart(tx: Tx, ctx: TillContext): Row {
  const key = ctx.session.state.saleKey;
  return tx.get('Cart', { Status: REFUND, SessionKey: key })
    ?? tx.create('Cart', { SessionKey: key, Status: REFUND, Name: 'Refund', DeviceKey: ctx.session.state.deviceKey });
}

function mustBeAllowed(ctx: TillContext): void {
  if (!ctx.session.can('Till.Refund')) throw new TillMessage("You can't give refunds. Ask a manager.");
}

// ---- building the refund --------------------------------------------------------------------

/** Find a sale by invoice number (sales kept on this till). Throws if it cannot be refunded. */
export function findInvoice(ctx: TillContext, number: string): Row {
  const text = number.trim();
  const found = ctx.store.get('Invoice', { InvoiceNumber: text }) ?? ctx.store.get('Invoice', { DocumentNumber: text });
  if (!found) throw new TillMessage('No sale found for ' + text);
  checkRefundable(found);
  const days = ctx.session.state.company.RefundDays;
  if (days !== undefined && days !== null && days !== '') {
    const last = new Date(String(found.InvoiceDate)); last.setDate(last.getDate() + num(days));
    if (last.toISOString().slice(0, 10) < today()) throw new TillMessage('Refund time is over: this sale is older than ' + days + ' days');
  }
  return found;
}
function checkRefundable(invoice: Row): void {
  if (invoice.InvoiceType === 'SRN' || invoice.Status === 'Refunded' || invoice.Status === 'Cancelled')
    throw new TillMessage("This sale can't be refunded");
}

/** What of an invoice line can still be refunded (sold minus already returned; returns are negative). */
export function remainingQty(ctx: Pick<Tx, "sum">, line: Row): number {
  return num(line.Quantity) + (ctx.sum('InvoiceLine', 'Quantity', { OriginalInvoiceLine: line.Id, LineType: 'Return' }));
}
/** Price of one unit as actually paid (the sale's discount is spread over the lines). */
export function paidUnitPrice(invoice: Row, line: Row): number {
  const ratio = num(invoice.Subtotal) > 0 ? num(invoice.Total) / num(invoice.Subtotal) : 1;
  return round2((num(line.Quantity) ? num(line.LineTotal) / num(line.Quantity) : 0) * ratio);
}

/** Put every remaining line of a sale on the refund. */
export async function addInvoiceToRefund(ctx: TillContext, number: string): Promise<void> {
  const invoice = findInvoice(ctx, number);
  await ctx.store.transaction('Refund: add sale', tx => {
    const cart = ensureRefundCart(tx, ctx);
    if (cart.Invoice && cart.Invoice !== invoice.Id && tx.count('CartLine', { Cart: cart.Id, Status: REFUND }))
      throw new TillMessage('Finish or clear the refund on screen first');
    tx.update('Cart', cart.Id, { Invoice: invoice.Id });
    for (const line of tx.list('InvoiceLine', { Invoice: invoice.Id })) {
      const left = remainingQty(tx, line);
      if (left <= 0 || tx.count('CartLine', { Cart: cart.Id, OriginalInvoiceLine: line.Id })) continue;
      const price = paidUnitPrice(invoice, line);
      const product = line.Product ? tx.get('Product', { Id: line.Product as string }) : undefined;
      tx.create('CartLine', {
        VatRate: product ? vatOf(product) : 20, Cart: cart.Id, Product: line.Product ?? null, Name: line.Name, Quantity: -left,
        UnitPrice: price, LineTotal: -(left * price), DiscountAmount: 0, session_key__c: ctx.session.state.saleKey,
        Status: REFUND, OriginalInvoiceLine: line.Id, ReturnToStock: true, DeviceKey: ctx.session.state.deviceKey,
      });
    }
  });
}

/** A product being returned (tap or barcode): one unit, negative. A positive one (exchange) comes via `addNewGoods`. */
export async function addReturnedProduct(ctx: TillContext, product: Row): Promise<void> {
  await ctx.store.transaction('Refund: add item', tx => {
    const cart = ensureRefundCart(tx, ctx);
    tx.create('CartLine', {
      VatRate: vatOf(product), Cart: cart.Id, Product: product.Id, Name: product.Name, Quantity: -1, UnitPrice: product.Price,
      LineTotal: -num(product.Price), DiscountAmount: 0, session_key__c: ctx.session.state.saleKey, Status: REFUND,
      ReturnToStock: true, DeviceKey: ctx.session.state.deviceKey,
    });
  });
}
export async function addReturnedByBarcode(ctx: TillContext, barcode: string): Promise<void> {
  const product = ctx.store.get('Product', { Barcode: barcode.trim() });
  if (!product) throw new TillMessage('No product with barcode ' + barcode);
  await addReturnedProduct(ctx, product);
}

/** New goods taken in exchange (a positive line). */
export async function addNewGoods(ctx: TillContext, product: Row): Promise<void> {
  await ctx.store.transaction('Refund: exchange item', tx => {
    const cart = ensureRefundCart(tx, ctx);
    tx.create('CartLine', {
      VatRate: vatOf(product), Cart: cart.Id, Product: product.Id, Name: product.Name, Quantity: 1, UnitPrice: product.Price,
      LineTotal: product.Price, DiscountAmount: 0, session_key__c: ctx.session.state.saleKey, Status: REFUND,
      DeviceKey: ctx.session.state.deviceKey,
    });
  });
}

/** + / − on a refund line. The line goes when its quantity reaches 0. */
export async function changeRefundQty(ctx: TillContext, lineId: string, delta: number): Promise<void> {
  await ctx.store.transaction('Refund: quantity', tx => {
    const line = tx.get('CartLine', { Id: lineId });
    if (!line) return;
    const quantity = num(line.Quantity) + delta;
    if (quantity === 0) tx.remove('CartLine', lineId);
    else tx.update('CartLine', lineId, { Quantity: quantity, LineTotal: round2(quantity * num(line.UnitPrice)) });
  });
}
export const removeRefundLine = (ctx: TillContext, lineId: string) =>
  ctx.store.transaction('Refund: remove item', tx => tx.remove('CartLine', lineId));

export const setReturnToStock = (ctx: TillContext, lineId: string, back: boolean) =>
  ctx.store.transaction('Refund: back to stock', tx => { tx.update('CartLine', lineId, { ReturnToStock: back }); });

export async function setLineReason(ctx: TillContext, lineId: string | undefined, reason: string): Promise<void> {
  if (!lineId) throw new TillMessage('Tap a returned line first');
  await ctx.store.transaction('Refund: reason', tx => { tx.update('CartLine', lineId, { RefundReason: reason }); });
}
export async function applyReasonToAll(ctx: TillContext, reason: string): Promise<void> {
  if (!reason) throw new TillMessage('Pick a reason first');
  await ctx.store.transaction('Refund: reason for all', tx => {
    for (const line of refundLines(ctx, refundCart(ctx))) if (isReturned(line)) tx.update('CartLine', line.Id, { RefundReason: reason });
  });
}
export async function setRefundCustomer(ctx: TillContext, customerId: string | null): Promise<void> {
  await ctx.store.transaction('Refund: customer', tx => {
    const cart = ensureRefundCart(tx, ctx);
    tx.update('Cart', cart.Id, { Customer: customerId });
  });
}
export async function clearRefund(ctx: TillContext): Promise<void> {
  await ctx.store.transaction('Refund: clear', tx => {
    const cart = tx.get('Cart', { Status: REFUND, SessionKey: ctx.session.state.saleKey });
    if (!cart) return;
    tx.list('CartLine', { Cart: cart.Id }).forEach(line => tx.remove('CartLine', line.Id));
    tx.remove('Cart', cart.Id);
  });
}

// ---- totals and the check before paying back ------------------------------------------------

export type RefundTotals = { returned: number; returnedVat: number; newGoods: number; newVat: number; credit: number };
export function refundTotals(lines: Row[]): RefundTotals {
  const totals = { returned: 0, returnedVat: 0, newGoods: 0, newVat: 0, credit: 0 };
  for (const line of lines) {
    const total = num(line.LineTotal), vat = vatIn(total, vatOf(line));
    if (total < 0) { totals.returned -= total; totals.returnedVat += vat; } else { totals.newGoods += total; totals.newVat += vat; }
  }
  totals.credit = round2(totals.returned - totals.newGoods);
  return totals;
}

/** The checks behind "Refund to customer credit" / "Refund to gift card". Returns the cart to confirm. */
export async function startRefund(ctx: TillContext, method: RefundMethod): Promise<Row> {
  const cart = refundCart(ctx);
  const lines = refundLines(ctx, cart);
  const returned = lines.filter(isReturned);
  if (!cart || refundTotals(lines).returned <= 0) throw new TillMessage('Add the items being returned');
  if (method === 'Customer credit' && !cart.Customer) throw new TillMessage('Pick the customer first');
  if (returned.some(line => !line.RefundReason)) throw new TillMessage('Pick a reason for every returned item');
  mustBeAllowed(ctx);
  await ctx.store.transaction('Refund: method', tx => { tx.update('Cart', cart.Id, { payment_method__c: method }); });
  return cart;
}

// ---- confirm: write the refund --------------------------------------------------------------

/** A 12-digit code made on this till (the server's own number is not known offline). */
const newGiftCode = (): string => Array.from({ length: 12 }, () => Math.floor(Math.random() * 10)).join('');
const newPin = (): string => String(1000 + Math.floor(Math.random() * 9000));

export type RefundDone = { invoiceId: string; giftCard?: { code: string; pin: string } };

/** Confirm the refund: Refund invoice + return lines, stock, credit or gift card, exchange sale, close the cart. One batch. */
export async function completeRefund(ctx: TillContext, cartId: string): Promise<RefundDone> {
  mustBeAllowed(ctx);
  const cart = ctx.store.byId('Cart', cartId);
  if (!cart) throw new TillMessage('Refund not found');
  const lines = refundLines(ctx, cart);
  const totals = refundTotals(lines);
  if (totals.returned <= 0) throw new TillMessage('Add the items being returned');
  const method = String(cart.payment_method__c || 'Cash');
  const original = cart.Invoice ? String(cart.Invoice) : null;
  const drawer = totals.newGoods > 0 ? checkCanTakePayment(ctx) : undefined;

  return ctx.store.transaction('Refund ' + money(totals.returned), tx => {
    const srn = tx.create('Invoice', {
      StaffName: ctx.session.userName(), Cashier: ctx.session.userId(), Name: 'Refund', InvoiceType: 'SRN', Status: 'Refunded',
      ReferenceInvoice: original, InvoiceDate: today(), Payment_Method__c: method, ReturnReason: 'Other',
      Location: currentStore(ctx)?.Id ?? null, Subtotal: -totals.returned, Total: -totals.returned, TaxAmount: round2(totals.returnedVat),
      CurrencyCode: ctx.session.state.company.Currency ?? 'GBP',
    });
    for (const line of lines.filter(isReturned)) {
      tx.create('InvoiceLine', {
        Name: line.Name, Invoice: srn.Id, OriginalInvoice: original, OriginalInvoiceLine: line.OriginalInvoiceLine ?? null,
        Product: line.Product ?? null, Quantity: line.Quantity, UnitPrice: line.UnitPrice, LineTotal: line.LineTotal,
        LineType: 'Return', RefundReason: line.RefundReason, ReturnToStock: !!line.ReturnToStock, ReturnNumber: 'Refund',
      });
      if (!line.ReturnToStock && line.Product) {
        // Not back on the shelf: record it as damaged.
        const product = tx.get('Product', { Id: line.Product as string });
        tx.create('StockAdjustment', { Product: line.Product, Quantity: line.Quantity, Reason: 'Damaged', Notes: 'Refund, not back to stock', AdjustmentDate: today(), Location: currentStore(ctx)?.Id ?? null });
        if (product) tx.update('Product', product.Id, { OpeningStock: num(product.OpeningStock) + num(line.Quantity) });
      }
      tx.update('CartLine', line.Id, { Status: 'Refunded' });
    }
    backToStockComponents(tx, ctx, srn.Id);

    if (method === 'Customer credit' && cart.Customer && totals.returned > totals.newGoods) {
      const customer = tx.get('Customer', { Id: cart.Customer as string });
      if (customer) tx.update('Customer', customer.Id, { AccountBalance: round2(num(customer.AccountBalance) - (totals.returned - totals.newGoods)) });
    }
    let giftCard: RefundDone['giftCard'];
    if (method === 'Gift card' && totals.returned > totals.newGoods) {
      const value = round2(totals.returned - totals.newGoods), code = newGiftCode(), pin = newPin();
      const days = num(ctx.session.state.company.GiftCardValidMonths);
      const expiry = days > 0 ? (() => { const d = new Date(); d.setMonth(d.getMonth() + days); return d.toISOString().slice(0, 10); })() : null;
      const card = tx.create('GiftCard', { Name: 'Refund', Status: 'Active', InitialValue: value, Pin: pin, OfflineCode: code, Invoice: srn.Id, Customer: cart.Customer ?? null, ExpiryDate: expiry });
      tx.create('CashLedger', { Name: 'Gift card refund', Direction: 'IN', Amount: value, Method: 'Gift card', GiftCard: card.Id, Invoice: srn.Id, TransactionDate: now(), SourceApp: 'OneTill' });
      giftCard = { code, pin };
    }

    // Exchange: the new goods are a normal paid sale.
    if (totals.newGoods > 0 && drawer) {
      const sale = tx.create('Invoice', {
        StaffName: ctx.session.userName(), Cashier: ctx.session.userId(), Name: 'Exchange', InvoiceType: 'INV', Status: 'Paid',
        AmountPaid: totals.newGoods, PaidDate: today(), InvoiceDate: today(), Payment_Method__c: method, Subtotal: totals.newGoods,
        Total: totals.newGoods, TaxAmount: round2(totals.newVat), CurrencyCode: ctx.session.state.company.Currency ?? 'GBP',
        Location: currentStore(ctx)?.Id ?? null, Notes: 'Exchange with a refund',
      });
      tx.create('CashLedger', {
        TillSession: drawer.Id, Name: 'Exchange payment', TransactionType: 'Receipt', Direction: 'IN', Amount: totals.newGoods, Method: method,
        Invoice: sale.Id, Status: 'Posted', TransactionDate: now(), TillId: tillOf(ctx)?.Id ?? null, SourceApp: 'OneTill', Reference: 'exchange-' + sale.Id,
      });
      for (const line of lines.filter(row => !isReturned(row))) {
        tx.create('InvoiceLine', { Invoice: sale.Id, Product: line.Product ?? null, Name: line.Name, Quantity: line.Quantity, UnitPrice: line.UnitPrice, LineTotal: line.LineTotal, LineType: 'Sale' });
        tx.update('CartLine', line.Id, { Status: 'Sold' });
      }
    }
    if (original) markOriginal(tx, original);
    tx.update('Cart', cart.Id, { Status: 'Closed' });
    return { invoiceId: srn.Id, giftCard };
  });
}

/** Products made from parts (ProductBOM): returned goods put their parts back in stock. */
function backToStockComponents(tx: Tx, ctx: TillContext, invoiceId: string): void {
  for (const bom of tx.list('ProductBOM', { Active: true })) {
    const returned = tx.sum('InvoiceLine', 'Quantity', { Invoice: invoiceId, Product: bom.Product, ReturnToStock: true });
    if (!tx.count('InvoiceLine', { Invoice: invoiceId, Product: bom.Product, ReturnToStock: true })) continue;
    const part = tx.get('Product', { Id: bom.ComponentProduct as string });
    if (!part) continue;
    const back = -num(bom.Quantity) * returned; // returned is negative, so this adds stock
    tx.create('StockAdjustment', { Name: 'Back from refund: ' + String(part.Name ?? ''), Product: part.Id, Quantity: back, Notes: 'Refund ' + invoiceId, AdjustmentDate: now(), User: ctx.session.userId() });
    tx.update('Product', part.Id, { OpeningStock: num(part.OpeningStock) + back });
  }
}

/** The sale that was refunded: "Refunded" once everything is returned, else "Part Refunded". */
function markOriginal(tx: Tx, invoiceId: string): void {
  const left = tx.sum('InvoiceLine', 'Quantity', { Invoice: invoiceId }) + tx.sum('InvoiceLine', 'Quantity', { OriginalInvoice: invoiceId, LineType: 'Return' });
  tx.update('Invoice', invoiceId, { Status: left <= 0 ? 'Refunded' : 'Part Refunded' });
}

// ---- refund from a past sale (today's sales on this till) -----------------------------------

export const todaysSales = (ctx: TillContext): Row[] =>
  ctx.store.list('Invoice', { InvoiceType: 'INV', InvoiceDate: today() })
    .sort((a, b) => String(b.CreatedAt ?? '').localeCompare(String(a.CreatedAt ?? '')));

/** Lines of a sale with how many can still be refunded. */
export function saleLines(ctx: TillContext, invoice: Row): Array<{ line: Row; left: number; unit: number }> {
  return ctx.store.list('InvoiceLine', { Invoice: invoice.Id })
    .map(line => ({ line, left: Math.max(0, remainingQty(ctx.store, line)), unit: paidUnitPrice(invoice, line) }));
}

/** `picked`: quantity per invoice line Id. Needs a manager PIN (the staff member's manager, or their own). */
export async function refundFromSale(ctx: TillContext, invoiceId: string, picked: Record<string, number>, reason: string, pin: string): Promise<string> {
  const invoice = ctx.store.byId('Invoice', invoiceId);
  if (!invoice) throw new TillMessage('Sale not found');
  checkRefundable(invoice);
  const chosen = saleLines(ctx, invoice).filter(row => (picked[row.line.Id] ?? 0) > 0);
  if (!chosen.length) throw new TillMessage('Tap the items to refund, or Select all');
  let accepted = false;
  try { accepted = await api.verifyPin(pin, String(ctx.session.state.user.managerId ?? ctx.session.userId())); } catch (error) {
    if (error instanceof api.OfflineError) throw new TillMessage('Checking the PIN needs the internet');
    throw error;
  }
  if (!accepted) throw new TillMessage('PIN not accepted');
  const taken = chosen.map(row => ({ ...row, qty: Math.min(picked[row.line.Id], row.left) }));
  const total = round2(taken.reduce((sum, row) => sum + row.qty * row.unit, 0));
  return ctx.store.transaction('Refund of ' + String(invoice.Name ?? 'sale'), tx => {
    const refund = tx.create('Invoice', {
      StaffName: ctx.session.userName(), Cashier: ctx.session.userId(), Name: 'Refund ' + String(invoice.Name ?? ''), InvoiceType: 'SRN',
      Status: 'Refunded', ReferenceInvoice: invoice.Id, Customer: invoice.Customer ?? null, InvoiceDate: today(),
      Location: currentStore(ctx)?.Id ?? null, Payment_Method__c: invoice.Payment_Method__c === 'Card' ? 'Card' : 'Cash',
      ReturnReason: reason || 'Other', Subtotal: -total, Total: -total, TaxAmount: 0,
    });
    let vat = 0;
    for (const { line, qty, unit } of taken) {
      const amount = round2(qty * unit);
      const share = num(line.LineTotal) === 0 ? 0 : num(line.TaxAmount) / num(line.LineTotal);
      vat += round2(-amount * share);
      tx.create('InvoiceLine', {
        Name: line.Name, Invoice: refund.Id, OriginalInvoice: invoice.Id, OriginalInvoiceLine: line.Id, Product: line.Product,
        Quantity: -qty, UnitPrice: line.UnitPrice, LineTotal: -amount, TaxAmount: round2(-amount * share), LineType: 'Return',
        ReturnNumber: 'Refund ' + String(invoice.Name ?? ''),
      });
    }
    markOriginal(tx, invoice.Id);
    tx.update('Invoice', refund.Id, { TaxAmount: round2(vat) });
    return refund.Id;
  });
}
