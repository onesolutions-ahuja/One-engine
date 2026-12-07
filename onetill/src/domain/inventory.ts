/**
 * Shelf-wise inventory of a store (Location.ShelfInventory on).
 * Places: InventoryLocation rows of Kind Main (one per store), Shelf (on the store map, RackCount racks)
 * and Rack (Shelf = its shelf, Code like "S1-A", printed as a QR sticker).
 * Stock on a rack = the sum of StockAdjustment.Quantity booked to it. Moving stock books a pair
 * (one line out, one line in) that adds up to zero, so the product's stock in the store never changes.
 * Main = the product's stock in this store less what is on this store's racks. The store's stock is
 * the server's own figure for this store (lib/app keeps the last answer); until it has one, StockLevel.
 */
import { storeStockFor } from '../lib/app';
import { now, num } from '../lib/money';
import type { Row, Tx } from '../lib/store';
import { TillMessage, tillOf, type TillContext } from './context';

export const RACK_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The store this device works in: its till's store, else the first active store. */
export function currentStore(ctx: TillContext): Row | undefined {
  const id = tillOf(ctx)?.Location;
  return (id ? ctx.store.byId('Location', String(id)) : undefined)
    ?? ctx.store.list('Location').filter(row => row.Active !== false).sort((a, b) => String(a.Name).localeCompare(String(b.Name)))[0];
}

export const shelvesOn = (store: Row | undefined): boolean => store?.ShelfInventory === true;

const places = (ctx: TillContext, storeId: string, kind: string) =>
  ctx.store.list('InventoryLocation', { Location: storeId, Kind: kind }).filter(row => row.Active !== false);
export const shelves = (ctx: TillContext, storeId: string): Row[] => places(ctx, storeId, 'Shelf').sort((a, b) => String(a.Name).localeCompare(String(b.Name), undefined, { numeric: true }));
export const racks = (ctx: TillContext, storeId: string): Row[] => places(ctx, storeId, 'Rack').sort((a, b) => String(a.Code).localeCompare(String(b.Code), undefined, { numeric: true }));
export const racksOf = (ctx: TillContext, shelfId: string): Row[] => ctx.store.list('InventoryLocation', { Shelf: shelfId, Kind: 'Rack' })
  .filter(row => row.Active !== false).sort((a, b) => String(a.Code).localeCompare(String(b.Code)));
export const mainOf = (ctx: TillContext, storeId: string): Row | undefined => places(ctx, storeId, 'Main')[0];

/** A rack found by its QR code (or typed code) in this store. */
export function rackByCode(ctx: TillContext, storeId: string, code: string): Row | undefined {
  const wanted = code.trim().toUpperCase();
  return racks(ctx, storeId).find(rack => String(rack.Code ?? '').toUpperCase() === wanted);
}

// ---- stock figures --------------------------------------------------------------------------

export const rackStock = (ctx: TillContext, productId: string, rackId: string): number =>
  ctx.store.sum('StockAdjustment', 'Quantity', { Product: productId, InventoryLocation: rackId });

/** Every rack of the store holding this product, most stock first. */
export function productRacks(ctx: TillContext, storeId: string, productId: string): Array<{ rack: Row; qty: number }> {
  return racks(ctx, storeId).map(rack => ({ rack, qty: rackStock(ctx, productId, rack.Id) }))
    .filter(row => row.qty > 0).sort((a, b) => b.qty - a.qty);
}
export const onShelves = (ctx: TillContext, storeId: string, productId: string): number =>
  productRacks(ctx, storeId, productId).reduce((total, row) => total + row.qty, 0);
/** The product's whole stock in this store: the server's store figure, else StockLevel (not read yet). */
const storeTotal = (ctx: TillContext, storeId: string, productId: string): number =>
  storeStockFor(storeId, productId) ?? num(ctx.store.byId('Product', productId)?.StockLevel);
export function mainStock(ctx: TillContext, storeId: string, productId: string): number {
  return storeTotal(ctx, storeId, productId) - onShelves(ctx, storeId, productId);
}

