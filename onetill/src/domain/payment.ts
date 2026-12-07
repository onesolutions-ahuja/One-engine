/**
 * Taking payment and completing the sale.
 *
 * A sale is paid by one method, or split across two. Cash and "card on a separate machine"
 * work offline. The card reader, PayPal QR and gift cards check with the server, so they
 * need the internet (the cashier is told if it is not there).
 * Completing the sale writes, in ONE batch: the kitchen order (if any), the Invoice, its
 * lines, the CashLedger entries, and marks the cart Paid.
 */
import * as api from '../lib/api';
import { money, now, num, round2, today } from '../lib/money';
import { isLocalId, type Row, type Tx } from '../lib/store';
import { cartLines } from './cart';
import { TillMessage, tillOf, type TillContext } from './context';
import { checkCanTakePayment } from './drawer';
import { currentStore, takeFromShelves } from './inventory';

export type Method = 'Cash' | 'Card' | 'Card (separate machine)' | 'Gift card' | 'PayPal';
/** One part of the payment. `reference` is set once a card / QR / gift card payment is approved. */
export type Payment = { method: Method; amount: number; reference?: string };

/** Ledger method names, as the reports read them. */
const ledgerMethod = (method: Method): string =>
  method === 'Cash' ? 'Cash' : method === 'Card' || method === 'Card (separate machine)' ? 'Card' : 'Other';

/** Quick cash buttons: exact, next £1, next £10, next £50. */
export const cashChips = (total: number): number[] =>
  [...new Set([round2(total), Math.ceil(total), Math.ceil(total / 10) * 10, Math.ceil(total / 50) * 50])];

const needsApproval = (method: Method) => method === 'Card' || method === 'PayPal' || method === 'Gift card';

