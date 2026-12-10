/**
 * Every property the Page Builder offers for a component, and what the converted
 * app does with it:
 *
 *  - `css` — a saved look. It is written as a CSS rule for the instance
 *    (`.sale-cart`) or one of its parts (`.sale-cart .cart__header`), never as an
 *    inline style. A theme variable is used when the value matches one.
 *  - `prop` — a typed prop of the component (`title`, `chartType`, `items`, …).
 *  - `logic` — a formula, record set, selection, action or page setting the page logic
 *    owns; the template gets the result, not the property.
 *  - `layout` — the component's place and size, which the layout tree reads.
 *
 * A look saved as a formula (`=ctx.row.colour`) cannot be a CSS rule: it changes
 * with the data. `dynamicLookKeys` reports it so the page logic can pass the value
 * it computes, and the static CSS is left out.
 */
import {themeVariables} from '../css.js';

/** The BEM block of a component type; the same class its own stylesheet uses. */
const CSS_BLOCK: Readonly<Record<string, string>> = {
  textbox: 'text-field', selector: 'select-field', lookup: 'select-field',
  search: 'search-field', qr: 'qr-code', label: 'field-label', field_label: 'field-label',
  multipage: 'multi-page', card_grid: 'card-grid', line_items: 'line-items',
  ticket_board: 'ticket-board', profile_grid: 'profile-grid', id_card: 'id-card',
  paired_screens: 'paired-screens', spacemap: 'spacemap',
};
const blockOf = (type: string): string => {
  const base = String(type).replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
  return CSS_BLOCK[base] ?? base.replace(/_/g, '-');
};

export type PropertyTarget =
  | {kind: 'css'; part: string; style: string}
  | {kind: 'prop'; prop: string}
  | {kind: 'logic'}
  | {kind: 'layout'}
  | {kind: 'behaviour'};

const STYLE_SUFFIX: Readonly<Record<string, string>> = {
  Fill: 'fill',
  BodyColor: 'fill',
  BackgroundColor: 'fill',
  BorderColor: 'borderColor',
  Radius: 'radius',
  CardBorderColor: 'borderColor',
  CardHeight: 'height',
  CardWidth: 'width',
  CardShadow: 'shadow',
  Shadow: 'shadow',
  TextColor: 'textColor',
  LabelColor: 'textColor',
  TextAlignment: 'alignment',
  Alignment: 'alignment',
  Bold: 'bold',
  TextBold: 'bold',
  TextWeight: 'bold',
  WrapText: 'wrap',
  TextSize: 'textSize',
  BoxHeight: 'height',
  Height: 'height',
  BoxWidth: 'width',
  BodyWidth: 'width',
  BodyHeight: 'height',
  Width: 'width',
  Shape: 'shape',
};

const PART_PREFIX: ReadonlyArray<[string, string]> = [
  ['header', 'header'],
  ['supporting', 'supporting'],
  ['badge', 'badge'],
  ['footer', 'footer'],
  ['grid', 'grid'],
  ['image', 'image'],
  ['plot', 'plot'],
  ['row', 'row'],
  ['summary', 'summary'],
  ['summary2', 'total'],
  ['focused', 'focused'],
  ['numpadKey', 'key'],
  ['customButton1', 'button'],
  ['customButton2', 'button2'],
  ['customButton3', 'button3'],
  ['customButton4', 'button4'],
  ['cardButton', 'cardButton'],
  ['qtyIncrease', 'qtyIncrease'],
  ['qtyDecrease', 'qtyDecrease'],
  ['cardBody', 'card'],
];

/** `headerBodyColor` -> `header`/`fill`; `customButton1Radius` -> `button`/`radius`. */
function lookOf(key: string): {part: string; style: string} | null {
  for (const [prefix, part] of PART_PREFIX) {
    if (!key.startsWith(prefix) || key.length === prefix.length) continue;
    const style = STYLE_SUFFIX[key.slice(prefix.length)];
    if (style) return {part, style};
  }
  return null;
}

