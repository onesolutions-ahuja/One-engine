/**
 * The sale on screen: adding items, quantities, discounts, holding and clearing.
 * Records: Cart (one open per till sale key) and CartLine.
 */
import { blank, now, num, round2 } from '../lib/money';
import type { Row, Tx } from '../lib/store';
import { TillMessage, type TillContext } from './context';

const OPEN = 'Open';

/** The open sale of this till, if there is one. */
export function openCart(ctx: TillContext): Row | undefined {
  return ctx.store.get('Cart', { Status: OPEN, SessionKey: ctx.session.state.saleKey });
}
export function cartLines(ctx: TillContext, cart: Row | undefined, status = OPEN): Row[] {
  return cart ? ctx.store.list('CartLine', { Cart: cart.Id, Status: status }) : [];
}

function ensureCart(tx: Tx, ctx: TillContext): Row {
  const key = ctx.session.state.saleKey;
  return tx.get('Cart', { Status: OPEN, SessionKey: key }) ?? tx.create('Cart', {
    SessionKey: key, Status: OPEN, ServiceMode: 'Takeaway', OrderType: 'Take away', Name: 'Till sale',
    DeviceKey: ctx.session.state.deviceKey, DeviceOnlineAt: now(),
  });
}

/**
 * Work out the cart's totals again from its open lines.
 * Discount: a % of the subtotal, or a fixed amount (never more than the subtotal).
 * VAT is inside the prices: line × rate / (100 + rate), scaled down by the cart discount.
 */
export function recalc(tx: Tx, cartId: string): void {
  const cart = tx.get('Cart', { Id: cartId });
  if (!cart) return;
  const lines = tx.list('CartLine', { Cart: cartId, Status: OPEN });
  const subtotal = round2(lines.reduce((sum, line) => sum + num(line.LineTotal), 0));
  const percent = num(cart.DiscountPercent);
  const discount = percent > 0 ? round2((subtotal * percent) / 100) : Math.min(num(cart.discount__c), subtotal);
  const total = Math.max(0, round2(subtotal - discount));
  const share = subtotal > 0 ? total / subtotal : 0;
  const vat = lines.reduce((sum, line) => {
    const rate = num(line.VatRate);
    return sum + (num(line.LineTotal) * rate) / (100 + rate);
  }, 0);
  tx.update('Cart', cartId, { Subtotal: subtotal, discount__c: discount, Total: total, Tax: round2(vat * share) });
}

/** What tapping a product needs first: a typed price or weight, or nothing. */
export const needsPrice = (product: Row): boolean =>
  !!(product.VariablePrice || product.SellByWeight || product.SoldByWeight);

/** Add one of a product (tap or scan). `price` is given for a typed-price or weighed item. */
export async function addProduct(ctx: TillContext, product: Row, price?: number): Promise<void> {
  if (product.ItemType === 'Gift card') throw new TillMessage('Sell gift cards from the Gift card button');
  if (needsPrice(product) && price === undefined) throw new TillMessage('Enter the price first');
  await ctx.store.transaction('Add ' + String(product.Name ?? 'item'), tx => {
    const cart = ensureCart(tx, ctx);
    const unit = price ?? num(product.Price);
    const vat = blank(product.VATRate ?? product.VatRate) ? 20 : num(product.VATRate ?? product.VatRate);
    addOrBump(tx, ctx, cart, { Product: product.Id, Name: product.Name, UnitPrice: unit, VatRate: vat },
      price === undefined ? { Product: product.Id } : null);
    const deposit = num(product.DepositAmount);
    if (deposit > 0)
      addOrBump(tx, ctx, cart, { Name: 'Deposit: ' + String(product.Name ?? ''), UnitPrice: deposit, VatRate: 0 },
        { Name: 'Deposit: ' + String(product.Name ?? '') });
    recalc(tx, cart.Id);
  });
}

/** A one-off item with a typed name and price ("Misc item"). */
export async function addMiscItem(ctx: TillContext, name: string, price: number, vatRate = 20): Promise<void> {
  if (!(price > 0)) throw new TillMessage('Enter a price');
  await ctx.store.transaction('Misc item', tx => {
    const cart = ensureCart(tx, ctx);
    addOrBump(tx, ctx, cart, { Name: name || 'Misc item', UnitPrice: price, VatRate: vatRate }, null);
    recalc(tx, cart.Id);
  });
}

