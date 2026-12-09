import type { GoActionFlow, GoAppSettings, GoComponent, GoInput, GoIssue, GoMenuItem, GoPage } from '../types.js';
import { issue, libraryOf } from '../types.js';

/** The pages of the file, in the order they were written, and what was skipped. */
export type { GoInput };

/** The largest input file the route accepts (10 MB). */
export const MAX_INPUT_BYTES = 10 * 1024 * 1024;

export class GoInputError extends Error {}

const KEY = /^([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/;
const API = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const LAYOUTS = new Set(['Desktop', 'Tablet', 'Mobile', 'Phone', 'Custom']);

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, fallback = ''): string => typeof value === 'string' ? value : fallback;
const number = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** One component of the input file, with everything the later steps need already normalised. */
function readComponent(raw: unknown, where: string, issues: GoIssue[], index: number): GoComponent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    issues.push(issue('input.component', where, 'Component #' + index + ' is not an object: skipped.'));
    return null;
  }
  const c = raw as Record<string, unknown>;
  const type = text(c.type);
  const id = text(c.id) || 'component-' + index;
  if (!type) issues.push(issue('input.component-type', where, 'Component ' + id + ' has no type: it is skipped.'));
  const properties = object(c.properties);
  const position = object(c.position);
  const flows = object(properties.actionFlows);
  const actionFlows: Record<string, GoActionFlow> = {};
  for (const [event, flow] of Object.entries(flows)) {
    const f = object(flow);
    actionFlows[event] = {
      actionType: text(f.actionType) || undefined,
      formula: text(f.formula) || undefined,
      code: text(f.code) || undefined
    };
  }
  return {
    id,
    type,
    library: libraryOf(type),
    label: text(c.label) || text(properties.navigatorName) || 'Component ' + index,
    visible: c.visible !== false,
    position: {
      x: number(position.x, 0), y: number(position.y, 0),
      width: number(position.width, 0), height: number(position.height, 0)
    },
    properties,
    actionFlows
  };
}

/** The Settings of an app that has none: every value says "the design did not choose". */
const NO_SETTINGS: GoAppSettings = {
  apiName: '', label: '', description: '',
  homePages: { desktop: '', tablet: '', phone: '', custom: '' },
  signIn: { enabled: false, idleMinutes: 0 },
  brandColor: '#2453d6',
  guestAccess: { enabled: false, pageApiName: '' },
  navigationOrder: []
};
const BRAND = /^#[0-9a-fA-F]{6}$/;

/**
 * The "app" key of the file: the app's Settings (start page, lock screen, guest access, menu,
 * colour). The key is not a page; it is read here and used by the later steps.
 */
function readSettings(raw: unknown, input: GoInput, issues: GoIssue[]): GoAppSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    issues.push(issue('app.missing', 'app', 'The file has no app settings: the first page is the start page.'));
    return {...NO_SETTINGS, navigationOrder: input.pages.map(page => ({type: 'App Page', apiName: page.pageApi}))};
  }
  const app = raw as Record<string, unknown>;
  const settings = object(app.settings);
  const homes = object(app.homePages);
  const signIn = object(app.signIn);
  const guest = object(settings.guestAccess);
  const homePages = {
    desktop: text(homes.desktop), tablet: text(homes.tablet),
    phone: text(homes.phone), custom: text(homes.custom)
  };
  const known = new Set(input.pages.map(page => page.pageApi));
  for (const [device, pageApi] of Object.entries(homePages))
    if (pageApi && !known.has(pageApi))
      issues.push(issue('app.home-page', 'app.homePages.' + device,
        'The start page "' + pageApi + '" is not in the file: the first page is used on that screen.'));

  const navigationOrder: GoMenuItem[] = [];
  const rawOrder = Array.isArray(settings.navigationOrder) ? settings.navigationOrder : [];
  for (const entry of rawOrder) {
    const item = object(entry);
    const type = text(item.type);
    const apiName = text(item.apiName);
    if (!apiName) continue;
    if (type === 'Object') {
      // An Object is a table of records of the platform; the app has no such screen.
      issues.push(issue('app.menu-object', 'app.settings.navigationOrder',
        'Menu item "' + apiName + '" is an Object, not an app page: left out of the menu.'));
      continue;
    }
    if (type !== 'App Page') {
      issues.push(issue('app.menu-type', 'app.settings.navigationOrder',
        'Menu item "' + apiName + '" is of type "' + type + '": left out of the menu.'));
      continue;
    }
    if (!known.has(apiName)) {
      issues.push(issue('app.menu-page', 'app.settings.navigationOrder',
        'Menu item "' + apiName + '" is not a page of this file: left out of the menu.'));
      continue;
    }
    if (navigationOrder.some(item => item.apiName === apiName)) continue;
    navigationOrder.push({ type, apiName });
  }
  if (!navigationOrder.length) {
    // No menu in the design: every App Page is a menu item, in file order.
    for (const page of input.pages)
      if (page.pageType !== 'In-Screen Page' && !navigationOrder.some(item => item.apiName === page.pageApi))
        navigationOrder.push({ type: 'App Page', apiName: page.pageApi });
  }

  const brandColor = text(settings.brandColor);
  if (!BRAND.test(brandColor))
    issues.push(issue('app.brand', 'app.settings.brandColor',
      'The app colour "' + brandColor + '" is not a colour: the default blue is used.'));
  const guestPage = text(guest.pageApiName);
  const guestEnabled = guest.enabled === true && Boolean(guestPage);
  if (guest.enabled === true && !guestPage)
    issues.push(issue('app.guest', 'app.settings.guestAccess',
      'Guest access is on but names no page: the app asks for a sign-in.'));
  if (guestEnabled && !known.has(guestPage))
    issues.push(issue('app.guest', 'app.settings.guestAccess',
      'The guest page "' + guestPage + '" is not in the file: it is not opened without a sign-in.'));

  return {
    apiName: text(app.apiName),
    label: text(app.label),
    description: text(settings.description),
    homePages,
    signIn: {
      enabled: signIn.enabled === true,
      idleMinutes: Math.max(0, Math.round(number(signIn.idleMinutes, 0)))
    },
    brandColor: BRAND.test(brandColor) ? brandColor : NO_SETTINGS.brandColor,
    guestAccess: { enabled: guestEnabled && known.has(guestPage), pageApiName: guestPage },
    navigationOrder
  };
}