/** The single part a whole property names (`selectedCardColor` -> focused/fill). */
const PART_ALIAS: Readonly<Record<string, [string, string]>> = {
  // The shape of a whole component body, and the toggle's on-state colour.
  shapeId: ['body', 'shape'],
  accentColor: ['focused', 'fill'],
  backgroundColor: ['body', 'fill'],
  borderColor: ['body', 'borderColor'],
  radius: ['body', 'radius'],
  shadow: ['body', 'shadow'],
  width: ['body', 'width'],
  height: ['body', 'height'],
  shapeFill: ['body', 'fill'],
  selectedCardColor: ['focused', 'fill'],
  selectedRowColor: ['row', 'fill'],
  selectedTabColor: ['focused', 'fill'],
  selectedTextColor: ['focused', 'textColor'],
  defaultValueColor: ['focused', 'fill'],
  labelColor: ['body', 'textColor'],
  labelAlignment: ['body', 'alignment'],
  textSize: ['body', 'textSize'],
  wrapText: ['body', 'wrap'],
  cardBodyWidth: ['card', 'width'],
  cardBodyHeight: ['card', 'height'],
  ticketColumnWidth: ['grid', 'width'],
  ticketMaxHeight: ['grid', 'maxHeight'],
  ticketCardHeight: ['row', 'minHeight'],
  lineItemsFont: ['body', 'fontFamily'],
  headerBold: ['header', 'bold'],
  headerShadow: ['header', 'shadow'],
  rowShadow: ['row', 'shadow'],
  footerAlignment: ['footer', 'alignment'],
  numpadFocusedFill: ['focused', 'fill'],
  numpadFocusedTextColor: ['focused', 'textColor'],
  numpadFocusedBorderColor: ['focused', 'borderColor'],
  numpadFocusedRadius: ['focused', 'radius'],
  numpadFocusedShadow: ['focused', 'shadow'],
  numpadFocusedBold: ['focused', 'bold'],
  numpadFocusedTextSize: ['focused', 'textSize'],
};

/** The BEM part of a component's own stylesheet, and the state a part is drawn in. */
const PART_SELECTOR: Readonly<Record<string, {suffix?: string; state?: string}>> = {
  body: {},
  header: {suffix: '__header'},
  supporting: {suffix: '__supporting'},
  badge: {suffix: '__badge'},
  footer: {suffix: '__footer'},
  grid: {suffix: '__grid'},
  card: {suffix: '__card'},
  image: {suffix: '__image'},
  plot: {suffix: '__plot'},
  row: {suffix: '__row'},
  summary: {suffix: '__summary'},
  total: {suffix: '__total'},
  table: {suffix: '__table'},
  key: {suffix: '__key'},
  focused: {state: 'is-selected'},
  button: {suffix: '__button'},
  button2: {suffix: '__button--2'},
  button3: {suffix: '__button--3'},
  button4: {suffix: '__button--4'},
  cardButton: {suffix: '__card-button'},
  qtyIncrease: {suffix: '__step--increase'},
  qtyDecrease: {suffix: '__step--decrease'},
  fields: {suffix: '__field'},
};