/** Add a line, or add 1 to the same open line (`sameAs` says what makes it the same; null = always new). */
function addOrBump(tx: Tx, ctx: TillContext, cart: Row, line: Record<string, unknown>, sameAs: Record<string, unknown> | null): void {
  const existing = sameAs ? tx.get('CartLine', { Cart: cart.Id, Status: OPEN, ...sameAs }) : undefined;
  if (existing) {
    const quantity = num(existing.Quantity) + 1;
    tx.update('CartLine', existing.Id, { Quantity: quantity, LineTotal: round2(quantity * num(existing.UnitPrice)) });
    return;
  }
  const unit = num(line.UnitPrice);
  tx.create('CartLine', {
    ...line, Cart: cart.Id, Quantity: 1, OriginalUnitPrice: unit, LineTotal: unit, DiscountAmount: 0,
    session_key__c: ctx.session.state.saleKey, Status: OPEN, DeviceKey: ctx.session.state.deviceKey,
  });
}

/** Scan or type a barcode: the product, or a message. Returns the product when a price is needed. */
export async function scan(ctx: TillContext, code: string): Promise<Row | undefined> {
  const product = ctx.store.get('Product', { Barcode: code.trim() });
  if (!product) throw new TillMessage('No product with barcode ' + code);
  if (needsPrice(product)) return product;
  await addProduct(ctx, product);
  return undefined;
}

/** +1 / −1 on a line (−1 on the last one removes it). */
export async function changeQuantity(ctx: TillContext, lineId: string, by: 1 | -1): Promise<void> {
  await ctx.store.transaction('Change quantity', tx => {
    const line = tx.get('CartLine', { Id: lineId });
    if (!line) return;
    const quantity = num(line.Quantity) + by;
    if (quantity <= 0) tx.remove('CartLine', lineId);
    else {
      const total = round2(quantity * num(line.UnitPrice));
      const full = round2(quantity * num(blank(line.OriginalUnitPrice) ? line.UnitPrice : line.OriginalUnitPrice));
      tx.update('CartLine', lineId, { Quantity: quantity, LineTotal: total, DiscountAmount: round2(full - total) });
    }
    recalc(tx, String(line.Cart));
  });
}

export async function removeLine(ctx: TillContext, lineId: string): Promise<void> {
  await ctx.store.transaction('Remove item', tx => {
    const line = tx.get('CartLine', { Id: lineId });
    if (!line) return;
    tx.remove('CartLine', lineId);
    recalc(tx, String(line.Cart));
  });
}

/** Staff discount limit: the discounts this user gave today (invoices) must stay under it. */
export function checkDiscountAllowed(ctx: TillContext): void {
  const limit = ctx.session.state.staff?.discountLimit;
  if (limit === null || limit === undefined) return;
  const given = ctx.store.sum('Invoice', 'DiscountAmount', { Cashier: ctx.session.userId(), InvoiceDate: new Date().toISOString().slice(0, 10) });
  if (given >= limit) throw new TillMessage("You have reached today's discount limit");
}

export type Discount = { percent?: number; amount?: number; reason: string };

/** A discount on the whole sale (lineId omitted) or on one line. Percent 0–100, or an amount. */
export async function applyDiscount(ctx: TillContext, discount: Discount, lineId?: string): Promise<void> {
  if (!discount.reason) throw new TillMessage('Pick a reason first');
  const percent = num(discount.percent), amount = num(discount.amount);
  if (!percent && !amount) throw new TillMessage('Enter a % or an amount');
  if (percent < 0 || percent > 100) throw new TillMessage('Percent must be 0 to 100');
  checkDiscountAllowed(ctx);
  await ctx.store.transaction('Discount', tx => {
    if (lineId) {
      const line = tx.get('CartLine', { Id: lineId });
      if (!line) return;
      const original = num(blank(line.OriginalUnitPrice) ? line.UnitPrice : line.OriginalUnitPrice);
      const unit = percent ? round2(original * (1 - percent / 100)) : Math.max(0, round2(original - amount));
      const quantity = num(line.Quantity);
      tx.update('CartLine', lineId, {
        OriginalUnitPrice: original, UnitPrice: unit, LineTotal: round2(unit * quantity),
        DiscountAmount: round2((original - unit) * quantity), DiscountReason: discount.reason,
      });
      recalc(tx, String(line.Cart));
      return;
    }
    const cart = openCart(ctx);
    if (!cart || !cartLines(ctx, cart).length) throw new TillMessage('No items in the cart');
    tx.update('Cart', cart.Id, { DiscountPercent: percent, discount__c: percent ? 0 : amount, DiscountReason: discount.reason });
    recalc(tx, cart.Id);
  });
}

