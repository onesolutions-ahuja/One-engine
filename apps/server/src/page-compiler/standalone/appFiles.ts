/**
 * The exported app's own files: a plain React + TypeScript app (Vite), with no Une
 * package to install. App.tsx routes the pages, data.ts is the one place that talks to
 * the server (plain fetch functions), and the pages sit in pages/<page>/.
 */
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pruneUnusedFiles} from './pruneUnused.js';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

export type AppFile={path:string;content:string};
export type AppPage={apiName:string;folder:string;title:string;navigates:boolean;
 /** The page's module from the app's root, without its extension. */
 module:string};

const q=(value:unknown)=>JSON.stringify(value);
/** The app is the developer's own code: no file starts with a builder header. */
const HEADER='';
/**
 * An import line of the generated app. It is written as text, so it is built here instead of
 * being typed into a string: a "from './x'" inside this file would read as an import of this repo.
 */
const importedModule=(names:string,path:string)=>'import '+names+' from '+q(path)+';';
const importedFile=(path:string)=>'import '+q(path)+';';
/** The module of one page of the app, from the app's root. */
const pageModule=(page:{module:string})=>'./'+page.module;

export const DATA_SOURCE=`${HEADER}
/**
 * The records the screens read and save, from the app's own server API.
 * A page never builds a request itself: it calls one of these functions.
 */
import { useEffect, useMemo, useState } from 'react';

export type Row = Record<string, unknown>;
export type Where = Record<string, unknown>;

const base = (import.meta.env?.VITE_API_BASE as string | undefined) ?? '/api';
/** The app this bundle belongs to, read from the address (/s/<APP> or .../apps/<APP>/standalone). */
const addressParts = location.pathname.split('/').filter(Boolean);
const appName = addressParts[0] === 's' ? addressParts[1] ?? ''
  : addressParts[0] === 'api' && addressParts[1] === 'apps' ? addressParts[2] ?? '' : '';

/**
 * The session /login already made: its refresh cookie makes an access token, exactly as
 * apps/web does after sign-in. There is no login screen here; a browser without a session
 * goes to the existing /login, which brings it back to this app.
 */
let token: string | undefined;
let refreshing: Promise<string | undefined> | undefined;
function freshToken(): Promise<string | undefined> {
  if (!refreshing) {
    refreshing = fetch(base + '/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async answer => answer.ok ? ((await answer.json()) as { access_token?: string }).access_token : undefined)
      .catch(() => undefined)
      .finally(() => { refreshing = undefined; });
  }
  return refreshing;
}
async function signedIn(): Promise<string> {
  token ??= await freshToken();
  if (!token) {
    location.replace(appName ? '/une/apps/' + appName + '/home' : '/login');
    throw new Error('Sign in to open this app');
  }
  return token;
}

/**
 * The picture a page shows for a saved source: asset:<id> (or the bare id) is a file of the
 * tenant, read with the person's own sign-in and shown from memory; a web address or an inline
 * image shows as it is; a builder binding (@Product.ImageUrl) is never an address.
 */
const ASSET = /^(?:asset:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function useAssetUrl(source: unknown, width?: number): string {
  const text = typeof source === 'string' ? source.trim() : '';
  const id = ASSET.exec(text)?.[1] ?? '';
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!id) return undefined;
    let made = '';
    let gone = false;
    void (async () => {
      try {
        const response = await fetch(base + '/media-assets/' + id + '/raw' + (width ? '?w=' + String(width) : ''), {
          credentials: 'include',
          headers: { Authorization: 'Bearer ' + (await signedIn()) },
        });
        if (!response.ok || gone) return;
        made = URL.createObjectURL(await response.blob());
        setUrl(made);
      } catch {
        setUrl('');
      }
    })();
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, width]);
  if (id) return url;
  if (!text || /^[@=]/.test(text)) return '';
  return text;
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const call = (auth?: string) => fetch(base + path, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers,
      ...(auth ? { Authorization: 'Bearer ' + auth } : {}) },
  });
  let response = await call(await signedIn());
  // A token that ran out while the page was open: one refresh, one retry.
  if (response.status === 401) { token = undefined; response = await call(await signedIn()); }
  if (!response.ok) {
    // The server answers {"error": "..."}: show its words, never the raw JSON.
    const body = await response.text();
    let message = body;
    try { const parsed = JSON.parse(body) as { error?: unknown }; if (typeof parsed.error === 'string') message = parsed.error; } catch { /* plain text */ }
    throw new Error(message || response.statusText);
  }
  return response.status === 204 ? undefined : response.json();
}

/**
 * One read of a page: an object, the criteria only its rows match, and - for a set scoped to
 * its parent (a cart's lines) - the rows of the parent object the children belong to.
 * A criterion value may be a marker ({"$value": "till:Name"}) the page works out at open.
 */
export type ReadSource = { object: string; criteria?: Where; parent?: { object: string; field: string } };
/** The rows a page holds, by object. */
export type Rows = Record<string, Row[]>;
/**
 * A total the page shows (SUMIFS/COUNTIFS in a display formula): the server adds it up in the
 * page-open batch, so no whole table is loaded only to add it up.
 */
export type TotalSource = { kind: string; object: string; field: string; criteria?: Where };

/** The server's largest list page, its most reads in one request, and its most filter values. */
const PAGE = 100;
// One request for the whole page: 50 reads (every table a page shows, with its own criteria).
const BATCH = 50;
const IDS = 100;

/** A filter as the server reads it: one field, one operator, one value (or a list of them). */
type Filter = { field: string; operator: 'eq' | 'in'; value: string | string[] };
const filtersFor = (filters: Filter[]) => encodeURIComponent(JSON.stringify(filters));
const send = (method: string, path: string, body?: unknown) =>
  request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** The query string of one read: its filters, its size and its place in the list. */
const queryOf = (filters: Filter[], limit = PAGE, cursor?: string) => {
  const parts = ['limit=' + String(limit)];
  if (filters.length) parts.push('filters=' + filtersFor(filters));
  // The server's keyset cursor: the next page of the same rows, whatever is saved meanwhile.
  if (cursor) parts.push('cursor=' + encodeURIComponent(cursor));
  return parts.join('&');
};

type ListPage = { records?: Row[]; total?: number; nextCursor?: string };
type BatchAnswer = { ok?: boolean; data?: ListPage; error?: string };

/** Several reads and the page's totals in ONE request (the server takes up to 25 reads). */
async function readBatch(reads: Array<{ object: string; query: string }>, totals: unknown[] = []):
  Promise<{ answers: BatchAnswer[]; totals: unknown[] }> {
  const answers: BatchAnswer[] = [];
  const values: unknown[] = [];
  for (let at = 0; at < reads.length; at += BATCH) {
    const answer = (await send('POST', '/records-batch', { reads: reads.slice(at, at + BATCH),
      ...(totals.length ? { totals } : {}) })) as
      { answers?: BatchAnswer[]; totals?: unknown[] } | undefined;
    answers.push(...(Array.isArray(answer?.answers) ? answer.answers : []));
    if (Array.isArray(answer?.totals)) values.push(...answer.totals);
  }
  return { answers, totals: values };
}

/**
 * Every row of every read: ONE request for the whole page - all its tables and the totals it
 * shows together. Only the first page of each list is read (100 rows); scrolling to the end of
 * the page reads the next page, so a table is never paged through when the page opens.
 */
export async function loadRows(sources: ReadSource[], totals: TotalSource[] = []): Promise<Rows> {
  await flushWrites();
  const wantedTotals = await totalRequests(totals);
  const rows: Rows = {};
  const ids: Record<string, Set<string>> = {};
  // The same row reaches the page through two sets (a cart's lines from the cart, and from a
  // tapped row): it is held once.
  const merge = (object: string, found: Row[]) => {
    const held = ids[object] ?? (ids[object] = new Set<string>());
    for (const row of found) {
      const id = row.Id === null || row.Id === undefined ? '' : String(row.Id);
      if (id && held.has(id)) continue;
      if (id) held.add(id);
      (rows[object] ?? (rows[object] = [])).push(row);
    }
  };
  const asked = new Set<string>();
  const readAll = async (list: ReadSource[]) => {
    const wanted: Array<{ object: string; filters: string }> = [];
    for (const source of list) {
      asked.add(source.object);
      const criteria = await resolvedCriteria(source.criteria);
      if (!source.parent) { wanted.push({ object: source.object, filters: filtersFor(filtersOf(criteria)) }); continue; }
      // A child set holds the rows whose parent field is one of the parent's Ids.
      const parentIds = (rows[source.parent.object] ?? [])
        .map(row => row.Id === null || row.Id === undefined ? '' : String(row.Id)).filter(Boolean);
      if (!parentIds.length) continue;
      for (let at = 0; at < parentIds.length; at += IDS)
        wanted.push({ object: source.object, filters: filtersFor(filtersOf(criteria,
          { field: source.parent.field, ids: parentIds.slice(at, at + IDS) })) });
    }
    if (!wanted.length) return;
    const answers = await readBatch(wanted.map(item => ({ object: item.object,
      query: 'limit=' + String(PAGE) + (item.filters ? '&filters=' + item.filters : '') })), wantedTotals);
    if (wantedTotals.length) setTotals(answers.totals);
    wanted.forEach((item, at) => {
      const answer = answers.answers[at];
      if (!answer || answer.ok === false) throw new Error(answer?.error || 'Unable to load ' + item.object);
      const data = answer.data ?? {};
      const found = Array.isArray(data.records) ? data.records : [];
      merge(item.object, found);
      // The rest of this list comes when the page is scrolled to its end, one page at a time.
      if (data.nextCursor && found.length) {
        const rest = more.get(item.object) ?? [];
        rest.push({ filters: item.filters, cursor: String(data.nextCursor) });
        more.set(item.object, rest);
      }
    });
  };
  more.clear();
  // The parents first: a child read needs the Ids its rows hang from.
  await readAll(sources.filter(source => !source.parent));
  for (const source of sources.filter(source => source.parent)) {
    const parent = source.parent!;
    if (!asked.has(parent.object)) {
      const own = sources.filter(other => other.object === parent.object);
      await readAll(own.length ? own : [{ object: parent.object }]);
    }
    await readAll([source]);
  }
  return rows;
}

/** A list's next pages, by Object: what scrolling to the end of the page reads. */
const more = new Map<string, Array<{ filters: string; cursor: string }>>();

/** The totals of the page, each value it knows at open resolved (a literal, its till, its user). */
async function totalRequests(totals: TotalSource[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const total of totals)
    out.push({ kind: total.kind, object: total.object, field: total.field,
      criteria: Object.entries(await resolvedCriteria(total.criteria)) });
  return out;
}

/** The Objects whose list has more rows than the page shows: scrolling reads the next page. */
export function objectsWithMore(): string[] { return [...more.keys()]; }

/** The next page of one Object's lists: its rows are added to the page, never replaced. */
export async function loadMore(object: string): Promise<number> {
  const next = more.get(object) ?? [];
  if (!next.length) return 0;
  more.delete(object);
  const answers = await readBatch(next.map(item => ({ object,
    query: 'limit=' + String(PAGE) + (item.filters ? '&filters=' + item.filters : '')
      + '&cursor=' + encodeURIComponent(item.cursor) })));
  const rows: Row[] = [];
  const rest: Array<{ filters: string; cursor: string }> = [];
  next.forEach((item, at) => {
    const answer = answers.answers[at];
    if (!answer || answer.ok === false) throw new Error(answer?.error || 'Unable to load ' + object);
    const data = answer.data ?? {};
    const found = Array.isArray(data.records) ? data.records : [];
    rows.push(...found);
    if (data.nextCursor && found.length) rest.push({ filters: item.filters, cursor: String(data.nextCursor) });
  });
  if (rest.length) more.set(object, rest);
  if (rows.length) mergeRows({ [object]: rows });
  return rows.length;
}

/** The filters of one read: its criteria, then the Ids its rows hang from. */
const filtersOf = (criteria: Record<string, string>, parent?: { field: string; ids: string[] }): Filter[] => {
  const filters: Filter[] = Object.entries(criteria).map(([field, value]) => ({ field, operator: 'eq', value }));
  if (parent) filters.push({ field: parent.field, operator: 'in', value: parent.ids });
  return filters;
};

/** One read of an object: its rows and how many match in all (the server counts). */
async function read(object: string, criteria: Where, limit: number): Promise<{ rows: Row[]; total: number }> {
  await flushWrites();
  const answer = (await request('/records/' + encodeURIComponent(object) + '?'
    + queryOf(filtersOf(await resolvedCriteria(criteria)), limit))) as ListPage | undefined;
  const found = answer && Array.isArray(answer.records) ? answer.records : [];
  return { rows: found, total: Number(answer?.total ?? found.length) };
}

/** All the rows of an object that match (every page of them, not only the first 100). */
export async function list(object: string, criteria: Where = {}): Promise<Row[]> {
  const loaded = await loadRows([{ object, criteria }]);
  return loaded[object] ?? [];
}

/** The first row that matches, or undefined. */
export async function getRecord(object: string, criteria: Where = {}): Promise<Row | undefined> {
  return (await read(object, criteria, 1)).rows[0];
}

/** How many match: the list's own total, counted by the server. */
export async function count(object: string, criteria: Where = {}): Promise<number> {
  return (await read(object, criteria, 1)).total;
}

/**
 * The total of one field, worked out by the database (no rows are loaded here): the object's
 * typed total when there are no criteria, the filtered SQL total when there are.
 */
export async function sum(object: string, field: string, criteria: Where = {}): Promise<number> {
  await flushWrites();
  const target = '/records/' + encodeURIComponent(object);
  const filters = filtersOf(await resolvedCriteria(criteria));
  const answer = (filters.length
    ? await request(target + '/aggregate?field=' + encodeURIComponent(field) + '&filters=' + filtersFor(filters))
    : await request(target + '/typed-aggregate/' + encodeURIComponent(field))) as
    { sum?: number | string | null; eligible?: boolean } | undefined;
  const total = Number(answer?.sum ?? 0);
  return Number.isFinite(total) ? total : 0;
}

/* ---------- the rows the page holds, and the rows an action changes ---------- */

/** The rows every part of the page draws: one copy, so a save shows everywhere at once. */
let held: Rows = {};
const rowsListeners = new Set<(rows: Rows) => void>();

export const rowsNow = (): Rows => held;

/** Draw again when the rows change; the listener hears what is held right now. */
export function onRows(listener: (rows: Rows) => void): () => void {
  rowsListeners.add(listener);
  listener(held);
  return () => { rowsListeners.delete(listener); };
}

function setRows(next: Rows): void {
  held = next;
  for (const listener of rowsListeners) listener(held);
}

/**
 * The rows of one Object, as the page draws them: the first page of its list, then the next one
 * as the page is scrolled, and every save that touches it. The where keeps only the rows whose
 * fields equal its values, so one page can read two sets of the same Object.
 */
export function useRows<T extends object = Row>(object: string, where?: Where): T[] {
  const [rows, setRows] = useState<Row[]>(() => rowsNow()[object] ?? []);
  useEffect(() => onRows(next => setRows(next[object] ?? [])), [object]);
  const key = where ? JSON.stringify(where) : '';
  return useMemo(() => {
    const filter = key ? (JSON.parse(key) as Where) : null;
    const found = filter
      ? rows.filter(row => Object.entries(filter).every(([field, value]) => row[field] === value))
      : rows;
    return found as T[];
  }, [rows, key]);
}

/** The session this page belongs to: its Id, who is signed in and what they may do. */
export function useSession(): Session & { sessionId: string } {
  const sessionId = pageSessionId('');
  return useMemo(() => ({ ...sessionOf(), sessionId }), [sessionId]);
}

/** Rows just read: the Objects named in "only" are replaced, every other is added to. */
export function mergeRows(loaded: Rows, only?: string[]): void {
  const next: Rows = { ...held };
  for (const [object, rows] of Object.entries(loaded)) {
    if (only && only.indexOf(object) >= 0) { next[object] = rows; continue; }
    const kept = next[object] ?? [];
    const seen = new Set(kept.map(row => String(row.Id ?? '')));
    next[object] = [...kept, ...rows.filter(row => !seen.has(String(row.Id ?? '')))];
  }
  setRows(next);
}

/** A record one action saved: what changed, and the row as it was saved. */
export type Change = { objectApiName: string; operation: 'create' | 'update' | 'delete'; record: Row };

/**
 * An action's saved changes, put into the rows the page holds: inserted, replaced by Id or
 * removed there - the page never reads its tables again after its own save.
 */
export function applyChanges(changes: Change[]): void {
  if (!changes.length) return;
  const next: Rows = { ...held };
  for (const change of changes) {
    const rows = next[change.objectApiName];
    if (!rows) continue;                      // the page does not show that Object
    const given = change.record?.Id;
    const id = given === undefined || given === null ? '' : String(given);
    if (change.operation === 'delete') {
      next[change.objectApiName] = rows.filter(row => String(row.Id ?? '') !== id);
      continue;
    }
    const at = rows.findIndex(row => String(row.Id ?? '') === id);
    if (at >= 0) { const copy = rows.slice(); copy[at] = change.record; next[change.objectApiName] = copy; }
    else if (change.operation === 'create') next[change.objectApiName] = [change.record, ...rows];
  }
  setRows(next);
}

/* ---------- a page's actions ---------- */

/** One step a handler receives: the tap, the value typed, the row tapped. */
export type PageEvent = {
  value?: unknown;
  index?: number;
  label?: string;
  recordId?: string;
  record?: Record<string, any>;
  /** The browser event of a field: its value, its checked box, the key typed. */
  target?: { value?: unknown; checked?: boolean; key?: string };
};

/**
 * What a server call needs from the page: its values, the tap, and which session it belongs to.
 * The rows are the server's to read: the screen never sends them.
 */
export function actionInput(page: ActionContext['page'], pageApi: string, event?: PageEvent): ActionContext {
  return {
    page,
    event: { value: event?.value, recordId: event?.recordId, index: event?.index, label: event?.label },
    sessionId: pageSessionId(pageApi),
  };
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

/* ---------- one server action ---------- */

/** A step a server action answers with: applied in order, exactly as the action ran it. */
export type Effect = { go: string | number }
  | { print: { template: string; value: unknown } }
  | { set: { component: string; property: string; value: unknown } }
  | { dialog: { kind: 'info'; message: string } }
  | { lockscreen: true };

/** What a data action reads from the page it was tapped on. */
export type ActionContext = {
  page: { values: Record<string, unknown>;
    set: (component: string, property: string, value: unknown) => void };
  event?: { value?: unknown; recordId?: string; index?: number; label?: string };
  sessionId?: string;
};

/** The taps running now, by "<page>.<action>": a double tap does nothing the second time. */
const running = new Set<string>();

let clientKey = '';

/** This window, so the live stream can say which save was its own (no reload for it). */
export function clientId(): string {
  if (!clientKey) {
    try {
      clientKey = sessionStorage.getItem('app.client') ?? '';
      if (!clientKey) { clientKey = randomId(); sessionStorage.setItem('app.client', clientKey); }
    } catch { clientKey = randomId(); }
  }
  return clientKey;
}

/**
 * The page's values for a server action. A component keeps its value under a dotted name
 * ("Pin.Value"); the request's values map takes a plain name only, so the dot travels as _DOT_
 * and the action reads the value back as "Pin.Value" (page.server.ts pageValues).
 */
const serverValues = (values: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values))
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value))
      out[name.replace(/\./g, '_DOT_')] = value;
  return out;
};

/**
 * Run ONE data action on the server: it reads and saves inside ONE transaction and answers with
 * every record it changed (put into the rows, no reload) and the steps to apply, in order.
 * A step that needs the person (a question) or the device (its position) is answered here and
 * the action runs again from the start: nothing was saved, so nothing is done twice.
 */
export async function runAction(ctx: ActionContext, pageApi: string, action: string,
  rowObject: string, go: (to: string | number) => void): Promise<void> {
  // A second tap of the SAME row while its action runs is ignored; a tap on ANOTHER product is
  // its own action and is never dropped (the server also remembers each tap's id, so a double
  // tap that got through still saves only once).
  const key = pageApi + '.' + action + '|' + (ctx.event?.recordId ?? '') + '|' + (ctx.event?.index ?? '');
  if (running.has(key)) return;
  running.add(key);
  try {
  const input = {
    values: serverValues(ctx.page.values),
    recordId: ctx.event?.recordId ?? '',
    rowObject,
    event: { value: ctx.event?.value, index: ctx.event?.index, label: ctx.event?.label },
    sessionId: ctx.sessionId ?? '',
    deviceKey: savedTill(),
  };
  const answers: Record<string, boolean> = {};
  const device: Record<string, unknown> = {};
  // ONE id for this tap: the answer it asked for (a confirm) is re-sent with the same id.
  const requestId = randomId();
  for (let round = 0; round < 3; round++) {
    const answer = (await send('POST', '/apps/' + encodeURIComponent(appName) + '/actions', {
      page: pageApi, action, requestId, input: { ...input, answers, device }, clientId: clientId(),
    })) as { ok?: boolean; error?: string; effects?: Effect[]; changes?: Change[];
      needs?: { kind: string; message?: string } } | undefined;
    if (!answer || answer.ok === false) {
      const needs = answer?.needs;
      if (needs?.kind === 'confirm') { answers.confirm = window.confirm(needs.message ?? 'Continue?'); continue; }
      if (needs?.kind === 'location') { device.LOCATION = await whereIAm(); continue; }
      throw new Error(answer?.error || 'The action failed');
    }
    applyChanges(answer.changes ?? []);
    for (const effect of answer.effects ?? []) {
      if ('go' in effect) { if (effect.go === -1) go(-1); else go(effect.go); }
      else if ('print' in effect) await printTemplate(effect.print.template, effect.print.value);
      else if ('set' in effect) ctx.page.set(effect.set.component, effect.set.property, effect.set.value);
      else if ('dialog' in effect) window.alert(effect.dialog.message);
      else if ('lockscreen' in effect) lockScreen();
    }
    return;
  }
  throw new Error('The action asked too many questions; nothing was saved');
  } finally {
    running.delete(key);
  }
}

/* ---------- the values a page's record sets filter on ---------- */
/**
 * The record this page shows, when the address names one (/pages/bill?recordId=…): a popup
 * opened for a row, a table's own screen. Both the hash route and the address are read.
 */
export function pageRecordId(): string {
  const from = (text: string): string => {
    const at = text.indexOf('?');
    if (at < 0) return '';
    const query = new URLSearchParams(text.slice(at + 1));
    return query.get('recordId') ?? query.get('RecordId') ?? query.get('Id') ?? '';
  };
  return from(location.hash.slice(1)) || from(location.search);
}

const textOf = (value: unknown): string => value === null || value === undefined ? '' : String(value);
/** A row's field, however the server spelled it (DeviceId / deviceId). */
const rowField = (row: Row | undefined, name: string): unknown => row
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

/** This device's till: the active POS Terminal whose DeviceId this browser was saved as. */
let tillLookup: Promise<Row | undefined> | undefined;
function tillRecord(): Promise<Row | undefined> {
  return tillLookup ?? (tillLookup = (async () => {
    const key = savedTill();
    if (!key) return undefined;
    return getRecord('NamedDevice', { DeviceId: key, DeviceType: 'POS Terminal', Active: 'true' });
  })().catch(() => undefined));
}

/** The till a customer display follows: the till showing it, else the only active till. */
let mirrorLookup: Promise<string> | undefined;
function mirrorKey(): Promise<string> {
  return mirrorLookup ?? (mirrorLookup = (async () => {
    const key = savedTill();
    if (!key) return '';
    const shown = await read('NamedDevice',
      { CustomerDisplayKey: key, DeviceType: 'POS Terminal', Active: 'true' }, 2);
    const till = shown.rows[0];
    if (till) return textOf(rowField(till, 'DeviceId')) || key;
    const all = await read('NamedDevice', { DeviceType: 'POS Terminal', Active: 'true' }, 2);
    return all.total === 1 ? textOf(rowField(all.rows[0], 'DeviceId')) || key : key;
  })().catch(() => ''));
}

/** A criterion the page works out at open: "state:recordId", "till:Name", "device:Key"… */
async function valueOf(marker: string): Promise<string> {
  const at = marker.indexOf(':');
  const kind = at < 0 ? marker : marker.slice(0, at), name = at < 0 ? '' : marker.slice(at + 1);
  switch (kind) {
    // @ThisPage.Input.X: blank until typed, exactly as the runtime reads it when the page opens.
    // The record the page was opened for is the one value it already knows.
    case 'state': {
      const key = name.startsWith('input.') ? name.slice(6) : name;
      return key === 'recordId' || key === 'RecordId' ? pageRecordId() : '';
    }
    case 'till': return textOf(rowField(await tillRecord(), name));
    case 'device':
      if (name === 'Key') return savedTill();
      if (name === 'MirrorKey') return await mirrorKey();
      return '';
    case 'session': return sessionValue(name);
    case 'tenant': return textOf(tenantValue(name));
    default: return '';
  }
}

/** A read's criteria, with each { $value } marker replaced by the page's own value. */
async function resolvedCriteria(criteria: Where | undefined): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [field, value] of Object.entries(criteria ?? {})) {
    const marker = value && typeof value === 'object' && '$value' in (value as { $value?: unknown })
      ? textOf((value as { $value?: unknown }).$value) : '';
    out[field] = marker ? await valueOf(marker) : textOf(value);
  }
  return out;
}

export async function create(object: string, values: Where): Promise<Row | undefined> {
  // A write before a read it may affect: the kept writes are saved first, in order.
  await flushWrites();
  const answer = (await send('POST', '/records/' + encodeURIComponent(object), values)) as
    { id?: string; record?: Row } | undefined;
  return answer?.record ?? (answer?.id ? { Id: answer.id } : undefined);
}

export async function update(object: string, id: unknown, values: Where): Promise<Row | undefined> {
  await flushWrites();
  const answer = (await send('PATCH',
    '/records/' + encodeURIComponent(object) + '/' + encodeURIComponent(String(id)), values)) as
    { record?: Row } | undefined;
  return answer?.record;
}

export async function remove(object: string, id: unknown): Promise<void> {
  await flushWrites();
  await send('DELETE', '/records/' + encodeURIComponent(object) + '/' + encodeURIComponent(String(id)));
}

/** A created record's Id, before the action is saved: {"$ref": n} is the Id write n creates. */
type Ref = { $ref: number };
/** One write an action makes: kept until the action ends, then saved with the rest. */
type Write = { op: 'create' | 'update' | 'remove'; object: string; id?: string | Ref; values?: Where };

let pending: Write[] | null = null;
let turn: Promise<unknown> = Promise.resolve();

/**
 * An action's writes: kept together and saved in ONE transaction, all of them or none.
 * The generated action wraps its body in this (page.logic.ts: actionWrites).
 */
export function actionWrites<T>(run: () => Promise<T>): Promise<T> {
  // An action started by another action: the same writes, and nothing is left unsent.
  if (pending) return run().then(async value => { await flushWrites(); return value; });
  // One action at a time in this window, so its writes keep the order it made them in.
  const started = turn.then(async () => {
    pending = [];
    try {
      const value = await run();
      await flushWrites();
      return value;
    } finally {
      pending = null;
    }
  });
  turn = started.catch(() => undefined);
  return started;
}

/** Save the writes kept so far: ONE request, ONE server transaction, all or none. */
export async function flushWrites(): Promise<void> {
  if (!pending || !pending.length) return;
  // The server takes 500 writes in one transaction; a bigger action must be split by hand.
  if (pending.length > 500) throw new Error('An action can save at most 500 records; it has ' + pending.length);
  const writes = pending.splice(0, pending.length);
  try {
    await send('POST', '/records-transaction', { writes });
  } catch (error) {
    pending.unshift(...writes);
    throw error;
  }
}

/** Keep a write for the end of the action; one made outside an action is sent at once.
 * Its place in the kept writes is the number a later write names it by ({"$ref": n}). */
function keep(write: Write): number {
  if (pending) { pending.push(write); return pending.length - 1; }
  pending = [write];
  void flushWrites().catch(() => undefined);
  return 0;
}

/** CREATERECORD / UPDATERECORD / DELETERECORD: always kept for the action's one transaction.
 * A create returns its row with the values it wrote, and an Id marker the server fills in. */
export function queueCreate(object: string, values: Where): Row {
  const at = keep({ op: 'create', object, values });
  return { Id: { $ref: at } as Ref, ...values };
}
export function queueUpdate(object: string, id: unknown, values: Where): Row {
  keep({ op: 'update', object, id: id as string | Ref, values });
  return { Id: id, ...values };
}
export function queueRemove(object: string, id: unknown): void {
  keep({ op: 'remove', object, id: id as string | Ref });
}

/** A save the server reports: which Object changed, and how. */
/** A save somewhere: which Object, which rows, and the window that made it (when known). */
export type LiveChange = { object: string; ids: string[]; count: number; operation: string; client?: string };
export type LiveEvent = { kind: 'change'; change: LiveChange } | { kind: 'resync' };

const listeners = new Set<(event: LiveEvent) => void>();
let streaming = false;
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

function tell(event: LiveEvent): void {
  for (const listener of listeners) {
    try { listener(event); } catch { /* one page's failure is not the others' */ }
  }
}

/** One line of the event stream: its event name and its data. */
const eventOf = (block: string): { name: string; data: string } => {
  let name = '', data = '';
  for (const line of block.split('\\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  return { name, data };
};

/** Read the stream the server sends: a save somewhere, or 'resync' (read everything again). */
async function pump(body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) { try { reader.releaseLock(); } catch { /* already closed */ } return; }
    buffer += decoder.decode(chunk.value, { stream: true });
    let end = buffer.indexOf('\\n\\n');
    while (end >= 0) {
      const event = eventOf(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
      if (event.name === 'change' && event.data) {
        try {
          const change = JSON.parse(event.data) as LiveChange;
          if (change && typeof change.object === 'string') tell({ kind: 'change', change });
        } catch { /* not a change this app can use */ }
      } else if (event.name === 'resync') tell({ kind: 'resync' });
      end = buffer.indexOf('\\n\\n');
    }
  }
}

/** One stream per window; it reconnects by itself and resyncs after a gap. */
function startStream(): void {
  if (streaming) return;
  streaming = true;
  void (async () => {
    let failures = 0, wasOpen = false;
    for (;;) {
      try {
        const response = await fetch(base + '/live-changes', {
          credentials: 'include',
          headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + await signedIn() },
        });
        // A token that ran out is refreshed, then the stream asks again.
        if (response.status === 401) { token = undefined; continue; }
        if (!response.ok || !response.body) throw new Error('Live changes unavailable');
        failures = 0;
        // The stream was down: anything may have been saved meanwhile.
        if (wasOpen) tell({ kind: 'resync' });
        wasOpen = true;
        await pump(response.body);
        tell({ kind: 'resync' });
      } catch (error) {
        // No session in this browser: the app is signing in, not waiting for changes.
        if (error instanceof Error && error.message === 'Sign in to open this app') return;
      }
      failures = Math.min(failures + 1, 5);
      await pause(500 * Math.pow(2, failures - 1));
    }
  })();
}

/** Listen for saves; returns the function that stops listening. */
export function subscribeLive(listener: (event: LiveEvent) => void): () => void {
  listeners.add(listener);
  startStream();
  return () => { listeners.delete(listener); };
}

/** GUESTLINK(App, RecordId): the record's guest link the server makes (x.Url, x.Path, x.Id). */
export async function guestLink(app: unknown, recordId: unknown): Promise<Row> {
  const answer = (await step('/action-formulas/guest-link', {
    appId: String(app ?? ''), recordId: String(recordId ?? ''),
  })) as { id?: string; path?: string; url?: string } | undefined;
  return { Id: String(answer?.id ?? ''), Path: String(answer?.path ?? ''),
    Url: String(answer?.url ?? '') };
}

/** The till device this browser was saved as (localStorage, set at sign-in). */
const TILL_KEY = 'app.till.device';
const savedTill = (): string => {
  try { return localStorage.getItem(TILL_KEY) ?? ''; } catch { return ''; }
};
const rememberTill = (answer: unknown): void => {
  const key = (answer as { till_device?: unknown } | undefined)?.till_device;
  if (typeof key === 'string' && key) {
    try { localStorage.setItem(TILL_KEY, key); } catch { /* a browser that keeps no storage */ }
  }
};

/** LOCKSCREEN(): the till covers this screen until its PIN is typed (App.tsx LockScreen). */
export function lockScreen(): void {
  window.dispatchEvent(new CustomEvent('app:lock'));
}

/** App.tsx: run when a page of the app runs LOCKSCREEN(). */
export function onLock(run: () => void): () => void {
  const listen = () => run();
  window.addEventListener('app:lock', listen);
  return () => window.removeEventListener('app:lock', listen);
}

/** The lock screen's Unlock: this device's till PIN (/auth/till-device/unlock). */
export async function unlockTill(pin: unknown): Promise<void> {
  const key = savedTill();
  if (!key) throw new Error('This device is not signed in as a till: reload to sign in');
  await send('POST', '/auth/till-device/unlock', { key, pin: String(pin ?? '') });
}

/** LOCATION(AS(x)): the device's position (the browser asks its owner first). */
export function whereIAm(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This device cannot tell where it is')); return; }
    navigator.geolocation.getCurrentPosition(
      position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => reject(new Error('The device did not allow its position')), { timeout: 15000 });
  });
}

/** SIGNIN(user, pin): 4-8 digits are a saved till's PIN, anything else a password. */
export async function signIn(user: unknown, pin: unknown): Promise<void> {
  const secret = String(pin ?? '');
  const key = savedTill();
  if (key && /^\d{4,8}$/.test(secret)) {
    await send('POST', '/auth/till-device/unlock', { key, pin: secret });
    return;
  }
  const email = String(user ?? '');
  // Sign in as this till too, so it gets a device key (pairing a display needs one). A person
  // with no till PIN yet is signed in without it, as before.
  try {
    rememberTill(await send('POST', '/auth/login', { email, password: secret, tillDevice: true }));
  } catch (error) {
    if (!/till PIN/i.test(error instanceof Error ? error.message : '')) throw error;
    rememberTill(await send('POST', '/auth/login', { email, password: secret }));
  }
}

/** What an action step answered (the PDF it made, say). */
async function step(path: string, values: Where): Promise<unknown> {
  return send('POST', path, values);
}

export const createPdf = (template: unknown, recordId: unknown) =>
  step('/action-formulas/create-pdf', { template: String(template ?? ''), recordId: String(recordId ?? '') });

/** PRINT(template, value): the page named by the template prints, in this browser (see print.tsx). */
export async function printTemplate(template: unknown, value: unknown): Promise<void> {
  const { printPage } = await import(${q('./print')});
  await printPage(String(template ?? ''), value);
}

/** EMAIL / WHATSAPP / SMS: the message goes through the Named Credential that sends it. */
const communicate = (channel: string, credential: unknown, values: unknown[]) =>
  step('/action-formulas/communication', {
    channel,
    credential: String(credential ?? ''),
    // The server takes text: a blank part (a missing attachment) is left out.
    values: values.filter(value => value !== undefined && value !== null && value !== '').map(String),
  });

export const sendEmail = (credential: unknown, to: unknown, subject: unknown, body: unknown,
  attachment?: unknown) => communicate('EMAIL', credential, [to, subject, body, attachment]);
export const sendWhatsApp = (credential: unknown, to: unknown, message: unknown) =>
  communicate('WHATSAPP', credential, [to, message]);
export const sendSms = (credential: unknown, to: unknown, message: unknown) =>
  communicate('SMS', credential, [to, message]);

export const callout = (operation: unknown, ...values: unknown[]) =>
  step('/action-formulas/callout', { operation: String(operation ?? ''), values });

export const deviceCommand = (key: unknown, command: unknown, text?: unknown, image?: unknown) =>
  step('/action-formulas/device-job', {
    key: String(key ?? ''),
    command: String(command ?? ''),
    ...(text === undefined ? {} : { text: String(text) }),
    ...(image === undefined ? {} : { image: String(image) }),
  });

export const runFlow = (name: unknown) =>
  step('/flows/' + encodeURIComponent(String(name ?? '')) + '/execute', { inputs: {} });

/** A screen following this till that shows the page (PAGEVALUE / RUNONPAGE / PAIRDISPLAY). */
const screens = (kind: 'value' | 'run' | 'list' | 'approve' | 'rename' | 'revoke', body: Where) =>
  step('/screens/' + kind, { deviceKey: savedTill(), ...body });

export const pageValue = (page: unknown, component: unknown, property: unknown, value: unknown) =>
  screens('value', { page: String(page ?? ''), component: String(component ?? ''),
    property: String(property ?? ''), value });
export const runOnPage = (page: unknown, name: unknown) =>
  screens('run', { page: String(page ?? ''), sub: String(name ?? '') });

/** A screen paired to this till (PAIRDISPLAY). */
export type PairedScreen = { id: string; name: string; pageApiName: string;
 online: boolean; lastSeenAt: string | null };

export async function listScreens(): Promise<PairedScreen[]> {
  const answer = (await screens('list', {})) as { screens?: PairedScreen[] } | undefined;
  return Array.isArray(answer?.screens) ? answer.screens : [];
}

/** PAIRDISPLAY(page): the 4 digits the other screen shows, and who is pairing it. */
export async function pairScreen(code: unknown, name: unknown, appId: unknown,
  page: unknown): Promise<void> {
  await screens('approve', { code: String(code ?? ''), name: String(name ?? ''),
    appId: String(appId ?? ''), pageApiName: String(page ?? '') });
}
export async function renameScreen(id: unknown, name: unknown): Promise<void> {
  await screens('rename', { id, name: String(name ?? '') });
}
export async function unpairScreen(id: unknown): Promise<void> {
  await screens('revoke', { id });
}

/** PAIRDISPLAY(page): the pairing box opens (pairScreens.tsx listens for this). */
export function pairDisplay(page: unknown): void {
  window.dispatchEvent(new CustomEvent('app:pair-display', { detail: { page: String(page ?? '') } }));
}

/** A record's paired tablets (PAIRGUEST): the table's own tablets, by its record. */
export async function listGuestScreens(recordId: unknown): Promise<PairedScreen[]> {
  const answer = (await screens('list', { guestRecordId: String(recordId ?? '') })) as
    { screens?: PairedScreen[] } | undefined;
  return Array.isArray(answer?.screens) ? answer.screens : [];
}

/** PAIRGUEST(App, RecordId): pair the tablet showing /display as that record's guest. */
export async function pairGuestScreen(code: unknown, name: unknown, app: unknown,
  recordId: unknown): Promise<void> {
  await screens('approve', { code: String(code ?? ''), name: String(name ?? ''),
    appId: String(app ?? ''), guestRecordId: String(recordId ?? '') });
}

/** PAIRGUEST(App, RecordId): the pairing box opens for that record (pairScreens.tsx). */
export function pairGuest(app: unknown, recordId: unknown): void {
  window.dispatchEvent(new CustomEvent('app:pair-guest', {
    detail: { app: String(app ?? ''), recordId: String(recordId ?? '') },
  }));
}

/** WAIT(minutes, seconds): no request, the action waits on this device. */
export const waitFor = (minutes: unknown, seconds: unknown) => new Promise<void>((resolve) => {
  const ms = (Number(minutes) || 0) * 60000 + (Number(seconds) || 0) * 1000;
  setTimeout(resolve, Math.max(0, ms));
});

/** The connections the tenant has: names only, never a secret. */
export type Connections = { systemAvailable: string[]; systemConnected: string[]; customConnected: string[] };

let connections: Connections | null = null;

/** CONNECTED("whatsapp"): TRUE when that connector, or your own callout, is connected. */
export function isConnected(name: unknown): boolean {
  if (!connections) return false;
  const given = typeof name === 'string' ? name.trim().toLowerCase().replace(/-/g, '_') : '';
  const key = given.startsWith('onesys_') ? given.slice('onesys_'.length) : given;
  if (!/^[a-z][a-z0-9_]{0,127}$/.test(key)) return false;
  const system = given.startsWith('onesys_') || connections.systemAvailable.includes(key);
  return (system ? connections.systemConnected : connections.customConnected).includes(key);
}

/** Read the connections once, before the pages are drawn (App.tsx waits for it). */
export async function loadConnections(): Promise<void> {
  const answer = (await request('/auth/me')) as { user?: { connections?: Partial<Connections> } } | undefined;
  const found = answer?.user?.connections ?? {};
  connections = {
    systemAvailable: [...(found.systemAvailable ?? [])],
    systemConnected: [...(found.systemConnected ?? [])],
    customConnected: [...(found.customConnected ?? [])],
  };
}

/** Who is signed in, their company, their rights and the tenant's settings. */
export type Session = {
  user: Row;
  company: Row;
  tenantId: string;
  permissions: string[];
  settings: Row;
};

let session: Session = { user: {}, company: {}, tenantId: '', permissions: [], settings: {} };

/** The session the pages read: filled once by loadSession(). */
export const sessionOf = (): Session => session;

/**
 * tenant("key"), as UNE's own tenant(name) reads it: a tenant setting (the company profile),
 * then a Company field of the same name, ignoring case.
 */
export function tenantValue(name: unknown): unknown {
  const key = String(name ?? '').trim();
  if (!key) return undefined;
  if (key in session.settings) return session.settings[key];
  const lower = key.toLowerCase();
  for (const [setting, value] of Object.entries(session.settings))
    if (setting.toLowerCase() === lower) return value;
  for (const [field, value] of Object.entries(session.company))
    if (field.toLowerCase() === lower) return value;
  return undefined;
}

/** The session of one page in this tab, kept across reloads (as a UNE page session is). */
export function pageSessionId(pageKey: string): string {
  const key = 'app.page.' + pageKey + '.session';
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) return saved;
    const made = randomId();
    sessionStorage.setItem(key, made);
    return made;
  } catch {
    return randomId();
  }
}

const randomId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : String(Date.now()) + Math.random().toString(16).slice(2);

/**
 * Read the session once, before the pages are drawn: the person and their permissions
 * (/auth/me), the tenant's settings (/tenant/company-profile) and the Company record.
 */
export async function loadSession(): Promise<void> {
  const me = (await request('/auth/me')) as { user?: Row } | undefined;
  const user = (me?.user ?? {}) as Row;
  const settings: Row = {};
  let company: Row = {};
  try {
    const profile = (await request('/tenant/company-profile')) as
      { profile?: Row; companyRecordId?: string | null } | undefined;
    Object.assign(settings, profile?.profile ?? {});
  } catch { /* a tenant with no company profile */ }
  try {
    const found = (await request('/records/Company?limit=1')) as { records?: Row[] } | undefined;
    company = found?.records?.[0] ?? {};
  } catch { /* a tenant with no Company object */ }
  session = {
    // The Company record wins; the profile fills what the record does not have.
    company: { ...settings, ...company },
    user: { ...user, name: String(user.displayName ?? user.name ?? '') },
    tenantId: String(user.tenantId ?? ''),
    permissions: Array.isArray(user.permissions) ? user.permissions.map(String) : [],
    settings,
  };
  const found = (user.connections ?? {}) as Partial<Connections>;
  connections = {
    systemAvailable: [...(found.systemAvailable ?? [])],
    systemConnected: [...(found.systemConnected ?? [])],
    customConnected: [...(found.customConnected ?? [])],
  };
}

/** VERIFYPIN([user,] pin): the PIN is compared with its stored hash on the server. */
export async function verifyPin(pin: unknown, user?: unknown): Promise<boolean> {
  const answer = (await send('POST', '/action-formulas/verify-pin', {
    pin: String(pin ?? ''),
    ...(user === undefined || user === null || user === '' ? {} : { userId: String(user) }),
  })) as { valid?: unknown } | undefined;
  return answer?.valid === true;
}
`;

