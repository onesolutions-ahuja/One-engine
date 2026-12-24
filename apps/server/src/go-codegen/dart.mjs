// JSON package -> generated Dart (web), one file per page, using the
// smart_widgets package (Agent 4; stubbed in stubs.mjs until it lands).
// Saved properties are named parameters copied exactly; a missing
// property stays missing and takes the widget's smartDefault().
// Binding properties that are data sources pass their saved source;
// action bindings become event callbacks into the generated Go
// functions. Other data bindings resolve on the Go server.
import { noEffect } from './no-effect.mjs';
import {
  NameRegistry, dartLiteral, dartString, fail, pascal, slug, snake,
} from './names.mjs';
import { readFileSync } from 'node:fs';
import { smartWidgetsDart, smartWidgetsPubspec } from './stubs.mjs';

// Real smart_widgets constructor parameters per widget (Agent 4 API).
// A saved property the widget does not accept is dropped from the
// constructor and listed in web/PARITY.md for Agent 4, never emitted
// as a compile error.
const WIDGET_CATALOG = JSON.parse(readFileSync(
  new URL('./widget-catalog.json', import.meta.url), 'utf8'));
// Dropped-key classification from Agent 4's audit of all 363
// PARITY.md keys against the web runtime (2026-12-20): real
// properties are in the widget catalog and no longer drop;
// "host-handled" keys are resolved by generated code / the Go
// server (layout nesting, data.json query filter/object/columns/
// sort, visible/disabled binding state, page code); "runtime
// ignores" keys are dead in the web runtime and drop silently.
// Anything else is "needs widget": a gap, warned in the publish report
// (uiGaps); options.blockOnNeedsWidget === true makes it a hard stop.
// Printers, second screen and location in the browser, copied as it is.
const GO_DEVICE = readFileSync(new URL('./go_device.js', import.meta.url), 'utf8');
const DROPPED_CLASSIFICATION = JSON.parse(readFileSync(
  new URL('./dropped-classification.json', import.meta.url), 'utf8'));
// Settings the generator itself turns into layout, on every component.
const LAYOUT_SETTINGS = new Set([
  'layoutParentId', 'parentId', 'layoutStyle', 'layoutResponsive', 'templatePlacement',
  'fillRegion', 'standalonePresentation', 'presentationLayout',
  'visibleFormula', 'disabledFormula',
  // Which rows, in which order: the GO server's query.
  'collectionFormula', 'sortField', 'sortDirection', 'filterLogic', 'tableSort',
]);
export const droppedClassification = (key) => {
  const [type, name] = [key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)];
  // Proven on the published component, so stronger than the saved list.
  if (noEffect(type, name)) return 'runtime ignores';
  return DROPPED_CLASSIFICATION[key]
    ?? (LAYOUT_SETTINGS.has(name) ? 'host-handled' : 'needs widget');
};
export const droppedProperties = new Map();
/** The saved settings of the last generated app that GO does not draw yet. */
export const uiGaps = () => [...droppedProperties]
  .filter(([key]) => droppedClassification(key) === 'needs widget')
  .map(([key, count]) => ({ key, count }))
  .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));

// Every component type the converter catalog knows, plus
// smart_report_builder from the smart_widgets API. Class name is
// mechanical snake_case -> PascalCase. Unknown type fails clearly.
export const COMPONENT_WIDGETS = {
  smart_button: 'SmartButton',
  smart_calendar: 'SmartCalendar',
  smart_card_grid: 'SmartCardGrid',
  smart_cart: 'SmartCart',
  smart_chart: 'SmartChart',
  smart_container: 'SmartContainer',
  smart_dock: 'SmartDock',
  smart_icon: 'SmartIcon',
  smart_id_card: 'SmartIdCard',
  smart_image: 'SmartImage',
  smart_keyboard: 'SmartKeyboard',
  smart_label: 'SmartLabel',
  smart_line_items: 'SmartLineItems',
  smart_lookup: 'SmartLookup',
  smart_multipage: 'SmartMultipage',
  smart_navigation: 'SmartNavigation',
  smart_numpad: 'SmartNumpad',
  smart_paired_screens: 'SmartPairedScreens',
  smart_profile_grid: 'SmartProfileGrid',
  smart_qr: 'SmartQr',
  smart_report_builder: 'SmartReportBuilder',
  smart_scanner: 'SmartScanner',
  smart_search: 'SmartSearch',
  smart_selector: 'SmartSelector',
  smart_spacemap: 'SmartSpacemap',
  smart_table: 'SmartTable',
  smart_tabs: 'SmartTabs',
  smart_text: 'SmartText',
  smart_textbox: 'SmartTextbox',
  smart_ticket_board: 'SmartTicketBoard',
  smart_toggle: 'SmartToggle',
  smart_video: 'SmartVideo',
};

const DART_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// Nested binding converted tree -> Dart value. Expressions and nested
// actions stay as binding references the shell resolves from the Go
// server data (GeneratedFormula in shell.dart); plain values copy
// exactly. `placeholders` collects the binding keys that contain at
// least one reference, so the component can rebuild when its resolved
// tree arrives and the shell knows not to treat the tree as the
// component's scalar binding value.
function dartNestedLiteral(node, bindingKey, path, indent, placeholders) {
  if (Array.isArray(node)) {
    if (!node.length) return '[]';
    const items = node.map((item, index) =>
      `${indent}  ${dartNestedLiteral(item, bindingKey, path ? `${path}.${index}` : `${index}`, `${indent}  `, placeholders)},`);
    return `[\n${items.join('\n')}\n${indent}]`;
  }
  if (node && typeof node === 'object') {
    if (['expression', 'data-reference', 'action', 'vb-code', 'action-flows']
      .includes(node.kind)) {
      placeholders?.add(bindingKey);
      // A nested action resolves to its registered function key
      // (bindingKey#path, exactly what the Go page handler returns),
      // so it is usable before page data arrives; an expression or
      // data reference is null until the server value lands.
      const method = node.kind === 'action' || node.kind === 'vb-code'
        ? 'actionBinding' : 'binding';
      return `GeneratedFormula.${method}(${dartString(`${bindingKey}#${path}`)})`;
    }
    if (node.kind === 'data-value') return dartLiteral(node.value ?? null, bindingKey, indent);
    const entries = Object.entries(node);
    if (!entries.length) return '<String, Object?>{}';
    const lines = entries.map(([key, value]) =>
      `${indent}  ${dartString(key)}: ${dartNestedLiteral(value, bindingKey, path ? `${path}.${key}` : key, `${indent}  `, placeholders)},`);
    return `<String, Object?>{\n${lines.join('\n')}\n${indent}}`;
  }
  return dartLiteral(node ?? null, bindingKey, indent);
}

// A saved visibleFormula/disabledFormula that actually runs: a
// non-blank formula string, or the converter's binding object with a
// non-blank source. Blank means no rule (web blankFormula in
// SmartRuntime.jsx: blank always shows / never disables).
function hasFormula(value) {
  if (typeof value === 'string') return value.trim() !== '';
  if (value && typeof value === 'object' && value.kind === 'binding') {
    return typeof value.source === 'string'
      ? value.source.trim() !== ''
      : value.source !== undefined && value.source !== null;
  }
  return value !== undefined && value !== null;
}

// Saved layout object, or the source of the converter's binding wrapper.
const savedMap = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value.kind === 'binding' ? savedMap(value.source) : value;
};
// Page layout -> device, as the web form factor names it.
const deviceOf = (page) => page.variant === 'Mobile' ? 'Phone'
  : page.variant === 'Tablet' ? 'Tablet' : 'Desktop';
// layoutStyle with the device's own overrides on top (web
// resolvePageComponentStyle; Dart twin: componentLayoutStyle).
const layoutStyleOf = (component, device) => ({
  ...savedMap(component.properties?.layoutStyle),
  ...savedMap(savedMap(component.properties?.layoutResponsive)[device]),
});
// Not drawn at all: hidden in the layout settings for this device.
const layoutHidden = (component, device) =>
  layoutStyleOf(component, device).hidden === true;
// Place and size on a free canvas (web fallbacks 0 / 0 / 320 / 180).
function canvasFrame(component, device) {
  const position = component.position ?? {};
  const style = layoutStyleOf(component, device);
  const pick = (styleKey, positionKey, fallback) =>
    [style[styleKey], position[positionKey]]
      .find((value) => typeof value === 'number' && Number.isFinite(value)) ?? fallback;
  return {
    left: pick('left', 'x', 0), top: pick('top', 'y', 0),
    width: pick('width', 'width', 320), height: pick('height', 'height', 180),
  };
}
// Drawing order: saved order, layoutStyle.zIndex on top (stable).
const inDrawingOrder = (components, device) => components
  .filter((component) => !layoutHidden(component, device))
  .map((component, index) => ({
    component, index, z: Number(layoutStyleOf(component, device).zIndex) || 0,
  }))
  .sort((a, b) => a.z - b.z || a.index - b.index)
  .map(({ component }) => component);

// A page is a free canvas only when it says so; every other page is a
// template (web layoutMode).
const isCanvasPage = (page) =>
  (page.layout?.mode ?? page.meta?.layoutMode) === 'free-canvas';
