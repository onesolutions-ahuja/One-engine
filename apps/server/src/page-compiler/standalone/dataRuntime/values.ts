/** data/values.ts of a converted app: the values a read filters on. */
export const VALUES=`/**
 * The values a read filters on, worked out when it is made: the page's record and values, its
 * session, this device's till, the tenant's settings.
 */
import { deviceKey, pageSessionId, send, sessionOf, tenantValue } from './auth';
import { read } from './queries';
import type { Filter, Row, SourceFilter, Where } from './records';

/**
 * The record this page shows, when the address names one (/pages/bill?recordId=…): a popup
 * opened for a row, a table's own screen. Both the hash route and the address are read.
 * A page printed by PRINT(template, record) is drawn in a frame: the record it was given is
 * the one it prints, never the record of the till's own address.
 */
export function pageRecordId(): string {
  const printed = (globalThis as { __appPrintRecordId?: unknown }).__appPrintRecordId;
  if (typeof printed === 'string' && printed) return printed;
  const from = (text: string): string => {
    const at = text.indexOf('?');
    if (at < 0) return '';
    const query = new URLSearchParams(text.slice(at + 1));
    return query.get('recordId') ?? query.get('RecordId') ?? query.get('Id') ?? '';
  };
  return from(location.hash.slice(1)) || from(location.search);
}

export const textOf = (value: unknown): string => value === null || value === undefined ? '' : String(value);
/** A row's field, however the server spelled it (DeviceId / deviceId). */
export const rowField = (row: Row | undefined, name: string): unknown => row
  ? (row[name] ?? row[name.replace(/^./, (letter: string) => letter.toUpperCase())])
  : undefined;

/** @ThisTenant.User.Id / @ThisTenant.Company.Name …, as the session holds them. */
function sessionValue(path: string): string {
  const session = sessionOf();
  if (path === 'tenant.id') return session.tenantId;
  if (path.startsWith('tenant.')) return textOf(rowField(session.company, path.slice(7)));
  if (path.startsWith('user.field.')) return textOf(rowField(session.user, path.slice(11)));
  if (path.startsWith('user.')) return textOf(rowField(session.user, path.slice(5)));
  return '';
}

/** This device's till, as the server answers it: the one this login holds, or none. Asked again
 * after 3 seconds, so a till just picked (or opened elsewhere) is never an old answer. */
let tillLookup: Promise<Row | undefined> | undefined;
function tillRecord(): Promise<Row | undefined> {
  return tillLookup ?? (tillLookup = (async () => {
    const key = deviceKey();
    if (!key) return undefined;
    setTimeout(() => { tillLookup = undefined; }, 3000);
    const answer = (await send('POST', '/till-device/current', { deviceKey: key })) as { till?: Row | null } | undefined;
    return answer?.till ?? undefined;
  })().catch(() => undefined));
}

/** The till a customer display follows: the till showing it, else the only active till. */
let mirrorLookup: Promise<string> | undefined;
function mirrorKey(): Promise<string> {
  return mirrorLookup ?? (mirrorLookup = (async () => {
    const key = deviceKey();
    if (!key) return '';
    const shown = await read('NamedDevice',
      { CustomerDisplayKey: key, DeviceType: 'POS Terminal', Active: 'true' }, 2);
    const till = shown.rows[0];
    if (till) return textOf(rowField(till, 'DeviceId')) || key;
    const all = await read('NamedDevice', { DeviceType: 'POS Terminal', Active: 'true' }, 2);
    return all.total === 1 ? textOf(rowField(all.rows[0], 'DeviceId')) || key : key;
  })().catch(() => ''));
}

/** What a read's filter values come from: the page's own values and its session. */
/** The page's values, by the name a formula gives them ("Cart.Value", "recordId"). */
export type PageValues = Readonly<{ [name: string]: unknown }>;
export type ReadContext = {
  values?: PageValues;
  /** The page the read is for: its session is @ThisPage.Session.Id. */
  pageApi?: string;
};

/** A filter value the page works out when it reads: "state:Cart.Value", "till:Name", "device:Key"… */
export async function valueOf(marker: string, context: ReadContext = {}): Promise<string> {
  const at = marker.indexOf(':');
  const kind = at < 0 ? marker : marker.slice(0, at), name = at < 0 ? '' : marker.slice(at + 1);
  switch (kind) {
    case 'state': {
      const key = name.startsWith('input.') ? name.slice(6) : name;
      if (key === 'recordId' || key === 'RecordId') return textOf(context.values?.recordId) || pageRecordId();
      // A page value: what the page keeps right now (blank until typed, as the builder reads it).
      return textOf(context.values?.[key]);
    }
    case 'till': return textOf(rowField(await tillRecord(), name));
    case 'device':
      if (name === 'Key') return deviceKey();
      if (name === 'MirrorKey') return await mirrorKey();
      return '';
    case 'session':
      if (name === 'id') return pageSessionId(context.pageApi ?? '');
      return sessionValue(name);
    case 'tenant': return textOf(tenantValue(name));
    default: return '';
  }
}

const markerOf = (value: unknown): string =>
  value && typeof value === 'object' && '$value' in value ? textOf(value.$value) : '';

/** A read's filters, each { $value } marker replaced by the page's own value. */
export async function resolvedFilters(filters: readonly SourceFilter[], context: ReadContext = {}): Promise<Filter[]> {
  const out: Filter[] = [];
  for (const filter of filters) {
    const marker = markerOf(filter.value);
    const value = marker ? await valueOf(marker, context)
      : Array.isArray(filter.value) ? filter.value.map(textOf) : textOf(filter.value);
    // A blank value is the server's blank test: an empty text is never stored.
    if (value === '' && (filter.operator === 'eq' || filter.operator === 'ne')) {
      out.push({ field: filter.field, operator: filter.operator === 'eq' ? 'isBlank' : 'isNotBlank', value: '' });
      continue;
    }
    out.push({ field: filter.field, operator: filter.operator, value });
  }
  return out;
}

/** A record set's criteria (field = value) as the filters of a read. */
export const criteriaFilters = (criteria: Where | undefined): SourceFilter[] =>
  Object.entries(criteria ?? {}).map(([field, value]) => ({ field, operator: 'eq',
    value: markerOf(value) ? { $value: markerOf(value) } : textOf(value) }));
`;