/** pairScreens.tsx: PAIRDISPLAY(page) opens this box (the screens of /api/screens). */
const pairSource=(appApi:string):string=>`${HEADER}
import { useEffect, useState } from 'react';
import { listGuestScreens, listScreens, pairGuestScreen, pairScreen, renameScreen, unpairScreen, type PairedScreen } from ${q('./data')};

/** This app, so the screen that is paired follows it. */
const APP_API = ${q(appApi)};

/** data.ts sends this when a page runs PAIRDISPLAY(page). */
const PAIR_EVENT = 'app:pair-display';
/** data.ts sends this when a page runs PAIRGUEST(app, recordId): a table's own tablet. */
const GUEST_EVENT = 'app:pair-guest';

const when = (seen: string | null): string => {
  if (!seen) return 'not opened yet';
  const minutes = Math.round((Date.now() - Date.parse(seen)) / 60000);
  if (minutes < 2) return 'online';
  if (minutes < 60) return minutes + ' min ago';
  return new Date(seen).toLocaleString();
};

/** The screens paired to this device: pair one by its 4-digit code, rename or unpair it. */
export function PairScreens() {
  const [page, setPage] = useState('');
  // PAIRGUEST: the app and the record whose tablet is being paired.
  const [guest, setGuest] = useState<{ app: string; recordId: string } | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [screens, setScreens] = useState<PairedScreen[]>([]);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const open = (event: Event) => {
      setGuest(null);
      setPage(String((event as CustomEvent<{ page?: string }>).detail?.page ?? ''));
      setCode('');
      setName('');
      setMessage('');
      setFailed(false);
    };
    const openGuest = (event: Event) => {
      const detail = (event as CustomEvent<{ app?: string; recordId?: string }>).detail;
      setPage('');
      setGuest({ app: String(detail?.app ?? ''), recordId: String(detail?.recordId ?? '') });
      setCode('');
      setName('');
      setMessage('');
      setFailed(false);
    };
    // Leaving the screen closes the box: it belongs to the page that opened it.
    const leave = () => { setPage(''); setGuest(null); };
    window.addEventListener(PAIR_EVENT, open);
    window.addEventListener(GUEST_EVENT, openGuest);
    window.addEventListener('hashchange', leave);
    window.addEventListener('popstate', leave);
    return () => {
      window.removeEventListener(PAIR_EVENT, open);
      window.removeEventListener(GUEST_EVENT, openGuest);
      window.removeEventListener('hashchange', leave);
      window.removeEventListener('popstate', leave);
    };
  }, []);

  const running = page !== '' || guest !== null;
  const now = () => guest ? listGuestScreens(guest.recordId) : listScreens();

  useEffect(() => {
    if (!running) return;
    let live = true;
    (guest ? listGuestScreens(guest.recordId) : listScreens())
      .then(found => { if (live) setScreens(found); })
      .catch((error: unknown) => {
        if (!live) return;
        setFailed(true);
        setMessage(error instanceof Error ? error.message : 'The screens could not be read');
      });
    return () => { live = false; };
  }, [running, page, guest]);

  if (!running) return null;

  const say = (text: string, error = false) => { setMessage(text); setFailed(error); };

  const pair = async () => {
    if (!/^[0-9]{4}$/.test(code)) { say('Type the 4 digits shown on the screen', true); return; }
    try {
      if (guest) await pairGuestScreen(code, name.trim(), guest.app, guest.recordId);
      else await pairScreen(code, name.trim(), APP_API, page);
      setCode('');
      setName('');
      say('Paired. The screen opens in a moment.');
      setScreens(await now());
    } catch (error) {
      say(error instanceof Error ? error.message : 'That code did not work', true);
    }
  };

  const rename = async (screen: PairedScreen) => {
    const next = window.prompt('Name of the screen', screen.name);
    if (next === null) return;
    try {
      await renameScreen(screen.id, next.trim());
      setScreens(await now());
    } catch (error) {
      say(error instanceof Error ? error.message : 'The screen could not be renamed', true);
    }
  };

  const unpair = async (screen: PairedScreen) => {
    try {
      await unpairScreen(screen.id);
      say(screen.name + ' unpaired. It shows a new code now.');
      setScreens(await now());
    } catch (error) {
      say(error instanceof Error ? error.message : 'The screen could not be unpaired', true);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Customer displays"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)',
        display: 'grid', placeItems: 'center', zIndex: 2147483000 }}>
      <div style={{ background: '#fff', borderRadius: 12, padding: 20,
        width: 'min(440px, 92vw)', font: '14px system-ui, sans-serif', color: '#111' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{guest ? 'Tablets for this table' : 'Customer displays'}</h2>
        <p style={{ margin: '0 0 12px', color: '#444' }}>
          On the other screen open this site's /display page, then type the code it shows.
        </p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input value={code} inputMode="numeric" maxLength={4} placeholder="0000"
            aria-label="4-digit code from the screen"
            onChange={event => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            onKeyDown={event => { if (event.key === 'Enter') void pair(); }}
            style={{ width: 78, padding: 8 }} />
          <input value={name} maxLength={60} placeholder={guest ? 'Name, e.g. Table 3 tablet' : 'Name, e.g. Counter'}
            aria-label="Screen name (optional)"
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') void pair(); }}
            style={{ flex: 1, padding: 8 }} />
          <button type="button" onClick={() => void pair()}>Pair</button>
        </div>
        {message ? <p style={{ color: failed ? '#b00020' : '#00602a', margin: '0 0 8px' }}>{message}</p> : null}
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
          {screens.length === 0 ? <li style={{ color: '#666' }}>{guest ? 'No tablets paired yet.' : 'No displays paired yet.'}</li> : null}
          {screens.map(screen => (
            <li key={screen.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' }}>
              <span style={{ flex: 1 }}>{screen.name}</span>
              <span style={{ color: '#666' }}>{screen.online ? 'Online' : when(screen.lastSeenAt)}</span>
              <button type="button" onClick={() => void rename(screen)}>Rename</button>
              <button type="button" onClick={() => void unpair(screen)}>Unpair</button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => { setPage(''); setGuest(null); }}>Close</button>
      </div>
    </div>
  );
}
`;