// Heights of a template component with no saved height (component.json
// resize; Dart twin: flowFootprintHeights).
const FLOW_HEIGHTS = {
  smart_button: 48, smart_label: 40, smart_textbox: 46, smart_toggle: 40,
  smart_multipage: 320, smart_card_grid: 350, smart_cart: 520, smart_dock: 72,
  smart_icon: 64, smart_image: 300, smart_table: 440,
};

// Web event -> widget callback where the names differ. The cart's own
// + / - actions reach the widget as one callback carrying delta 1 / -1.
const EVENT_CALLBACKS = {
  smart_cart: {
    qtyIncrease: { callback: 'onQtyIcon', delta: 1 },
    qtyDecrease: { callback: 'onQtyIcon', delta: -1 },
    qtyIcon: { callback: 'onQtyIcon' },
  },
};

// Saved JSON types vs widget parameter types (runtime coerces too).
function coerceValue(value, type) {
  if (value === null || value === undefined || !type) return value;
  const base = type.replace('?', '');
  if (base === 'String' && typeof value !== 'string') return String(value);
  if (base === 'bool' && typeof value === 'string') return value === 'true';
  if ((base === 'int' || base === 'double' || base === 'num')
    && typeof value === 'string' && value !== '' && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

/**
 * A saved value as Dart code the setting accepts, or null when it does not
 * fit (text where a number belongs, nothing where something must be): the
 * widget then uses its own default. One such value would otherwise stop the
 * whole app from building.
 */
function dartSetting(saved, type, id, indent) {
  let value = coerceValue(saved, type);
  const base = String(type ?? '').replace(/\?$/, '');
  const plain = value !== null && typeof value === 'object';
  if (value === undefined || !type) return null;
  if (value === null) return type.endsWith('?') ? 'null' : null;
  switch (base) {
    case 'Object': case 'SmartNumber': break;
    case 'String': if (saved !== null && typeof saved === 'object') return null; break;
    case 'bool': if (plain) return null; value = Boolean(value); break;
    case 'int': case 'double': case 'num':
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      if (base === 'int') value = Math.trunc(value);
      break;
    case 'Map<String, Object?>':
      if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return null; } }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      break;
    default: break; // Widget's own list types (options): written as saved.
  }
  return dartLiteral(value, id, indent);
}

// Settings whose saved source the widget itself needs: it decides from it
// whether the box is a display or an input, and hides formula text.
const KEEPS_SOURCE = new Set(['smart_text.textSource', 'smart_qr.textSource']);

// A formula on an ordinary setting -> the Dart that reads its answer, in
// the type the widget takes; null when the widget gets the saved source.
function formulaSlot(type, name, binding, dartType, key) {
  if (!['expression', 'data-reference'].includes(binding?.kind) || binding.scope === 'row') return null;
  if (LIST_SETTINGS.has(name) || /^(objectApiName\d*|contextApiName|filterFormula|filters)$/.test(name)) return null;
  if (KEEPS_SOURCE.has(`${type}.${name}`) || (type === 'smart_table' && name === 'textSource')) return null;
  const read = `GeneratedFormula.binding(${dartString(key)})`;
  switch (dartType) {
    case 'String': return `GeneratedFormula.text(${dartString(key)})`;
    case 'String?': return `${read}?.toString()`;
    case 'bool': return `GeneratedFormula.formulaTruth(${read})`;
    case 'bool?': return `${read} == null ? null : GeneratedFormula.formulaTruth(${read})`;
    case 'SmartNumber': case 'Object': return `${read} ?? ''`;
    case 'SmartNumber?': case 'Object?': return read;
    default: return null;
  }
}
const LIST_SETTINGS = new Set(['collectionFormula', 'selectorOptionsFormula', 'selectorPicklistField']);

// Tabs and options typed as a JSON list are that list (web page binding).
function savedList(name, value) {
  if (!['tabs', 'options', 'items'].includes(name) || typeof value !== 'string' || !value.trim().startsWith('[')) return value;
  try { return JSON.parse(value); } catch { return value; }
}

const repeatedEvents = (properties) =>
  String(typeof properties.liveFlowRefreshEvents === 'string' ? properties.liveFlowRefreshEvents : 'refresh')
    .split(',').map((name) => name.trim()).filter((name) => name && name !== 'start').slice(0, 3);

// What @ThisPage.Name.Caption, .BackgroundColor ... change on a component
// (web uiPropertyProps; the phone app uses smartLookSettings).
function lookSettings(property, type) {
  switch (property.toLowerCase()) {
    case 'caption': return ['label'];
    case 'backgroundcolor': return ['backgroundColor', 'shapeFill'];
    case 'textcolor': return ['labelColor'];
    case 'bordercolor': return ['borderColor'];
    case 'iconcolor': return ['iconFillColor'];
    case 'underlinecolor': return ['underlineColor'];
    case 'icon': return [type === 'smart_button' ? 'shapeId' : 'iconId'];
    default: return [];
  }
}

// Every Name.Property an action of this app sets, by lower-case name.
function propertyTargets(functions) {
  const targets = new Map();
  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    if ((node.name === 'PROPERTY' || node.name === 'PAGEVALUE') && typeof node.object === 'string') {
      const [name, property] = node.object.split('.').slice(-2);
      if (lookSettings(property ?? '', '').length) {
        const key = name.toLowerCase();
        targets.set(key, (targets.get(key) ?? new Set()).add(property));
      }
    }
    Object.values(node).forEach(walk);
  };
  walk(functions);
  return targets;
}

// One component at its saved place on a canvas, in canvas pixels.
function positionedDart(component, page, level, used, bindings, nestedKeys, device) {
  const pad = '  '.repeat(level);
  const frame = canvasFrame(component, device);
  const child = componentDart(component, page, level + 1, used, bindings, nestedKeys)
    .trim().replace(/,$/, '');
  if (page.standalonePresentation === true && component.properties?.standalonePresentation === true) {
    // The standalone component itself fills the screen.
    return `${pad}Positioned.fill(\n${pad}  child: ${child},\n${pad}),`;
  }
  return [
    `${pad}Positioned(`,
    `${pad}  left: ${frame.left},`,
    `${pad}  top: ${frame.top},`,
    `${pad}  width: ${frame.width},`,
    `${pad}  height: ${frame.height},`,
    `${pad}  child: ${child},`,
    `${pad}),`,
  ].join('\n');
}