/** Pay by card on the connected reader: starts it, then waits up to ~50 s for the answer. */
export async function takeCardPayment(ctx: TillContext, cart: Row, amount: number): Promise<string> {
  if (!ctx.store.count('NamedDevice', { DeviceType: 'Card Reader', Active: true }))
    throw new TillMessage('No card reader connected. If the customer paid on a separate card machine, pick "Card (separate machine)"');
  const started = await online(() => api.callout<Row>('Card.StartPayment', 'Amount', amount, 'Reference', 'Sale ' + cart.Id.slice(-6)));
  for (let tries = 0; tries < 25; tries++) {
    const check = await online(() => api.callout<Row>('Card.CheckStatus', 'PaymentId', started.PaymentId, 'OrderId', started.OrderId ?? ''));
    if (check.Result === 'Paid') return String(started.PaymentId);
    if (check.Result !== 'Pending') throw new TillMessage('Card not approved. Try again');
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new TillMessage('Still waiting for the card. Tap Take payment again');
}

/** A gift card can pay up to its balance; the balance is spent when the sale completes. */
/**
 * A gift card by its number: the server's Code, or the OfflineCode a till made with no internet
 * (a card sold offline keeps working after the server gives it its own number).
 */
export function findGiftCard(source: { list(object: string): Row[] } | TillContext, code: string): Row | undefined {
  const typed = code.trim().toUpperCase();
  if (!typed) return undefined;
  const cards = 'store' in source ? source.store.list('GiftCard') : source.list('GiftCard');
  return cards.find(card =>
    [card.Code, card.OfflineCode, card.CardNumber].some(value => value != null && String(value).toUpperCase() === typed));
}

/**
 * What a card holds now. The server's Balance is a formula over the ledger (money in − out, Method
 * "Gift card"); ledger rows made on this till and not sent yet are added, so a card can't be spent twice offline.
 */
export function giftCardBalance(ctx: TillContext, card: Row): number {
  const unsent = (direction: string) => ctx.store.list('CashLedger', { GiftCard: card.Id, Method: 'Gift card', Direction: direction })
    .filter(row => isLocalId(row.Id)).reduce((sum, row) => sum + num(row.Amount), 0);
  const server = card.Balance !== undefined && card.Balance !== null ? num(card.Balance) : num(card.IncomingTotal) - num(card.OutgoingTotal);
  return round2(server + unsent('IN') - unsent('OUT'));
}

export function checkGiftCard(ctx: TillContext, code: string, amount: number): Row {
  const card = findGiftCard(ctx, code);
  if (!card) throw new TillMessage('Gift card not found');
  const expired = card.ExpiryDate && String(card.ExpiryDate) < today();
  const balance = giftCardBalance(ctx, card);
  if (card.Status !== 'Active' || expired || balance <= 0)
    throw new TillMessage("This gift card can't be used (used up, expired or cancelled)");
  if (balance < amount)
    throw new TillMessage('Card has only ' + money(balance) + '. Split: gift card ' + money(balance) + ' + another method');
  return card;
}

async function online<T>(call: () => Promise<T>): Promise<T> {
  try { return await call(); } catch (error) {
    if (error instanceof api.OfflineError) throw new TillMessage('This payment needs the internet. Take cash, or card on a separate machine.');
    throw error;
  }
}

/** Check the payments before completing (same rules and messages as Smart Till). */
export function checkPayments(cart: Row, payments: Payment[], cashGiven: number): void {
  const total = num(cart.Total);
  if (!payments.length) throw new TillMessage('Pick how the customer pays');
  if (payments.length === 2) {
    if (payments.some(payment => payment.amount <= 0)) throw new TillMessage('Enter the first amount (less than the total)');
    if (payments[0].method === payments[1].method) throw new TillMessage('Pick two different payment methods');
  }
  const paid = round2(payments.reduce((sum, payment) => sum + payment.amount, 0));
  if (paid !== round2(total)) throw new TillMessage('The payments must add up to ' + money(total));
  const cashDue = payments.filter(payment => payment.method === 'Cash').reduce((sum, payment) => sum + payment.amount, 0);
  if (cashDue > 0 && cashGiven < cashDue) throw new TillMessage('Cash given is less than ' + money(cashDue));
  const waiting = payments.find(payment => needsApproval(payment.method) && !payment.reference);
  if (waiting) throw new TillMessage('Take the ' + waiting.method + ' payment first');
}

/** Complete the sale. Returns the new Invoice Id (for the receipt). */
export async function completeSale(ctx: TillContext, cart: Row, payments: Payment[], cashGiven: number): Promise<string> {
  const drawer = checkCanTakePayment(ctx);
  if (!cartLines(ctx, cart).length) throw new TillMessage('No items in the cart');
  checkPayments(cart, payments, cashGiven);
  const split = payments.length === 2;
  const staffName = ctx.session.userName();
  const notes = split
    ? payments.map(payment => payment.method + ' ' + money(payment.amount)).join(' + ')
    : payments[0].method === 'Cash' ? 'Cash ' + money(cashGiven) : payments[0].method;

  return ctx.store.transaction('Sale ' + money(cart.Total), tx => {
    const lines = tx.list('CartLine', { Cart: cart.Id, Status: 'Open' });
    sendToKitchen(tx, cart, lines, ctx);
    const invoice = tx.create('Invoice', {
      StaffName: staffName, Cashier: ctx.session.userId(), Name: 'Till sale', InvoiceType: 'INV', Status: 'Paid',
      AmountPaid: cart.Total, InvoiceDate: today(), Customer: cart.Customer ?? null, Location: currentStore(ctx)?.Id ?? null,
      Payment_Method__c: split ? 'Split' : payments[0].method, Subtotal: cart.Subtotal,
      DiscountAmount: num(cart.discount__c), DiscountReason: cart.DiscountReason ?? null, TaxAmount: cart.Tax,
      Total: cart.Total, CurrencyCode: ctx.session.state.company.Currency ?? 'GBP', Notes: notes,
    });
    for (const payment of payments) {
      tx.create('CashLedger', {
        TillSession: drawer.Id, Name: payment.method, TransactionType: 'Receipt', Direction: 'IN', Amount: payment.amount,
        Method: ledgerMethod(payment.method), ExternalReference: payment.reference ?? '', Invoice: invoice.Id,
        TransactionDate: now(), TillId: tillOf(ctx)?.Id ?? null, SourceApp: 'OneTill',
      });
      if (payment.method === 'Gift card') spendGiftCard(tx, ctx, drawer, payment);
    }
    for (const line of lines) {
      const rate = num(line.VatRate);
      tx.create('InvoiceLine', {
        Invoice: invoice.Id, Product: line.Product ?? null, Name: line.Name, Quantity: line.Quantity,
        UnitPrice: line.UnitPrice, LineTotal: line.LineTotal, VatRate: rate, TaxAmount: round2((num(line.LineTotal) * rate) / (100 + rate)),
        DiscountAmount: num(line.DiscountAmount), DiscountReason: line.DiscountReason ?? null,
      });
      if (line.Product && num(line.Quantity) > 0) takeFromShelves(tx, ctx, String(line.Product), num(line.Quantity));
      if (line.GiftCard) activateSoldGiftCard(tx, ctx, line, invoice.Id);
      tx.update('CartLine', line.Id, { Status: 'Sold' });
    }
    tx.update('Cart', cart.Id, {
      Status: 'Paid', PaymentStatus: 'Paid', Invoice: invoice.Id, amount_tendered__c: cashGiven,
      DeviceKey: ctx.session.state.deviceKey,
    });
    return invoice.Id;
  });
}

function spendGiftCard(tx: Tx, ctx: TillContext, drawer: Row, payment: Payment): void {
  const code = String(payment.reference ?? '').replace(/^Gift card /, '');
  const card = findGiftCard(tx, code);
  if (!card) return;
  const left = round2(giftCardBalance(ctx, card) - payment.amount);
  // Balance is a server formula over these ledger rows: never written directly.
  tx.create('CashLedger', {
    TillSession: drawer.Id, Name: 'Gift card used', TransactionType: 'Adjustment', Direction: 'OUT',
    Amount: payment.amount, Method: 'Gift card', GiftCard: card.Id, TransactionDate: now(),
  });
  if (left <= 0) tx.update('GiftCard', card.Id, { Status: 'Used' });
}

/** A gift card sold in this sale becomes active, and its value goes on it (old Smart Till rule). */
function activateSoldGiftCard(tx: Tx, ctx: TillContext, line: Row, invoiceId: string): void {
  const card = tx.get('GiftCard', { Id: String(line.GiftCard) });
  if (!card) return;
  const months = num(ctx.session.state.company.GiftCardValidMonths);
  const expiry = months > 0 ? new Date(new Date().setMonth(new Date().getMonth() + months)).toISOString().slice(0, 10) : null;
  tx.update('GiftCard', card.Id, { Status: 'Active', Invoice: invoiceId, ExpiryDate: expiry });
  tx.create('CashLedger', {
    Name: 'Gift card sale', TransactionType: 'Gift card sale', Direction: 'IN', Amount: num(card.InitialValue) || num(line.LineTotal),
    Method: 'Gift card', GiftCard: card.Id, Invoice: invoiceId, Status: 'Posted', TransactionDate: now(), SourceApp: 'OneTill',
  });
}

/** Kitchen items not sent yet become one kitchen Order with a line each. */
function sendToKitchen(tx: Tx, cart: Row, lines: Row[], ctx: TillContext): void {
  const kitchen = lines.filter(line => line.KitchenStatus !== 'Sent' && ctx.store.byId('Product', line.Product)?.kitchenitem__c);
  if (!kitchen.length) return;
  const order = tx.create('Order', {
    Name: cart.Note || 'Till order', Cart: cart.Id, Source: 'Till', OrderType: cart.OrderType || 'Take away',
    ServicePoint: cart.ServicePoint ?? null, Covers: num(cart.Covers), KitchenStatus: 'New',
    Total: round2(kitchen.reduce((sum, line) => sum + num(line.LineTotal), 0)),
  });
  for (const line of kitchen) {
    tx.create('OrderLine', {
      Name: line.Name, Order: order.Id, Product: line.Product, Quantity: line.Quantity, CartLine: line.Id,
      Course: line.Course || 1, Note: line.Note ?? '', KitchenStatus: 'New',
    });
    tx.update('CartLine', line.Id, { KitchenStatus: 'Sent' });
  }
}

/** The till's last paid sale (for "Receipt"). */
export function lastInvoiceId(ctx: TillContext): string | undefined {
  const paid = ctx.store.list('Cart', { DeviceKey: ctx.session.state.deviceKey, Status: 'Paid' })
    .sort((a, b) => String(b.CreatedAt ?? b.DeviceOnlineAt).localeCompare(String(a.CreatedAt ?? a.DeviceOnlineAt)));
  return paid[0]?.Invoice ? String(paid[0].Invoice) : undefined;
}