/** print.tsx: PRINT(template, value) draws that page of the app in a hidden frame, then prints it. */
const printSource=(pages:AppPage[]):string=>`${HEADER}
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

/** The pages this app can print, by page API name (a PRINT template names one of them). */
const PAGES: Record<string, () => Promise<{ default: () => ReactElement }>> = {
${pages.map(page=>'  '+q(page.apiName)+': () => import('+q(pageModule(page))+'),').join('\n')}
};

/** PRINT(template, value): render the print page, wait for its rows, print, then clean up. */
export async function printPage(template: string, value: unknown): Promise<void> {
  const load = PAGES[template];
  if (!load) throw new Error('This app has no page "' + template + '" to print');
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  const win = frame.contentWindow, doc = frame.contentDocument;
  if (!win || !doc) { frame.remove(); throw new Error('Unable to open the print window'); }
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>');
  doc.close();
  doc.title = template.replace(/[_-]+/g, ' ');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  // The page's own code and styles are loaded now, so its CSS can be copied with the rest.
  const Page = (await load()).default;
  for (const sheet of document.querySelectorAll('link[rel="stylesheet"],style'))
    doc.head.appendChild(doc.importNode(sheet, true));
  const style = doc.createElement('style');
  style.textContent = '@page{margin:0}body{margin:0}'
    + '@media print{button,input[type="checkbox"],.data-row-actions{display:none!important}}';
  doc.head.appendChild(style);
  // The record the page prints (PRINT's second argument), for a template that reads it.
  if (value !== undefined && value !== null)
    doc.body.setAttribute('data-record', typeof value === 'string' ? value : JSON.stringify(value));
  const root = createRoot(host);
  root.render(<MemoryRouter><Page /></MemoryRouter>);
  // Its rows come from the server: give them a moment to arrive before printing.
  await new Promise<void>(resolve => setTimeout(resolve, 700));
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    try { root.unmount(); } catch { /* already gone */ }
    frame.remove();
  };
  win.addEventListener('afterprint', () => setTimeout(remove, 500), { once: true });
  win.focus();
  win.print();
  setTimeout(remove, 60000);
}
`;