// One component in a template region or a template container.
function flowDart(component, page, level, used, bindings, nestedKeys, device) {
  const pad = '  '.repeat(level);
  const style = layoutStyleOf(component, device);
  const properties = component.properties ?? {};
  const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
  const height = number(style.height) ?? number(properties.height)
    ?? FLOW_HEIGHTS[component.type]
    ?? (component.type === 'smart_container' ? undefined : 64);
  const placement = savedMap(properties.templatePlacement ?? component.templatePlacement);
  const bounded = (value, bound) => Math.max(-bound, Math.min(bound, number(value) ?? 0));
  const settings = {
    width: number(style.width), height,
    padding: number(style.padding) || undefined,
    margin: number(style.margin) || undefined,
    opacity: number(style.opacity),
    offsetX: bounded(placement.x, 10000) || undefined,
    offsetY: bounded(placement.y, 10000) || undefined,
    rotation: bounded(placement.rotation, 360) || undefined,
  };
  const child = componentDart(component, page, level + 1, used, bindings, nestedKeys)
    .trim().replace(/,$/, '');
  return [
    `${pad}SmartFlowBox(`,
    `${pad}  region: ${dartString(component.region || 'main')},`,
    ...Object.entries(settings).filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${pad}  ${name}: ${value},`),
    ...(properties.fillRegion === true ? [`${pad}  fillRegion: true,`] : []),
    `${pad}  child: ${child},`,
    `${pad}),`,
  ].join('\n');
}

// Older pages saved the key spacing as numpadGap: the web uses it while
// Gap itself was never typed.
function savedProperties(component) {
  const { numpadGap, ...properties } = component.properties ?? {};
  if (numpadGap !== undefined && numpadGap !== null && ['smart_dock', 'smart_keyboard', 'smart_numpad'].includes(component.type)
    && (properties.gap === undefined || properties.gap === null || component.defaultedProperties?.includes('gap'))) {
    properties.gap = numpadGap;
  }
  return properties;
}

// A publish sets this (options.onBroken): a component that cannot be
// written is left out and named, and the app is still published.
let onBroken = null;

// The old plain layout boxes: drawn by the container.
const LAYOUT_BOXES = new Set(['Container', 'Row', 'Column', 'Card', 'Grid', 'Tabs', 'Accordion']);

function componentDart(component, page, level, ...rest) {
  const drawn = LAYOUT_BOXES.has(component.type) ? { ...component, type: 'smart_container' } : component;
  const say = (reason) => onBroken(`page "${page.variantKey ?? page.apiName}": ${component.label || component.id}: ${reason}`);
  if (drawn !== component) onBroken && say(`${component.type} is drawn as a plain container`);
  if (!onBroken) return drawComponent(drawn, page, level, ...rest);
  try {
    return drawComponent(drawn, page, level, ...rest);
  } catch (error) {
    say(`left out, it cannot be drawn: ${error.message}`);
    return `${'  '.repeat(level)}const SizedBox.shrink(),`;
  }
}

// tabOf: the MultiPage this component is a tab of (the tab fills it).
function drawComponent(component, page, level, used, bindings, nestedKeys, tabOf) {
  const device = deviceOf(page);
  const widget = COMPONENT_WIDGETS[component.type];
  const where = `page ${page.variantKey ?? page.apiName}`;
  if (!widget) {
    fail(`unsupported component type ${JSON.stringify(component.type)} (${component.id})`, where);
  }
  const entry = used.get(widget) ?? {
    className: widget, properties: new Set(), events: new Set(),
    children: false, pages: false,
  };
  used.set(widget, entry);
  const pad = '  '.repeat(level);
  const inner = '  '.repeat(level + 1);
  // Nested formula references in THIS component's own properties
  // (children wrap themselves): the component rebuilds when one of
  // these resolved trees arrives, so label/value slots re-read
  // GeneratedFormula instead of keeping the first-build null.
  const ownNestedKeys = new Set();
  const lines = [`${pad}${widget}(`];
  lines.push(`${inner}key: const ValueKey(${dartString(component.id)}),`);
  lines.push(`${inner}binding: bindingFor(${dartString(component.id)}),`);
  const accepted = new Set(Object.keys(WIDGET_CATALOG[widget] ?? {}));
  for (const common of ['id', 'label', 'visible', 'position', 'region']) {
    if (!accepted.has(common)) continue;
    const value = component[common];
    if (value === undefined || value === null || value === '') continue;
    // An unset label is saved as the component type ("smart_search");
    // that is not a caption -- emitting it leaks the type name into
    // placeholders/headings where the runtime shows its default.
    if (common === 'label' && value === component.type) continue;
    if (component.properties && common in component.properties) continue;
    entry.properties.add(common);
    lines.push(`${inner}${common}: ${dartLiteral(value, component.id, inner)},`);
  }
  const properties = savedProperties(component);
  const writeSetting = (name, value) => {
    const text = dartSetting(value, WIDGET_CATALOG[widget]?.[name], component.id, inner);
    if (text === null) return;
    entry.properties.add(name);
    lines.push(`${inner}${name}: ${text},`);
  };
  for (const [name, value] of Object.entries(properties)) {
    if (name === 'label' && value === component.type) continue;
    if (!accepted.has(name) && name !== 'actionFlows') {
      const key = `${component.type}.${name}`;
      droppedProperties.set(key, (droppedProperties.get(key) ?? 0) + 1);
      continue;
    }
    if (!DART_IDENTIFIER.test(name)) {
      fail(`property ${JSON.stringify(name)} on ${component.id} is not a Dart parameter name`, where);
    }
    if (value && typeof value === 'object' && value.kind === 'binding') {
      // Action bindings become callbacks below. Data-source bindings
      // pass the saved source the widget API expects; every other
      // binding (filter, title field, ...) resolves on the Go server.
      const nestedBinding = bindings[value.functionsKey];
      if (nestedBinding?.kind === 'nested') {
        // A list or group where the widget takes a plain word: its default.
        if (/^(String|bool|int|double|num)\??$/.test(WIDGET_CATALOG[widget]?.[name] ?? '')) continue;
        entry.properties.add(name);
        lines.push(`${inner}${name}: ${dartNestedLiteral(nestedBinding.converted ?? nestedBinding.value, value.functionsKey, '', inner, ownNestedKeys)},`);
        continue;
      }
      const slot = formulaSlot(component.type, name, nestedBinding,
        WIDGET_CATALOG[widget]?.[name], value.functionsKey);
      if (slot) {
        // The server's answer for this setting, in this setting.
        ownNestedKeys.add(value.functionsKey);
        entry.properties.add(name);
        lines.push(`${inner}${name}: ${slot},`);
        continue;
      }
      if (nestedBinding?.kind === 'data-value') {
        const plain = savedList(name, nestedBinding.value);
        writeSetting(name, plain);
        continue;
      }
      // Read once per row, or the rows' own inputs: the saved source.
      const source = value.source;
      if (source === null || ['string', 'number', 'boolean'].includes(typeof source)) {
        writeSetting(name, source);
      }
      continue;
    }
    writeSetting(name, value);
  }
  // A caption or colour an action sets (@ThisPage.PayBtn.Caption = ...):
  // that value while there is one, else the page's own.
  for (const property of page.lookTargets?.get(component.id) ?? []) {
    const slot = `~${page.variantKey ?? page.apiName}/${component.id}/${property.toLowerCase()}`;
    for (const name of lookSettings(property, component.type)) {
      const type = WIDGET_CATALOG[widget]?.[name];
      if (!type) continue;
      const read = property.toLowerCase() === 'caption'
        ? `GeneratedFormula.caption(${dartString(slot)})` : `GeneratedFormula.look(${dartString(slot)})`;
      const start = `${inner}${name}: `;
      const at = lines.findIndex((line) => line.startsWith(start));
      if (at < 0) {
        lines.push(`${start}${read}${type.endsWith('?') || type === 'Object' ? '' : " ?? ''"},`);
      } else {
        lines[at] = `${start}${read} ?? ${lines[at].slice(start.length)}`;
      }
      entry.properties.add(name);
      ownNestedKeys.add(slot);
    }
  }
  // Event callbacks: actionFlows events plus component events.
  const callbacks = [];
  const actionBinding = properties.actionFlows;
  if (actionBinding?.kind === 'binding' && actionBinding.functionsKey) {
    const binding = bindings[actionBinding.functionsKey];
    for (const event of Object.keys(binding?.events ?? { click: {} }).sort()) {
      callbacks.push({ event, bindingKey: actionBinding.functionsKey });
    }
  }
  for (const event of Object.keys(component.events ?? {}).sort()) {
    callbacks.push({
      event,
      bindingKey: `${page.variantKey ?? page.apiName}/${component.id}/event:${event}`,
    });
  }
  const routed = callbacks.filter(({ event }) => EVENT_CALLBACKS[component.type]?.[event]);
  for (const { event, bindingKey } of callbacks) {
    if (routed.some((entry) => entry.event === event)) continue;
    // What the page does by itself (start, Page Load, its Public Subs,
    // repeated refreshes) is run by the page, not by the widget.
    if (event === 'start' || event === 'pageLoad' || event.startsWith('sub_')) {
      (used.scheduled ??= []).push({ id: component.id, bindingKey, event });
      continue;
    }
    if (properties.liveFlowRefreshEnabled === true
      && repeatedEvents(properties).includes(event)) {
      const every = Number(properties.liveFlowRefreshIntervalMs);
      (used.scheduled ??= []).push({ id: component.id, bindingKey, event,
        every: Number.isFinite(every) ? Math.max(5000, Math.min(120000, every)) : 15000 });
    }
    const callback = `on${pascal(event)}`;
    if (!accepted.has(callback)) {
      // No event of its own: the widget reports it through its binding
      // (an icon's tap, a text box's change); the page runs the action.
      if (event === 'click' || event === 'change') {
        (used.bound ??= new Map()).set(`${event}:${component.id}`, bindingKey);
        continue;
      }
      const key = `${component.type}.${callback}`;
      droppedProperties.set(key, (droppedProperties.get(key) ?? 0) + 1);
      continue;
    }
    entry.events.add(callback);
    lines.push(`${inner}${callback}: (value) => page.run(`);
    lines.push(`${inner}  ${dartString(component.id)},`);
    lines.push(`${inner}  ${dartString(bindingKey)},`);
    lines.push(`${inner}  ${dartString(event)},`);
    lines.push(`${inner}  value,`);
    lines.push(`${inner}),`);
  }
  if (routed.length) {
    // One widget callback, several saved actions: the web fires the
    // button's own action, else the shared one (qtyIcon).
    const own = (delta) => routed.find(({ event }) =>
      EVENT_CALLBACKS[component.type][event].delta === delta)
      ?? routed.find(({ event }) => EVENT_CALLBACKS[component.type][event].delta === undefined);
    entry.events.add('onQtyIcon');
    lines.push(`${inner}onQtyIcon: (value) {`);
    lines.push(`${inner}  final Object? delta = value is Map ? value['delta'] : null;`);
    for (const delta of [1, -1]) {
      const target = own(delta);
      if (!target) continue;
      lines.push(`${inner}  if (delta == ${delta}) {`);
      lines.push(`${inner}    page.run(`);
      lines.push(`${inner}      ${dartString(component.id)},`);
      lines.push(`${inner}      ${dartString(target.bindingKey)},`);
      lines.push(`${inner}      ${dartString(target.event)},`);
      lines.push(`${inner}      value,`);
      lines.push(`${inner}    );`);
      lines.push(`${inner}  }`);
    }
    lines.push(`${inner}},`);
  }
  const children = component.children ?? [];
  if (children.length && component.type === 'smart_container') {
    entry.children = true;
    // Children sit at their saved x/y INSIDE the container (web
    // nestedCanvasStyle), never scaled on their own: the page canvas
    // scales everything once. A MultiPage tab is as big as the MultiPage.
    const frame = canvasFrame(tabOf ?? component, device);
    if (!isCanvasPage(page)) {
      const gap = Number(layoutStyleOf(component, device).gap) || 0;
      lines.push(`${inner}children: <Widget>[`);
      children.filter((child) => !layoutHidden(child, device)).forEach((child, index) => {
        if (index && gap > 0) lines.push(`${inner}  const SizedBox(height: ${gap}),`);
        lines.push(flowDart(child, page, level + 2, used, bindings, nestedKeys, device));
      });
      lines.push(`${inner}],`);
    } else {
    lines.push(`${inner}children: <Widget>[`);
    lines.push(`${inner}  SmartContainerCanvas(`);
    lines.push(`${inner}    width: ${frame.width},`);
    lines.push(`${inner}    height: ${frame.height},`);
    lines.push(`${inner}    children: <Widget>[`);
    for (const child of inDrawingOrder(children, device)) {
      lines.push(positionedDart(child, page, level + 3, used, bindings, nestedKeys, device));
    }
    lines.push(`${inner}    ],`);
    lines.push(`${inner}  ),`);
    lines.push(`${inner}],`);
    }
  } else if (children.length && component.type === 'smart_multipage') {
    entry.pages = true;
    lines.push(`${inner}pages: <SmartMultipagePage>[`);
    for (const child of children.filter((item) => !layoutHidden(item, device))) {
      lines.push(`${inner}  SmartMultipagePage(`);
      lines.push(`${inner}    pageKey: ${dartString(multiPageKey(child, children.indexOf(child)))},`);
      if (typeof child.label === 'string') {
        lines.push(`${inner}    label: ${dartString(child.label)},`);
      }
      const pageIcon = child.properties?.pageIcon;
      if (typeof pageIcon === 'string' && pageIcon && pageIcon !== 'none') {
        lines.push(`${inner}    icon: ${dartString(pageIcon)},`);
      }
      const childDart = componentDart(child, page, level + 3, used, bindings, nestedKeys, component)
        .trimEnd().replace(/,$/, '');
      lines.push(`${inner}    child: ${childDart.trimStart()},`);
      lines.push(`${inner}  ),`);
    }
    lines.push(`${inner}],`);
  } else if (children.length) {
    fail(`${component.type} (${component.id}) has children but the smart_widgets API only gives children to smart_container and pages to smart_multipage`, where);
  }
  lines.push(`${pad}),`);
  let rendered = lines.join('\n');
  if (ownNestedKeys.size) {
    for (const key of ownNestedKeys) nestedKeys?.add(key);
    const keyList = [...ownNestedKeys].sort()
      .map((key) => dartString(key)).join(', ');
    // Rebuild only this component when one of its nested trees
    // resolves/changes; the builder re-runs the constructor above so
    // GeneratedFormula.binding slots read the server values.
    rendered = `${pad}ListenableBuilder(\n`
      + `${inner}listenable: GeneratedFormula.listenableFor(const <String>[${keyList}]),\n`
      + `${inner}builder: (BuildContext context, Widget? child) =>\n`
      + `${inner}    ${rendered.trimStart().replace(/,$/, '')},\n`
      + `${pad}),`;
  }
  if (component.visible === false) {
    // Switched off in Page Builder: the web never draws it. A popup
    // (layerPopup) is not switched off: its visible formula or an action
    // opens it, so it must stay able to show.
    return `${pad}Visibility(\n${inner}visible: false,\n${inner}child: ${rendered.trimStart()}\n${pad}),`;
  }
  return rendered;
}

const PRINT_TEMPLATE = 'Print Template';

/** What formulas call one page of a MultiPage: its Page key, else its name (web multiPageKey). */
function multiPageKey(child, position) {
  const own = child.properties?.pageKey;
  if (typeof own === 'string' && own.trim()) return own.trim();
  return typeof child.label === 'string' && child.label ? child.label : String(position);
}

/** The pages by tab number, as SCREEN(page, MultiPage, n) names them (web multiPageTabId): a tab
 * keeps its number when others are moved or deleted; '' = no page has that number. */
function multiPageTabs(children) {
  const tabs = [];
  children.forEach((child, position) => {
    const own = child.builder?.pageIndex;
    const number = own !== undefined && own !== null && own !== '' && Number.isInteger(Number(own))
      && Number(own) >= 0 && Number(own) < 1000 ? Number(own) : position;
    tabs[number] ??= multiPageKey(child, position);
  });
  return Array.from(tabs, (key) => key ?? '');
}

function pageDart(pkg, savedPage, className, used, bindings, nestedKeys, targets) {
  const roots = savedPage.components;
  const names = [];
  const plain = [];
  const tabs = [];
  const collections = [];
  const live = [];
  const lookTargets = new Map();
  const describe = (components) => {
    for (const component of components ?? []) {
      if (component.stateName) {
        names.push([component.id, component.stateName]);
        const sets = targets.get(component.stateName.toLowerCase());
        if (sets) lookTargets.set(component.id, sets);
      }
      if (component.collections?.length) collections.push([component.id, component.collections]);
      if (['smart_icon', 'smart_image'].includes(component.type)) plain.push(component.id);
      if (component.type === 'smart_multipage') {
        tabs.push([component.id, multiPageTabs(component.children ?? [])]);
      }
      if (component.properties?.liveRefreshEnabled === true) live.push(component.id);
      describe(component.children);
    }
  };
  describe(roots);
  const page = { ...savedPage, lookTargets };
  // A print template is drawn on paper, never on the screen.
  const paper = page.pageType === PRINT_TEMPLATE;
  const pairedScreens = [];
  const findScreens = (components) => {
    for (const component of components ?? []) {
      if (component.type === 'smart_paired_screens') pairedScreens.push(component.id);
      findScreens(component.children);
    }
  };
  findScreens(roots);
  used.bound = new Map();
  used.scheduled = [];
  const device = deviceOf(page);
  let child;
  if (paper) {
    const width = Number(page.layout?.canvasWidth) || 800;
    const height = Number(page.layout?.canvasHeight) || 1000;
    const fill = page.layout?.canvasFillColor;
    child = [
      'SmartPaperCanvas(',
      `        canvasWidth: ${width},`,
      `        canvasHeight: ${height},`,
      ...(typeof fill === 'string' && fill ? [`        canvasFillColor: ${dartString(fill)},`] : []),
      '        session: page,',
      '        children: <Widget>[',
      ...inDrawingOrder(roots, device).map((component) =>
        positionedDart(component, { ...page, standalonePresentation: false }, 5, used, bindings, nestedKeys, device)),
      '        ],',
      '      )',
    ].join('\n');
  } else if (!roots.length) {
    child = 'SizedBox.shrink()';
  } else if (!isCanvasPage(page)) {
    const fill = page.layout?.canvasFillColor;
    child = [
      'SmartTemplatePage(',
      `        template: ${dartString(page.layout?.template || 'one-region')},`,
      ...(page.standalonePresentation === true ? ['        fullscreen: true,'] : []),
      ...(page.presentationLayout ? [`        presentationLayout: ${dartString(page.presentationLayout)},`] : []),
      ...(typeof fill === 'string' && fill ? [`        canvasFillColor: ${dartString(fill)},`] : []),
      '        children: <SmartFlowBox>[',
      ...roots.filter((component) => !layoutHidden(component, device)).map((component) =>
        flowDart(component, page, 5, used, bindings, nestedKeys, device)),
      '        ],',
      '      )',
    ].join('\n');
  } else {
    // Every component at its saved place; SmartPageCanvas scales the whole
    // page evenly, exactly like the published web page.
    const canvasWidth = Number(page.layout?.canvasWidth) || 1920;
    const canvasHeight = Number(page.layout?.canvasHeight) || 1080;
    const fill = page.layout?.canvasFillColor;
    child = [
      'SmartPageCanvas(',
      `        canvasWidth: ${canvasWidth},`,
      `        canvasHeight: ${canvasHeight},`,
      ...(typeof fill === 'string' && fill ? [`        canvasFillColor: ${dartString(fill)},`] : []),
      ...(page.standalonePresentation === true ? ['        standalone: true,'] : []),
      '        children: <Widget>[',
      ...inDrawingOrder(roots, device).map((component) =>
        positionedDart(component, page, 5, used, bindings, nestedKeys, device)),
      '        ],',
      '      )',
    ].join('\n');
  }
  const title = typeof page.label === 'string' ? page.label : page.apiName;
  const componentIds = [];
  const seeds = [];
  const collectIds = (components) => {
    for (const component of components ?? []) {
      componentIds.push(component.id);
      const initial = [];
      // Tabs open on their first page like the runtime; a MultiPage does so
      // by itself, after what its Active tab setting says.
      if (component.type === 'smart_tabs' && component.children?.length) {
        initial.push(`value: ${dartString(component.children[0].id)}`);
      }
      // Show-when / disable-when start fail-closed: hidden/disabled
      // until the server evaluates the formula and page data lands
      // (web disabledWhen fails closed while loading/on error, and a
      // visibleFormula error hides; never flash shown/enabled first).
      if (hasFormula(component.properties?.visibleFormula)) {
        initial.push('visible: false');
      }
      if (hasFormula(component.properties?.disabledFormula)) {
        initial.push('disabled: true');
      }
      // The app's own reports, as the published page gives them.
      const reports = component.type === 'smart_report_builder';
      if (reports) initial.push('reportApi: GeneratedData.reports');
      if (initial.length) {
        seeds.push(`    bindingFor(${dartString(component.id)}).value =`
          + ` ${reports ? '' : 'const '}SmartBinding(${initial.join(', ')});`);
      }
      collectIds(component.children);
    }
  };
  collectIds(roots);
  const appApi = pkg.manifest?.appApiName ?? pkg.manifest?.appId ?? 'app';
  const boundActions = (event) => [...used.bound]
    .filter(([key]) => key.startsWith(`${event}:`))
    .map(([key, bindingKey]) => [key.slice(event.length + 1), bindingKey]);
  const constMap = (name, entries) => (entries.length
    ? `      ${name}: const <String, String>{\n${entries.map(([key, value]) =>
      `        ${dartString(key)}: ${dartString(value)},\n`).join('')}      },\n` : '');
  const listMap = (name, entries, pad) => (entries.length
    ? `${pad}${name}: const <String, List<String>>{\n${entries.map(([key, values]) =>
      `${pad}  ${dartString(key)}: <String>[${values.map((value) => dartString(value)).join(', ')}],\n`).join('')}${pad}},\n` : '');
  const scheduleDart = () => {
    const action = ({ id, bindingKey, event }) =>
      `SmartPageAction(${dartString(id)}, ${dartString(bindingKey)}, ${dartString(event)})`;
    const all = used.scheduled;
    // start first, then Page Load.
    const opens = all.filter((item) => item.event === 'start')
      .concat(all.filter((item) => item.event === 'pageLoad'));
    const subs = all.filter((item) => item.event.startsWith('sub_'));
    const repeats = all.filter((item) => item.every);
    if (!opens.length && !subs.length && !repeats.length && !live.length) return '';
    const list = (name, items) => (items.length
      ? `        ${name}: <SmartPageAction>[\n${items.map((item) => `          ${action(item)},\n`).join('')}        ],\n` : '');
    return '      schedule: const SmartPageSchedule(\n'
      + list('opens', opens) + list('subs', subs)
      + (live.length ? `        live: <String>[${live.map((id) => dartString(id)).join(', ')}],\n` : '')
      + (repeats.length ? `        repeats: <SmartPageAction, int>{\n${repeats.map((item) =>
        `          ${action(item)}: ${item.every},\n`).join('')}        },\n` : '')
      + '      ),\n';
  };
  const startLines = [
    plain.length ? `      plain: const <String>{${plain.map((id) => dartString(id)).join(', ')}},\n` : '',
    constMap('tapActions', boundActions('click')),
    constMap('changeActions', boundActions('change')),
    listMap('tabs', tabs, '      '),
    scheduleDart(),
  ].join('');
  const seedLines = `
  @override
  void initState() {
    super.initState();
${seeds.join('\n')}
    // The page loads its data and takes the taps; each answer fills only
    // its own component's controller, rebuilding only that component.
    page.start(
      ids: _bindings.keys.toList(),
${startLines}      request: widget.request,
    );
${pairedScreens.map((id) =>
    `    unawaited(GeneratedScreens.devices.pairedScreens(page, ${dartString(id)}));\n`).join('')}${
  page.asksTill === true && !paper ? '    // The page shows a till: a device that is none yet is asked which.\n    unawaited(GeneratedScreens.devices.askTill());\n' : ''}  }
`;
  const idList = componentIds.map((id) => `    ${dartString(id)},`).join('\n');
  return `// Code generated by GO Publish codegen from ${pkg.manifest?.appName ?? 'app'} v${pkg.manifest?.version ?? pkg.ui.version ?? 1}. DO NOT EDIT.
${pairedScreens.length || (page.asksTill === true && !paper) ? "import 'dart:async';\n\n" : ''}import 'package:flutter/material.dart';
import 'package:smart_widgets/smart_widgets.dart';

import '${'..'}/shell.dart';

/// ${title} page (${page.apiName}).
class ${className} extends StatefulWidget {
  const ${className}({super.key, this.request = const SmartScreenRequest()});

  /// What the page was opened with: its record, its tab.
  final SmartScreenRequest request;

  @override
  State<${className}> createState() => _${className}State();
}

class _${className}State extends State<${className}> {
  // One stable SmartBindingController per component id: updating one
  // binding rebuilds only that component, never the page or siblings.
  final Map<String, SmartBindingController> _bindings = <String, SmartBindingController>{
    for (final String id in const <String>[
${idList}
    ])
      id: SmartBindingController(),
  };

  SmartBindingController bindingFor(String id) =>
      _bindings.putIfAbsent(id, SmartBindingController.new);

  /// This page while it is open: its values and its actions.
  late final SmartPageSession page = GeneratedScreens.session(
    app: ${dartString(appApi)},
    page: ${dartString(page.variantKey ?? page.apiName)},
    bindingFor: bindingFor,
    context: () => mounted ? context : null,
    recordId: widget.request.recordId,
    names: const <String, String>{
${names.map(([id, name]) => `      ${dartString(id)}: ${dartString(name)},`).join('\n')}
    },
${listMap('collections', collections, '    ')}${listMap('clears', Object.entries(page.clears ?? {}), '    ')}  );
${seedLines}
  @override
  void dispose() {
    page.close();
    for (final SmartBindingController controller in _bindings.values) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Generated${paper ? 'Paper' : 'Page'}(
${paper ? '' : `      title: ${dartString(title)},\n`}      child: ${child.trimStart()},
    );
  }
}
`;
}

export function generateDart(pkg, options = {}) {
  droppedProperties.clear();
  onBroken = typeof options.onBroken === 'function' ? options.onBroken : null;
  const files = new Map();
  const classNames = new NameRegistry();
  const fileNames = new NameRegistry();
  const used = new Map();
  const bindings = pkg.functions.bindings ?? {};
  // Binding keys whose nested tree contains formula/action
  // references; embedded in shell.dart so page data for them fills
  // GeneratedFormula only, never the component's scalar value.
  const nestedKeys = new Set();
  const targets = propertyTargets(pkg.functions);
  const pages = [];
  // Print templates are paper: PRINT and CREATEPDF draw them; they are
  // never a screen, a route or the first page.
  const papers = [];
  for (const page of pkg.ui.pages) {
    if (page.pageType === PRINT_TEMPLATE) {
      const className = classNames.claim(`${pascal(page.variantKey ?? page.apiName)}Paper`);
      const fileName = fileNames.claim(`${snake(page.variantKey ?? page.apiName)}_paper`);
      files.set(`web/lib/papers/${fileName}.dart`,
        pageDart(pkg, page, className, used, bindings, nestedKeys, targets));
      papers.push({ page, className, fileName });
      continue;
    }
    const className = classNames.claim(`${pascal(page.variantKey ?? page.apiName)}Page`);
    const fileName = fileNames.claim(`${snake(page.variantKey ?? page.apiName)}_page`);
    files.set(`web/lib/pages/${fileName}.dart`,
      pageDart(pkg, page, className, used, bindings, nestedKeys, targets));
    pages.push({ page, className, fileName });
  }
  // One entry per page: the layouts saved for it, picked by screen size.
  const byApi = new Map();
  for (const entry of pages) {
    byApi.set(entry.page.apiName, [...(byApi.get(entry.page.apiName) ?? []), entry]);
  }
  const homeApi = byApi.has(pkg.ui.homePageApiName)
    ? pkg.ui.homePageApiName : pages[0].page.apiName;
  const papersByApi = new Map();
  for (const entry of papers) {
    papersByApi.set(entry.page.apiName, [...(papersByApi.get(entry.page.apiName) ?? []), entry]);
  }
  const pageWidget = (api, request, from = byApi) => {
    const entries = from.get(api);
    const open = (className) => (request ? `${className}(request: request)` : `const ${className}()`);
    if (entries.length === 1) return open(entries[0].className);
    const variants = entries.map(({ page, className }) => {
      const meta = page.meta ?? {};
      const custom = page.variant === 'Custom' && meta.customTargetEnabled === true;
      return [
        '          SmartPageVariant(',
        `            variant: ${page.variant ? dartString(page.variant) : 'null'},`,
        ...(custom ? [
          `            customMinWidth: ${Number(meta.customTargetMinWidth) || 320},`,
          `            customMaxWidth: ${Number(meta.customTargetMaxWidth) || 10000},`,
        ] : []),
        `            builder: (BuildContext context) => ${open(className)},`,
        '          ),',
      ].join('\n');
    }).join('\n');
    return `SmartPageVariants(\n        variants: <SmartPageVariant>[\n${variants}\n        ],\n      )`;
  };
  const imports = pages
    .map((entry) => `import 'pages/${entry.fileName}.dart';`)
    .concat(papers.map((entry) => `import 'papers/${entry.fileName}.dart';`))
    .join('\n');
  const paperEntries = [...papersByApi.keys()].map((api) =>
    `  ${dartString(api)}: (BuildContext context, SmartScreenRequest request) =>\n      ${pageWidget(api, true, papersByApi)},`)
    .join('\n');
  const variantKeys = pages.filter(({ page }) =>
    page.variantKey && !byApi.has(page.variantKey));
  const routes = [
    ...[...byApi.keys()].map((api) =>
      `        ${dartString(api)}: (context) => ${pageWidget(api)},`),
    ...variantKeys.map(({ page, className }) =>
      `        ${dartString(page.variantKey)}: (context) => const ${className}(),`),
  ].join('\n');
  const screens = [...byApi].map(([api, entries]) => {
    const size = (page) => `Size(${Number(page.layout?.canvasWidth) || 1920}, ${Number(page.layout?.canvasHeight) || 1080})`;
    return `  ${dartString(api)}: GeneratedScreen(
    size: const ${size(entries[0].page)},
    builder: (BuildContext context, SmartScreenRequest request) => ${pageWidget(api, true)},
  ),`;
  }).join('\n');
  const appName = pkg.manifest?.appName ?? pkg.manifest?.appApiName ?? 'App';
  files.set('web/lib/main.dart', `// Code generated by GO Publish codegen from ${appName} v${pkg.manifest?.version ?? pkg.ui.version ?? 1}. DO NOT EDIT.
import 'package:flutter/material.dart';
import 'package:smart_widgets/smart_widgets.dart';

${imports}
import 'shell.dart';

/// Every page SCREEN can open, by its API name.
final Map<String, GeneratedScreen> _screens = <String, GeneratedScreen>{
${screens}
};

/// Print templates, for PRINT and CREATEPDF only.
final Map<String, GeneratedPaperBuilder> _papers =
    <String, GeneratedPaperBuilder>{
${paperEntries}
};

/// Generated web app. Login is always via the platform; the shell
/// binds the session to this tenant app before showing a page. A
/// custom domain is bound to this one app; on the platform the app
/// switcher is used.
class GeneratedApp extends StatelessWidget {
  const GeneratedApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: ${dartString(appName)},
      navigatorKey: GeneratedScreens.navigator,
      // Inter, like the published web app, also in menus and pop-ups.
      theme: ThemeData(fontFamily: smartWebFontFamily),
      builder: (BuildContext context, Widget? child) => DefaultTextStyle(
        style: const TextStyle(fontFamily: smartWebFontFamily),
        child: child ?? const SizedBox.shrink(),
      ),
      home: GeneratedScreens.asked() ?? ${pageWidget(homeApi)},
      routes: <String, WidgetBuilder>{
${routes}
      },
    );
  }
}

