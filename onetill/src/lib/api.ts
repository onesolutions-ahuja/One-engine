/**
 * The Une server API. Only sync.ts, session.ts and steps that need the internet (card reader,
 * PIN check) call it; screens never do.
 */
import type { Row, Write } from './store';

const base = (import.meta as { env?: Record<string, string> }).env?.VITE_API_BASE ?? '/api';

let token: string | undefined;
let refreshing: Promise<string | undefined> | undefined;

export class OfflineError extends Error {
  constructor() { super('No internet connection'); }
}

/** The server answered with an error. 4xx = it refuses this request; 5xx = try again later. */
export class ServerError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
  get refused(): boolean { return this.status >= 400 && this.status < 500 && ![401, 408, 429].includes(this.status); }
}

function refreshToken(): Promise<string | undefined> {
  refreshing ??= fetch(base + '/auth/refresh', { method: 'POST', credentials: 'include' })
    .then(async answer => (answer.ok ? ((await answer.json()) as { access_token?: string }).access_token : undefined))
    .catch(() => undefined)
    .finally(() => { refreshing = undefined; });
  return refreshing;
}

export async function request<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const call = (auth?: string) =>
    fetch(base + path, {
      ...init,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...init.headers, ...(auth ? { Authorization: 'Bearer ' + auth } : {}) },
    });
  let response: Response;
  try {
    token ??= await refreshToken();
    response = await call(token);
    if (response.status === 401) {
      token = await refreshToken();
      response = await call(token);
    }
  } catch {
    throw new OfflineError();
  }
  if (response.status === 401) {
    // No Une session on this browser: sign in once, then come back to the till.
    if (typeof location !== 'undefined') location.assign('/login?next=' + encodeURIComponent(location.pathname));
    throw new Error('Signed out: sign in again');
  }
  if (!response.ok) throw new ServerError(errorText(await response.text()) || response.statusText, response.status);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** The server's error as a person can read it ({"error": "..."} or plain text). */
function errorText(body: string): string {
  try { const parsed = JSON.parse(body) as { error?: unknown; message?: unknown }; return String(parsed.error ?? parsed.message ?? body); }
  catch { return body; }
}

const post = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

type Filter = { field: string; operator: 'eq' | 'in'; value: string | string[] };

/** Every row of an object that matches (the server gives 100 at a time). */
export async function listAll(object: string, where: Record<string, string | string[]> = {}): Promise<Row[]> {
  // The server takes at most 100 values in one "in" filter: a longer list is read in parts.
  const long = Object.entries(where).find(([, value]) => Array.isArray(value) && value.length > 100);
  if (long) {
    const [field, values] = long as [string, string[]];
    const rows: Row[] = [];
    for (let at = 0; at < values.length; at += 100) rows.push(...(await listAll(object, { ...where, [field]: values.slice(at, at + 100) })));
    return rows;
  }
  const filters: Filter[] = Object.entries(where).map(([field, value]) =>
    ({ field, operator: Array.isArray(value) ? 'in' : 'eq', value }));
  const rows = new Map<string, Row>();
  let cursor: string | undefined;
  for (let pages = 0; pages < 200; pages++) {
    const query = ['limit=100'];
    if (filters.length) query.push('filters=' + encodeURIComponent(JSON.stringify(filters)));
    if (cursor) query.push('cursor=' + encodeURIComponent(cursor));
    const page = await request<{ records?: Row[]; nextCursor?: string; total?: number }>(
      '/records/' + encodeURIComponent(object) + '?' + query.join('&'));
    const found = page.records ?? [];
    const before = rows.size;
    for (const row of found) rows.set(row.Id, row);
    // The server sends a cursor even on the last page: stop on a short page, on the total,
    // or when a page brings nothing new (never loop).
    if (found.length < 100 || rows.size === before || (page.total !== undefined && rows.size >= page.total) || !page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return [...rows.values()];
}

/** A server write: a local Id is never sent; {"$ref": n} names a record write n of this batch creates. */
export type ServerWrite = { op: Write['op']; object: string; id?: string | { $ref: number }; values?: Record<string, unknown> };

/** One batch, one database transaction: the Ids it created, in write order (null for others). */
export async function saveTransaction(writes: ServerWrite[], batchId: string): Promise<Array<string | null>> {
  // batchId: if the answer is lost and the batch is sent again, the server answers with the first save.
  const answer = await post<{ ids?: Array<string | null> }>('/records-transaction', { writes, batchId });
  return answer.ids ?? [];
}

export const me = () => request<{ user?: Row }>('/auth/me');
export const companyProfile = () => request<{ profile?: Row }>('/tenant/company-profile');

export async function verifyPin(pin: string, staffId?: string): Promise<boolean> {
  const answer = await post<{ valid?: unknown }>('/action-formulas/verify-pin', { pin, ...(staffId ? { userId: staffId } : {}) });
  return answer.valid === true;
}

/** Sign in as this staff member (their PIN); the till device key is remembered for next time. */
export async function signIn(staffId: string, pin: string): Promise<void> {
  // Staff Members sign in on the shop's session (the same call as Smart Till's SIGNIN).
  const answer = await post<{ till_device?: string; access_token?: string }>('/me/staff-signin', { userId: staffId, secret: pin });
  if (answer.access_token) token = answer.access_token;
  if (answer.till_device) localStorage.setItem('une.till.device', answer.till_device);
}

/** Forgot PIN: a one-time code goes to the staff member's parent user (email or phone), through a Named Credential. */
export async function sendPinResetCode(staffId: string, channel: 'EMAIL' | 'SMS'): Promise<string> {
  const answer = await post<{ sentTo?: string }>('/me/staff-pin/forgot', { staffId, channel });
  return String(answer.sentTo ?? '');
}

/** Forgot PIN: the code was right, save the new PIN. */
export const resetPinWithCode = (staffId: string, code: string, pin: string) =>
  post('/me/staff-pin/reset', { staffId, code, pin });

/** A connector call (card reader, PayPal…): needs the internet. */
export const callout = <T = Row>(operation: string, ...values: unknown[]) =>
  post<T>('/action-formulas/callout', { operation, values });

/** Stock of each product in one store (Product Id -> quantity), as the server counts it. */
export async function storeStock(locationId: string): Promise<Record<string, number>> {
  const answer = await request<{ stock?: Record<string, number> }>(
    '/onetill/store-stock?location=' + encodeURIComponent(locationId));
  return answer.stock ?? {};
}

/** Open the drawer, print text… on a Named Device. */
export const deviceCommand = (key: string, command: string, text?: string) =>
  post('/action-formulas/device-job', { key, command, ...(text === undefined ? {} : { text }) });