export function appFiles(input:{appApi:string;title:string;pages:AppPage[];
 /** A page has more than one layout: the width picks it. */
 screenSwitcher?:boolean;
 /** A page runs PAIRDISPLAY: the pairing box is mounted in App.tsx. */
 pairScreens?:boolean;
 /** The tenant's brand as CSS variables (A's themeCss): written once as theme.css. */
 themeCss?:string}):AppFile[]{
 const name=String(input.appApi??'').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'')||'app';
 // A developer's app: lint, format and a strict typecheck are part of it, not an extra.
 const packageJson=JSON.stringify({
  name,private:true,version:'0.1.0',type:'module',
  scripts:{dev:'vite',build:'tsc --noEmit && vite build',preview:'vite preview',
   typecheck:'tsc --noEmit',lint:'eslint .',format:'prettier --write .'},
  dependencies:{react:'^18.3.1','react-dom':'^18.3.1','react-router-dom':'^6.28.0'},
  devDependencies:{'@types/react':'^18.3.12','@types/react-dom':'^18.3.1','@vitejs/plugin-react':'^4.3.4',
   typescript:'^5.6.2',vite:'^5.4.11',eslint:'^9.15.0','typescript-eslint':'^8.15.0',
   'eslint-plugin-react-hooks':'^5.0.0',prettier:'^3.3.3'}
 },null,2)+'\n';
 /** The app's lint rules: TypeScript's recommended set, plus the hooks rules. */
 const eslintConfig=["import tseslint from 'typescript-eslint';",
  "import reactHooks from 'eslint-plugin-react-hooks';",'',
  'export default tseslint.config(',
  '  ...tseslint.configs.recommended,',
  '  {',
  "    files: ['**/*.{ts,tsx}'],",
  "    plugins: { 'react-hooks': reactHooks },",
  '    rules: {',
  '      ...reactHooks.configs.recommended.rules,',
  '      // A handler the page never calls is worth seeing; an unused argument is not.',
  // A page with no component values has an empty state type: `{}` is what it is.
  "      '@typescript-eslint/no-empty-object-type': ['error', { allowObjectTypes: 'always' }],",
  "      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],",
  "      '@typescript-eslint/no-explicit-any': 'off',",
  "      'no-empty': 'off',",
  '    },',
  '  },',
  "  { ignores: ['dist/**', 'build/**'] },",
  ');',''].join('\n');
 const prettierConfig=JSON.stringify({singleQuote:true,printWidth:100,semi:true,
  trailingComma:'all',arrowParens:'always'},null,2)+'\n';
 const indexHtml=['<!doctype html>','<html lang="en">','  <head>','    <meta charset="utf-8" />',
  '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
  '    <title>'+input.title+'</title>','  </head>','  <body>','    <div id="root"></div>',
  '    <script type="module" src="/main.tsx"></script>','  </body>','</html>',''].join('\n');
 const main=[HEADER,'',
  "import { StrictMode } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  // HashRouter: the same app runs from a folder, a file server or the app link, at any path.
  "import { HashRouter } from 'react-router-dom';",
  importedModule('App','./App'),
  importedFile('./app.css'),
  ...(input.themeCss?[importedFile('./theme.css')]:[]),
  '',
  "createRoot(document.getElementById('root')!).render(",
  '  <StrictMode>',
  '    <HashRouter>',
  '      <App />',
  '    </HashRouter>',
  '  </StrictMode>,',
  ');',
  ''].join('\n');
 // A route per page; "/" opens the first one. SCREEN(...) in an action goes to its path.
 const imports=input.pages.map((page,index)=>importedModule('Page'+index,pageModule(page)));
 const routes:string[]=[];
 const open=input.pages[0];
 // A page is routed by its own name (/billing), not by where its files sit.
 if(open)routes.push(`      <Route path="/" element={<Navigate to=${q('/'+open.folder)} replace />} />`);
 input.pages.forEach((page,index)=>{
  routes.push(`      <Route path=${q('/'+page.folder)} element={<Page${index} />} />`);
  // A link written the old way (/pages/billing) still opens the page it names.
  routes.push(`      <Route path=${q('/pages/'+page.folder)}
        element={<Navigate to=${q('/'+page.folder)} replace />} />`);
 });
 // CONNECTED(...) is answered from the connections read once, so the app waits for them.
 const app=[HEADER,'',
  "import { useEffect, useState } from 'react';",
  "import { Navigate, Route, Routes } from 'react-router-dom';",
  importedModule('{ loadSession, onLock, unlockTill }','./data'),
  ...(input.pairScreens?[importedModule('{ PairScreens }','./pairScreens')]:[]),
  ...imports,
  '',
  'export default function App() {',
  '  const [ready, setReady] = useState(false);',
  '  // A page ran LOCKSCREEN(): the till stays covered until its PIN is typed (LockScreen).',
  '  const [locked, setLocked] = useState(false);',
  '  useEffect(() => {',
  '    let live = true;',
  '    void loadSession()',
  '      .catch(() => {})',
  '      .finally(() => { if (live) setReady(true); });',
  '    return () => { live = false; };',
  '  }, []);',
  '  useEffect(() => onLock(() => setLocked(true)), []);',
  '  if (!ready) return null;',
  '  if (locked) return <LockScreen onOpen={() => setLocked(false)} />;',
  '  return (',
  '    <>',
  '      <Routes>',
  ...routes.map(route=>'  '+route),
  '      </Routes>',
  ...(input.pairScreens?['      <PairScreens />']:[]),
  '    </>',
  '  );',
  '}',
  '',
  '/** LOCKSCREEN(): the screen is covered until the PIN of the till that locked it is typed. */',
  'function LockScreen({ onOpen }: { onOpen: () => void }) {',
  "  const [pin, setPin] = useState('');",
  "  const [error, setError] = useState('');",
  '  const unlock = async () => {',
  "    try { await unlockTill(pin); setPin(''); setError(''); onOpen(); }",
  "    catch (failure) { setError(failure instanceof Error ? failure.message : 'That PIN did not work'); }",
  '  };',
  '  return (',
  '    <div role="dialog" aria-label="Locked" style={{ position: \'fixed\', inset: 0, zIndex: 2147483000,',
  "      display: 'grid', placeItems: 'center', background: '#101828', color: '#fff' }}>",
  '      <div style={{ display: \'grid\', gap: 12, width: \'min(320px, 90vw)\' }}>',
  '        <h1 style={{ margin: 0, fontSize: 22 }}>Locked</h1>',
  '        <input type="password" inputMode="numeric" autoFocus value={pin} placeholder="Your PIN"',
  '          aria-label="Your PIN" onChange={event => setPin(event.target.value)}',
  "          onKeyDown={event => { if (event.key === 'Enter') void unlock(); }}",
  '          style={{ padding: 12, fontSize: 20 }} />',
  '        {error ? <p role="alert" style={{ margin: 0, color: \'#FDA29B\' }}>{error}</p> : null}',
  '        <button type="button" onClick={() => void unlock()} style={{ padding: 12, fontSize: 18 }}>Unlock</button>',
  '      </div>',
  '    </div>',
  '  );',
  '}',
  ''].join('\n');
 const css=['/* This app\'s own look: the page styles build on these values. */','',
  ':root { font-family: system-ui, sans-serif; }',
  'body { margin: 0; overflow: hidden; }','#root { padding: 0; }',
  '/* An image with no source shows nothing, not a broken-image icon. */',
  'img[src=""], img:not([src]) { display: none; }',
  '/* A MultiPage\'s own tab strip (a page with no active-page formula). */',
  '.tabs { display: flex; gap: 4px; padding: 2px 0; }',
  '.tabs button { font: inherit; padding: 2px 8px; border: 1px solid #d0d5dd; border-radius: 6px;',
  '  background: #fff; cursor: pointer; }','.tabs button.active { background: #EAF0FD; border-color: #2453D6; }',
  '/* A card grid or an ID card grid: one card per record. */',
  '.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));',
  '  gap: 10px; align-content: start; overflow: auto; }',
  '.card { display: flex; flex-direction: column; gap: 2px; padding: 8px; border: 1px solid #E4E7EC;',
  '  border-radius: 8px; background: #fff; text-align: left; }',
  '.card img { width: 100%; height: 72px; object-fit: cover; border-radius: 6px; }',
  '.card-field { font-size: 12px; color: #475467; }',
  '.card-buttons { display: flex; gap: 6px; margin-top: 4px; }',
  '/* A Dock\'s items. */','.dock { display: flex; gap: 6px; flex-wrap: wrap; }',''].join('\n');
 const config=[HEADER,'',"import react from '@vitejs/plugin-react';","import { defineConfig } from 'vite';",'',
  '// The One-engine server this app reads from: set UNE_API_URL (e.g. http://127.0.0.1:4000).',
  'const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;',
  "const api = env?.UNE_API_URL || 'http://127.0.0.1:4000';",
  '',
  'export default defineConfig({','  plugins: [react()],',
  "  server: { host: '127.0.0.1', proxy: { '/api': { target: api, changeOrigin: true } } },",
  "  preview: { proxy: { '/api': { target: api, changeOrigin: true } } },",
  '});',''].join('\n');
 // The app is typechecked in strict mode: a page cannot read a row it was not given.
 const tsconfig=JSON.stringify({compilerOptions:{target:'ES2022',lib:['ES2022','DOM','DOM.Iterable'],
  module:'ESNext',moduleResolution:'Bundler',jsx:'react-jsx',strict:true,skipLibCheck:true,noEmit:true,
  forceConsistentCasingInFileNames:true,noFallthroughCasesInSwitch:true,noImplicitOverride:true,
  allowImportingTsExtensions:false,types:['vite/client']},include:['**/*.ts','**/*.tsx']},null,2)+'\n';
 const width=[HEADER,'',
  "import { useEffect, useState } from 'react';",'',
  '/** The window width, kept up to date when the window is resized. */',
  'export function useScreenWidth(): number {',
  '  const [width, setWidth] = useState(() => window.innerWidth);',
  '  useEffect(() => {',
  '    const onResize = () => setWidth(window.innerWidth);',
  '    window.addEventListener(\'resize\', onResize);',
  '    return () => window.removeEventListener(\'resize\', onResize);',
  '  }, []);',
  '  return width;',
  '}',''].join('\n');
 return [{path:'package.json',content:packageJson},{path:'index.html',content:indexHtml},
  {path:'main.tsx',content:main},{path:'App.tsx',content:app},{path:'data.ts',content:DATA_SOURCE},
  {path:'app.css',content:css},{path:'vite.config.ts',content:config},{path:'tsconfig.json',content:tsconfig},
  {path:'eslint.config.js',content:eslintConfig},{path:'.prettierrc.json',content:prettierConfig},
  ...(input.themeCss?[{path:'theme.css',content:input.themeCss}]:[]),
  ...(input.screenSwitcher?[{path:'useScreenWidth.ts',content:width}]:[]),
  ...(input.pairScreens?[{path:'pairScreens.tsx',content:pairSource(input.appApi)}]:[]),
  {path:'print.tsx',content:printSource(input.pages)}];
}