/** Take the discount off again (the sale, or one line). */
export async function clearDiscount(ctx: TillContext, lineId?: string): Promise<void> {
  await ctx.store.transaction('Remove discount', tx => {
    if (lineId) {
      const line = tx.get('CartLine', { Id: lineId });
      if (!line) return;
      const unit = num(blank(line.OriginalUnitPrice) ? line.UnitPrice : line.OriginalUnitPrice);
      tx.update('CartLine', lineId, { UnitPrice: unit, LineTotal: round2(unit * num(line.Quantity)), DiscountAmount: 0, DiscountReason: null });
      recalc(tx, String(line.Cart));
      return;
    }
    const cart = openCart(ctx);
    if (!cart) return;
    tx.update('Cart', cart.Id, { DiscountPercent: 0, discount__c: 0, DiscountReason: null });
    recalc(tx, cart.Id);
  });
}

/** Park the sale ("Held 14:05") so another can start. */
export async function holdSale(ctx: TillContext): Promise<void> {
  const cart = openCart(ctx);
  if (!cart || !cartLines(ctx, cart).length) throw new TillMessage('No items in the cart');
  const time = new Date().toTimeString().slice(0, 5);
  await ctx.store.transaction('Hold sale', tx => {
    tx.update('Cart', cart.Id, {
      Status: 'Held', HeldAt: now(), HoldLabel: (blank(cart.Note) ? 'Held' : String(cart.Note)) + ' ' + time,
      HoldReference: cart.Id.slice(-4),
    });
    for (const line of tx.list('CartLine', { Cart: cart.Id, Status: OPEN })) tx.update('CartLine', line.Id, { Status: 'Held' });
  });
}

export const heldSales = (ctx: TillContext): Row[] =>
  ctx.store.list('Cart', { Status: 'Held', DeviceKey: ctx.session.state.deviceKey })
    .sort((a, b) => String(b.HeldAt).localeCompare(String(a.HeldAt)));

/** Bring a held sale back (the current one is held first, if it has items). */
export async function resumeSale(ctx: TillContext, cartId: string): Promise<void> {
  const current = openCart(ctx);
  if (current && cartLines(ctx, current).length) await holdSale(ctx);
  await ctx.store.transaction('Resume sale', tx => {
    if (current && !tx.count('CartLine', { Cart: current.Id })) tx.remove('Cart', current.Id);
    tx.update('Cart', cartId, { Status: OPEN, SessionKey: ctx.session.state.saleKey });
    for (const line of tx.list('CartLine', { Cart: cartId, Status: 'Held' }))
      tx.update('CartLine', line.Id, { Status: OPEN, session_key__c: ctx.session.state.saleKey });
  });
}

/** Clear the sale: its lines go, the cart is kept as Voided (for the audit). */
export async function voidSale(ctx: TillContext): Promise<void> {
  const cart = openCart(ctx);
  if (!cart) return;
  await ctx.store.transaction('Clear sale', tx => {
    for (const line of tx.list('CartLine', { Cart: cart.Id, Status: OPEN })) tx.remove('CartLine', line.Id);
    tx.update('Cart', cart.Id, { Status: 'Voided', Subtotal: 0, Total: 0 });
  });
}

export async function setCustomer(ctx: TillContext, customerId: string | null): Promise<void> {
  await ctx.store.transaction('Customer', tx => {
    const cart = ensureCart(tx, ctx);
    tx.update('Cart', cart.Id, { Customer: customerId });
  });
}

/** True when the sale has an age-restricted item and nobody has checked the customer's age. */
export function needsAgeCheck(ctx: TillContext, cart: Row): boolean {
  if (cart.age_verified__c) return false;
  return cartLines(ctx, cart).some(line => !!ctx.store.byId('Product', line.Product)?.AgeRestricted);
}

export async function confirmAge(ctx: TillContext, cartId: string): Promise<void> {
  await ctx.store.transaction('Age checked', tx => { tx.update('Cart', cartId, { age_verified__c: true }); });
}