/** Layout and answer-from-logic properties, which no template draws itself. */
const LAYOUT = new Set(['x', 'y', 'width', 'height']);
const LOGIC = new Set([
  'objectApiName', 'collectionFormula', 'filterFormula', 'sortField', 'sortDirection',
  'grouping', 'pageKey', 'pageIcon', 'multiPageActive', 'actionFlows', 'navigatorName',
  'visibleFormula', 'disabledFormula', 'itemDisabledWhen', 'selectionMode', 'allowImageUpload',
  'defaultValue', 'defaultValueColor', 'cardValue', 'cardDescription', 'badgeText',
  'imageSource', 'textSource', 'rowSupportingSource', 'cartSupportingSource',
  'column1Source', 'column2Source', 'column3Source', 'column4Source', 'column5Source',
  'columnVisibility', 'tableColumns', 'emptyText', 'emptySubtitle', 'label', 'title',
  'ticketGroupField', 'ticketTitle', 'ticketTime', 'ticketSection', 'ticketLineVisible',
  'ticketAccent', 'ticketLinesOnCard', 'ticketLineTaps', 'ticketSelected', 'ticketHideDone',
  'chartValuePrefix', 'chartSort', 'chartMaxItems', 'qtyIncreaseVisible', 'qtyDecreaseVisible',
  'customButton1Label', 'customButton2Label', 'cardButtonText', 'customButton1Visible',
  'customButton2Visible', 'maskInput', 'inputRows', 'keypad',
  'lineItemsSeparator', 'visualStyle', 'keyboardLayout', 'keyboardReturnLabel',
  'keyboardAutoCapitalize', 'keyboardHideDeviceKeyboard', 'keyboardShowOnFocus',
  'dockItemCount', 'dockActiveItem', 'dockMagnify', 'dockShowIndicator', 'dockShowLabels',
  'dockIconSize', 'navigationDirection', 'idCardFieldCount', 'idCardFieldLayout', 'idCardFieldColumns',
  'idCardLabelColor', 'idCardLabelSize', 'imageIcon', 'imageIconColor', 'imageIconSize',
  'imageShape', 'multiPageEmptyText', 'multiPageTabBar', 'multiPageTabStyle',
  'multiPageTabShape', 'multiPageTabSize', 'multiPageTabAlign', 'multiPageVisible',
  'multiPageIconColor', 'multiPageSelectedIconColor', 'mapBackgroundAsset',
  'pageLayer', 'layoutParentId',
]);

/** Keys that are drawn by a prop the template really has, not by a CSS rule. */
const PROP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  smart_cart: {label: 'title', cartSupportingSource: 'supportingText', emptyText: 'emptyTitle',
    emptySubtitle: 'emptySubtitle', columnVisibility: 'columnVisibility', totalLabel: 'totalLabel',
    subtotalLabel: 'subtotalLabel', discountLabel: 'discountLabel', taxLabel: 'taxLabel'},
  smart_card_grid: {label: 'title', emptyText: 'empty'},
  smart_id_card: {label: 'name', cardValue: 'name', cardDescription: 'role'},
  smart_image: {label: 'title', emptyText: 'empty'},
  smart_table: {label: 'caption', emptyText: 'empty', labelAlignment: 'captionAlignment'},
  smart_line_items: {lineItemsSeparator: 'separator', label: 'caption'},
  smart_ticket_board: {ticketWarnMinutes: 'warnMinutes',
    ticketLateMinutes: 'lateMinutes', ticketNewSeconds: 'newSeconds'},
  smart_chart: {chartType: 'type', chartMaxItems: 'maxItems', chartDecimals: 'decimals',
    chartShowValues: 'showValues', chartShowGrid: 'showGrid', chartShowLegend: 'showLegend',
    chartSort: 'sort', chartValuePrefix: 'valuePrefix', colors: 'colors'},
  smart_tabs: {defaultValue: 'active'},
  smart_icon: {iconId: 'name'},
  smart_numpad: {label: 'label', defaultValue: 'value', dockItemCount: 'itemCount'},
  smart_keyboard: {label: 'label'},
  smart_dock: {label: 'title', dockItemCount: 'itemCount'},
  smart_navigation: {label: 'title'},
  smart_calendar: {label: 'title'},
  smart_container: {label: 'title'},
  smart_video: {label: 'title'},
  smart_spacemap: {label: 'title', mapShape: 'shape', mapMode: 'mode', gridSize: 'gridSize',
    mapBackground: 'background', zoomToFit: 'zoomToFit'},
};

/** Properties whose prop is a small list built from several saved keys. */
const COMPOSITE: ReadonlyArray<[RegExp, string]> = [
  [/^chartColor[1-9]$/, 'colors'],
  [/^dockItem\d+(Badge|Icon|Label|Visible)$/, 'items'],
  [/^customButton[1-9](Display|Icon|Label)$/, 'rowButtons'],
  [/^field\d+Label$/, 'labels'],
];

/** A formula, record field, or page setting the page logic reads and the template does not. */
const LOGIC_PATTERN = /(Source|Formula|Field|Value|pulseWhen)$/;

export type ComponentPropertyKind = PropertyTarget;

