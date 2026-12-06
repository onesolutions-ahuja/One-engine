/**
 * OneTill's single set of services: local records, sync and the session.
 * Started once in main.tsx; screens reach them through ui/hooks.ts.
 */
import type { TillContext } from '../domain/context';
import { Session } from './session';
import { deviceStorage } from './storage';
import { Store } from './store';
import { Sync, type PullPlan } from './sync';

/** Every object kept on the device. Add an object here when a new screen needs it. */
export const OBJECTS = [
  'Company', 'NamedDevice', 'StaffMember', 'Product', 'ProductCategory', 'ProductOption', 'ProductBOM', 'KitchenSection',
  'Customer', 'GiftCard', 'Cart', 'CartLine', 'Invoice', 'InvoiceLine', 'CashLedger', 'cash_count__c',
  'cash_count_line__c', 'TimeEntry', 'Order', 'OrderLine', 'ServicePoint', 'StockAdjustment',
];

const storage = deviceStorage();
export const store = new Store(storage);
export const session = new Session(storage);
export const ctx: TillContext = { store, session };

const deviceKey = () => session.state.deviceKey;
const tillName = () => String(store.get('NamedDevice', { DeviceId: deviceKey(), DeviceType: 'POS Terminal' })?.Name ?? '');

/**
 * What is read from the server. Catalogue and people in full; sales only for this till.
 * A `where` returning null skips that read (e.g. the till is not known yet).
 */
const PLAN: PullPlan = [
  { object: 'Company' }, { object: 'NamedDevice' }, { object: 'StaffMember' }, { object: 'Product' },
  { object: 'ProductCategory' }, { object: 'ProductOption' }, { object: 'ProductBOM' }, { object: 'KitchenSection' },
  { object: 'Customer' }, { object: 'GiftCard' }, { object: 'ServicePoint' },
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
  { object: 'Invoice', where: () => ({ InvoiceDate: new Date().toISOString().slice(0, 10) }) },
];

export const sync = new Sync(store, PLAN);

export async function startApp(): Promise<void> {
  await store.load(OBJECTS);
  await session.load();
  sync.start();
  void session.refresh().catch(() => undefined);
  store.subscribe(() => session.setCompany(store.list('Company')[0]));
}