/**
 * Step 1: read and validate the App Studio export.
 * One JSON object: an "app" key with the app's Settings, and one "<pageApi>.<Layout>" key
 * per page design.
 */
export function readGoInput(raw: string | unknown): GoInput {
  const issues: GoIssue[] = [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const bytes = Buffer.byteLength(raw, 'utf8');
    if (bytes > MAX_INPUT_BYTES)
      throw new GoInputError('The file is ' + Math.ceil(bytes / 1024 / 1024) + ' MB. The limit is 10 MB.');
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new GoInputError('Not a JSON file: ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new GoInputError('The file must hold one JSON object keyed by "<page>.<Layout>".');

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (!entries.length) throw new GoInputError('The file has no pages.');
  if (entries.length > 200) throw new GoInputError('The file has more than 200 pages.');

  const pages: GoPage[] = [];
  const seen = new Set<string>();
  let rawApp: unknown;
  for (const [key, rawPage] of entries) {
    // App Studio's download also carries the app's Settings under "app": not a page.
    if (key === 'app') { rawApp = rawPage; continue; }
    const match = KEY.exec(key);
    if (!match) {
      issues.push(issue('input.key', key, 'Skipped: the key is not "<page>.<Layout>".'));
      continue;
    }
    const [, pageApi, layout] = match as unknown as [string, string, string];
    if (!LAYOUTS.has(layout))
      issues.push(issue('input.layout', key, 'Unknown layout "' + layout + '": read as a Custom layout.'));
    if (!API.test(pageApi)) {
      issues.push(issue('input.page-name', key, 'Skipped: "' + pageApi + '" is not a valid page name.'));
      continue;
    }
    if (!rawPage || typeof rawPage !== 'object' || Array.isArray(rawPage)) {
      issues.push(issue('input.page', key, 'Skipped: the page is not an object.'));
      continue;
    }
    const page = rawPage as Record<string, unknown>;
    const apiName = text(page.apiName) || pageApi;
    if (apiName !== pageApi)
      issues.push(issue('input.page-name', key,
        'The page calls itself "' + apiName + '" but the key says "' + pageApi + '": the key is used.'));
    const rawComponents = Array.isArray(page.components) ? page.components : [];
    if (!rawComponents.length) issues.push(issue('input.empty', key, 'This page has no components.'));
    if (rawComponents.length > 1500)
      throw new GoInputError('The page ' + pageApi + ' has more than 1,500 components.');
    const components: GoComponent[] = [];
    for (const [index, rawComponent] of rawComponents.entries()) {
      const component = readComponent(rawComponent, key, issues, index);
      if (!component) continue;
      if (seen.has(key + '|' + component.id))
        issues.push(issue('input.duplicate', key, 'Duplicate component id ' + component.id + ': kept once.'));
      seen.add(key + '|' + component.id);
      components.push(component);
    }
    pages.push({
      key,
      pageApi,
      layout,
      label: text(page.label) || pageApi,
      pageType: text(page.pageType, 'App Page'),
      devices: Array.isArray(page.devices) && page.devices.length
        ? page.devices.filter((device): device is string => typeof device === 'string')
        : [layout],
      canvasWidth: Math.round(number(page.canvasWidth, 1920)),
      canvasHeight: Math.round(number(page.canvasHeight, 1080)),
      canvasFillColor: /^#[0-9a-fA-F]{6}$/.test(text(page.canvasFillColor)) ? text(page.canvasFillColor) : '#ffffff',
      layoutMode: text(page.layoutMode, 'free-canvas'),
      customTargetEnabled: page.customTargetEnabled === true,
      customTargetMinWidth: Math.round(number(page.customTargetMinWidth, 320)),
      customTargetMaxWidth: Math.round(number(page.customTargetMaxWidth, 10000)),
      components
    });
  }
  if (!pages.length) throw new GoInputError('No page of the file could be read.');
  const input: GoInput = { pages, app: NO_SETTINGS, issues };
  input.app = readSettings(rawApp, input, issues);
  return input;
}

/** The pages of the input grouped by page name (one or more layouts each). */
export function pagesByName(input: GoInput): Map<string, GoPage[]> {
  const byName = new Map<string, GoPage[]>();
  for (const page of input.pages) {
    const list = byName.get(page.pageApi) ?? [];
    list.push(page);
    byName.set(page.pageApi, list);
  }
  return byName;
}