/** What the generated app does with one Builder property. */
export function propertyTarget(type: string, key: string): PropertyTarget | undefined {
  const base = String(type).replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
  const api = 'smart_' + base;
  if (LAYOUT.has(key)) return {kind: 'layout'};
  if (/^field\d+Source$/.test(key)) return {kind: 'logic'};
  const prop = PROP[api]?.[key];
  if (prop) return {kind: 'prop', prop};
  // The gap separates the parts of one component's own grid or plot.
  if (key === 'gap') return {kind: 'css', part: base === 'chart' ? 'plot' : 'grid', style: 'gap'};
  for (const [pattern, target] of COMPOSITE) if (pattern.test(key)) return {kind: 'prop', prop: target};
  if (/^field\d+(Alignment|BackgroundColor|Bold|BorderColor|TextColor|TextSize|WrapText)$/.test(key)) {
    return {kind: 'css', part: 'fields', style: STYLE_SUFFIX[key.replace(/^field\d+/, '')]!};
  }
  const alias = PART_ALIAS[key];
  if (alias) return {kind: 'css', part: alias[0], style: alias[1]};
  const look = lookOf(key);
  if (look) return {kind: 'css', ...look};
  // The cart's items table is a part of the cart; a table component IS its table,
  // so its Table looks land on the instance itself.
  if (key.startsWith('table')) {
    const style = STYLE_SUFFIX[key.slice('table'.length)];
    if (style) return {kind: 'css', part: api === 'smart_table' ? 'body' : 'table', style};
  }
  if (LOGIC.has(key)) return {kind: 'logic'};
  if (LOGIC_PATTERN.test(key)) return {kind: 'logic'};
  return undefined;
}

const ALIGNMENTS = new Set(['left', 'center', 'right']);

/** A saved value as one CSS declaration, with a theme variable when it matches one. */
function declaration(style: string, raw: unknown): string | null {
  const text = typeof raw === 'number' || typeof raw === 'boolean'
    ? String(raw)
    : typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.startsWith('=')) return null;
  if (/[;{}<>]/.test(text)) return null;
  const variables = themeVariables();
  const variable = (value: string, names: readonly string[]): string | undefined =>
    names.find(name => variables[name]?.toLowerCase() === value.toLowerCase());
  if (style === 'fontFamily') {
    if (!/^[A-Za-z0-9 ,'"-_.]+$/.test(text)) return null;
    return 'font-family: ' + text;
  }
  if (style === 'fill' || style === 'textColor' || style === 'borderColor') {
    if (!/^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|[a-z]{3,24})$/i.test(text)) return null;
    const name = variable(text, ['--color-brand', '--color-accent', '--color-surface',
      '--color-surface-muted', '--color-text', '--color-text-muted', '--color-border',
      '--color-success', '--color-warning', '--color-danger', '--color-on-brand']);
    const value = name ? 'var(' + name + ')' : text;
    if (style === 'fill') return 'background: ' + value;
    if (style === 'textColor') return 'color: ' + value;
    return 'border: 1px solid ' + value;
  }
  if (style === 'radius' || style === 'width' || style === 'height' || style === 'textSize'
    || style === 'gap' || style === 'maxHeight' || style === 'minHeight') {
    const number = Number(text.replace(/px$/, ''));
    if (!Number.isFinite(number) || number < 0) return null;
    if (style === 'radius') {
      const name = variable(number + 'px', ['--radius-sm', '--radius-md', '--radius-lg', '--radius-pill']);
      return 'border-radius: ' + (name ? 'var(' + name + ')' : number + 'px');
    }
    if (style === 'textSize') {
      const name = variable(number + 'px', ['--font-size-xs', '--font-size-sm', '--font-size-md',
        '--font-size-lg', '--font-size-xl', '--font-size-display']);
      return 'font-size: ' + (name ? 'var(' + name + ')' : number + 'px');
    }
    if (style === 'gap') return 'gap: ' + number + 'px';
    if (style === 'maxHeight') return 'max-height: ' + number + 'px';
    if (style === 'minHeight') return 'min-height: ' + number + 'px';
    return style + ': ' + number + 'px';
  }
  if (style === 'shadow') {
    const name = ({none: 'none', small: '--shadow-sm', medium: '--shadow-md', large: '--shadow-overlay'} as Record<string, string>)[text];
    if (!name) return null;
    return 'box-shadow: ' + (name === 'none' ? 'none' : 'var(' + name + ')');
  }
  if (style === 'bold') {
    if (text !== 'true' && text !== 'false') return null;
    return 'font-weight: ' + (text === 'true' ? '700' : '400');
  }
  if (style === 'wrap') {
    if (text !== 'true' && text !== 'false') return null;
    return 'white-space: ' + (text === 'true' ? 'pre-line' : 'nowrap');
  }
  if (style === 'alignment') {
    if (!ALIGNMENTS.has(text)) return null;
    return 'text-align: ' + text;
  }
  if (style === 'shape') {
    if (text === 'pill') return 'border-radius: var(--radius-pill)';
    if (text === 'square') return 'border-radius: 0';
    if (text === 'rounded') return 'border-radius: var(--radius-md)';
    return null;
  }
  return null;
}

