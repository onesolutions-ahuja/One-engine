// Runtime defaults for unset Smart properties (owner-approved reversal,
// 2026-12-20): fill exactly what the runtime uses — smartDefault() from
// apps/web/src/component-libraries/smart/shared/SmartResolvedProperties.mjs,
// imported read-only, never edited or copied. Context-dependent defaults
// (other properties, position, grid) are computed per component with the
// same two-pass settling resolveSmartValues() uses in the builder.
//
// Scope: the runtime saved-property plan for the component kind
// (smartPropertyPlan), plus numbered-family siblings (customButton5…,
// dockItem13…) for indices the app actually saved. Only plain UI/layout
// properties are filled: an unset binding/data property (objectApiName,
// *Source, …) stays absent, because absent already means "no source" and
// filling it would invent empty bindings. width/height fill only from a
// real position; with no position there is no runtime size to copy.
// Kinds with no plan (smart_report_builder, standard layout types) get
// no filled defaults.
//
// The runtime file is loaded dynamically from the repo tree (same roots
// catalog.mjs uses) so a deployment without apps/web does not crash the
// server at startup; in that case conversion blocks with
// runtime-defaults-unavailable instead of shipping guessed defaults.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyProperty } from './catalog.mjs';

const REL = 'apps/web/src/component-libraries/smart/shared/SmartResolvedProperties.mjs';
function runtimeRoots() {
  const here = new URL('.', import.meta.url).pathname;
  return [process.env.GO_CONVERTER_ONE_ENGINE,
    new URL('../../../../', import.meta.url).pathname,
    join(here, '..', '..', 'One-engine'), join(here, '..', '..', '..', 'One-engine'),
  ].filter(Boolean);
}

let runtime = null;
let defaultsSource = 'runtime SmartResolvedProperties.mjs not found';
for (const root of runtimeRoots()) {
  const file = join(root, REL);
  if (!existsSync(file)) continue;
  try {
    runtime = await import(pathToFileURL(file).href);
    defaultsSource = `runtime ${file}`;
    break;
  } catch { /* try next root; absence blocks publish, never guesses */ }
}
export const DEFAULTS_SOURCE = defaultsSource;
export const smartDefault = runtime?.smartDefault ?? null;
export const smartPropertyPlan = runtime?.smartPropertyPlan ?? null;
const smartRenderProperties = runtime?.smartRenderProperties ?? null;

const isTyped = (value) => value !== undefined && value !== null && value !== '';

/** Renderer truth beats smartDefault() (owner, 2026-12-20): these five
 * booleans render as TRUE when missing (`p.x !== false` in the renderer)
 * while smartDefault() returns false. Filling false would hide UI the
 * runtime shows, so the converter fills true. Listed in CONTRACT.md.
 * Web files are not edited. */
export const RENDERER_TRUE_DEFAULTS = {
  smart_multipage: ['multiPageTabBar'],
  smart_scanner: ['scannerContinuous'],
  smart_calendar: ['calendarShowDateStrip', 'calendarShowHeader', 'calendarShowEvents'],
};

/** Renderer-truth values smartDefault() does not know (owner 2026-12-20):
 * - smart_button.headerBold is three-state in the renderer: true = 700,
 *   false = 400, unset = CSS font-weight 600 (.smart-button in
 *   smart-ios.css; SmartRuntime leaves fontWeight undefined). Filled as
 *   null (marked defaulted) so consumers render 600, never 400.
 * - smart_button iconPlacement/underlineColor/underlineWidth are real
 *   saved properties missing from the manifest plan; renderer defaults
 *   are '' / '' (no underline bar) / 3 (bar thickness when a colour is
 *   set). Filled so the API surface is complete. */
export const RENDERER_DEFAULT_OVERRIDES = {
  smart_button: {
    headerBold: null, iconPlacement: '', underlineColor: '', underlineWidth: 3,
  },
};