/* ---------------- the clean output ---------------- */

/** The address the platform serves an app from: it keeps the name it already has. */
/** A comment that talks about the builder: where the file came from, not what it does. */
const BUILDER_NOTE=/\bGENERATED\b|\bGenerated by\b|\bUne\b|\bune[-.:@]|\bbuilder\b/i;

/**
 * The builder's words in code (not in a comment, not the platform's own page address).
 *
 * The converter may not write them: `Une`, an `une-` class, an `une.` or `@une/` import.
 * A file's own words - "June." in a label, "tune-up" in a heading - are its words and are
 * NOT matched: the name needs a boundary before it, so `June.` (J|une.) and `tune-up`
 * (t|une-) are left alone.
 */
const BUILDER_WORD=/\bUne\b|\bune[-.:@][A-Za-z@/]|@une\//;

/** Every place a file still says the builder's name: `path:line: the line`. */
export function builderWordsIn(files:readonly AppFile[]):string[]{
 const found:string[]=[];
 for(const file of files??[]){
  const text=String(file.content??'').split(PLATFORM).join('');
  text.split('\n').forEach((line,index)=>{
   // A comment was already removed; a line that still says it is code or text.
   if(BUILDER_WORD.test(line))found.push(file.path+':'+(index+1)+': '+line.trim().slice(0,160));
  });
 }
 return found;
}

