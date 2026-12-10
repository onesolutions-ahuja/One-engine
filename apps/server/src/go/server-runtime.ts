/**
 * The files of the generated app that talk to the Une server (and to the till's own devices).
 *
 *   src/lib/actions.ts        LOOP / REPEAT counters, the wait of REPEAT, the wrapper of an
 *                             action that waits for the server
 *   src/lib/server.ts         the app's session and the calls the formulas make: CALLOUT, EMAIL,
 *                             CREATEPDF, GUESTLINK, SIGNIN, PRINT, DEVICE, the screen service
 *   src/lib/ActionDevices.ts  Une's own device code, copied as it is (WebUSB, WebSerial, Network)
 *   src/lib/PairScreens.tsx   the box PAIRDISPLAY / PAIRGUEST open
 *
 * No key, secret or credential is ever written here: the app signs in the way every Une app does
 * (POST /api/auth/app/session with the Une cookie, a short-lived bearer token) and the server
 * keeps the Named Credentials, the connectors and the Print Templates.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GoFile } from './types.js';

/** Where the shared Une source files live, from source and from a built server. */
function sharedSource(relative: string): string {
  const here = new URL('../' + relative, import.meta.url);
  const candidates = [
    here.pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    join(process.cwd(), 'src', relative),
    join(process.cwd(), 'apps/server/src', relative),
    join(process.cwd(), '..', '..', 'apps/server/src', relative)
  ];
  for (const candidate of candidates) {
    try { return readFileSync(candidate, 'utf8'); } catch { /* try the next place */ }
  }
  throw new Error('The shared Une file ' + relative + ' is missing.');
}

/** Pure helpers of the action code: loop limits and waits. */
export const actionsTs = (): string => `import { toast } from '${''}./app';

const whole = (value: unknown): number => {
  const count = Math.trunc(Number(value));
  return Number.isFinite(count) ? count : 0;
};

/** LOOP(Times, …) runs from 0 to 500 times, as Une does. */
export function loopTimes(value: unknown): number {
  const count = whole(value);
  if (count < 0 || count > 500) throw new Error('LOOP runs from 0 to 500 times (asked for ' + count + ')');
  return count;
}

/** REPEAT(…, MaxTimes): at least once, at most 200 times. */
export const repeatTimes = (value: unknown): number => Math.max(1, Math.min(200, whole(value) || 1));

/** The seconds REPEAT waits before the next try (up to 30), or -1 when 55 seconds of waiting are used. */
export function repeatPause(every: unknown, waited: number): number {
  const seconds = Math.max(0, Math.min(30, Number(every) || 0));
  return waited + seconds > 55 ? -1 : seconds;
}

export const pause = (seconds: number): Promise<void> =>
  new Promise(resolve => { setTimeout(resolve, Math.max(0, seconds) * 1000); });

/** What a failed step says to the person (never a stack). */
export const errorText = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : 'The action failed';

/**
 * An action that waits for the server runs here: the steps before the first wait run at once, a
 * failure is shown to the person, and the steps after it do not run.
 */
export function runAsync(run: () => Promise<void>): Promise<void> {
  return run().catch((error: unknown) => { toast(errorText(error)); });
}
`;

