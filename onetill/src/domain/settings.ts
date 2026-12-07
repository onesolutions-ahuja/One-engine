/** Settings the till edits: company and till options, devices, stores, stock transfer. */
import * as api from '../lib/api';
import { blank, now, num } from '../lib/money';
import type { Row } from '../lib/store';
import { TillMessage, tillOf, type TillContext } from './context';

export type FieldKind = 'text' | 'number' | 'switch';
export type SettingField = { key: string; label: string; kind: FieldKind };

/** Shop details (the old "Cs*" boxes). */
export const SHOP_FIELDS: SettingField[] = [
  { key: 'Name', label: 'Name', kind: 'text' }, { key: 'LegalName', label: 'Legal name', kind: 'text' },
  { key: 'AddressLine1', label: 'Address line 1', kind: 'text' }, { key: 'AddressLine2', label: 'Address line 2', kind: 'text' },
  { key: 'City', label: 'City', kind: 'text' }, { key: 'Postcode', label: 'Postcode', kind: 'text' },
  { key: 'Country', label: 'Country', kind: 'text' }, { key: 'Phone', label: 'Phone', kind: 'text' },
  { key: 'Email', label: 'Email', kind: 'text' }, { key: 'Website', label: 'Website', kind: 'text' },
  { key: 'VatNumber', label: 'VAT number', kind: 'text' }, { key: 'Timezone', label: 'Time zone', kind: 'text' },
  { key: 'Locale', label: 'Locale', kind: 'text' },
];

/** Till options (the old "Bs*" boxes). */
export const TILL_FIELDS: SettingField[] = [
  { key: 'CashRoundingStep', label: 'Cash rounding step', kind: 'number' }, { key: 'CardSurchargePercent', label: 'Card surcharge %', kind: 'number' },
  { key: 'ServiceChargePercent', label: 'Service charge %', kind: 'number' }, { key: 'ServiceChargeFromCovers', label: 'Service charge from covers', kind: 'number' },
  { key: 'TipLinePercents', label: 'Tip percentages', kind: 'text' }, { key: 'ReceiptDisplayName', label: 'Name on receipt', kind: 'text' },
  { key: 'ReceiptMessage', label: 'Receipt message', kind: 'text' }, { key: 'GiftCardValidMonths', label: 'Gift card valid (months)', kind: 'number' },
  { key: 'RefundDays', label: 'Refund allowed (days)', kind: 'number' }, { key: 'AutoCloseTime', label: 'Auto close time', kind: 'text' },
];
export const TILL_SWITCHES: SettingField[] = [
  { key: 'ReceiptAutoPrint', label: 'Print receipt automatically', kind: 'switch' }, { key: 'ReceiptAskChoice', label: 'Ask: print receipt?', kind: 'switch' },
  { key: 'ReceiptShowVat', label: 'Show VAT on receipt', kind: 'switch' }, { key: 'ReceiptTipLine', label: 'Tip line on receipt', kind: 'switch' },
  { key: 'ReceiptShowBarcode', label: 'Barcode on receipt', kind: 'switch' }, { key: 'GroupSameItems', label: 'Group same items', kind: 'switch' },
  { key: 'ShowItemOptions', label: 'Show item options', kind: 'switch' }, { key: 'ShowCustomerBalance', label: 'Show customer balance', kind: 'switch' },
  { key: 'CashRoundingOn', label: 'Round cash', kind: 'switch' }, { key: 'CardSurchargeOn', label: 'Card surcharge', kind: 'switch' },
];

export const company = (ctx: TillContext): Row | undefined => ctx.store.list('Company')[0];

/** Save the changed company fields. Every Company record gets them, as the old till did. */
export async function saveCompany(ctx: TillContext, changes: Record<string, unknown>): Promise<void> {
  const all = [...SHOP_FIELDS, ...TILL_FIELDS, ...TILL_SWITCHES];
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    const kind = all.find(field => field.key === key)?.kind;
    values[key] = kind === 'number' ? (blank(value) ? null : num(value)) : kind === 'switch' ? !!value : value ?? '';
  }
  if (!Object.keys(values).length) return;
  await ctx.store.transaction('Company settings', tx => { for (const row of tx.list('Company')) tx.update('Company', row.Id, values); });
}

// ---- devices ---------------------------------------------------------------------------------
export const DEVICE_TYPES = ['POS Terminal', 'Receipt Printer', 'Kitchen Printer', 'Cash Drawer', 'Card Reader', 'Customer Display', 'Scanner'];
export const CONNECTIONS = ['Network', 'USB', 'Bluetooth', 'Serial', 'Built in'];

export async function addDevice(ctx: TillContext, device: { name: string; type: string; connection: string; address: string }): Promise<string> {
  if (!device.name.trim()) throw new TillMessage('Enter a name');
  await ctx.store.transaction('Add device', tx => tx.create('NamedDevice', {
    Name: device.name.trim(), DeviceType: device.type || null, Connection: device.connection || null, Address: device.address || null, Active: true,
  }));
  return 'Device added';
}