/** What the published component draws while a setting is blank, measured on
 * the real component (go-codegen/screen-compare/measure.py): smartDefault()
 * only knows this for the settings it lists itself. null = a third look,
 * neither yes nor no (a medium weight), the widget's own. */
const UNSET_LOOKS = JSON.parse(readFileSync(new URL('./unset-looks.json', import.meta.url), 'utf8'));
// A colour nobody measured stays blank, so the widget keeps its own; the
// inherited text colour smartDefault() falls back to is not what is drawn.
const blankWhenUnknown = (plan, key, value) =>
  plan[key]?.[0] === 'catalog' && value === '#1d1d1f' && /(Color\d*|Fill)$/.test(key) ? '' : value;

/**
 * Default values for one component's unset UI properties.
 * saved: the component's saved properties object (exact, may be {}).
 * position: saved component position ({width, height}) or undefined.
 * Returns { values: {key: defaultValue}, keys: string[] } — keys sorted.
 * Throws when the runtime defaults module is unavailable and the kind
 * has a property plan (caller blocks publish).
 */
export function componentDefaults(type, saved, position) {
  const plan = smartPropertyPlan ? smartPropertyPlan(type) : {};
  const planKeys = Object.keys(plan);
  if (!planKeys.length) return { values: {}, keys: [] };
  if (!smartDefault) {
    const error = new Error(
      `runtime defaults unavailable for ${type}: ${REL} not found beside the converter`);
    error.kind = 'runtime-defaults-unavailable';
    throw error;
  }
  // The published app reads a saved value that is only the default as not
  // set, and what is not set can look different from the same value typed.
  if (smartRenderProperties) saved = smartRenderProperties({ ...(saved ?? {}), kind: type });
  const fill = new Set();
  const consider = (key) => {
    if (isTyped(saved?.[key])) return; // saved typed value stays saved
    if ((key === 'width' || key === 'height') && !position) return;
    if (classifyProperty(type, key, '') !== 'ui'
      && classifyProperty(type, key, '') !== 'layout') return;
    fill.add(key);
  };
  for (const key of planKeys) consider(key);
  for (const key of Object.keys(RENDERER_DEFAULT_OVERRIDES[type] ?? {})) consider(key);
  // Numbered families at any count the app saved: customButton5Label
  // saved means customButton5Fill/… get their runtime defaults too.
  const familySuffixes = new Map(); // prefix -> Set(suffix)
  for (const key of planKeys) {
    const match = /^([A-Za-z]+?)(\d+)([A-Z][A-Za-z]*)?$/.exec(key);
    if (!match) continue;
    if (!familySuffixes.has(match[1])) familySuffixes.set(match[1], new Set());
    familySuffixes.get(match[1]).add(match[3] ?? '');
  }
  for (const key of Object.keys(saved ?? {})) {
    const match = /^([A-Za-z]+?)(\d+)([A-Z][A-Za-z]*)?$/.exec(key);
    if (!match || !familySuffixes.has(match[1])) continue;
    for (const suffix of familySuffixes.get(match[1])) {
      consider(`${match[1]}${match[2]}${suffix}`);
    }
  }
  // Two passes, like resolveSmartValues: defaults that follow other
  // properties settle once those properties' own defaults are in.
  const working = { ...(saved ?? {}) };
  const values = {};
  for (let pass = 0; pass < 2; pass += 1) {
    const ctx = { p: working, kind: type, position };
    for (const key of fill) {
      values[key] = RENDERER_TRUE_DEFAULTS[type]?.includes(key)
        ? true
        : key in (RENDERER_DEFAULT_OVERRIDES[type] ?? {})
          ? RENDERER_DEFAULT_OVERRIDES[type][key]
          : key in (UNSET_LOOKS[type] ?? {})
            ? UNSET_LOOKS[type][key]
            : blankWhenUnknown(plan, key, smartDefault(type, key, ctx));
      working[key] = values[key];
    }
  }
  return { values, keys: [...fill].sort() };
}
