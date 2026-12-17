/** data/auth.ts of a converted app: the session, its token and the one request function. */
export const AUTH=`/**
 * Who is signed in: the session, its token, the till this device was saved as, and the one
 * request every other module sends through.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Row } from './records';
import { showInfo } from './dialog';

export const base = (import.meta.env?.VITE_API_BASE as string | undefined) ?? '/api';
/** The app this bundle belongs to, read from the address (/s/<APP> or .../apps/<APP>/standalone). */
const addressParts = location.pathname.split('/').filter(Boolean);
export const appName = addressParts[0] === 's' ? addressParts[1] ?? ''
  : addressParts[0] === 'api' && addressParts[1] === 'apps' ? addressParts[2] ?? '' : '';

/**
 * The app's own session. An app runs on its own (/api/apps/<APP>/standalone or /s/<APP>) and has
 * its own sign-in: the App shell asks for it (the app:sign-in event) and signs in with
 * POST /auth/app/sign-in, which issues an app token and an HttpOnly cookie. When that ends, the
 * app asks for a new one here (the cookie first, then the platform session) and comes back to
 * the very page the till was on. Une's own site is never opened.
 */
let token: string | undefined;
/** This window has been signed in: a sign-in that is not the same one means it was signed out. */
let hadToken = false;
/** A token the server refused: the next request makes a fresh one. */
export function forgetToken(): void { token = undefined; }
let refreshing: Promise<string | undefined> | undefined;
/** One POST that may carry a body, with the cookie the app's sign-in set. */
function post(path: string, body?: unknown): Promise<Response> {
  return fetch(base + path, {
    method: 'POST',
    credentials: 'include',
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
}
/** The app token: from this app's cookie, then from the platform's sign-in. */
async function appToken(): Promise<string | undefined> {
  const tries: Array<[string, unknown]> = appName
    ? [['/auth/app/session', { app: appName }], ['/auth/app/refresh', { app: appName }],
      ['/auth/refresh', undefined]]
    : [['/auth/refresh', undefined]];
  for (const [path, body] of tries) {
    try {
      const answer = await post(path, body);
      if (!answer.ok) continue;
      const found = (await answer.json()) as { access_token?: unknown; continued?: unknown };
      if (typeof found.access_token !== 'string' || !found.access_token) continue;
      // This window's sign-in was ended (its till was opened on another device): start again.
      if (hadToken && found.continued === false) startAgain(true);
      return found.access_token;
    } catch {
      // The next way of asking may still work.
    }
  }
  return undefined;
}
function freshToken(): Promise<string | undefined> {
  if (!refreshing) {
    refreshing = appToken().finally(() => { refreshing = undefined; });
  }
  return refreshing;
}
/** Open the app again at its start page. */
let leaving = false;
function startAgain(signedOut: boolean): void {
  if (leaving) return;
  leaving = true;
  void openBuild(true).then(
    (moved) => {
      if (moved) return;
      location.hash = '#/';
      // The same build: a new sign-in draws it fresh; a refused step only goes to the start page.
      if (signedOut) location.reload();
      else leaving = false;
    },
    () => { leaving = false; },
  );
}
/**
 * The build this login may have now: the start page alone, or the whole app once the server says
 * the start page is done. False when it is the one already open.
 */
async function openBuild(home: boolean): Promise<boolean> {
  const answer = (await request('/apps/' + encodeURIComponent(appName) + '/standalone')) as
    { url?: unknown; hash?: unknown } | undefined;
  const here = /\\/standalone\\/([^/]+)\\//.exec(location.pathname)?.[1] ?? '';
  if (typeof answer?.url !== 'string' || !answer.url) return false;
  if (answer.hash === here) return false;
  location.replace(answer.url + location.search + (home ? '' : location.hash));
  return true;
}
/** Opened by an old link to the whole app before the start page is done: to the start page. */
async function checkStart(): Promise<void> {
  if (!appName || !location.pathname.includes('/standalone/')) return;
  const answer = (await request('/apps/' + encodeURIComponent(appName) + '/standalone')) as { landing?: unknown } | undefined;
  if (answer?.landing === true) await openBuild(true);
}
/** A page that is not in the start build was opened: the whole app, if the server agrees. */
export async function openFullApp(): Promise<void> {
  try {
    if (await openBuild(false)) return;
    void showInfo('Finish the start page first');
  } catch (failure) {
    void showInfo(failure instanceof Error ? failure.message : 'The app could not open');
  }
  location.hash = '#/';
}

/** A page asked for the session and there is none: the App shell shows the app's sign-in. */
export class SignInRequired extends Error {}
let asking = false;
/**
 * SIGNIN(email, password) on the app's own sign-in screen: an app token, kept for this tab.
 * The App shell then goes back to the page the person was on.
 */
export async function signInApp(email: unknown, password: unknown): Promise<void> {
  if (!appName) throw new Error('This app has no sign-in of its own');
  const address = String(email ?? '').trim();
  const secret = String(password ?? '');
  if (!address || !secret) throw new Error('Enter your email and password');
  const answer = await post('/auth/app/sign-in', { app: appName, email: address, password: secret });
  if (!answer.ok) {
    let message = 'Sign-in failed';
    try {
      const body = (await answer.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error) message = body.error;
    } catch {
      // The status is all the server said.
    }
    throw new Error(message);
  }
  const found = (await answer.json()) as { access_token?: unknown; till_device?: unknown };
  if (typeof found.access_token !== 'string' || !found.access_token) throw new Error('Sign-in failed');
  token = found.access_token;
  rememberTill(found);
  asking = false;
  window.dispatchEvent(new CustomEvent('app:signed-in'));
}
export async function signedIn(): Promise<string> {
  token ??= await freshToken();
  if (token) hadToken = true;
  if (!token) {
    // The app's own sign-in, over the app: no trip to Une's site, and the till comes back here.
    if (!asking) {
      asking = true;
      window.dispatchEvent(new CustomEvent('app:sign-in'));
    }
    throw new SignInRequired('Sign in to open this app');
  }
  return token;
}

/**
 * The picture a page shows for a saved source: asset:<id> (or the bare id) is a file of the
 * tenant, read with the person's own sign-in and shown from memory; a web address or an inline
 * image shows as it is; a builder binding (@Product.ImageUrl) is never an address.
 */
const ASSET = /^(?:asset:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/**
 * One picture per asset and size for the whole app: fetched once, kept while the app runs and
 * shared by every box that shows it. A picture on screen is never revoked under it (a list that
 * draws again, a tab that opens twice), and a failed read is tried again next time.
 */
const pictures = new Map<string, Promise<string>>();
function pictureOf(id: string, width?: number): Promise<string> {
  const key = id + '|' + String(width ?? '');
  let found = pictures.get(key);
  if (!found) {
    found = (async () => {
      const response = await fetch(base + '/media-assets/' + id + '/raw' + (width ? '?w=' + String(width) : ''), {
        credentials: 'include',
        headers: { Authorization: 'Bearer ' + (await signedIn()) },
      });
      if (!response.ok) throw new Error('Picture ' + String(response.status));
      const blob = await response.blob();
      // Only a picture is shown: anything else is no picture, never a broken one.
      if (!blob.type.startsWith('image/')) throw new Error('Not a picture');
      return URL.createObjectURL(blob);
    })().catch(() => {
      pictures.delete(key);
      return '';
    });
    pictures.set(key, found);
  }
  return found;
}

export function useAssetUrl(source: unknown, width?: number): string {
  const text = typeof source === 'string' ? source.trim() : '';
  const id = ASSET.exec(text)?.[1] ?? '';
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    void pictureOf(id, width).then(made => { if (live) setUrl(made); });
    return () => { live = false; };
  }, [id, width]);
  if (id) return url;
  if (!text || /^[@=]/.test(text)) return '';
  return text;
}

export async function request(path: string, init?: RequestInit): Promise<unknown> {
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
    try {
      const parsed = JSON.parse(body) as { error?: unknown; code?: unknown };
      if (typeof parsed.error === 'string') message = parsed.error;
      // The start page is open again (the drawer was closed, the till moved): back to it.
      if (parsed.code === 'LANDING_REQUIRED') startAgain(false);
    } catch { /* plain text */ }
    throw new Error(message || response.statusText);
  }
  return response.status === 204 ? undefined : response.json();
}

export const send = (method: string, path: string, body?: unknown) =>
  request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** The session this page belongs to: its Id, who is signed in and what they may do. */
export function useSession(): Session & { sessionId: string } {
  const sessionId = pageSessionId('');
  return useMemo(() => ({ ...sessionOf(), sessionId }), [sessionId]);
}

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

/** The till device this browser was saved as (localStorage, set at sign-in). */
const TILL_KEY = 'app.till.device';
export const savedTill = (): string => {
  try { return localStorage.getItem(TILL_KEY) ?? ''; } catch { return ''; }
};
/**
 * This device's own key: which till it was set up as (a Named Device's DeviceId). The installed
 * app gives its own; a browser makes one and keeps it, the same one Une's own pages use. It only
 * asks for a till: the server checks that this login holds it.
 */
export function deviceKey(): string {
  const valid = /^[A-Za-z0-9_-]{16,128}$/;
  const given = (window as { __uneDeviceKey?: unknown }).__uneDeviceKey;
  if (typeof given === 'string' && valid.test(given)) return given;
  try {
    const saved = localStorage.getItem('md.device.key');
    if (saved && valid.test(saved)) return saved;
    const made = randomId();
    localStorage.setItem('md.device.key', made);
    return made;
  } catch { return ''; }
}
const rememberTill = (answer: unknown): void => {
  const saved = (answer as { till_device?: unknown } | undefined)?.till_device;
  const key = saved && typeof saved === 'object' ? (saved as { key?: unknown }).key : saved;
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

/**
 * SIGNIN(user, pin): a person of this shop takes over the device, as Une's own SIGNIN does
 * (POST /me/staff-signin). A Staff Member keeps this session (only who is working changes);
 * another user of the shop gets their own session.
 */
export async function signIn(user: unknown, pin: unknown): Promise<void> {
  const userId = String(user ?? '');
  const secret = String(pin ?? '');
  if (!userId) throw new Error('Pick a person first');
  if (!secret) throw new Error('Enter the PIN or password');
  // Not request(): a wrong PIN must count once, never be retried after a token refresh.
  const auth = await signedIn();
  const response = await fetch(base + '/me/staff-signin', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) },
    body: JSON.stringify({ userId, secret }),
  });
  if (!response.ok) {
    const message = response.status === 401 ? 'Wrong PIN or password'
      : response.status === 423 ? 'Too many wrong tries. Try again in 15 minutes'
      : 'Sign-in failed';
    void showInfo(message);
    throw new Error(message);
  }
  const answer = (await response.json()) as { access_token?: unknown; staff?: unknown };
  if (answer.staff) return;
  if (typeof answer.access_token !== 'string' || !answer.access_token) throw new Error('Sign-in failed');
  token = answer.access_token;
  rememberTill(answer);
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

export const randomId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : String(Date.now()) + Math.random().toString(16).slice(2);

/**
 * Read the session once, before the pages are drawn: the person and their permissions
 * (/auth/me), the tenant's settings (/tenant/company-profile) and the Company record.
 */
export async function loadSession(): Promise<void> {
  void checkStart().catch(() => {});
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
  // @ThisTenant.Company.<Field> reads the same values Une's pages read: the Company record, the
  // logo (Company Settings -> Branding), currency and VAT rate. Every signed-in user may read them.
  try {
    const brand = (await request('/tenant/brand')) as
      { logo?: unknown; company?: Row } | undefined;
    for (const [key, value] of Object.entries(brand?.company ?? {}))
      if (!Object.keys(company).some((own) => own.toLowerCase() === key) && value !== '') company[key] = value;
    if (typeof brand?.logo === 'string' && brand.logo) company.Logo = brand.logo;
  } catch { /* the brand is optional */ }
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
`;