/** The POS Terminals of the shop (Named Devices), by name. */
export const tills = (ctx: TillContext): Row[] => ctx.store.list('NamedDevice', { DeviceType: 'POS Terminal' })
  .filter(row => row.Active !== false).sort((a, b) => String(a.Name).localeCompare(String(b.Name)));

/**
 * "Which till is this?": this device takes over an existing till (POS Terminal Named Device).
 * Tills are only created in Settings > Devices. Moving a till needs the internet, so the old
 * device hears about it (it signs out at its next sync). The till's open cash moves with it,
 * because cash counts belong to the till, not the device.
 */
export async function setUpTill(ctx: TillContext, choice: { existingId: string; online: boolean }): Promise<string> {
  if (!choice.online) throw new TillMessage('Connect to the internet to move a till to this device');
  const till = ctx.store.byId('NamedDevice', choice.existingId);
  if (!till) throw new TillMessage('Pick a till');
  // This device does not hold the till's cash counts yet: read them from the server.
  const counts = await api.listAll('cash_count__c', { till__c: String(till.Name ?? ''), count_type__c: 'Closing', cashier__c: ctx.session.userId() });
  if (forcedOutToday(counts)) throw new TillMessage('You were logged out of ' + String(till.Name) + ' today. Ask someone else to open it');
  await ctx.store.transaction('Set up till', tx => tx.update('NamedDevice', till.Id, { DeviceId: ctx.session.state.deviceKey, Active: true }));
  return 'This device is now ' + String(till.Name);
}

/**
 * A till was renamed: its cash counts follow it, because they point at the till by name
 * (till__c). Rows read from the server that this device does not hold yet are added, so their
 * new name is saved with the rest in one batch.
 */
export async function renameTillCounts(ctx: TillContext, oldName: string, newName: string): Promise<void> {
  if (blank(oldName) || blank(newName) || oldName === newName) return;
  const rows = await api.listAll('cash_count__c', { till__c: oldName });
  await moveCountsTo(ctx, rows, newName);
}

/** Point these cash counts at the till's new name, all in one transaction. */
export async function moveCountsTo(ctx: TillContext, rows: Row[], newName: string): Promise<void> {
  if (!rows.length || !newName) return;
  // keepIfMissing: this merge only adds the rows it was given, it never drops the ones we hold.
  ctx.store.replaceFromServer('cash_count__c', rows, () => true);
  await ctx.store.transaction('Till renamed', tx => { for (const row of rows) tx.update('cash_count__c', row.Id, { till__c: newName }); });
}

/** True when one of these closing counts (this person, this till) is a forced logout today. */
export function forcedOutToday(counts: Row[]): boolean {
  const today = now().slice(0, 10);
  return counts.some(count => String(count.close_notes__c ?? '').startsWith('Forced') && String(count.counted_at__c ?? '').slice(0, 10) === today);
}

function thisTill(ctx: TillContext): Row {
  const till = tillOf(ctx);
  if (!till) throw new TillMessage('Set this device up as a till first');
  return till;
}

/** This till's customer display: another device, shown by its key. */
export async function setCustomerDisplay(ctx: TillContext, deviceId: string): Promise<string> {
  const till = thisTill(ctx);
  const device = ctx.store.byId('NamedDevice', deviceId);
  await ctx.store.transaction('Customer display', tx => tx.update('NamedDevice', till.Id, { CustomerDisplayKey: device?.DeviceId ?? null }));
  return 'Customer display set for this till';
}

export async function setTillStore(ctx: TillContext, locationId: string): Promise<string> {
  const till = thisTill(ctx);
  await ctx.store.transaction('Till store', tx => tx.update('NamedDevice', till.Id, { Location: locationId || null }));
  return 'Store set for this till';
}

// ---- stores (Location) and stock transfer ------------------------------------------------------
export type StoreForm = { name: string; code: string; address: string; phone: string; active: boolean };

export async function saveStore(ctx: TillContext, id: string | null, form: StoreForm): Promise<void> {
  if (!id && !form.name.trim()) throw new TillMessage('Enter a store name');
  const values = { Name: form.name.trim(), Code: form.code || null, Address: form.address || null, Phone: form.phone || null, Active: form.active };
  await ctx.store.transaction('Save store', tx => { if (id) tx.update('Location', id, values); else tx.create('Location', values); });
}

/** Stock moved between two stores: one line out, one line in, saved together. */
export async function transferStock(ctx: TillContext, move: { product: string; from: string; to: string; quantity: number; note: string }): Promise<string> {
  if (!move.product || !move.from || !move.to || !(move.quantity > 0) || move.from === move.to)
    throw new TillMessage('Pick a product, two different stores and a quantity');
  const note = move.note || 'Transfer';
  const line = (direction: 'out' | 'in') => ({
    Name: 'Transfer ' + direction, Product: move.product, Location: direction === 'out' ? move.from : move.to,
    Quantity: direction === 'out' ? -move.quantity : move.quantity, Reason: 'Transfer ' + direction,
    AdjustmentDate: now(), User: ctx.session.userId(), Notes: note,
  });
  await ctx.store.transaction('Stock transfer', tx => { tx.create('StockAdjustment', line('out')); tx.create('StockAdjustment', line('in')); });
  return 'Stock moved';
}