/** The session and every call to the Une server. */
export const serverTs = (appApi: string, sourceApp: string): string => `/* Calls to the Une server: the same endpoints Une's own pages use, signed in as the person. */
import { DIRECT_PRINT_CONNECTIONS, designedWidthToDots, findDefaultDevice, printImageOnDevice, rasterBits, runDeviceCommand } from '${''}./ActionDevices';
import { renderTemplateCanvas } from '${''}./renderTemplatePages';
import { openPage, toast } from '${''}./app';

/** This app, and the Une app it was made from (a paired customer display shows that one). */
export const GO_APP = ${JSON.stringify(appApi)};
export const SOURCE_APP = ${JSON.stringify(sourceApp)};
const API = '/api';

/** There is no Une sign-in to use: the person opens Une once, then this app. */
export class SignInRequired extends Error {}

let token: string | undefined;
let refreshing: Promise<string | undefined> | undefined;

function post(path: string, body?: unknown): Promise<Response> {
  return fetch(API + path, {
    method: 'POST',
    credentials: 'include',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
}

/** The app token: from this app's cookie, then from the Une sign-in of this browser. */
async function appToken(): Promise<string | undefined> {
  const tries: Array<[string, unknown]> = [
    ['/auth/app/session', { app: GO_APP }], ['/auth/app/refresh', { app: GO_APP }], ['/auth/refresh', undefined]
  ];
  for (const [path, body] of tries) {
    try {
      const answer = await post(path, body);
      if (!answer.ok) continue;
      const found = (await answer.json()) as { access_token?: unknown };
      if (typeof found.access_token === 'string' && found.access_token) return found.access_token;
    } catch { /* the next way of asking may still work */ }
  }
  return undefined;
}

async function signedIn(): Promise<string> {
  if (!token) {
    refreshing ??= appToken().finally(() => { refreshing = undefined; });
    token = await refreshing;
  }
  if (!token) throw new SignInRequired('Sign in to Une in this browser, then open this app again.');
  return token;
}

const messageOf = async (response: Response): Promise<string> => {
  const body = await response.text();
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === 'string' && parsed.error) return parsed.error;
  } catch { /* plain text */ }
  return body || response.statusText;
};

/** One request to /api with the person's token; a token that ran out is renewed once. */
export async function request(path: string, init?: { method?: string; body?: string }): Promise<any> {
  const call = (auth: string) => fetch(API + path, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth }
  });
  let response = await call(await signedIn());
  if (response.status === 401) { token = undefined; response = await call(await signedIn()); }
  if (!response.ok) throw new Error(await messageOf(response));
  return response.status === 204 ? undefined : response.json();
}

/** A Une tenant image ("asset:<id>": product photos, logos), read with this session once and
 * kept as a local address. The image components ask for it through window.__goAsset. */
const assetUrls = new Map<string, Promise<string>>();
export function readAsset(id: string): Promise<string> {
  const known = assetUrls.get(id);
  if (known) return known;
  const made = request('/media-assets/' + encodeURIComponent(id)).then((file: any) => {
    if (!file?.contentBase64) throw new Error('No image');
    const bytes = Uint8Array.from(atob(String(file.contentBase64)), char => char.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: String(file.contentType || 'image/png') }));
  });
  made.catch(() => assetUrls.delete(id));
  assetUrls.set(id, made);
  return made;
}
(globalThis as { __goAsset?: (id: string) => Promise<string> }).__goAsset = readAsset;

const send = (path: string, body: unknown): Promise<any> =>
  request(path, { method: 'POST', body: JSON.stringify(body) });

const randomId = (): string =>
  (globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, '');

/* ---------- connectors, messages, files ---------- */

/** CALLOUT('Connector.Operation', 'Field', value, …): the server holds the keys and makes the call. */
export const callout = (operation: string, values: Record<string, unknown>): Promise<Record<string, unknown>> =>
  send('/action-formulas/callout', { operation, values, key: randomId() });

const communicate = (channel: string, credential: string, values: unknown[]): Promise<unknown> =>
  send('/action-formulas/communication', {
    channel,
    credential,
    // The server takes text: a blank part (a missing attachment) is left out.
    values: values.filter(value => value !== undefined && value !== null && value !== '').map(String)
  });
export const sendEmail = (credential: string, to: unknown, subject: unknown, body: unknown, attachment?: unknown) =>
  communicate('EMAIL', credential, [to, subject, body, attachment]);
export const sendWhatsApp = (credential: string, to: unknown, message: unknown) =>
  communicate('WHATSAPP', credential, [to, message]);
export const sendSms = (credential: string, to: unknown, message: unknown) =>
  communicate('SMS', credential, [to, message]);

/** CREATEPDF(template, record, AS(x)): the server draws the Print Template; x.FileId is the file. */
export const createPdf = (template: string, recordId: unknown): Promise<Record<string, unknown>> =>
  send('/action-formulas/create-pdf', { template, recordId: String(recordId ?? '') });

/** GUESTLINK(App, Record, AS(x)): x.Url, x.Path and x.Id of the record's guest link. */
export async function guestLink(app: string, recordId: unknown): Promise<Record<string, unknown>> {
  const answer = await send('/action-formulas/guest-link', { appId: app, recordId: String(recordId ?? '') });
  return { Id: String(answer?.id ?? ''), Path: String(answer?.path ?? ''), Url: String(answer?.url ?? '') };
}

/* ---------- printing ---------- */

/** The PDF of a Print Template, in a hidden frame, and the browser's print window for it. */
function printPdf(base64: string): void {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0';
  frame.onload = () => {
    try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { window.open(url, '_blank'); }
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60000);
  };
  frame.src = url;
  document.body.appendChild(frame);
}

/** Templates this wide or narrower are roll paper (Une's printPaper.ts ROLL_MAX_WIDTH). */
const ROLL_MAX_WIDTH = 400;

const pngBase64 = (canvas: HTMLCanvasElement): Promise<string> => new Promise((resolve, reject) => {
  canvas.toBlob(blob => {
    if (!blob) { reject(new Error('Unable to capture receipt image')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to encode receipt image'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(blob);
  }, 'image/png');
});

/** A roll-paper template straight to this till's Receipt Printer. False when there is none to reach. */
async function printOnReceiptPrinter(template: string, recordId: unknown): Promise<boolean> {
  await knowTill();
  const device = await findDefaultDevice(request as never, 'Receipt Printer').catch(() => undefined);
  if (!device || !DIRECT_PRINT_CONNECTIONS.includes(String(device.Connection ?? ''))) return false;
  const drawn = await request('/action-formulas/print-html', {
    method: 'POST', body: JSON.stringify({ template, recordId: String(recordId ?? '') })
  });
  const width = Number(drawn?.width) || 0;
  if (!drawn?.html || !width || width > ROLL_MAX_WIDTH) return false;
  // The server's drawing, invisible but laid out, so it can be painted like Une paints it.
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + width + 'px;height:10px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc) return false;
    doc.open(); doc.write(String(drawn.html)); doc.close();
    await new Promise(resolve => setTimeout(resolve, 50));
    const root = doc.getElementById('paper') ?? doc.body;
    const canvas = await renderTemplateCanvas(root, designedWidthToDots(width));
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    await printImageOnDevice(request as never, device, { bits: rasterBits(pixels, canvas.width, canvas.height),
      bytesPerRow: Math.ceil(canvas.width / 8), height: canvas.height, png: () => pngBase64(canvas) });
    return true;
  } finally {
    frame.remove();
  }
}

/**
 * PRINT(template, record), as Une does it: the Print Template stays on the server.
 * - Roll paper and a Receipt Printer this till can reach (USB, Serial, Bluetooth, Network):
 *   straight to the printer, no print window.
 * - Otherwise (no printer, A4, or the printer cannot be reached): the browser's print window.
 */
export async function printTemplate(template: string, recordId: unknown): Promise<void> {
  try {
    try {
      if (await printOnReceiptPrinter(template, recordId)) return;
    } catch { /* the printer could not be reached: the print window, so the receipt is not lost */ }
    const made = await createPdf(template, recordId);
    const ref = String(made.AssetRef ?? made.FileId ?? '');
    const file = await request('/media-assets/' + encodeURIComponent(ref.replace(/^asset:/, '')));
    if (!file?.contentBase64) throw new Error('The server returned no file');
    printPdf(String(file.contentBase64));
  } catch (error) {
    throw new Error('Printing failed: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/* ---------- this till ---------- */

/** The key of this browser as a till: the same one Une's own pages keep, so the till is already set up. */
export function deviceKey(): string {
  const pattern = /^[A-Za-z0-9_-]{16,128}$/;
  const injected = (window as { __uneDeviceKey?: unknown }).__uneDeviceKey;
  if (typeof injected === 'string' && pattern.test(injected)) return injected;
  try {
    const saved = window.localStorage.getItem('md.device.key');
    if (saved && pattern.test(saved)) return saved;
    const made = crypto.randomUUID();
    window.localStorage.setItem('md.device.key', made);
    return made;
  } catch { return ''; }
}

let tillKnown: Promise<void> | undefined;
/** Which till this device is: its own printer and drawer are picked first (ActionDevices.currentTillId). */
function knowTill(): Promise<void> {
  tillKnown ??= send('/till-device/current', { deviceKey: deviceKey() })
    .then((answer: { till?: { Id?: unknown } | null }) => {
      (globalThis as { __uneTillId?: string }).__uneTillId = typeof answer?.till?.Id === 'string' ? answer.till.Id : '';
    })
    .catch(() => { tillKnown = undefined; });
  return tillKnown;
}

/** DEVICE("Cash Drawer", "Open"): Une's own device code, on this device (USB, serial, network). */
export async function deviceCommand(type: unknown, command: unknown, text?: unknown): Promise<void> {
  await knowTill();
  try {
    await runDeviceCommand(request as never, type, command, text ?? '');
  } catch (error) {
    throw new Error(String(type ?? 'Device') + ' failed: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * SIGNIN(user, pin): a person of this shop takes over the device (POST /me/staff-signin, the
 * server checks the PIN or password and locks after wrong tries). Nothing secret is kept here.
 */
export async function signIn(user: unknown, pin: unknown): Promise<void> {
  const userId = String(user ?? '');
  const secret = String(pin ?? '');
  if (!userId) throw new Error('Pick a person first');
  if (!secret) throw new Error('Enter the PIN or password');
  // Not request(): a wrong PIN counts once and is never sent again after a token renewal.
  const response = await fetch(API + '/me/staff-signin', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await signedIn()) },
    body: JSON.stringify({ userId, secret })
  });
  if (!response.ok) {
    throw new Error(response.status === 401 ? 'Wrong PIN or password'
      : response.status === 423 ? 'Too many wrong tries. Try again in 15 minutes'
      : (await messageOf(response)) || 'Sign-in failed');
  }
  const answer = (await response.json()) as { access_token?: unknown; staff?: unknown };
  // A Staff Member keeps this session (only who is working changes); another user gets their own.
  if (!answer.staff && typeof answer.access_token === 'string' && answer.access_token) token = answer.access_token;
  else if (!answer.staff) throw new Error('Sign-in failed');
}

/* ---------- paired screens (the Une screen service) ---------- */

const screens = (kind: string, body: Record<string, unknown>): Promise<any> =>
  send('/screens/' + kind, { deviceKey: deviceKey(), ...body });

/** SCREEN(page, MultiPage, n) of a customer display: the screens paired with this till show tab n. */
export async function showOnScreens(page: string, multiPage: string, tab: unknown): Promise<void> {
  await screens('tab', { page, multiPage, tab: Math.max(0, Math.trunc(Number(tab) || 0)) });
}

export type PairedScreen = { id: string; name: string; pageApiName: string; online: boolean; lastSeenAt: string | null };

export async function listScreens(guestRecordId?: string): Promise<PairedScreen[]> {
  const answer = await screens('list', guestRecordId ? { guestRecordId } : {});
  return Array.isArray(answer?.screens) ? answer.screens : [];
}
export const pairScreen = (code: string, name: string, page: string): Promise<void> =>
  screens('approve', { code, name, appId: SOURCE_APP, pageApiName: page });
export const pairGuest = (code: string, name: string, app: string, recordId: string): Promise<void> =>
  screens('approve', { code, name, appId: app, guestRecordId: recordId });
export const renameScreen = (id: string, name: string): Promise<void> => screens('rename', { id, name });
export const unpairScreen = (id: string): Promise<void> => screens('revoke', { id });

/** PAIRDISPLAY(page): the pairing box opens (PairScreens.tsx listens for this). */
export function pairDisplayScreen(page: string): void {
  window.dispatchEvent(new CustomEvent('go:pair-display', { detail: { page } }));
}
/** PAIRGUEST(App, Record): the same box, for a table's tablet. */
export function pairGuestScreen(app: string, recordId: unknown): void {
  window.dispatchEvent(new CustomEvent('go:pair-guest', { detail: { app, recordId: String(recordId ?? '') } }));
}

export { openPage, toast };
`;

