/** data/actions.ts of a converted app: one server action and the steps a page calls itself. */
export const ACTIONS=`/**
 * What a tap runs: one server action (its changes put into the rows, its steps applied) and
 * the steps a page's code calls itself (print, email, a device, a flow).
 */
import { appName, clientId, lockScreen, pageSessionId, randomId, deviceKey, request, send } from './auth';
import { applyChanges } from './records';
import type { Change, Row, Where } from './records';
import { askConfirm, showInfo } from './dialog';
import { closeScreen, openPopup } from './popup';

/* ---------- a page's actions ---------- */

/** One step a handler receives: the tap, the value typed, the row tapped. */
export type PageEvent = {
  value?: unknown;
  index?: number;
  label?: string;
  recordId?: string;
  record?: Row;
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

/* ---------- one server action ---------- */

/** A step a server action answers with: applied in order, exactly as the action ran it. */
export type Effect = { go: string | number }
  | { print: { template: string; value: unknown } }
  | { set: { component: string; property: string; value: unknown } }
  | { dialog: { kind: 'info'; message: string } }
  | { lockscreen: true }
  /** A SCREEN of a paired screen: the other display shows the page (its MultiPage at that tab),
   * the till stays where it is. Builds before the tab was kept sent only "sub". */
  | {display: { page: string; multiPage?: string; tab?: string | number; sub?: string }}
  /** CLOSESCREEN() run by a server action: the browser closes the popup, never the till. */
  | {close: true}
  /** SCREEN(page, popup, …) run by a server action: the browser opens the page over this one. */
  | {popup: {to: string}};

/**
 * A SCREEN that names a paired display opens on that display, never on the till. The page's own
 * name (customer_display) or the MultiPage it opens (DisplayPages) says it is one.
 */
function displayTarget(target: string): { page: string; multiPage: string; tab: string } | null {
  const at = target.indexOf('?');
  const path = at < 0 ? target : target.slice(0, at);
  if (!path.startsWith('/pages/')) return null;
  const page = decodeURIComponent(path.slice(7));
  const query = new URLSearchParams(at < 0 ? '' : target.slice(at + 1));
  const tab = query.get('tab') ?? '';
  const multiPage = tab.split(':')[0] ?? '';
  if (!/(?:^|_)(?:customer_)?display/i.test(page) && !/display/i.test(multiPage)) return null;
  return { page, multiPage, tab: tab.includes(':') ? tab.slice(tab.indexOf(':') + 1) : '' };
}

/**
 * SCREEN(display page, MultiPage, n): the screens paired to this till open tab n of that MultiPage
 * (/screens/tab, as the Builder's SCREEN does). A display is extra: a till with no paired screen,
 * or no device key yet, still finishes its own action (the sale is saved, the popup opens).
 */
export async function showOnDisplays(page: unknown, multiPage: unknown, tab: unknown): Promise<void> {
  const number = Number(tab);
  if (!multiPage || tab === '' || tab === undefined || tab === null || !Number.isInteger(number) || number < 0) return;
  try {
    await step('/screens/tab', { deviceKey: deviceKey(), page: String(page ?? ''), multiPage: String(multiPage),
      tab: number });
  } catch {
    // No paired display answered: nothing on the till depends on it.
  }
}

/** What a data action reads from the page it was tapped on. */
export type ActionContext = {
  page: { values: Record<string, unknown>;
    set: (component: string, property: string, value: unknown) => void };
  event?: { value?: unknown; recordId?: string; index?: number; label?: string };
  sessionId?: string;
};

/** The taps running now, by "<page>.<action>": a double tap does nothing the second time. */
const running = new Set<string>();

/**
 * The page's values for a server action. A component keeps its value under a dotted name
 * ("Pin.Value"); the request's values map takes a plain name only, so the dot travels as _DOT_
 * and the action reads the value back as "Pin.Value" (page.server.ts pageValues).
 */
const serverValues = (values: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values))
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value))
      out[name.replace(/\\./g, '_DOT_')] = value;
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
    deviceKey: deviceKey(),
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
      if (needs?.kind === 'confirm') { answers.confirm = await askConfirm(needs.message ?? 'Continue?'); continue; }
      if (needs?.kind === 'location') { device.LOCATION = await whereIAm(); continue; }
      throw new Error(answer?.error || 'The action failed');
    }
    applyChanges(answer.changes ?? []);
    for (const effect of answer.effects ?? []) {
      if ('display' in effect)
        await showOnDisplays(effect.display.page, effect.display.multiPage ?? '', effect.display.tab ?? '');
      else if ('popup' in effect) openPopup(effect.popup.to);
      else if ('close' in effect) closeScreen();
      else if ('go' in effect) {
        // A SCREEN of a paired display updates that display; the till is left where it is.
        const display = typeof effect.go === 'string' ? displayTarget(effect.go) : null;
        if (display) await showOnDisplays(display.page, display.multiPage, display.tab);
        else if (effect.go === -1) go(-1);
        else go(effect.go);
      }
      else if ('print' in effect) await printTemplate(effect.print.template, effect.print.value);
      else if ('set' in effect) ctx.page.set(effect.set.component, effect.set.property, effect.set.value);
      else if ('dialog' in effect) await showInfo(effect.dialog.message);
      else if ('lockscreen' in effect) lockScreen();
    }
    return;
  }
  throw new Error('The action asked too many questions; nothing was saved');
  } finally {
    running.delete(key);
  }
}

/** GUESTLINK(App, RecordId): the record's guest link the server makes (x.Url, x.Path, x.Id). */
export async function guestLink(app: unknown, recordId: unknown): Promise<Row> {
  const answer = (await step('/action-formulas/guest-link', {
    appId: String(app ?? ''), recordId: String(recordId ?? ''),
  })) as { id?: string; path?: string; url?: string } | undefined;
  return { Id: String(answer?.id ?? ''), Path: String(answer?.path ?? ''),
    Url: String(answer?.url ?? '') };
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

/** What an action step answered (the PDF it made, say). */
export async function step(path: string, values: Where): Promise<unknown> {
  return send('POST', path, values);
}

export const createPdf = (template: unknown, recordId: unknown) =>
  step('/action-formulas/create-pdf', { template: String(template ?? ''), recordId: String(recordId ?? '') });

/** PRINT(template, value, [printer]): the page named by the template prints on the printer given (see print.tsx). */
export async function printTemplate(template: unknown, value: unknown, printer?: unknown): Promise<void> {
  const { printPage } = await import(${JSON.stringify(["..","print"].join("/"))});
  await printPage(String(template ?? ''), value, printer);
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

/** An active Named Device by its Id or name (e.g. the one chosen in the app settings). */
export async function namedDevice(chosen: unknown): Promise<Record<string, unknown>> {
  const ref = String((chosen && typeof chosen === 'object' ? (chosen as { Id?: unknown }).Id : chosen) ?? '').trim();
  if (!ref) throw new Error('No device chosen. Pick one in the app settings.');
  const filters = [
    { field: /^[0-9a-f-]{36}$/i.test(ref) ? 'Id' : 'Name', operator: 'eq', value: ref },
    { field: 'Active', operator: 'eq', value: 'true' },
  ];
  const found = (await send(
    'GET',
    '/records/NamedDevice?limit=2&filters=' + encodeURIComponent(JSON.stringify(filters)),
  )) as { records?: Record<string, unknown>[] } | undefined;
  const device = found?.records?.length === 1 ? found.records[0] : undefined;
  if (!device) throw new Error('The chosen device was not found, is not active, or its name is used twice.');
  return device;
}

export const callout = (operation: unknown, ...values: unknown[]) =>
  step('/action-formulas/callout', { operation: String(operation ?? ''), values });

/** DEVICE(device, command, text): the Named Device given (its Id or name). */
export const deviceCommand = async (chosen: unknown, command: unknown, text?: unknown, image?: unknown) =>
  step('/action-formulas/device-job', {
    key: String((await namedDevice(chosen)).DeviceId ?? ''),
    command: String(command ?? ''),
    ...(text === undefined ? {} : { text: String(text) }),
    ...(image === undefined ? {} : { image: String(image) }),
  });

export const runFlow = (name: unknown) =>
  step('/flows/' + encodeURIComponent(String(name ?? '')) + '/execute', { inputs: {} });

/** WAIT(minutes, seconds): no request, the action waits on this device. */
export const waitFor = (minutes: unknown, seconds: unknown) => new Promise<void>((resolve) => {
  const ms = (Number(minutes) || 0) * 60000 + (Number(seconds) || 0) * 1000;
  setTimeout(resolve, Math.max(0, ms));
});

`;