void main() {
  GeneratedScreens.pages = _screens;
  GeneratedScreens.papers = _papers;
  SmartPageValues.deviceKey = smartBrowserDeviceKey();
  GeneratedScreens.followTill();
  runApp(const GeneratedApp());
  GeneratedScreens.watch();
}
`);
  const nestedKeysDart = nestedKeys.size
    ? 'static const Set<String> nestedKeys = <String>{\n'
      + [...nestedKeys].sort().map((key) => `    ${dartString(key)},`).join('\n')
      + '\n  };'
    : 'static const Set<String> nestedKeys = <String>{};';
  // Baked into shell.dart: the app this package belongs to (app
  // session + asset route) and manifest asset id -> package path, so
  // runtime asset:<uuid> values resolve through SmartAssetsScope.
  const shellAppApi = pkg.manifest?.appApiName ?? pkg.manifest?.appId ?? 'app';
  const assetPaths = new Map();
  const manifestAssets = pkg.manifest?.assets;
  const assetEntries = Array.isArray(manifestAssets)
    ? manifestAssets.map((asset) => [asset?.id, asset?.path])
    : manifestAssets && typeof manifestAssets === 'object'
      ? Object.entries(manifestAssets).map(([id, asset]) =>
        [id, typeof asset === 'string' ? asset : asset?.path])
      : [];
  for (const [id, path] of assetEntries) {
    if (typeof id === 'string' && id && typeof path === 'string' && path) {
      assetPaths.set(id.toLowerCase(), path);
    }
  }
  const assetPathsDart = assetPaths.size
    ? 'static const Map<String, String> assetPaths = <String, String>{\n'
      + [...assetPaths.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([id, path]) => `    ${dartString(id)}: ${dartString(path)},`).join('\n')
      + '\n  };'
    : 'static const Map<String, String> assetPaths = <String, String>{};';
  files.set('web/lib/shell.dart', `// Code generated by GO Publish codegen. DO NOT EDIT.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:smart_widgets/smart_widgets.dart';