export type StockView = { total: number; main: number; racks: Array<{ rack: Row; shelf: string; qty: number }> };
export function stockView(ctx: TillContext, storeId: string, productId: string): StockView {
  const list = productRacks(ctx, storeId, productId).map(({ rack, qty }) => ({ rack, qty, shelf: String(ctx.store.byId('InventoryLocation', String(rack.Shelf))?.Name ?? '') }));
  return { total: storeTotal(ctx, storeId, productId), main: mainStock(ctx, storeId, productId), racks: list };
}

// ---- set-up: shelves, racks, the setting ----------------------------------------------------

function ensureMain(tx: Tx, ctx: TillContext, storeId: string): string {
  const main = tx.get('InventoryLocation', { Location: storeId, Kind: 'Main' });
  return main ? main.Id : tx.create('InventoryLocation', { Name: 'Main', Code: 'MAIN', Location: storeId, Kind: 'Main', Active: true }).Id;
}

/** Turn shelf-wise inventory on or off for a store (Main is made the first time). */
export function setShelfInventory(ctx: TillContext, storeId: string, on: boolean): Promise<void> {
  return ctx.store.transaction('Shelf inventory', tx => {
    tx.update('Location', storeId, { ShelfInventory: on });
    if (on) ensureMain(tx, ctx, storeId);
  });
}

export type ShelfForm = { name: string; racks: number; x: number; y: number; width: number; height: number };

/** Add or change a shelf; its racks follow the number asked for (codes "<shelf>-A", "<shelf>-B", ...). */
export async function saveShelf(ctx: TillContext, storeId: string, id: string | null, form: ShelfForm): Promise<string> {
  const name = form.name.trim().toUpperCase();
  const count = Math.round(form.racks);
  if (!name) throw new TillMessage('Enter a shelf number, e.g. S1');
  if (!/^[A-Z0-9]{1,8}$/.test(name)) throw new TillMessage('Shelf number: letters and digits only (up to 8)');
  if (!(count >= 1 && count <= 26)) throw new TillMessage('Racks: 1 to 26');
  if (shelves(ctx, storeId).some(row => row.Id !== id && String(row.Name).toUpperCase() === name)) throw new TillMessage('Shelf ' + name + ' already exists');
  const kept = id ? racksOf(ctx, id) : [];
  // A rack that is taken away must be empty first.
  for (const rack of kept.slice(count)) {
    const stock = ctx.store.list('StockAdjustment', { InventoryLocation: rack.Id }).reduce((total, row) => total + num(row.Quantity), 0);
    if (stock !== 0) throw new TillMessage('Rack ' + String(rack.Code) + ' still has stock. Move it back to Main first');
  }
  await ctx.store.transaction('Save shelf', tx => {
    ensureMain(tx, ctx, storeId);
    const values = { Name: name, Location: storeId, Kind: 'Shelf', RackCount: count, MapX: form.x, MapY: form.y, MapWidth: form.width, MapHeight: form.height, Active: true };
    const shelfId = id ? (tx.update('InventoryLocation', id, values), id) : tx.create('InventoryLocation', values).Id;
    for (let at = 0; at < count; at++) {
      const code = name + '-' + RACK_LETTERS[at];
      const rack = kept[at];
      if (rack) { if (rack.Code !== code) tx.update('InventoryLocation', rack.Id, { Name: code, Code: code }); }
      else tx.create('InventoryLocation', { Name: code, Code: code, Location: storeId, Kind: 'Rack', Shelf: shelfId, Active: true });
    }
    for (const rack of kept.slice(count)) tx.update('InventoryLocation', rack.Id, { Active: false });
  });
  return 'Shelf ' + name + ' saved';
}

/** A shelf moved on the map. */
export function moveShelf(ctx: TillContext, id: string, x: number, y: number): Promise<void> {
  return ctx.store.transaction('Move shelf', tx => { tx.update('InventoryLocation', id, { MapX: Math.round(x), MapY: Math.round(y) }); });
}

export async function removeShelf(ctx: TillContext, id: string): Promise<string> {
  for (const rack of racksOf(ctx, id)) {
    if (ctx.store.list('StockAdjustment', { InventoryLocation: rack.Id }).reduce((total, row) => total + num(row.Quantity), 0) !== 0)
      throw new TillMessage('Rack ' + String(rack.Code) + ' still has stock. Move it back to Main first');
  }
  await ctx.store.transaction('Remove shelf', tx => {
    tx.update('InventoryLocation', id, { Active: false });
    for (const rack of racksOf(ctx, id)) tx.update('InventoryLocation', rack.Id, { Active: false });
  });
  return 'Shelf removed';
}

