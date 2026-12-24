/**
 * The three files Publish GO adds to the TS app. The app's own files stay as the generator wrote
 * them: go-main.tsx starts it, go-server.ts sends its busy calls to the Go server, and
 * data/go-actions.ts applies a Go action's answer.
 */
/** A file of the published app, as an import there names it (it is not a file of this repo). */
const file=(name:string)=>"'./"+name+"'";
export const GO_MAIN=`/** The app on the Go server: its calls are pointed there before anything else loads. */
import ${file('go-server')};
import ${file('main')};
`;

/** Objects that are not saved records (users, companies, rights): only the main server has them. */
export const MAIN_SERVER_OBJECTS=['User','Tenant','PermissionSet','CustomPermission','UserPermissionSet',
 'PermissionSetCustomPermission','ObjectAccess','FieldAccess'] as const;

export const GO_SERVER=`/**
 * Which server answers a call. Records, totals, buttons, the till and live changes go to the Go
 * server (/api/go/ui); sign-in, pictures, PDFs, messages and the rest stay on the main server.
 * Both read the same sign-in, so one token works on both.
 */
import { rowsNow } from ${file('data/records')};

const GO = '/api/go/ui';
const MAIN_OBJECTS = new Set(${JSON.stringify(MAIN_SERVER_OBJECTS)});
const RECORDS = /^\\/api\\/records\\/([^/?]+)/;
const OWN = /^\\/api\\/(?:records-batch|till-device\\/current|live-changes|apps\\/[^/]+\\/actions)$/;

type Read = { object?: string; query?: string };
type Batch = { reads?: Read[]; totals?: unknown[] };
const plain = window.fetch.bind(window);
const toGo = (path: string): string => GO + path.slice('/api'.length);
const bodyOf = (init?: RequestInit): unknown => {
  try { return JSON.parse(String(init?.body ?? 'null')); } catch { return null; }
};
const mainOnly = (object: unknown): boolean => MAIN_OBJECTS.has(String(object ?? ''));

/** A page that also lists users asks both servers; the answers keep the order asked. */
async function readBatch(path: string, init: RequestInit, batch: Batch): Promise<Response> {
  const reads = batch.reads ?? [];
  const elsewhere = reads.filter(read => mainOnly(read.object));
  if (!elsewhere.length) return plain(toGo(path), init);
  const here = reads.filter(read => !mainOnly(read.object));
  const ask = (address: string, body: Batch) => plain(address, { ...init, body: JSON.stringify(body) });
  const [main, go] = await Promise.all([ask(path, { reads: elsewhere }),
    here.length || batch.totals?.length ? ask(toGo(path), { ...batch, reads: here }) : null]);
  if (!main.ok) return main;
  if (go && !go.ok) return go;
  type Answer = { answers?: unknown[]; totals?: unknown[] };
  const fromMain = (await main.json()) as Answer;
  const fromGo = go ? ((await go.json()) as Answer) : {};
  const next = { main: 0, go: 0 };
  const answers = reads.map(read => mainOnly(read.object)
    ? fromMain.answers?.[next.main++] : fromGo.answers?.[next.go++]);
  return new Response(JSON.stringify({ ...fromGo, answers }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  if (typeof input !== 'string') return plain(input, init);
  if (input === '/api/records-batch') return readBatch(input, init ?? {}, (bodyOf(init) ?? {}) as Batch);
  if (input === '/api/records-transaction') {
    // One save is one transaction, so it is made on one server.
    const writes = (bodyOf(init) as { writes?: Read[] } | null)?.writes ?? [];
    return plain(writes.some(write => mainOnly(write.object)) ? input : toGo(input), init);
  }
  const object = RECORDS.exec(input)?.[1];
  if (OWN.test(input) || (object && !mainOnly(decodeURIComponent(object)))) return plain(toGo(input), init);
  return plain(input, init);
};

/** A newer version is live: the app opens it, unless a sale is in progress. */
let opened = '';
async function checkVersion(): Promise<void> {
  try {
    const answer = await plain(new URL('build.json', document.baseURI).href, { cache: 'no-store' });
    if (!answer.ok) return;
    const live = String(((await answer.json()) as { version?: unknown }).version ?? '');
    if (!live) return;
    if (!opened) { opened = live; return; }
    if (live === opened) return;
    const selling = Object.entries(rowsNow()).some(
      ([name, rows]) => rows.length > 0 && /(cart|sale|order)/i.test(name));
    if (!selling) location.reload();
  } catch {
    // Offline or the server is restarting: the app keeps the version it has.
  }
}
void checkVersion();
window.setInterval(() => void checkVersion(), 3 * 60 * 1000);
`;