/** The selector of one part of one instance: `.sale-cart`, `.sale-cart .cart__header`. */
export function lookSelector(type: string, instanceClass: string, part: string): string | null {
  const rule = PART_SELECTOR[part];
  if (!rule) return null;
  const instance = '.' + instanceClass;
  if (rule.state) return instance + ' .' + rule.state;
  if (!rule.suffix) return instance;
  return instance + ' .' + blockOf(type) + rule.suffix;
}

/**
 * The size a box was designed at, in CSS pixels. The page is drawn on its fixed canvas
 * (1920×1080) and the app scales the whole page to the screen, like a slide.
 */
function sizeDeclarations(size: {width?: unknown; height?: unknown} | undefined,
 designWidth: number): string[] {
  const out: string[] = [];
  const sized = (raw: unknown): string | null => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    const px = Math.round(n);
    // The whole page is scaled to the screen at once (zoom), so a size stays in design pixels.
    void designWidth;
    return px + 'px';
  };
  const width = sized(size?.width), height = sized(size?.height);
  if (width) out.push('width: ' + width);
  if (height) out.push('height: ' + height);
  if (out.length) out.push('box-sizing: border-box');
  return out;
}

/**
 * The CSS of ONE instance's saved looks, as rules for the page's stylesheet.
 * Each part of the component gets its own rule, so a developer can open page.css
 * and change the header colour of this cart without touching any component.
 * Its designed box (`position`) is kept: the instance's own rule carries its width and height.
 */
export function componentCss(type: string, instanceClass: string, properties: Record<string, unknown>,
 size?: {width?: unknown; height?: unknown}, designWidth = 0): string[] {
  const rules = new Map<string, string[]>();
  const own = rules.get('.' + instanceClass) ?? [];
  own.push(...sizeDeclarations(size, designWidth));
  rules.set('.' + instanceClass, own);
  for (const [key, raw] of Object.entries(properties ?? {})) {
    const target = propertyTarget(type, key);
    if (!target || target.kind !== 'css') continue;
    const written = declaration(target.style, raw);
    if (!written) continue;
    const selector = lookSelector(type, instanceClass, target.part);
    if (!selector) continue;
    const list = rules.get(selector) ?? [];
    if (!list.includes(written)) list.push(written);
    rules.set(selector, list);
  }
  return [...rules].filter(([, list]) => list.length)
    .map(([selector, list]) => selector + ' { ' + list.join('; ') + '; }');
}

/** The saved looks that are formulas: their value can only be known at run time. */
export function dynamicLookKeys(type: string, properties: Record<string, unknown>): string[] {
  return Object.entries(properties ?? {})
    .filter(([key, raw]) => {
      const target = propertyTarget(type, key);
      return target?.kind === 'css' && typeof raw === 'string' && raw.startsWith('=');
    })
    .map(([key]) => key);
}