// ---- moving stock ---------------------------------------------------------------------------

/** One booked move: out of one place, into another (adds up to zero). */
function bookMove(tx: Tx, ctx: TillContext, move: { product: string; store: string; from: string; to: string; qty: number; note: string }): void {
  const base = { Product: move.product, Location: move.store, AdjustmentDate: now(), User: ctx.session.userId(), Notes: move.note };
  tx.create('StockAdjustment', { ...base, Name: 'Shelf move out', InventoryLocation: move.from, Quantity: -move.qty, Reason: 'Transfer out' });
  tx.create('StockAdjustment', { ...base, Name: 'Shelf move in', InventoryLocation: move.to, Quantity: move.qty, Reason: 'Transfer in' });
}

export type MoveLine = { product: string; name: string; qty: number; rack?: string };

/**
 * Put away (Main -> rack) or move back (rack -> Main). Each line says its rack (put away falls back to `rackId`).
 */
export async function moveStock(ctx: TillContext, storeId: string, direction: 'put' | 'back', lines: MoveLine[], rackId = ''): Promise<string> {
  if (!lines.length) throw new TillMessage('Add an item first');
  const main = mainOf(ctx, storeId);
  for (const line of lines) {
    const from = direction === 'put' ? '' : line.rack ?? '';
    const available = direction === 'put' ? mainStock(ctx, storeId, line.product) : rackStock(ctx, line.product, from);
    if (!(line.qty > 0)) throw new TillMessage(line.name + ': quantity must be more than zero');
    if (line.qty > available) throw new TillMessage(line.name + ': only ' + available + ' there');
  }
  if (direction === 'put' && lines.some(line => !(line.rack || rackId))) throw new TillMessage('Scan the shelf first');
  await ctx.store.transaction(direction === 'put' ? 'Put away' : 'Move back', tx => {
    const mainId = main?.Id ?? ensureMain(tx, ctx, storeId);
    for (const line of lines) bookMove(tx, ctx, direction === 'put'
      ? { product: line.product, store: storeId, from: mainId, to: line.rack || rackId, qty: line.qty, note: 'Put away' }
      : { product: line.product, store: storeId, from: line.rack ?? '', to: mainId, qty: line.qty, note: 'Moved back' });
  });
  return (direction === 'put' ? 'Moved to shelf: ' : 'Moved back to Main: ') + lines.length + (lines.length === 1 ? ' item' : ' items');
}

/**
 * A sale takes stock off the racks (most stock first) by moving it to Main, where the sale itself
 * takes it off (Sold Qty). Returns how many had to come from Main because the racks were empty.
 */
export function takeFromShelves(tx: Tx, ctx: TillContext, productId: string, qty: number): number {
  const store = currentStore(ctx);
  if (!store || !shelvesOn(store) || !(qty > 0)) return 0;
  const product = ctx.store.byId('Product', productId);
  if (!product || product.TrackStock !== true) return 0;
  const mainId = ensureMain(tx, ctx, store.Id);
  let left = qty;
  // Read through the batch, so two lines of the same product do not take the same stock twice.
  const held = racks(ctx, store.Id).map(rack => ({ rack, qty: tx.sum('StockAdjustment', 'Quantity', { Product: productId, InventoryLocation: rack.Id }) }))
    .filter(row => row.qty > 0).sort((a, b) => b.qty - a.qty);
  for (const { rack, qty: there } of held) {
    if (left <= 0) break;
    const take = Math.min(there, left);
    bookMove(tx, ctx, { product: productId, store: store.Id, from: rack.Id, to: mainId, qty: take, note: 'Sold from shelf' });
    left -= take;
  }
  return left;
}

/** For the till: would selling one more of this product come from Main (not moved to a shelf)? */
export function comesFromMain(ctx: TillContext, productId: string, inCart: number): boolean {
  const store = currentStore(ctx);
  const product = ctx.store.byId('Product', productId);
  if (!store || !shelvesOn(store) || product?.TrackStock !== true) return false;
  return onShelves(ctx, store.Id, productId) < inCart;
}