export const GO_ACTIONS=`/**
 * What a tap runs when the Go server answers. Everything else of actions.ts is used as it is; only
 * runAction differs, because Go answers message boxes, device steps and flows for the app to do.
 */
export * from ${file('actions')};
import { createPdf, deviceCommand, printTemplate, runFlow, showOnDisplays, whereIAm } from ${file('actions')};
import type { ActionContext } from ${file('actions')};
import { appName, clientId, deviceKey, lockScreen, randomId, send } from ${file('auth')};
import { askConfirm, showInfo } from ${file('dialog')};
import { closeScreen, openPopup } from ${file('popup')};
import { applyChanges } from ${file('records')};
import type { Change } from ${file('records')};

type Box = { kind: 'info' | 'confirm'; message: string; yes?: string; no?: string };
type Effect = {
  go?: string | number;
  popup?: { to: string };
  close?: true;
  lockscreen?: true;
  set?: { component: string; property: string; value: unknown };
  box?: Box;
  print?: { template: string; value: unknown; printer?: string };
  device?: { device: string; command: string; text: string };
  flow?: string;
};
type Answer = {
  ok?: boolean;
  error?: string;
  warning?: string;
  effects?: Effect[];
  changes?: Change[];
  needs?: { kind: string; key: string; message?: string; template?: string; recordId?: string };
};
type Go = (to: string | number) => void;

/** The taps running now: a double tap on the same row does nothing the second time. */
const running = new Set<string>();

/** A dotted name ("Pin.Value") travels with _DOT_, as on the main server. */
const sentValues = (values: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values)
    .filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value))
    .map(([name, value]) => [name.replace(/\\./g, '_DOT_'), value]));

/** A page that names a customer display opens there, never on the till (as in actions.ts). */
function displayTarget(target: string): { page: string; multiPage: string; tab: string } | null {
  const [path = '', query = ''] = target.split('?');
  if (!path.startsWith('/pages/')) return null;
  const page = decodeURIComponent(path.slice(7));
  const [multiPage = '', ...tab] = (new URLSearchParams(query).get('tab') ?? '').split(':');
  if (!/(?:^|_)(?:customer_)?display/i.test(page) && !/display/i.test(multiPage)) return null;
  return { page, multiPage, tab: tab.join(':') };
}

export async function runAction(ctx: ActionContext, pageApi: string, action: string,
  rowObject: string, go: Go): Promise<void> {
  const key = pageApi + '.' + action + '|' + (ctx.event?.recordId ?? '') + '|' + (ctx.event?.index ?? '');
  if (running.has(key)) return;
  running.add(key);
  try {
    await runEvent(ctx, pageApi, action, rowObject, go, '');
  } finally {
    running.delete(key);
  }
}

/** One run on the server; \`event\` names what follows the answer of a message box. */
async function runEvent(ctx: ActionContext, pageApi: string, action: string,
  rowObject: string, go: Go, event: string): Promise<void> {
  const input = {
    values: sentValues(ctx.page.values),
    recordId: ctx.event?.recordId ?? '',
    rowObject,
    event: { value: ctx.event?.value, index: ctx.event?.index, label: ctx.event?.label },
    sessionId: ctx.sessionId ?? '',
    deviceKey: deviceKey(),
  };
  const answers: Record<string, unknown> = {};
  // ONE id for this tap: a question's answer is sent again with the same id.
  const requestId = randomId();
  let answer: Answer | undefined;
  for (let round = 0; round < 20; round++) {
    answer = (await send('POST', '/apps/' + encodeURIComponent(appName) + '/actions', {
      page: pageApi, action, event, requestId, input: { ...input, answers }, clientId: clientId(),
    })) as Answer | undefined;
    const needs = answer?.needs;
    if (!needs) break;
    // Nothing is saved yet: the action runs again from the start with the answer.
    if (needs.kind === 'location') answers[needs.key] = await whereIAm();
    else if (needs.kind === 'create-pdf') answers[needs.key] = await createPdf(needs.template, needs.recordId);
    else throw new Error('This app cannot answer "' + needs.kind + '". Nothing was saved.');
    answer = undefined;
  }
  if (!answer) throw new Error('The action asked too many questions; nothing was saved');
  if (answer.ok === false) throw new Error(answer.error || 'The action failed');
  applyChanges(answer.changes ?? []);
  const effects = answer.effects ?? [];
  // What the action set shows at once, also when a message box comes first.
  for (const { set } of effects) if (set) ctx.page.set(set.component, set.property, set.value);
  for (const effect of effects) {
    if (effect.box) {
      const { kind, message, yes, no } = effect.box;
      const agreed = kind === 'confirm' ? await askConfirm(message) : (await showInfo(message), true);
      const next = agreed ? yes : no;
      if (next) await runEvent(ctx, pageApi, action, rowObject, go, next);
    } else if (effect.popup) openPopup(effect.popup.to);
    else if (effect.close) closeScreen();
    else if (effect.lockscreen) lockScreen();
    else if (effect.print) await printTemplate(effect.print.template, effect.print.value, effect.print.printer || undefined);
    else if (effect.device) await deviceCommand(effect.device.device, effect.device.command, effect.device.text);
    else if (effect.flow) await runFlow(effect.flow);
    else if (effect.go !== undefined) {
      const display = typeof effect.go === 'string' ? displayTarget(effect.go) : null;
      if (display) await showOnDisplays(display.page, display.multiPage, display.tab);
      else go(effect.go);
    }
  }
  // Saved, but something after the save did not work (an email not sent).
  if (answer.warning) await showInfo(answer.warning);
}
`;
