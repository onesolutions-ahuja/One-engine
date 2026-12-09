/** data/records.ts of a converted app: reads, the rows the app holds and the rows each source shows. */
export const RECORDS=`/**
 * The records a page reads: the reads of its data sources (each filtered by the server, so no
 * row is missing from the first page), the rows the app holds, and which rows each source shows.
 */
import { useEffect, useMemo, useState } from 'react';
import { send } from './auth';
import { criteriaFilters, resolvedFilters, textOf } from './values';
import type { ReadContext } from './values';
import { flushWrites } from './writes';

export type Row = Record<string, unknown>;
export type Where = Record<string, unknown>;
/** A filter value the page works out when it reads: {"$value": "state:Cart.Value"}. */
export type ValueRef = { $value: string };
export type FilterOperator = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'in' | 'isBlank' | 'isNotBlank'
  | 'contains' | 'startsWith';
/** A filter as a page saves it: a field, an operator, a value or the marker of one. */
export type SourceFilter = { field: string; operator: FilterOperator; value: string | string[] | ValueRef };
/** A filter as the server reads it: one field, one operator, one value (or a list of them). */
export type Filter = { field: string; operator: FilterOperator; value: string | string[] };

/**
 * One read of a page: the rows of an Object its filters pick (sent to the server). A set scoped
 * to its parent (a cart's lines) is read after the parent, with the parent's Ids; the records a
 * lookup names (a line's Product) are read by Id once the rows that name them are.
 */
export type ReadSource = {
  /** The source's name: its components read its rows by it. */
  id: string;
  object: string;
  filters?: SourceFilter[];
  /** A record set's criteria: field = value, each a value or a marker. */
  criteria?: Where;
  parent?: { object: string; field: string };
  linked?: { object: string; field: string };
  /** The tab (its folder) whose components read this source: it is read when that tab opens. */
  tab?: string;
};
/** The rows the app holds, by object. */
export type Rows = Record<string, Row[]>;
/** A total the page shows (SUMIFS / COUNTIFS): the server adds it up in the same request. */
export type TotalSource = { kind: string; object: string; field: string; criteria?: Where };

/** The server's largest list page, its most reads in one request, and its most Ids in a filter. */
export const PAGE = 100;
const BATCH = 50;
const IDS = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const filtersFor = (filters: Filter[]) => encodeURIComponent(JSON.stringify(filters));
export const queryOf = (filters: Filter[], limit = PAGE, cursor?: string) =>
  ['limit=' + String(limit), ...(filters.length ? ['filters=' + filtersFor(filters)] : []),
    ...(cursor ? ['cursor=' + encodeURIComponent(cursor)] : [])].join('&');
export const idOf = (row: Row | undefined): string => textOf(row?.Id);

export type ListPage = { records?: Row[]; total?: number; nextCursor?: string };
type BatchAnswer = { ok?: boolean; data?: ListPage; error?: string };

/** Several reads and the page's totals in ONE request. */
async function readBatch(reads: Array<{ object: string; query: string }>, totals: unknown[] = []):
  Promise<{ answers: BatchAnswer[]; totals: unknown[] }> {
  const answers: BatchAnswer[] = [];
  const values: unknown[] = [];
  for (let at = 0; at < reads.length; at += BATCH) {
    const answer = (await send('POST', '/records-batch', { reads: reads.slice(at, at + BATCH),
      ...(totals.length && at === 0 ? { totals } : {}) })) as
      { answers?: BatchAnswer[]; totals?: unknown[] } | undefined;
    answers.push(...(Array.isArray(answer?.answers) ? answer.answers : []));
    if (Array.isArray(answer?.totals)) values.push(...answer.totals);
  }
  return { answers, totals: values };
}

/* ---------- the rows the app holds, and the rows each source shows ---------- */

let held: Rows = {};
/** Source -> the Ids of the rows it shows (a new Set each time it changes). */
const members = new Map<string, ReadonlySet<string>>();
/** Source -> its Object and its filters as last read: a saved row is shown where it matches. */
const readAs = new Map<string, { object: string; filters: Filter[] }>();
/** Object + filters -> the source that read them: a popup reuses what its page already read. */
const readKeys = new Map<string, string>();
/** Source -> where its list goes on (scrolling reads the next page). */
const more = new Map<string, { object: string; filters: Filter[]; cursor: string }>();
const rowsListeners = new Set<() => void>();

export const rowsNow = (): Rows => held;

/** Draw again when the rows change. */
export function onRows(listener: () => void): () => void {
  rowsListeners.add(listener);
  return () => { rowsListeners.delete(listener); };
}
function changed(): void {
  for (const listener of rowsListeners) listener();
}

/** Rows just read or saved, put into what the app holds: a row is replaced by its Id. */
function upsert(object: string, rows: readonly Row[]): void {
  if (!rows.length) return;
  const byId = new Map(rows.map(row => [idOf(row), row]));
  const kept = (held[object] ?? []).map(row => byId.get(idOf(row)) ?? row);
  const seen = new Set(kept.map(idOf));
  held = { ...held, [object]: [...kept, ...rows.filter(row => !seen.has(idOf(row)))] };
}

/** A value as the filter compares it: a number, a yes/no, else its text. */
function compare(value: unknown, wanted: string): number {
  const left = textOf(value);
  const a = Number(left), b = Number(wanted);
  if (left !== '' && wanted !== '' && Number.isFinite(a) && Number.isFinite(b)) return a - b;
  return left < wanted ? -1 : left > wanted ? 1 : 0;
}
/** Does a saved row belong to a source: its filters, worked out here as the server does. */
export function matches(row: Row, filters: readonly Filter[]): boolean {
  return filters.every(({ field, operator, value }) => {
    const dot = field.indexOf('.');
    // A lookup step (Invoice.InvoiceDate) is the server's: a saved row is kept until it reads again.
    if (dot > 0) return true;
    const own = row[field];
    const text = textOf(own);
    const wanted = Array.isArray(value) ? value : [value];
    switch (operator) {
      case 'eq': return compare(own, wanted[0] ?? '') === 0;
      case 'ne': return compare(own, wanted[0] ?? '') !== 0;
      case 'lt': return compare(own, wanted[0] ?? '') < 0;
      case 'lte': return compare(own, wanted[0] ?? '') <= 0;
      case 'gt': return compare(own, wanted[0] ?? '') > 0;
      case 'gte': return compare(own, wanted[0] ?? '') >= 0;
      case 'in': return wanted.includes(text);
      case 'isBlank': return text === '';
      case 'isNotBlank': return text !== '';
      case 'contains': return text.toLowerCase().includes((wanted[0] ?? '').toLowerCase());
      case 'startsWith': return text.toLowerCase().startsWith((wanted[0] ?? '').toLowerCase());
      default: return true;
    }
  });
}

/**
 * The rows of one Object as a component draws them: the rows its source read (and every save
 * that matches the source since), or every row the app holds of it when no source is named.
 */
export function useRows<T extends object = Row>(object: string, source?: string): T[] {
  const [now, setNow] = useState(() => ({ rows: held[object] ?? [], ids: source ? members.get(source) : undefined }));
  useEffect(() => onRows(() => setNow(previous => {
    const next = { rows: held[object] ?? [], ids: source ? members.get(source) : undefined };
    return previous.rows === next.rows && previous.ids === next.ids ? previous : next;
  })), [object, source]);
  return useMemo(() => {
    if (!source) return now.rows as T[];
    const ids = now.ids;
    return (ids ? now.rows.filter(row => ids.has(idOf(row))) : []) as T[];
  }, [now, source]);
}

/** The rows of one Object by Id: what a lookup reads (a line's Product). */
export function useRowsById<T extends object = Row>(object: string): ReadonlyMap<string, T> {
  const rows = useRows<T & Row>(object);
  return useMemo(() => new Map(rows.map(row => [idOf(row), row])), [rows]);
}

/** A record one action saved: what changed, and the row as it was saved. */
export type Change = { objectApiName: string; operation: 'create' | 'update' | 'delete'; record: Row };

/**
 * Saved changes put into the rows the app holds - inserted, replaced by Id or removed - and
 * into each source whose filters they match: no table is read again after a save.
 */
export function applyChanges(changes: readonly Change[]): void {
  if (!changes.length) return;
  for (const change of changes) {
    const object = change.objectApiName;
    const id = idOf(change.record);
    if (!id) continue;
    if (change.operation === 'delete') {
      held = { ...held, [object]: (held[object] ?? []).filter(row => idOf(row) !== id) };
    } else upsert(object, [change.record]);
    for (const [source, read] of readAs) {
      if (read.object !== object) continue;
      const ids = members.get(source) ?? new Set<string>();
      const shows = change.operation !== 'delete' && matches(change.record, read.filters);
      if (shows === ids.has(id)) continue;
      const next = new Set(ids);
      if (shows) next.add(id); else next.delete(id);
      members.set(source, next);
    }
  }
  changed();
  void readLinked().catch(() => undefined);
}

/* ---------- a page's reads ---------- */

/** One source's rows, as the server sent them: held, and shown by that source. */
function took(source: ReadSource, filters: Filter[], page: ListPage, add = false): void {
  const found = Array.isArray(page.records) ? page.records : [];
  upsert(source.object, found);
  const ids = new Set(add ? members.get(source.id) ?? [] : []);
  for (const row of found) ids.add(idOf(row));
  members.set(source.id, ids);
  readAs.set(source.id, { object: source.object, filters });
  readKeys.set(source.object + '|' + JSON.stringify(filters), source.id);
  if (page.nextCursor && found.length) more.set(source.id, { object: source.object, filters, cursor: String(page.nextCursor) });
  else more.delete(source.id);
}

/** The Ids a parent or a lookup names, from the rows the app holds (valid record Ids only). */
const idsIn = (object: string, field: string): string[] =>
  [...new Set((held[object] ?? []).map(row => textOf(field === 'Id' ? row.Id : row[field])))].filter(id => UUID.test(id));

/** Lookups whose records are read by Id: Object.field -> the Object it names. */
const linkedReads = new Map<string, ReadSource>();

/** The records lookups name that the app does not hold yet: read by Id, 100 at a time. */
async function readLinked(): Promise<void> {
  const wanted: Array<{ source: ReadSource; filters: Filter[] }> = [];
  for (const source of linkedReads.values()) {
    const link = source.linked!;
    const have = new Set((held[source.object] ?? []).map(idOf));
    const ids = idsIn(link.object, link.field).filter(id => !have.has(id));
    for (let at = 0; at < ids.length; at += IDS)
      wanted.push({ source, filters: [{ field: 'Id', operator: 'in', value: ids.slice(at, at + IDS) }] });
  }
  if (!wanted.length) return;
  const answers = await readBatch(wanted.map(item => ({ object: item.source.object, query: queryOf(item.filters) })));
  wanted.forEach((item, at) => {
    const answer = answers.answers[at];
    if (answer?.ok !== false) upsert(item.source.object, answer?.data?.records ?? []);
  });
  changed();
}

/**
 * Read a page's sources: ONE request for all of them and the totals it shows. Only the first
 * page of each list is read; scrolling reads the next. \`reuse\` (a popup) skips a read the app
 * already made with the same filters: its rows are shown from what is held.
 */
export async function readSources(sources: readonly ReadSource[], totals: readonly TotalSource[] = [],
  context: ReadContext & { reuse?: boolean } = {}): Promise<void> {
  await flushWrites();
  let wantedTotals = await totalRequests(totals, context);
  // One list that cannot be read is that list's error: every other list is still read and
  // shown, and the page draws the error beside its rows (usePageData's error).
  const failures: string[] = [];
  const note = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    if (message) failures.push(message);
  };
  const attempt = async (run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      note(error);
    }
  };
  const phase = async (list: readonly ReadSource[]) => {
    const reads: Array<{ source: ReadSource; filters: Filter[] }> = [];
    for (const source of list) {
      // A filter this list cannot work out is the error of this list alone.
      let filters: Filter[];
      try {
        filters = await resolvedFilters([...criteriaFilters(source.criteria), ...source.filters ?? []], context);
      } catch (error) {
        note(error);
        continue;
      }
      if (source.parent) {
        const ids = idsIn(source.parent.object, 'Id');
        if (!ids.length) { took(source, filters, {}); continue; }
        for (let at = 0; at < ids.length; at += IDS)
          reads.push({ source, filters: [...filters, { field: source.parent.field, operator: 'in', value: ids.slice(at, at + IDS) }] });
        continue;
      }
      const already = context.reuse ? readKeys.get(source.object + '|' + JSON.stringify(filters)) : undefined;
      const ids = already ? members.get(already) : undefined;
      if (ids) { members.set(source.id, ids); readAs.set(source.id, { object: source.object, filters }); continue; }
      reads.push({ source, filters });
    }
    // The totals go with the first request only.
    const asked = wantedTotals;
    wantedTotals = [];
    if (!reads.length && !asked.length) return;
    const answers = await readBatch(reads.map(item => ({ object: item.source.object, query: queryOf(item.filters) })), asked);
    if (asked.length) setTotals(answers.totals);
    const seen = new Set<string>();
    reads.forEach((item, at) => {
      const answer = answers.answers[at];
      if (!answer || answer.ok === false) {
        note(answer?.error || 'Unable to load ' + item.source.object);
        return;
      }
      took(item.source, item.filters, answer.data ?? {}, seen.has(item.source.id));
      seen.add(item.source.id);
    });
  };
  try {
    await attempt(() => phase(sources.filter(source => !source.parent && !source.linked)));
    const children = sources.filter(source => source.parent);
    if (children.length) await attempt(() => phase(children));
    for (const source of sources.filter(item => item.linked)) linkedReads.set(source.id, source);
    await attempt(readLinked);
  } finally {
    // Whatever was read is drawn: one failed list never leaves the whole page blank.
    changed();
  }
  if (failures.length) throw new Error([...new Set(failures)].join(' · '));
}

/**
 * Saves made elsewhere, by Id: only those records are read again (a delete is removed), and
 * each source shows them where its filters match. Too many Ids: the sources are read again.
 */
export async function refreshRecords(object: string, ids: readonly string[], operation: string): Promise<boolean> {
  const valid = ids.filter(id => UUID.test(id));
  if (!valid.length || valid.length !== ids.length) return false;
  if (operation === 'delete') {
    applyChanges(valid.map(id => ({ objectApiName: object, operation: 'delete', record: { Id: id } })));
    return true;
  }
  const reads = [];
  for (let at = 0; at < valid.length; at += IDS)
    reads.push({ object, query: queryOf([{ field: 'Id', operator: 'in', value: valid.slice(at, at + IDS) }]) });
  const answers = await readBatch(reads);
  const found = answers.answers.flatMap(answer => answer.ok === false ? [] : answer.data?.records ?? []);
  const gone = new Set(valid);
  for (const row of found) gone.delete(idOf(row));
  // A record no longer readable (deleted, or no longer shared with this person) leaves the page.
  applyChanges([...found.map(record => ({ objectApiName: object, operation: 'update' as const, record })),
    ...[...gone].map(id => ({ objectApiName: object, operation: 'delete' as const, record: { Id: id } }))]);
  return true;
}

/** The sources whose list has more rows than the page shows: scrolling reads the next page. */
export function sourcesWithMore(): string[] { return [...more.keys()]; }

/** The next page of one source's list: its rows are added, never replaced. */
export async function loadMore(source: string): Promise<number> {
  const next = more.get(source);
  if (!next) return 0;
  more.delete(source);
  const answers = await readBatch([{ object: next.object, query: queryOf(next.filters, PAGE, next.cursor) }]);
  const answer = answers.answers[0];
  if (!answer || answer.ok === false) throw new Error(answer?.error || 'Unable to load ' + next.object);
  const page = answer.data ?? {};
  took({ id: source, object: next.object }, next.filters, page, true);
  changed();
  return page.records?.length ?? 0;
}

/** The totals of the page, each value it knows resolved (a literal, its till, its user). */
async function totalRequests(totals: readonly TotalSource[], context: ReadContext): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const total of totals)
    out.push({ kind: total.kind, object: total.object, field: total.field,
      criteria: (await resolvedFilters(criteriaFilters(total.criteria), context))
        .map(filter => [filter.field, filter.operator === 'isBlank' ? '' : filter.value]) });
  return out;
}

/* ---------- the totals the server adds up for this page ---------- */

let heldTotals: unknown[] = [];
const totalsListeners = new Set<(totals: unknown[]) => void>();

export const totalsNow = (): unknown[] => heldTotals;

export function onTotals(listener: (totals: unknown[]) => void): () => void {
  totalsListeners.add(listener);
  listener(heldTotals);
  return () => { totalsListeners.delete(listener); };
}

function setTotals(values: unknown[]): void {
  heldTotals = values;
  for (const listener of totalsListeners) listener(heldTotals);
}
`;