/** The box PAIRDISPLAY and PAIRGUEST open: type the 4 digits the other screen shows. */
export const pairScreensTsx = (): string => `import { useEffect, useState } from 'react';
import { listScreens, pairGuest, pairScreen, renameScreen, unpairScreen, type PairedScreen } from '${''}./server';

type Target = { page: string } | { app: string; recordId: string };

/** The screens paired with this till: pair one by its 4-digit code, rename or unpair it. */
export function PairScreens() {
  const [target, setTarget] = useState<Target | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [screens, setScreens] = useState<PairedScreen[]>([]);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const show = (next: Target) => { setTarget(next); setCode(''); setName(''); setMessage(''); setFailed(false); };
    const onDisplay = (event: Event) => show({ page: String((event as CustomEvent).detail?.page ?? '') });
    const onGuest = (event: Event) => {
      const detail = (event as CustomEvent).detail ?? {};
      show({ app: String(detail.app ?? ''), recordId: String(detail.recordId ?? '') });
    };
    window.addEventListener('go:pair-display', onDisplay);
    window.addEventListener('go:pair-guest', onGuest);
    return () => {
      window.removeEventListener('go:pair-display', onDisplay);
      window.removeEventListener('go:pair-guest', onGuest);
    };
  }, []);

  const guestId = target && 'recordId' in target ? target.recordId : undefined;
  const say = (text: string, error = false) => { setMessage(text); setFailed(error); };
  const reload = async () => setScreens(await listScreens(guestId));

  useEffect(() => {
    if (!target) return;
    reload().catch((error: unknown) => say(error instanceof Error ? error.message : 'The screens could not be read', true));
  }, [target]);

  if (!target) return null;

  const run = async (work: () => Promise<void>, done: string) => {
    try { await work(); say(done); await reload(); } catch (error) {
      say(error instanceof Error ? error.message : 'That did not work', true);
    }
  };
  const pair = () => {
    if (!/^[0-9]{4}$/.test(code)) { say('Type the 4 digits shown on the screen', true); return; }
    void run(async () => {
      if ('recordId' in target) await pairGuest(code, name.trim(), target.app, target.recordId);
      else await pairScreen(code, name.trim(), target.page);
      setCode(''); setName('');
    }, 'Paired. The screen opens in a moment.');
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Customer displays"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', display: 'grid', placeItems: 'center', zIndex: 2147483000 }}>
      <div style={{ background: '#fff', borderRadius: 12, padding: 20, width: 'min(440px, 92vw)', font: '14px system-ui, sans-serif', color: '#111' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{guestId ? 'Tablets for this table' : 'Customer displays'}</h2>
        <p style={{ margin: '0 0 12px', color: '#444' }}>On the other screen open this site's /display page, then type the code it shows.</p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input value={code} inputMode="numeric" maxLength={4} placeholder="0000" aria-label="4-digit code from the screen"
            onChange={event => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            onKeyDown={event => { if (event.key === 'Enter') pair(); }} style={{ width: 78, padding: 8 }} />
          <input value={name} maxLength={60} placeholder="Name, e.g. Counter" aria-label="Screen name (optional)"
            onChange={event => setName(event.target.value)} style={{ flex: 1, padding: 8 }} />
          <button type="button" onClick={pair}>Pair</button>
        </div>
        {message ? <p style={{ color: failed ? '#b00020' : '#00602a', margin: '0 0 8px' }}>{message}</p> : null}
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
          {screens.length === 0 ? <li style={{ color: '#666' }}>Nothing paired yet.</li> : null}
          {screens.map(screen => (
            <li key={screen.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' }}>
              <span style={{ flex: 1 }}>{screen.name}</span>
              <span style={{ color: '#666' }}>{screen.online ? 'Online' : 'Offline'}</span>
              <button type="button" onClick={() => {
                const next = window.prompt('Name of the screen', screen.name);
                if (next !== null) void run(() => renameScreen(screen.id, next.trim()), 'Renamed.');
              }}>Rename</button>
              <button type="button" onClick={() => void run(() => unpairScreen(screen.id), screen.name + ' unpaired.')}>Unpair</button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setTarget(null)}>Close</button>
      </div>
    </div>
  );
}
`;

/** Every runtime file of the server way, ready to add to the project. */
export function serverRuntimeFiles(appApi: string, sourceApp: string): { files: GoFile[]; error?: string } {
  const files: GoFile[] = [
    { path: 'src/lib/actions.ts', content: actionsTs() },
    { path: 'src/lib/server.ts', content: serverTs(appApi, sourceApp) },
    { path: 'src/lib/PairScreens.tsx', content: pairScreensTsx() }
  ];
  try {
    // Une's own device code, copied as it is (never rewritten).
    files.push({ path: 'src/lib/ActionDevices.ts', content: sharedSource('expression-engine/ActionDevices.ts') });
    files.push({ path: 'src/lib/renderTemplatePages.ts', content: sharedSource('expression-engine/renderTemplatePages.ts') });
    return { files };
  } catch (error) {
    return { files, error: error instanceof Error ? error.message : String(error) };
  }
}