/// One generated page frame.
class GeneratedPage extends StatelessWidget {
  const GeneratedPage({super.key, required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    // Runtime pages fill the viewport: no app bar, no page scroll.
    // SmartAssetsScope resolves asset:<uuid> / package paths against
    // the Go server asset route for this app, with the session token;
    // it rebuilds when the token changes (sign-in / renewal).
    return Scaffold(
      body: SizedBox.expand(
        child: ValueListenableBuilder<String>(
          valueListenable: GeneratedSession.tokenChanges,
          builder: (BuildContext context, String token, Widget? ignored) =>
              SmartAssetsScope(
            assets: SmartAssets(
              // Pictures need the sign-in: asked for before it is there,
              // they are refused and stay away.
              baseUrl: token.isEmpty
                  ? null
                  : '\${GeneratedSession.baseUrl}/api/go/apps/\${GeneratedSession.appApiName}/',
              assetPaths: GeneratedSession.assetPaths,
              headers: token.isEmpty
                  ? const <String, String>{}
                  : <String, String>{'Authorization': 'Bearer \$token'},
            ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// A print template: no frame, no scrolling, only its own size.
class GeneratedPaper extends StatelessWidget {
  const GeneratedPaper({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Material(
        type: MaterialType.transparency,
        child: SmartAssetsScope(
          assets: SmartAssets(
            baseUrl:
                '\${GeneratedSession.baseUrl}/api/go/apps/\${GeneratedSession.appApiName}/',
            assetPaths: GeneratedSession.assetPaths,
            headers: <String, String>{
              if (GeneratedSession.accessToken.isNotEmpty)
                'Authorization': 'Bearer \${GeneratedSession.accessToken}',
            },
          ),
          child: child,
        ),
      );
}

/// App session for this tenant app. Login is always via the platform;
/// the token itself is never written into the generated package.
///
/// First token: POST /api/auth/app/session {app} verifies the
/// platform sign-in cookie read-only (it never rotates the platform
/// refresh family, so a platform tab open beside this app is not
/// revoked) and sets this app's own cookie. Renewal: POST
/// /api/auth/app/refresh {app} rotates only the app family.
class GeneratedSession {
  /// Baked at publish: the app this package belongs to.
  static const String appApiName = ${dartString(shellAppApi)};

  /// Baked at publish from the manifest: asset id (lowercase) ->
  /// package path (assets/<uuid>.<ext>).
  ${assetPathsDart}

  static String baseUrl = '';

  /// Current access token; listen to rebuild token-dependent UI
  /// (the SmartAssetsScope headers) when it changes.
  static final ValueNotifier<String> tokenChanges =
      ValueNotifier<String>('');

  static String get accessToken => tokenChanges.value;

  static set accessToken(String token) {
    if (tokenChanges.value != token) tokenChanges.value = token;
  }

  static DateTime? _expiresAt;
  static bool _hasAppSession = false;

  /// A window opened by the till is on the till's own sign-in, so both
  /// show the same sale.
  static void shareOpenSession() => _hasAppSession = true;
  static Future<bool>? _inFlight;

  static bool get _fresh =>
      accessToken.isNotEmpty &&
      (_expiresAt == null ||
          DateTime.now()
              .isBefore(_expiresAt!.subtract(const Duration(seconds: 30))));

  /// A usable app token, renewing when forced, missing, or within
  /// 30s of expiry. Concurrent callers share one in-flight request
  /// (single-flight: parallel renewals would rotate the app cookie
  /// against each other). Returns false when not signed in.
  static Future<bool> ensure({bool force = false}) {
    if (!force && _fresh) return Future<bool>.value(true);
    return _inFlight ??=
        _ensure().whenComplete(() => _inFlight = null);
  }

  static Future<bool> _ensure() async {
    // Renew the app family when we already have one; otherwise ask
    // for an app session from the platform cookie.
    final bool renew = _hasAppSession || accessToken.isNotEmpty;
    int status = await _post(renew ? 'refresh' : 'session');
    if (status == 200) return true;
    if (status == 401) {
      // Another tab may have just rotated the app cookie; the jar
      // now holds the new one. Wait briefly and retry refresh once.
      await Future<void>.delayed(const Duration(milliseconds: 250));
      status = await _post('refresh');
      if (status == 200) return true;
      if (renew) {
        // App family is gone; the platform cookie may still mint a
        // fresh app session.
        status = await _post('session');
        if (status == 200) return true;
      }
      if (status == 401) {
        accessToken = '';
        _expiresAt = null;
        _hasAppSession = false;
      }
    }
    return false;
  }

  /// A person signed in on the page (SIGNIN): their token from now on.
  static void adopt(Map<String, Object?> answer) {
    final Object? token = answer['access_token'];
    if (token is! String || token.isEmpty) return;
    accessToken = token;
    final Object? expiresIn = answer['expires_in'];
    _expiresAt = expiresIn is num
        ? DateTime.now().add(Duration(seconds: expiresIn.toInt()))
        : null;
  }

  /// One app session/refresh call; stores token + expiry on 200 and
  /// returns the HTTP status (0 on a network error).
  static Future<int> _post(String route) async {
    try {
      final http.Response response = await http.post(
        Uri.parse('\${baseUrl}/api/auth/app/\$route'),
        headers: const <String, String>{'Content-Type': 'application/json'},
        body: jsonEncode(<String, Object?>{'app': appApiName}),
      );
      if (response.statusCode != 200) return response.statusCode;
      final Object? decoded = jsonDecode(response.body);
      if (decoded is Map && decoded['access_token'] is String) {
        accessToken = decoded['access_token'] as String;
        final Object? expiresIn = decoded['expires_in'];
        _expiresAt = expiresIn is num
            ? DateTime.now().add(Duration(seconds: expiresIn.toInt()))
            : null;
        _hasAppSession = accessToken.isNotEmpty;
        return _hasAppSession ? 200 : 401;
      }
      return 401;
    } catch (error) {
      debugPrint('GeneratedSession.ensure: \$error');
      return 0;
    }
  }
}

/// Nested formula/action bindings resolved from the Go server.
///
/// A nested property (tabs, custom buttons, ...) is generated as its
/// saved tree with GeneratedFormula.binding('page/component/prop#0.label')
/// in each formula slot. The Go page handler evaluates the whole tree
/// and returns it keyed by the binding key (inside Values['bindings'],
/// or flat in page data); GeneratedData stores it here and bumps that
/// key's revision, so only the owning component rebuilds and its
/// label/value slots re-read the resolved values. Before data lands
/// (or if it never does) a formula slot is null, like a web formula
/// still loading; a nested action slot is its registered function
/// key, exactly what the Go handler returns for it.
class GeneratedFormula {
  /// Binding keys whose nested tree contains formula/action slots.
  ${nestedKeysDart}

  static final Map<String, Object?> _trees = <String, Object?>{};
  static final Map<String, ValueNotifier<int>> _revisions =
      <String, ValueNotifier<int>>{};

  /// Rebuild signal for components with nested slots in [keys].
  static Listenable listenableFor(List<String> keys) =>
      Listenable.merge(<Listenable>[
        for (final String key in keys)
          _revisions.putIfAbsent(key, () => ValueNotifier<int>(0)),
      ]);

  /// The resolved value at 'bindingKey#path' (path segments walk
  /// lists by index and maps by key), or null until page data for
  /// that binding arrives.
  static Object? binding(String key) {
    if (_trees.containsKey(key)) return _trees[key];
    final int hash = key.lastIndexOf('#');
    if (hash < 0) return _trees[key];
    Object? node = _trees[key.substring(0, hash)];
    final String path = key.substring(hash + 1);
    if (path.isEmpty) return node;
    for (final String segment in path.split('.')) {
      if (node is List) {
        final int? index = int.tryParse(segment);
        if (index == null || index < 0 || index >= node.length) return null;
        node = node[index];
      } else if (node is Map) {
        if (!node.containsKey(segment)) return null;
        node = node[segment];
      } else {
        return null;
      }
    }
    return node;
  }

  /// A nested action slot: the server value when present, else the
  /// registered function key itself (bindingKey#path).
  static Object? actionBinding(String key) => binding(key) ?? key;

  /// A text setting: blank until the server's answer arrives.
  static String text(String key) => binding(key)?.toString() ?? '';

  /// A colour or icon an action set; null while the design's own shows.
  static String? look(String key) {
    final String text = _trees[key]?.toString() ?? '';
    return text.isEmpty ? null : text;
  }

  /// A caption an action set, blank included; null while none is.
  static String? caption(String key) =>
      _trees.containsKey(key) ? text(key) : null;

  /// A page opened anew starts without the last visit's answers.
  static void forget(String page) => _trees.removeWhere((String key, _) =>
      key.startsWith('\$page/') || key.startsWith('~\$page/'));

  /// Stores one resolved binding tree/value and rebuilds only the
  /// components waiting on that key. Unchanged data does not bump.
  static void store(String key, Object? value) {
    if (_trees.containsKey(key) &&
        jsonEncode(_trees[key]) == jsonEncode(value)) {
      return;
    }
    _trees[key] = value;
    final int hash = key.lastIndexOf('#');
    final String base = hash < 0 ? key : key.substring(0, hash);
    final ValueNotifier<int>? revision = _revisions[base];
    if (revision != null) revision.value++;
  }

  /// Test/dev: forget every resolved tree.
  static void reset() {
    _trees.clear();
    for (final ValueNotifier<int> revision in _revisions.values) {
      revision.value++;
    }
  }

  /// Web pageFormulaTruth: TRUE, a non-zero number, or any text other
  /// than blank / 0 / FALSE / FORMULAERROR is true.
  static bool formulaTruth(Object? value) {
    if (value == true) return true;
    if (value == false || value == null) return false;
    if (value is num) return value != 0 && !value.isNaN;
    final String text = value.toString().trim();
    return text.isNotEmpty &&
        text != '0' &&
        text.toUpperCase() != 'FALSE' &&
        text != 'FORMULAERROR';
  }
}

/// The Go server behind the pages: page data and actions.
class GeneratedData implements SmartPageServer {
  const GeneratedData(this.app);

  final String app;

  /// Test/dev override: binding key -> result, no HTTP.
  static Map<String, Object?>? testData;

  @override
  Future<SmartPageAnswer> pageData(
    String page,
    Map<String, Object?> values,
    List<String> changed, {
    List<String> live = const <String>[],
    List<String> objects = const <String>[],
  }) async {
    if (testData != null) return SmartPageAnswer(testData!);
    return SmartPageAnswer.of(
      await _post('pages/\$page/data', <String, Object?>{
        'values': values,
        'changed': changed,
        'live': live,
        'objects': objects,
        'hold': true,
      }),
    );
  }

  @override
  Future<Map<String, Object?>> send(
    String path,
    Map<String, Object?> body,
  ) async {
    if (testData != null) return const <String, Object?>{};
    return _send(path, body);
  }

  /// The app's reports, for a Report Builder on a page.
  static final SmartReportApi reports = SmartServerReportApi(
    app: GeneratedSession.appApiName,
    call: (String method, String path, Map<String, Object?>? body) async {
      if (testData != null) {
        final Object? answer = testData!['__reports'];
        return answer is Map
            ? Map<String, Object?>.from(answer)
            : const <String, Object?>{};
      }
      return const GeneratedData(GeneratedSession.appApiName)
          ._send(path, body, method);
    },
    saveFile: (String fileName, String contentType, String base64) async {
      await smartBrowserCall('save', <String, Object?>{
        'fileName': fileName,
        'contentType': contentType,
        'base64': base64,
      });
    },
  );

  @override
  Future<Map<String, Object?>> plan(String page) async {
    if (testData != null) return const <String, Object?>{};
    return _send('pages/\$page/plan');
  }

  @override
  Future<Map<String, Object?>> held(
    String page,
    Map<String, Object?> values,
    Map<String, List<String>> shown,
  ) =>
      _post(
        'pages/\$page/held',
        <String, Object?>{'values': values, 'shown': shown},
      );

  @override
  Future<Map<String, Object?>> action({
    required String page,
    required String bindingKey,
    required String event,
    required Map<String, Object?> values,
    required List<String> changed,
    required String requestId,
    Map<String, Object?> answers = const <String, Object?>{},
  }) async {
    if (testData != null) return const <String, Object?>{};
    final Map<String, Object?> answer =
        await _post('actions', <String, Object?>{
      'bindingKey': bindingKey,
      'event': event,
      'page': page,
      'values': values,
      'changed': changed,
      'answers': answers,
      'hold': true,
      'client': SmartPageSession.client,
      'requestId': requestId,
    });
    GeneratedSession.adopt(answer);
    return answer;
  }

  Future<Map<String, Object?>> _post(String path, Map<String, Object?> body) =>
      _send(path, body);

  Future<Map<String, Object?>> _send(
    String path, [
    Map<String, Object?>? body,
    String? method,
  ]) async {
    http.Response? response;
    // A 401 means the token ended: renew once and send again. The first
    // try was refused before it ran, and requestId stops a double run.
    for (int attempt = 0; attempt < 2; attempt++) {
      if (!await GeneratedSession.ensure(force: attempt > 0)) {
        throw const SmartPageError('Please sign in again.');
      }
      try {
        final Uri address = Uri.parse(
          path.startsWith('/')
              ? '\${GeneratedSession.baseUrl}/api/go\$path'
              : '\${GeneratedSession.baseUrl}/api/go/apps/\$app/\$path',
        );
        final Map<String, String> headers = <String, String>{
          'Authorization': 'Bearer \${GeneratedSession.accessToken}',
          'Content-Type': 'application/json',
        };
        final http.Request request = http.Request(
          method ?? (body == null ? 'GET' : 'POST'),
          address,
        )..headers.addAll(headers);
        if (body != null) request.body = jsonEncode(body);
        response = await http.Response.fromStream(await request.send());
      } on http.ClientException {
        throw const SmartPageError('No connection. Please try again.');
      }
      if (response.statusCode != 401) break;
    }
    Object? decoded;
    try {
      decoded = jsonDecode(response!.body);
    } on FormatException {
      decoded = null;
    }
    if (response!.statusCode != 200) {
      Object? message = decoded is Map ? decoded['error'] : null;
      if (message is Map) message = message['message'];
      if (message is! String && decoded is Map) message = decoded['message'];
      throw SmartPageError(
        message is String && message.isNotEmpty
            ? message
            : 'The request failed',
      );
    }
    return decoded is Map
        ? Map<String, Object?>.from(decoded)
        : const <String, Object?>{};
  }
}

/// One page SCREEN can open.
class GeneratedScreen {
  const GeneratedScreen({required this.size, required this.builder});

  /// The page's own canvas: a pop-up keeps this shape.
  final Size size;
  final Widget Function(BuildContext context, SmartScreenRequest request)
      builder;
}

/// Draws one print template for a record.
typedef GeneratedPaperBuilder = Widget Function(
  BuildContext context,
  SmartScreenRequest request,
);

/// Printers, cash drawers, the second screen and paired screens, as this
/// browser reaches them.
class GeneratedDevices implements SmartDeviceHost {
  const GeneratedDevices();

  @override
  String get app => GeneratedSession.appApiName;

  @override
  SmartPageServer get server => const GeneratedData(GeneratedSession.appApiName);

  @override
  BuildContext? get overlay => GeneratedScreens.navigator.currentContext;

  @override
  WidgetBuilder? paper(String name, String recordId) {
    for (final MapEntry<String, GeneratedPaperBuilder> entry
        in GeneratedScreens.papers.entries) {
      if (entry.key.toLowerCase() == name.toLowerCase()) {
        return (BuildContext context) => entry.value(
              context,
              SmartScreenRequest(page: entry.key, recordId: recordId),
            );
      }
    }
    return null;
  }

  @override
  Future<Map<String, Object?>> device(
    String name,
    Map<String, Object?> input,
  ) =>
      smartBrowserCall(name, input);
}

/// Opens pages: in this window or as a pop-up.
class GeneratedScreens {
  static final GlobalKey<NavigatorState> navigator =
      GlobalKey<NavigatorState>();
  static Map<String, GeneratedScreen> pages =
      const <String, GeneratedScreen>{};
  static Map<String, GeneratedPaperBuilder> papers =
      const <String, GeneratedPaperBuilder>{};
  static final SmartDevices devices = SmartDevices(const GeneratedDevices());

  /// The page named in the address (?page=, ?tab=MultiPage:2), as a second
  /// screen or a new window is opened; null for the first page.
  static Widget? asked() {
    final Map<String, String> address = Uri.base.queryParameters;
    final String name = (address['page'] ?? '').toLowerCase();
    final List<String> tab = (address['tab'] ?? '').split(':');
    for (final MapEntry<String, GeneratedScreen> page in pages.entries) {
      if (page.key.toLowerCase() != name) continue;
      return Builder(
        builder: (BuildContext context) => page.value.builder(
          context,
          SmartScreenRequest(
            page: page.key,
            multiPage: tab.length == 2 ? tab.first : '',
            tab: tab.length == 2 ? int.tryParse(tab.last) ?? 0 : 0,
          ),
        ),
      );
    }
    return null;
  }

  /// A customer display opened by its till (?mirror=) follows that till.
  static void followTill() {
    final String till = Uri.base.queryParameters['mirror'] ?? '';
    if (!RegExp(r'^[A-Za-z0-9_-]{16,128}\$').hasMatch(till)) return;
    SmartPageValues.mirrorKey = till;
    GeneratedSession.shareOpenSession();
  }

  /// Changes made on other tills show at once.
  static void watch() {
    if (GeneratedData.testData != null) return;
    devices.watch();
    if (SmartPageValues.mirrorKey.isEmpty) unawaited(devices.autoOpen());
  }

  static SmartPageSession session({
    required String app,
    required String page,
    required SmartBindingController Function(String id) bindingFor,
    required BuildContext? Function() context,
    required String recordId,
    required Map<String, String> names,
    Map<String, List<String>> collections = const <String, List<String>>{},
    Map<String, List<String>> clears = const <String, List<String>>{},
  }) {
    GeneratedFormula.forget(page);
    return SmartPageSession(
      page: page,
      server: GeneratedData(app),
      bindingFor: bindingFor,
      context: context,
      host: () => navigator.currentContext ?? context(),
      onSetting: GeneratedFormula.store,
      onLook: (String id, String property, Object? value) =>
          GeneratedFormula.store('~\$page/\$id/\${property.toLowerCase()}', value),
      onScreen: open,
      onEffect: devices.run,
      onNeeds: devices.answer,
      names: names,
      collections: collections,
      clears: clears,
      recordId: recordId,
    );
  }

  static Future<bool> open(
    SmartPageSession from,
    SmartScreenRequest request,
  ) async {
    GeneratedScreen? screen = pages[request.page];
    for (final String name in pages.keys) {
      if (screen != null) break;
      if (name.toLowerCase() == request.page.toLowerCase()) {
        screen = pages[name];
      }
    }
    final BuildContext? where = navigator.currentContext ?? from.context();
    if (screen == null || where == null || !where.mounted) return false;
    final GeneratedScreen target = screen;
    if (request.popup != null) {
      await openSmartScreen(
        where,
        page: (BuildContext context) => target.builder(context, request),
        canvasWidth: target.size.width,
        canvasHeight: target.size.height,
        mode: request.popup!,
      );
      return true;
    }
    // In this window: pop-ups close and the page takes its place at once.
    unawaited(
      Navigator.of(where, rootNavigator: true).pushAndRemoveUntil<void>(
        PageRouteBuilder<void>(
          pageBuilder: (BuildContext context, _, __) =>
              target.builder(context, request),
          transitionDuration: Duration.zero,
          reverseTransitionDuration: Duration.zero,
        ),
        (_) => false,
      ),
    );
    return true;
  }
}
`);
  // Pub package names must start with a letter/underscore: a tenant
  // slug starting with a digit ("1111...-quidtill") fails pub get.
  const rawPubName = slug(
    `${pkg.manifest?.tenantSlug ?? 'tenant'}-${pkg.manifest?.appSlug ?? 'app'}`,
    'generated-app',
  ).replace(/-/g, '_');
  const pubName = /^[0-9]/.test(rawPubName) ? `app_${rawPubName}` : rawPubName;
  files.set('web/pubspec.yaml', `name: ${pubName}
description: Generated GO Publish web app for ${appName}. Do not edit; republish from App Studio.
publish_to: "none"
version: ${Number(pkg.manifest?.version ?? pkg.ui.version ?? 1)}.0.0

environment:
  sdk: ">=3.0.0 <4.0.0"

dependencies:
  flutter:
    sdk: flutter
  smart_widgets:
    path: smart_widgets
  http: ^1.2.0

flutter:
  uses-material-design: true
`);
  files.set('web/analysis_options.yaml', `analyzer:
  language:
    strict-casts: true
    strict-inference: true
    strict-raw-types: true
linter:
  rules:
    - prefer_const_constructors
    - prefer_final_locals
    - require_trailing_commas
`);
  files.set('web/web/index.html', `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta content="IE=Edge" http-equiv="X-UA-Compatible">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${String(appName).replace(/[<>&"]/g, '')}</title>
</head>
<body>
  <script src="go_device.js"></script>
  <script src="flutter_bootstrap.js" async></script>
</body>
</html>
`);
  files.set('web/web/go_device.js', GO_DEVICE);
  // Flutter's own start-up without its service worker: the app waited up to
  // four seconds for it at every start, and it keeps old versions.
  files.set('web/web/flutter_bootstrap.js',
    '{{flutter_js}}\n{{flutter_build_config}}\n_flutter.loader.load();\n');
  if (droppedProperties.size) {
    const blocking = [...droppedProperties.keys()]
      .filter((key) => droppedClassification(key) === 'needs widget');
    // Owner decision 2026-12-23: a setting GO does not draw yet is a
    // warning in the publish report (uiGaps), never a blocked publish.
    // blockOnNeedsWidget: true is for tests that want the hard stop.
    if (blocking.length && options.blockOnNeedsWidget === true) {
      fail(`publish blocked: ${blocking.length} dropped properties need widget support: ${blocking.slice(0, 10).join(', ')}`, 'PARITY.md');
    }
    const section = (title, classification) => {
      const lines = [...droppedProperties.entries()]
        .filter(([key]) => droppedClassification(key) === classification)
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => `- ${key}: ${count}`);
      return lines.length ? `## ${title}\n\n${lines.join('\n')}\n` : '';
    };
    files.set('web/PARITY.md',
      '# Dropped properties (not widget parameters)\n\n'
      + 'Host-handled keys are resolved by generated code / the Go '
      + 'server (layout nesting, data.json query filter/object/'
      + 'columns/sort, visible/disabled binding state, page code). '
      + 'Runtime-ignored keys are dead in the web runtime and drop '
      + 'silently. Any other dropped key is a gap: listed here and in the publish warnings.\n\n'
      + section('Host-handled', 'host-handled')
      + section('Runtime ignores', 'runtime ignores')
      + section('Needs widget (gap)', 'needs widget'));
  }
  if (options.includeSmartWidgetsStub !== false) {
    const usedWidgets = [...used.values()]
      .sort((a, b) => a.className.localeCompare(b.className))
      .map((entry) => ({
        className: entry.className,
        properties: [...entry.properties].sort(),
        events: [...entry.events].sort(),
        children: entry.children,
        pages: entry.pages,
      }));
    files.set('web/smart_widgets/pubspec.yaml', smartWidgetsPubspec());
    files.set('web/smart_widgets/lib/smart_widgets.dart',
      smartWidgetsDart(usedWidgets));
    files.set('web/smart_widgets/analysis_options.yaml',
      files.get('web/analysis_options.yaml'));
  }
  return files;
}
