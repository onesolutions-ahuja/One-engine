/** Catalogue set-up at the till: products, categories, option groups and options, kitchen sections, gift cards. */
import { findGiftCard, giftCardBalance } from './payment';
import { blank, now, num, today } from '../lib/money';
import type { Row } from '../lib/store';
import { recalc } from './cart';
import { TillMessage, type TillContext } from './context';

const orNull = (text: string) => (text.trim() ? text.trim() : null);
const numOrNull = (text: string) => (text.trim() ? Number(text) : null);
const keepText = (text: string, old: unknown) => (text.trim() ? text.trim() : old ?? null);
const keepNum = (text: string, old: unknown) => (text.trim() ? Number(text) : old ?? null);

// ---- products -------------------------------------------------------------------------------
export type ProductForm = {
  Name: string; Price: string; Barcode: string; SKU: string; Cost: string; ReorderLevel: string; Description: string;
  Category: string; KitchenSection: string; VATRate: string; DepositAmount: string;
};
export const emptyProduct = (): ProductForm => ({ Name: '', Price: '', Barcode: '', SKU: '', Cost: '', ReorderLevel: '', Description: '', Category: '', KitchenSection: '', VATRate: '', DepositAmount: '' });
export const productForm = (row: Row): ProductForm => {
  const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
  return { Name: text(row.Name), Price: text(row.Price), Barcode: text(row.Barcode), SKU: text(row.SKU), Cost: text(row.Cost), ReorderLevel: text(row.ReorderLevel),
    Description: text(row.Description), Category: text(row.Category), KitchenSection: text(row.KitchenSection), VATRate: text(row.VATRate), DepositAmount: text(row.DepositAmount) };
};

/** Add (no `id`) or change a product. When changing, a blank box keeps the old value. */
export async function saveProduct(ctx: TillContext, id: string | null, form: ProductForm): Promise<void> {
  if (!id && !form.Name.trim()) throw new TillMessage('Enter a name');
  for (const field of ['Price', 'Cost', 'ReorderLevel', 'VATRate', 'DepositAmount'] as const)
    if (form[field].trim() && !Number.isFinite(Number(form[field]))) throw new TillMessage(field + ' must be a number');
  await ctx.store.transaction(id ? 'Edit product' : 'Add product', tx => {
    if (!id) {
      tx.create('Product', {
        Name: form.Name.trim(), Price: form.Price.trim() ? Number(form.Price) : 0, Barcode: orNull(form.Barcode), SKU: orNull(form.SKU),
        Cost: numOrNull(form.Cost), ReorderLevel: numOrNull(form.ReorderLevel), Description: orNull(form.Description), Category: orNull(form.Category),
        KitchenSection: orNull(form.KitchenSection), VATRate: numOrNull(form.VATRate), DepositAmount: numOrNull(form.DepositAmount), Active: true, AvailableOnPOS: true,
      });
      return;
    }
    const old = tx.get('Product', { Id: id });
    if (!old) throw new TillMessage('Product not found');
    tx.update('Product', id, {
      Name: keepText(form.Name, old.Name), Price: keepNum(form.Price, old.Price), Barcode: keepText(form.Barcode, old.Barcode), SKU: keepText(form.SKU, old.SKU),
      Cost: keepNum(form.Cost, old.Cost), ReorderLevel: keepNum(form.ReorderLevel, old.ReorderLevel), Description: keepText(form.Description, old.Description),
      Category: keepText(form.Category, old.Category), KitchenSection: keepText(form.KitchenSection, old.KitchenSection),
      VATRate: keepNum(form.VATRate, old.VATRate), DepositAmount: keepNum(form.DepositAmount, old.DepositAmount),
    });
  });
}

/** Switch a product on or off (an inactive product is not shown on the till). */
export const toggleProductActive = (ctx: TillContext, product: Row) =>
  ctx.store.transaction('Product on/off', tx => { tx.update('Product', product.Id, { Active: product.Active === false }); });

