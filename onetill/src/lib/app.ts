/**
 * OneTill's single set of services: local records, sync and the session.
 * Started once in main.tsx; screens reach them through ui/hooks.ts.
 */
import type { TillContext } from '../domain/context';
import { currentStore } from '../domain/inventory';
import { renameTillCounts } from '../domain/settings';
import * as api from './api';
import { Session } from './session';
import { deviceStorage } from './storage';
import { Store } from './store';
import { Sync, type PullPlan } from './sync';

/** Every object kept on the device. Add an object here when a new screen needs it. */
export const OBJECTS = [
  'Company', 'NamedDevice', 'StaffMember', 'Product', 'ProductCategory', 'ProductOptionGroup', 'ProductOption', 'ProductBOM', 'KitchenSection',
  'Customer', 'GiftCard', 'Cart', 'CartLine', 'Invoice', 'InvoiceLine', 'CashLedger', 'cash_count__c',
  'cash_count_line__c', 'TimeEntry', 'Order', 'OrderLine', 'ServicePoint', 'StockAdjustment',
  'Location', 'InventoryLocation', 'User', 'PermissionSet', 'UserPermissionSet',
];

const storage = deviceStorage();
export const store = new Store(storage);
export const session = new Session(storage);
export const ctx: TillContext = { store, session };

/**
 * The stock each store was last told by the server (Product Id -> quantity), kept on the device.
 * A store's figure is only as fresh as the last pull; with none yet the screens show StockLevel.
 */
const STOCK_KEY = 'stock:stores';
let stockByStore: Record<string, Record<string, number>> = {};

/** What the server last said a product's stock in this store is (undefined until it has answered). */
export const storeStockFor = (storeId: string | undefined, productId: string): number | undefined =>
  storeId ? stockByStore[storeId]?.[productId] : undefined;

/** Keep one store's answer, and save it, so it is still there after the till restarts. */
export async function rememberStoreStock(storeId: string, stock: Record<string, number>): Promise<void> {
  stockByStore = { ...stockByStore, [storeId]: stock };
  await storage.set(STOCK_KEY, stockByStore);
}

/** Ask the server for this till's store. No internet: the last answer stays. */
async function refreshStoreStock(): Promise<void> {
  const storeRow = currentStore(ctx);
  if (!storeRow) return;
  try { await rememberStoreStock(storeRow.Id, await api.storeStock(storeRow.Id)); } catch (error) { console.warn('OneTill store stock:', error); }
}

const deviceKey = () => session.state.deviceKey;
/** The last 7 dates (YYYY-MM-DD): the server filter takes a list of values. */
const recentDays = () => Array.from({ length: 7 }, (_, back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10));
/** A filter on `field` for the saved records of `object` we hold (null = nothing to read). */
const ids = (object: string, field: string) => {
  const held = store.list(object).map(row => row.Id).filter(id => !id.startsWith('local-')).slice(-500);
  return held.length ? { [field]: held } : null;
};
const tillName = () => String(store.get('NamedDevice', { DeviceId: deviceKey(), DeviceType: 'POS Terminal' })?.Name ?? '');

/**
 * What is read from the server. Catalogue and people in full; sales only for this till.
 * A `where` returning null skips that read (e.g. the till is not known yet).
 */
const PLAN: PullPlan = [
  // Staff first: the sign-in screen needs them.
  { object: 'StaffMember' }, { object: 'Company' }, { object: 'NamedDevice' }, { object: 'Product' },
  { object: 'ProductCategory' }, { object: 'ProductOptionGroup' }, { object: 'ProductOption' }, { object: 'ProductBOM' }, { object: 'KitchenSection' },
  { object: 'Customer' }, { object: 'GiftCard' }, { object: 'ServicePoint' }, { object: 'Location' }, { object: 'InventoryLocation' },
  { object: 'PermissionSet' }, { object: 'UserPermissionSet' }, { object: 'User' },
  { object: 'Cart', where: () => ({ DeviceKey: deviceKey(), Status: ['Open', 'Held', 'Refund'] }) },
  { object: 'CartLine', where: () => {
    const carts = store.list('Cart').filter(cart => ['Open', 'Held', 'Refund'].includes(String(cart.Status)) && !cart.Id.startsWith('local-'));
    return carts.length ? { Cart: carts.map(cart => cart.Id) } : null;
  } },
  { object: 'cash_count__c', where: () => (tillName() ? { till__c: tillName() } : null) },
  { object: 'TimeEntry', where: () => ({ Status: 'In' }) },
  { object: 'Order', where: () => ({ KitchenStatus: ['New', 'Preparing', 'Ready'] }) },
  { object: 'OrderLine', where: () => {
    const orders = store.list('Order').filter(order => !order.Id.startsWith('local-'));
    return orders.length ? { Order: orders.map(order => order.Id) } : null;
  } },
  // The last 7 days of sales: refunds, reports and End of Day work offline on them.
  { object: 'Invoice', where: () => ({ InvoiceDate: recentDays() }) },
  { object: 'InvoiceLine', where: () => ids('Invoice', 'Invoice') },
  // Stock booked to shelf racks (shelf-wise inventory): the racks' stock is the sum of these.
  { object: 'StockAdjustment', where: () => {
    const held = store.list('InventoryLocation', { Kind: 'Rack' }).map(rack => rack.Id).filter(id => !id.startsWith('local-'));
    return held.length ? { InventoryLocation: held } : null;
  } },
  { object: 'cash_count_line__c', where: () => ids('cash_count__c', 'cash_count__c') },
  { object: 'CashLedger', where: () => ids('cash_count__c', 'TillSession') },
];

export const sync = new Sync(store, PLAN);

/** One rename at a time: the subscriber may fire again while its cash counts are being moved. */
let renaming = false;

/** A customer display on a second screen of this same device: no internet needed. */
export const isDisplay = () => typeof location !== 'undefined' && location.hash === '#display';

export async function startApp(): Promise<void> {
  await store.load(OBJECTS);
  stockByStore = (await storage.get<Record<string, Record<string, number>>>(STOCK_KEY)) ?? {};
  await session.load();
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('onetill');
  if (isDisplay()) {
    // The display only reads: the till window saves, then tells it to read again. It never syncs,
    // so a sale is never sent twice.
    if (channel) channel.onmessage = () => void store.load(OBJECTS);
    return;
  }
  store.onSaved = () => channel?.postMessage('saved');
  sync.start();
  // Fresh figures once per pull, for the store this till is in.
  let lastStockPull = '';
  sync.subscribe(() => {
    if (!sync.status.lastPull || sync.status.lastPull === lastStockPull) return;
    lastStockPull = sync.status.lastPull;
    void refreshStoreStock();
  });
  void session.refresh().catch(() => undefined);
  store.subscribe(() => {
    session.setCompany(store.list('Company')[0]);
    const till = store.get('NamedDevice', { DeviceId: deviceKey(), DeviceType: 'POS Terminal' });
    const oldId = session.state.tillId, oldName = session.state.tillName ?? '';
    const newName = String(till?.Name ?? '');
    // Only a pull from the server can show the till moved away (not this device's own saves).
    session.noteTill(till, !!sync.status.lastPull && sync.status.online);
    // The till was renamed elsewhere: its cash counts (pointed at by name) follow it once.
    if (!renaming && oldId && oldName && newName && oldName !== newName && till?.Id === oldId && sync.status.online && sync.status.lastPull) {
      renaming = true;
      void renameTillCounts(ctx, oldName, newName)
        .then(() => session.setTillName(newName))
        .catch(error => console.warn('OneTill till rename:', error))
        .finally(() => { renaming = false; });
    }
  });
}