/** The labels of a `COLLECTION("Name", "A", "B")` formula (its first word is the set's name). */
function collectionLabels(formula: string): string[] {
  if (!/^=*\s*COLLECTION\s*\(/i.test(formula.trim())) return [];
  return [...formula.matchAll(/"([^"]*)"/g)].map(match => match[1]!).slice(1);
}

/** The tabs a strip shows: a saved JSON list, or the labels of a collection. */
function tabLabels(properties: Record<string, unknown>): string[] {
  const saved = properties.tabs;
  if (typeof saved === 'string' && saved.trim()) {
    try {
      const parsed: unknown = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed.map(label => String(label)).filter(Boolean);
    } catch {
      // Not JSON: the strip has no labels to show.
    }
  }
  const collection = properties.collectionFormula;
  return typeof collection === 'string' ? collectionLabels(collection) : [];
}

/** Props built from several saved keys: the chart's palette, a dock's items, row buttons. */
export function compositeProps(type: string, properties: Record<string, unknown>): Array<[string, string]> {
  const base = String(type).replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
  const out: Array<[string, string]> = [];
  const text = (key: string): string => {
    const value = properties[key];
    return typeof value === 'string' ? value : '';
  };
  if (base === 'chart') {
    const colors = Array.from({length: 6}, (_, index) => text('chartColor' + (index + 1))).filter(Boolean);
    if (colors.length > 0) out.push(['colors', JSON.stringify(colors)]);
  }
  if (base === 'cart') {
    // The columns switched on are indices of the cart's five columns.
    const saved = properties.columnVisibility;
    if (typeof saved === 'string' && saved.trim()) {
      try {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const shown = parsed.map(label => {
            const match = /^Column\s+(\d+)$/.exec(String(label).trim());
            return match ? Number(match[1]) - 1 : Number(label);
          }).filter(index => Number.isInteger(index) && index >= 0 && index < 5);
          if (shown.length > 0) out.push(['columnVisibility', JSON.stringify(shown)]);
        }
      } catch {
        // Not JSON: every column is shown.
      }
    }
  }
  if (base === 'tabs') {
    const labels = tabLabels(properties);
    if (labels.length > 0)
      out.push(['items', JSON.stringify(labels.map(label => ({key: label, label})))]);
  }
  if (base === 'dock') {
    const items = Array.from({length: 12}, (_, index) => ({
      key: text('dockItem' + (index + 1) + 'Label'),
      label: text('dockItem' + (index + 1) + 'Label'),
    })).filter(item => item.label !== '');
    if (items.length > 0) out.push(['items', JSON.stringify(items)]);
  }
  if (base === 'selector' || base === 'lookup') {
    const options = collectionLabels(text('selectorOptionsFormula'));
    if (options.length > 0) out.push(['options', JSON.stringify(options)]);
  }
  if (base === 'numpad') {
    const items = Array.from({length: 12}, (_, index) => ({
      label: text('dockItem' + (index + 1) + 'Label'),
      icon: text('dockItem' + (index + 1) + 'Icon'),
      badge: text('dockItem' + (index + 1) + 'Badge'),
      visible: properties['dockItem' + (index + 1) + 'Visible'] !== false,
    })).filter(item => item.label || item.icon || item.badge);
    if (items.length > 0) out.push(['items', JSON.stringify(items)]);
  }
  if (base === 'table') {
    const buttons = Array.from({length: 4}, (_, index) => ({
      label: text('customButton' + (index + 1) + 'Label'),
      icon: text('customButton' + (index + 1) + 'Icon'),
      display: text('customButton' + (index + 1) + 'Display') || 'text',
    })).filter(button => button.label || button.icon);
    if (buttons.length > 0) out.push(['rowButtons', JSON.stringify(buttons)]);
  }
  if (base === 'ticket_board') {
    const actions = Array.from({length: 2}, (_, index) => ({
      key: 'customButton' + (index + 1),
      label: text('customButton' + (index + 1) + 'Label'),
    })).filter(action => action.label !== '');
    if (actions.length > 0) out.push(['actions', JSON.stringify(actions)]);
  }
  if (base === 'id_card') {
    const labels = Array.from({length: 10}, (_, index) => text('field' + (index + 1) + 'Label'))
      .filter(label => label !== '');
    if (labels.length > 0) out.push(['labels', JSON.stringify(labels)]);
  }
  return out;
}