// ---- categories -----------------------------------------------------------------------------
export type CategoryForm = { Name: string; SortOrder: string; KitchenSection: string; AvailableOnPOS: boolean };
export const emptyCategory = (): CategoryForm => ({ Name: '', SortOrder: '', KitchenSection: '', AvailableOnPOS: true });
export const categoryForm = (row: Row): CategoryForm => ({
  Name: String(row.Name ?? ''), SortOrder: row.SortOrder === null || row.SortOrder === undefined ? '' : String(row.SortOrder),
  KitchenSection: String(row.KitchenSection ?? ''), AvailableOnPOS: row.AvailableOnPOS !== false,
});
export async function saveCategory(ctx: TillContext, id: string | null, form: CategoryForm): Promise<void> {
  if (!id && !form.Name.trim()) throw new TillMessage('Enter a name');
  await ctx.store.transaction(id ? 'Edit category' : 'Add category', tx => {
    if (!id) {
      tx.create('ProductCategory', { Name: form.Name.trim(), SortOrder: numOrNull(form.SortOrder), KitchenSection: orNull(form.KitchenSection), Active: true, AvailableOnPOS: form.AvailableOnPOS });
      return;
    }
    const old = tx.get('ProductCategory', { Id: id });
    if (!old) throw new TillMessage('Category not found');
    tx.update('ProductCategory', id, {
      Name: keepText(form.Name, old.Name), SortOrder: keepNum(form.SortOrder, old.SortOrder),
      KitchenSection: keepText(form.KitchenSection, old.KitchenSection), AvailableOnPOS: form.AvailableOnPOS,
    });
  });
}

// ---- option groups, options, kitchen sections -----------------------------------------------
export async function addOptionGroup(ctx: TillContext, name: string): Promise<void> {
  if (blank(name.trim())) throw new TillMessage('Enter a group name');
  await ctx.store.transaction('Add option group', tx => { tx.create('ProductOptionGroup', { Name: name.trim(), Active: true }); });
}
export const removeOptionGroup = (ctx: TillContext, id: string) =>
  ctx.store.transaction('Remove option group', tx => { tx.remove('ProductOptionGroup', id); });

export async function addOption(ctx: TillContext, groupId: string | undefined, name: string, price: string): Promise<void> {
  if (!groupId || blank(name.trim())) throw new TillMessage('Pick a group on the left and enter an option name');
  await ctx.store.transaction('Add option', tx => {
    tx.create('ProductOption', { Name: name.trim(), AdditionalPrice: price.trim() ? Number(price) || 0 : 0, OptionGroup: groupId, Active: true });
  });
}
export const removeOption = (ctx: TillContext, id: string) =>
  ctx.store.transaction('Remove option', tx => { tx.remove('ProductOption', id); });

export async function addKitchenSection(ctx: TillContext, name: string): Promise<void> {
  if (blank(name.trim())) throw new TillMessage('Enter a section name');
  await ctx.store.transaction('Add kitchen section', tx => { tx.create('KitchenSection', { Name: name.trim(), Active: true }); });
}
export const removeKitchenSection = (ctx: TillContext, id: string) =>
  ctx.store.transaction('Remove kitchen section', tx => { tx.remove('KitchenSection', id); });

// ---- gift cards -----------------------------------------------------------------------------
/** A 12-digit code and a 4-digit PIN made on this till (the server's own card number is not known offline). */
const newCode = (): string => Array.from({ length: 12 }, () => Math.floor(Math.random() * 10)).join('');
const newPin = (): string => String(1000 + Math.floor(Math.random() * 9000));

const addMonths = (months: number): string => { const date = new Date(); date.setMonth(date.getMonth() + months); return date.toISOString().slice(0, 10); };

/** A batch of 1 to 500 cards of the same value ("Gift card bonus" in the ledger). Returns how many. */
export async function createGiftCardBatch(ctx: TillContext, count: string, value: string, name: string, productId: string, months: string): Promise<number> {
  const how = Math.trunc(Number(count));
  if (!count.trim() || !value.trim() || !name.trim() || !(how >= 1) || how > 500 || !(Number(value) > 0)) throw new TillMessage('Enter how many (1-500), value and batch name');
  await ctx.store.transaction('Gift card batch ' + name.trim(), tx => {
    for (let index = 0; index < how; index++) {
      const card = tx.create('GiftCard', {
        Name: name.trim(), Status: 'Active', Product: productId || null, InitialValue: Number(value), Pin: newPin(), OfflineCode: newCode(),
        ExpiryDate: months.trim() ? addMonths(Number(months)) : null,
      });
      tx.create('CashLedger', { Name: 'Gift card bonus', Direction: 'IN', Amount: Number(value), Method: 'Gift card', GiftCard: card.Id, TransactionDate: now(), SourceApp: 'OneTill' });
    }
  });
  return how;
}