/** Fail the conversion when any file still names the builder (the gate's check). */
export function assertCleanOutput(files:readonly AppFile[]):void{
 const found=builderWordsIn(files);
 if(found.length)throw new Error('The output still names the builder:\n'+found.join('\n'));
}

const PLATFORM='/une/apps/';

/**
 * A generated file, with nothing of the builder left in it: no "generated" header, no
 * builder vocabulary, no `data-library-component-id`, no `une-` class prefix. The pass runs
 * over every file of the app - the page's, the component's and the server's - so the app reads
 * as if a developer wrote it.
 */
export function cleanGeneratedFile(path:string,content:string):string{
 let text=String(content??'');
 // The platform's own address is part of the app API: it is put back untouched.
 const kept='\u0000platform\u0000';
 text=text.split(PLATFORM).join(kept);
   // A comment that says where the file came from, rather than what it does, goes. Only a
  // comment: a line of the app's own (a label, a formula) is never matched by this.
  text=text.replace(/^[ \t]*\/\*[\s\S]*?\*\/\n?/gm,(block:string)=>
   BUILDER_NOTE.test(block)?'':block);
  text=text.replace(/^[ \t]*\/\/[^\n]*\n?/gm,(line:string)=>
   BUILDER_NOTE.test(line)?'':line);
  // The builder's own id attribute and what it points at: nothing of it may print.
  text=text.replace(/\s+data-library-component-id(?:=(?:"[^"]*"|\{[^}]*\}))?/g,'');
  text=text.replace(/data-library-component-id/g,'');
 text=text.split(kept).join(PLATFORM);
 // Generous spacing, no trailing spaces, one newline at the end.
 text=text.replace(/[ \t]+$/gm,'').replace(/\n{3,}/g,'\n\n').replace(/^\n+/,'');
 return text.endsWith('\n')?text:text+'\n';
}

/**
 * The file as the app ships it: through the app's own Prettier settings, so what is written is
 * what `prettier --check` accepts, not something the reader reformats first. Only a file that is
 * being split is formatted here; a Prettier that cannot be run leaves the text as it was.
 */
const PRETTIER=join(dirname(fileURLToPath(import.meta.url)),'..','..','..','..','..','node_modules','prettier','bin','prettier.cjs');
const FORMATTED=new Set(['.ts','.tsx','.css','.json','.html']);
/** Every file of the app through the app's own Prettier settings, in one Prettier run. */
function formatted(files:AppFile[]):AppFile[]{
 const dir=mkdtempSync(join(tmpdir(),'app-format-'));
 try{
  const config=files.find(file=>file.path==='.prettierrc.json');
  writeFileSync(join(dir,'.prettierrc.json'),config?config.content:'{}','utf8');
  const wanted=files.filter(file=>FORMATTED.has(file.path.slice(file.path.lastIndexOf('.')))
   &&file.path!=='package.json');
  for(const file of wanted){
   const target=join(dir,file.path);
   mkdirSync(dirname(target),{recursive:true});
   writeFileSync(target,file.content,'utf8');
  }
  execFileSync(process.execPath,[PRETTIER,'--write','--log-level','silent','--no-error-on-unmatched-pattern',dir],
   {timeout:240000,stdio:'ignore'});
  const done=new Map(wanted.map(file=>[file.path,readFileSync(join(dir,file.path),'utf8')]));
  return files.map(file=>({path:file.path,content:done.get(file.path)??file.content}));
 }catch{return files;}
 finally{rmSync(dir,{recursive:true,force:true});}
}

/** Every file of the app, cleaned (see cleanGeneratedFile). */
export function cleanGeneratedFiles(files:readonly AppFile[]):AppFile[]{
 return formatted(pruneUnusedFiles(files.map(file=>({path:file.path,content:cleanGeneratedFile(file.path,file.content)}))));
}