export const setGiftCardBlocked = (ctx: TillContext, id: string, blocked: boolean) =>
  ctx.store.transaction(blocked ? 'Block gift card' : 'Unblock gift card', tx => { tx.update('GiftCard', id, { Status: blocked ? 'Blocked' : 'Active' }); });

/** What is left on a card: money in minus money out in the ledger. */
export const cardBalance = (ctx: TillContext, id: string): number => {
  const card = ctx.store.byId('GiftCard', id);
  return card ? giftCardBalance(ctx, card) : 0;
};

/** Move the balance of a card to another card (the old one is blocked, the new one activated). */
export async function moveGiftCard(ctx: TillContext, fromId: string, toCode: string): Promise<void> {
  const target = findGiftCard(ctx, toCode);
  if (!target || target.Id === fromId) throw new TillMessage('Card not found');
  // The ledger is local: only cards whose ledger is on this device can be moved.
  const amount = cardBalance(ctx, fromId);
  if (amount <= 0) throw new TillMessage('Nothing to move');
  await ctx.store.transaction('Move gift card', tx => {
    tx.create('CashLedger', { Name: 'Gift card move out', Direction: 'OUT', Amount: amount, Method: 'Gift card', GiftCard: fromId, TransactionDate: now(), SourceApp: 'OneTill' });
    tx.create('CashLedger', { Name: 'Gift card move in', Direction: 'IN', Amount: amount, Method: 'Gift card', GiftCard: target.Id, TransactionDate: now(), SourceApp: 'OneTill' });
    tx.update('GiftCard', fromId, { Status: 'Blocked' });
    tx.update('GiftCard', target.Id, { Status: 'Active' });
  });
}

/** Sell a gift card product: makes the card and puts it in the open sale (no VAT on gift cards). */
export async function sellGiftCard(ctx: TillContext, product: Row, form: { amount: string; code: string; name: string; email: string; message: string }): Promise<void> {
  const price = form.amount.trim() ? Number(form.amount) : num(product.Price);
  if (!(price > 0)) throw new TillMessage('Enter an amount');
  const key = ctx.session.state.saleKey;
  await ctx.store.transaction('Sell gift card', tx => {
    const cart = tx.get('Cart', { Status: 'Open', SessionKey: key })
      ?? tx.create('Cart', { SessionKey: key, Status: 'Open', ServiceMode: 'Takeaway', OrderType: 'Take away', Name: 'Till sale', DeviceKey: ctx.session.state.deviceKey, DeviceOnlineAt: now() });
    const card = tx.create('GiftCard', {
      Name: 'Sold at till', ...(orNull(form.code) ? { Code: orNull(form.code) } : { OfflineCode: newCode() }), Pin: newPin(), Product: product.Id,
      InitialValue: blank(product.GiftCardValue) ? price : product.GiftCardValue,
      RecipientName: orNull(form.name), RecipientEmail: orNull(form.email), Message: orNull(form.message),
    });
    tx.create('CartLine', { Cart: cart.Id, Product: product.Id, Name: product.Name, Quantity: 1, UnitPrice: price, OriginalUnitPrice: price, LineTotal: price, VatRate: 0,
      DiscountAmount: 0, session_key__c: key, Status: 'Open', DeviceKey: ctx.session.state.deviceKey, GiftCard: card.Id });
    recalc(tx, cart.Id);
  });
}
export const expired = (card: Row): boolean => !!card.ExpiryDate && String(card.ExpiryDate) < today();

/** The picture of a product: Smart Till keeps it in ImageUrl (older records may use Image). */
export const productImage = (product: Row): string => String(product.ImageUrl || product.Image || '');
/** The picture of a product by its Id ('' when unknown). */
export const productPhoto = (ctx: TillContext, productId: unknown): string => {
  const product = productId ? ctx.store.byId('Product', String(productId)) : undefined;
  return product ? productImage(product) : '';
};
