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
 *
 * A key listed here is a key the Builder really saves (see
 * `component-libraries/smart/shared/savedPropertyManifest.mjs`). Every saved key of
 * every component must have a target: a key the converter does not know is a look
 * the app never shows.
 */
import {themeVariables} from '../css.js';

/** A saved gradient companion ('180:#2b3d55:#101a28', see fillGradient.mjs in the
 * web component libraries) as CSS, or null. It sits beside the flat fill key:
 * headerBodyColorGradient paints the same part as headerBodyColor and wins. */
export function fillGradientCss(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const match = /^(180|135|90|45):(#[0-9a-f]{6}):(#[0-9a-f]{6})$/i.exec(raw.trim());
  return match ? 'linear-gradient(' + match[1] + 'deg,' + match[2]!.toLowerCase() + ',' + match[3]!.toLowerCase() + ')' : null;
}

/** The BEM block of a component type; the same class its own stylesheet uses. */
const CSS_BLOCK: Readonly<Record<string, string>> = {
  textbox: 'text-field', selector: 'select-field', lookup: 'select-field',
  search: 'search-field', scanner: 'search-field', qr: 'qr-code', label: 'field-label',
  field_label: 'field-label', multipage: 'multi-page', card_grid: 'card-grid',
  line_items: 'line-items', ticket_board: 'ticket-board', profile_grid: 'profile-grid',
  id_card: 'id-card', paired_screens: 'paired-screens', spacemap: 'spacemap', toggle: 'switch',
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
  BorderWidth: 'borderWidth',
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
  Padding: 'padding',
};

const PART_PREFIX: ReadonlyArray<[string, string]> = [
  ['header', 'header'],
  ['supporting', 'supporting'],
  ['rowSupporting', 'rowSupporting'],
  ['badge', 'badge'],
  ['footer', 'footer'],
  ['grid', 'grid'],
  ['image', 'image'],
  ['plot', 'plot'],
  ['row', 'row'],
  ['summary', 'summary'],
  ['summary2', 'total'],
  ['table', 'table'],
  ['focused', 'focused'],
  ['numpadHeader', 'header'],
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

/** A look that only some components have: the key names the part it draws. */
function specialLook(api: string, key: string): {part: string; style: string} | null {
  // The cart's five columns each carry their own header and cell looks.
  const column = /^cartColumn([1-5])(?:Header|Cell)(Fill|TextColor)$/.exec(key);
  if (column) return {part: 'column' + column[1], style: STYLE_SUFFIX[column[2]!]!};
  // The tab strip draws each tab with the radius, weight and shadow (as the Builder does).
  if (api === 'smart_tabs' && (key === 'radius' || key === 'headerBold' || key === 'shadow')) {
    return {part: 'tab', style: key === 'headerBold' ? 'bold' : key};
  }
  // A button has no header: its Bold makes its own words bold.
  if (api === 'smart_button' && key === 'headerBold') return {part: 'body', style: 'bold'};
  // The button and the icon draw their glyph in the saved colour.
  if (key === 'iconFillColor') return api === 'smart_button' ? {part: 'glyph', style: 'textColor'} : {part: 'body', style: 'textColor'};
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
  rowTextSize: ['row', 'textSize'],
  footerAlignment: ['footer', 'alignment'],
  // The tab strip: each tab's size and its off colour.
  tabWidth: ['tab', 'minWidth'],
  // The width of the border, on any component.
  borderWidth: ['body', 'borderWidth'],
  tabHeight: ['tab', 'minHeight'],
  tabColor: ['tab', 'fill'],
  // The dock, the numpad and the keyboard share one box padding.
  numpadPadding: ['body', 'padding'],
  numpadFocusedFill: ['focused', 'fill'],
  numpadFocusedTextColor: ['focused', 'textColor'],
  numpadFocusedBorderColor: ['focused', 'borderColor'],
  numpadFocusedRadius: ['focused', 'radius'],
  numpadFocusedShadow: ['focused', 'shadow'],
  numpadFocusedBold: ['focused', 'bold'],
  numpadFocusedTextSize: ['focused', 'textSize'],
  // The cart's table owns its side padding, not its whole padding.
  tableSidePadding: ['table', 'sidePadding'],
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
  rowSupporting: {suffix: '__row-supporting'},
  summary: {suffix: '__summary'},
  total: {suffix: '__total'},
  table: {suffix: '__table'},
  key: {suffix: '__key'},
  tab: {suffix: '__tab'},
  glyph: {suffix: '__glyph'},
  focused: {state: 'is-selected'},
  button: {suffix: '__button'},
  button2: {suffix: '__button--2'},
  button3: {suffix: '__button--3'},
  button4: {suffix: '__button--4'},
  cardButton: {suffix: '__card-button'},
  qtyIncrease: {suffix: '__step--increase'},
  qtyDecrease: {suffix: '__step--decrease'},
  fields: {suffix: '__field'},
  // The switch's track while it is on.
  switchOn: {suffix: '__input:checked + .switch__track'},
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
  'navigationDirection', 'idCardFieldCount', 'idCardFieldLayout',
  'idCardFieldColumns', 'idCardLabelColor', 'idCardLabelSize', 'imageIcon', 'imageIconColor',
  'imageIconSize', 'multiPageEmptyText', 'multiPageTabBar', 'multiPageTabStyle',
  'multiPageTabShape', 'multiPageTabSize', 'multiPageTabAlign', 'multiPageVisible',
  'multiPageIconColor', 'multiPageSelectedIconColor', 'mapBackgroundAsset',
  'pageLayer', 'layoutParentId',
    // Field rules, a data source name or a compatibility switch: never drawn itself.
  'displayMode', 'mandatory', 'tabIndex', 'imageSourceMode',
  'qtyIncreasePlacement', 'qtyDecreasePlacement',
  // Data ranges and order: the page logic reads them, the template draws no part.
  'tableSort', 'iconId', 'cardsPerRow', 'cardsPerColumn', 'imagePlacement',
  'badgeVisible', 'badgeAlignment', 'cardPadding', 'cardMinWidth', 'cardWidth',
  'cardButtonPlacement', 'overlayFrosted', 'overlayBlur', 'detailsReveal',
  'calendarStartHour', 'calendarEndHour', 'calendarSlotMinutes', 'calendarTimeZone',
  'calendarFreeColor', 'calendarBlockedColor',
]);

/** Keys whose prop is a small value the template reads. */
const PROP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  smart_button: {shapeId: 'icon'},
  smart_cart: {label: 'title', cartSupportingSource: 'supportingText', emptyText: 'emptyTitle',
    emptySubtitle: 'emptySubtitle', columnVisibility: 'columnVisibility', totalLabel: 'totalLabel',
    subtotalLabel: 'subtotalLabel', discountLabel: 'discountLabel', taxLabel: 'taxLabel',
    subtotalValue: 'subtotalValue', discountValue: 'discountValue', taxValue: 'taxValue',
    totalValue: 'totalValue', summaryVisible: 'summaryVisible', currencyCode: 'currencyCode'},
  smart_card_grid: {label: 'title', emptyText: 'empty', cardButtonText: 'actionLabel',
    ...cardSettings()},
  smart_id_card: {label: 'name', cardValue: 'name', cardDescription: 'role'},
  smart_profile_grid: {},
  smart_table: {label: 'caption', emptyText: 'empty', labelAlignment: 'captionAlignment',
    footerVisible: 'footerVisible'},
  smart_line_items: {lineItemsSeparator: 'separator', label: 'caption'},
  smart_ticket_board: {ticketWarnMinutes: 'warnMinutes',
    ticketLateMinutes: 'lateMinutes', ticketNewSeconds: 'newSeconds', cardPadding: 'cardPadding',
    badgeVisible: 'badgeVisible'},
  smart_chart: {chartType: 'type', chartMaxItems: 'maxItems', chartDecimals: 'decimals',
    chartShowValues: 'showValues', chartShowGrid: 'showGrid', chartShowLegend: 'showLegend',
    chartSort: 'sort', chartValuePrefix: 'valuePrefix', colors: 'colors', chartDays: 'days'},
  smart_tabs: {defaultValue: 'active', tabs: 'items', tabCount: 'count',
    tabOrientation: 'orientation'},
  smart_icon: {iconId: 'name'},
  smart_numpad: {label: 'label', defaultValue: 'value', dockItemCount: 'itemCount',
    customButton3Label: 'submitLabel', dockIconSize: 'iconSize',
    numpadDecimalPlaces: 'decimalPlaces', numpadInputMode: 'inputMode', numpadMask: 'mask',
    numpadMaxDigits: 'maxDigits', numpadPlaceholder: 'placeholder', numpadPrefix: 'prefix',
    numpadSuffix: 'suffix', numpadKeyboardAlways: 'keyboardAlways'},
  smart_keyboard: {label: 'label'},
  smart_dock: {label: 'title', dockItemCount: 'itemCount', dockIconSize: 'iconSize'},
  smart_navigation: {label: 'title'},
  smart_calendar: {label: 'title', calendarView: 'view', calendarShowHeader: 'showHeader',
    calendarShowDateStrip: 'showDateStrip', calendarShowEvents: 'showEvents',
    calendarFirstDay: 'firstDay',
    selectedDate: 'selected',
    firstDay: 'firstDay', showDays: 'showDays',
    calendarEventColor: 'eventColor', calendarShadowColor: 'shadowColor'},
  smart_container: {label: 'title'},
  smart_video: {label: 'title', videoAutoplay: 'autoPlay', videoLoop: 'loop',
    videoMuted: 'muted', videoControls: 'controls'},
  smart_spacemap: {label: 'title', mapShape: 'shape', mapMode: 'mode', gridSize: 'gridSize',
    mapBackground: 'background', zoomToFit: 'zoomToFit'},
  smart_search: {label: 'placeholder', placeholder: 'placeholder', caption: 'label', searchMinChars: 'minChars',
    scannerAutoStart: 'autoStart', scannerContinuous: 'continuous'},
  smart_scanner: {label: 'placeholder', caption: 'label', searchMinChars: 'minChars',
    scannerAutoStart: 'autoStart', scannerContinuous: 'continuous'},
  smart_lookup: {label: 'placeholder', placeholder: 'placeholder', caption: 'caption'},
  smart_selector: {selectorMultiSelect: 'multiSelect'},
};

/** The card settings the image, the card grid, the ID card and the profile grid share. */
function cardSettings(): Readonly<Record<string, string>> {
  return {
    cardsPerRow: 'columns', cardsPerColumn: 'rows', cardPadding: 'padding',
    cardButtonPlacement: 'cardButtonPlacement',
    cardMinWidth: 'minWidth', cardWidth: 'cardWidth', imagePlacement: 'imagePlacement',
    badgeVisible: 'badgeVisible', badgeAlignment: 'badgeAlignment',
    overlayFrosted: 'overlayFrosted', overlayBlur: 'overlayBlur', detailsReveal: 'detailsReveal',
  };
}

/** Saved keys that build one list prop: the dock's items, the cart's columns. */
const LIST_PROP: Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>> = {
  smart_dock: [[/^dockItem\d+(Badge|Icon|Label|Visible)$/, 'items']],
  smart_numpad: [[/^dockItem\d+(Badge|Icon|Label|Visible)$/, 'items']],
  smart_cart: [
    [/^cartColumn[1-5](Header|Alignment|Width|Bold|TextSize)$/, 'columns'],
    [/^customButton[12](Label|Visible|Placement)$/, 'actions'],
  ],
  smart_card_grid: [[/^customButton[12](Label|Icon|Visible|Placement)$/, 'actions']],
  smart_ticket_board: [[/^customButton[12](Label|Icon|Visible|Placement)$/, 'actions']],
  smart_table: [[/^customButton[1-4](Display|Icon|Label|Placement)$/, 'rowButtons']],
  smart_chart: [[/^chartColor[1-9]$/, 'colors']],
  smart_id_card: [[/^field\d+Label$/, 'labels']],
};

/** A formula, record field, or page setting the page logic reads and the template does not. */
const LOGIC_PATTERN = /(Source|Formula|Field|Value|pulseWhen|ShowWhen)$/;
/** The data source and rule keys every component saves. */
const LOGIC_KEY = /^(autoRecordScope|contextApiName|objectApiName\d*)$/;
/**
 * The Builder's own bookkeeping, never drawn: which library a component came from, the
 * next free layer of a multi-page, the filter editor's mode, a layer's place.
 */
const BUILDER_ONLY = new Set(['libraryComponentId', 'multiPageNextTab', 'filterMode', 'pageIndex']);
/** A table's column N heading, alignment and colour: the page's data step builds the columns. */
const TABLE_COLUMN = /^column\d+(Header|Align|Color)$/;

export type ComponentPropertyKind = PropertyTarget;

/** What the generated app does with one Builder property. */
export function propertyTarget(type: string, key: string): PropertyTarget | undefined {
  // A gradient companion paints the same part as its flat fill key.
  if (key.endsWith('Gradient')) {
    const flat = propertyTarget(type, key.slice(0, -'Gradient'.length));
    return flat?.kind === 'css' && flat.style === 'fill' ? flat : undefined;
  }
  const base = String(type).replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
  const api = 'smart_' + base;
  if (LAYOUT.has(key)) return {kind: 'layout'};
  if (/^field\d+Source$/.test(key)) return {kind: 'logic'};
  const prop = PROP[api]?.[key];
  if (prop) return {kind: 'prop', prop};
  // The gap separates the parts of one component's own grid or plot.
  if (key === 'gap') return {kind: 'css', part: base === 'chart' ? 'plot' : 'grid', style: 'gap'};
  for (const [pattern, target] of LIST_PROP[api] ?? []) {
    if (pattern.test(key)) return {kind: 'prop', prop: target};
  }
  if (/^field\d+(Alignment|BackgroundColor|Bold|BorderColor|TextColor|TextSize|WrapText)$/.test(key)) {
    return {kind: 'css', part: 'fields', style: STYLE_SUFFIX[key.replace(/^field\d+/, '')]!};
  }
  // A switch is drawn as in the Builder: its Background colour is the colour it shows
  // when on, and its box has no fill, border or shadow of its own.
  if (api === 'smart_toggle') {
    if (key === 'backgroundColor' || key === 'shapeFill') return {kind: 'css', part: 'switchOn', style: 'fill'};
    if (['borderColor', 'borderWidth', 'radius', 'shadow', 'shapeId', 'accentColor', 'padding'].includes(key)) {
      return {kind: 'logic'};
    }
  }
  const special = specialLook(api, key);
  if (special) return {kind: 'css', ...special};
  const alias = PART_ALIAS[key];
  if (alias) return {kind: 'css', part: alias[0], style: alias[1]};
  // The cart's items table is a part of the cart; a table component IS its table,
  // so its Table looks land on the instance itself.
  if (key.startsWith('table')) {
    const style = STYLE_SUFFIX[key.slice('table'.length)];
    if (style) return {kind: 'css', part: api === 'smart_table' ? 'body' : 'table', style};
  }
  const look = lookOf(key);
  if (look) return {kind: 'css', ...look};
  if (LOGIC.has(key)) return {kind: 'logic'};
  if (LOGIC_KEY.test(key)) return {kind: 'logic'};
  if (BUILDER_ONLY.has(key)) return {kind: 'logic'};
  if (api === 'smart_table' && TABLE_COLUMN.test(key)) return {kind: 'logic'};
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
    const gradient = style === 'fill' ? fillGradientCss(text) : null;
    if (gradient) return 'background: ' + gradient;
    if (!/^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|[a-z]{3,24})$/i.test(text)) return null;
    // The colour the page saved is the colour it shows: never swapped for an app-wide one.
    const value = text;
    if (style === 'fill') return 'background: ' + value;
    if (style === 'textColor') return 'color: ' + value;
    return 'border: 1px solid ' + value;
  }
  if (style === 'radius' || style === 'width' || style === 'height' || style === 'textSize'
    || style === 'gap' || style === 'maxHeight' || style === 'minHeight'
    || style === 'minWidth' || style === 'borderWidth' || style === 'padding'
    || style === 'sidePadding') {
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
    if (style === 'minWidth') return 'min-width: ' + number + 'px';
    if (style === 'borderWidth') return 'border-width: ' + number + 'px; border-style: solid';
    if (style === 'padding') return 'padding: ' + number + 'px';
    if (style === 'sidePadding') return 'padding-left: ' + number + 'px; padding-right: ' + number + 'px';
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
    // The shapes the Layout gallery offers, by the same names the Builder saves.
    if (text === 'pill' || text === 'shape:oval' || text === 'shape:circle') return 'border-radius: 50%';
    if (text === 'square' || text === 'shape:rectangle') return 'border-radius: 0';
    if (text === 'rounded') return 'border-radius: var(--radius-md)';
    if (text === 'shape:round-rectangle') return 'border-radius: 14px';
    if (/^shape:/.test(text)) return 'border-radius: var(--radius-md)';
    return null;
  }
  return null;
}

/** The selector of one part of one instance: `.sale-cart`, `.sale-cart .cart__header`. */
export function lookSelector(type: string, instanceClass: string, part: string): string | null {
  const rule = PART_SELECTOR[part];
  const instance = '.' + instanceClass;
  // The cart's columns: the heading and the cell in the same place of the row.
  const column = /^column([1-5])$/.exec(part);
  if (column) {
    const block = '.' + blockOf(type);
    return instance + ' ' + block + '__column-heading:nth-child(' + column[1] + '), '
      + instance + ' ' + block + '__cell:nth-child(' + column[1] + ')';
  }
  if (!rule) return null;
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
  const saved = properties ?? {};
  // A button's `shapeId` is usually its icon. Only a shape token is a look.
  if (String(type).replace(/^[^:]*:/, '') === 'smart_button'
    && typeof saved.shapeId === 'string' && saved.shapeId.startsWith('shape:')) {
    const written = declaration('shape', saved.shapeId);
    if (written) own.push(written);
  }
  // Gradients are written after their flat fill, so the later background wins.
  const entries = Object.entries(saved).sort(([a], [b]) =>
    Number(a.endsWith('Gradient')) - Number(b.endsWith('Gradient')));
  for (const [key, raw] of entries) {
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
  // The selected tab's words stay readable on its saved colour (white or near-black), as in the
  // Builder, unless the page saved its own colour for them.
  if (String(type).replace(/^[^:]*:/, '') === 'smart_tabs') {
    const selector = lookSelector(type, instanceClass, 'focused');
    const words = saved.selectedTextColor ? null : readableOn(saved.selectedTabColor);
    if (words && selector) rules.set(selector, [...(rules.get(selector) ?? []), 'color: ' + words]);
    // A saved tab colour with no selected colour: the open tab keeps the Builder's blue.
    if (selector && saved.tabColor && !saved.selectedTabColor) {
      rules.set(selector, [...(rules.get(selector) ?? []),
        'background: var(--color-brand)', ...(saved.selectedTextColor ? [] : ['color: var(--color-on-brand)'])]);
    }
  }
  // The selected state is written last: its rule weighs the same as a part's own rule
  // (`.x .is-selected` and `.x .tabs__tab`), so the later one is the one the page shows.
  const selected = (selector: string): number => (selector.includes('.is-selected') ? 1 : 0);
  return [...rules].filter(([, list]) => list.length)
    .sort(([left], [right]) => selected(left) - selected(right))
    .map(([selector, list]) => selector + ' { ' + list.join('; ') + '; }');
}

/** White or near-black, whichever the Builder writes on a saved #rrggbb fill. */
function readableOn(fill: unknown): string | null {
  const hex = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(fill ?? '').trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? hex.split('').map(digit => digit + digit).join('') : hex;
  const [r, g, b] = [0, 2, 4].map(at => {
    const channel = parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#1d1d1f' : '#fff';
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

/** The tabs a strip shows: a saved list of labels, or the labels of a collection. */
function tabLabels(properties: Record<string, unknown>): string[] {
  const saved = properties.tabs;
  const list: unknown[] = Array.isArray(saved) ? saved : (() => {
    if (typeof saved !== 'string' || !saved.trim()) return [];
    try {
      const parsed: unknown = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      // A plain caption is one tab; anything else leaves the strip empty.
      return saved.trim() ? [saved] : [];
    }
  })();
  const labels = list.map(item => {
    if (typeof item === 'string' || typeof item === 'number') return String(item);
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      return String(record.label ?? record.Label ?? record.caption ?? record.name ?? '');
    }
    return '';
  }).filter(Boolean);
  if (labels.length > 0) return labels;
  const collection = properties.collectionFormula;
  return typeof collection === 'string' ? collectionLabels(collection) : [];
}

/**
 * A card grid's or a ticket board's two extra buttons: words, an icon, or both (the icon is
 * drawn, never its name). A button saved as not visible is left out.
 */
function extraButtons(properties: Record<string, unknown>): Array<{key: string; label: string; icon?: string}> {
  return [1, 2].flatMap(index => {
    const prefix = 'customButton' + index;
    const shown = properties[prefix + 'Visible'];
    if (shown === false || shown === 'false') return [];
    const label = textOf(properties, prefix + 'Label');
    const icon = textOf(properties, prefix + 'Icon');
    if (!label && !icon) return [];
    return [{key: prefix, label, ...(icon ? {icon} : {})}];
  });
}

/** One saved text value, for the lists built from separate keys. */
const textOf = (properties: Record<string, unknown>, key: string): string => {
  const value = properties[key];
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
};
/** A saved number, or undefined when the Builder saved nothing. */
const numberOf = (properties: Record<string, unknown>, key: string): number | undefined => {
  const value = properties[key];
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

/** Props built from several saved keys: the chart's palette, a dock's items, row buttons. */
export function compositeProps(type: string, properties: Record<string, unknown>): Array<[string, string]> {
  const base = String(type).replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
  const out: Array<[string, string]> = [];
  const text = (key: string): string => textOf(properties, key);
  const list = (prop: string, items: unknown[]): void => {
    if (items.length > 0) out.push([prop, JSON.stringify(items)]);
  };
  if (base === 'chart') {
    const colors = Array.from({length: 6}, (_, index) => text('chartColor' + (index + 1))).filter(Boolean);
    list('colors', colors);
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
    // The five column headings, their width, their alignment, their bold text and size.
    const columns = Array.from({length: 5}, (_, index) => {
      const n = index + 1;
      return {
        label: text('cartColumn' + n + 'Header'),
        align: text('cartColumn' + n + 'Alignment'),
        width: numberOf(properties, 'cartColumn' + n + 'Width'),
        bold: properties['cartColumn' + n + 'Bold'] === true,
        textSize: numberOf(properties, 'cartColumn' + n + 'TextSize'),
      };
    }).filter(column => column.label || column.align || column.width !== undefined
      || column.bold || column.textSize !== undefined);
    list('columns', columns);
    // The cart's two extra buttons.
    const buttons = [1, 2].map(index => ({
      key: 'customButton' + index,
      label: text('customButton' + index + 'Label'),
      placement: text('customButton' + index + 'Placement'),
    })).filter((button, at) => button.label && properties['customButton' + (at + 1) + 'Visible'] !== false);
    list('actions', buttons);
  }
  if (base === 'tabs') {
    const labels = tabLabels(properties);
    if (labels.length > 0) list('items', labels.map(label => ({key: label, label})));
  }
  if (base === 'dock') {
    const items = Array.from({length: 12}, (_, index) => {
      const n = index + 1;
      return {
        key: text('dockItem' + n + 'Label') || 'dockItem' + n,
        // The item's place in the saved dock (1 = first): the active item names it.
        slot: n,
        label: text('dockItem' + n + 'Label'),
        icon: text('dockItem' + n + 'Icon'),
        badge: text('dockItem' + n + 'Badge'),
        visible: properties['dockItem' + n + 'Visible'] !== false,
      };
    }).filter(item => item.visible && (item.label || item.icon || item.badge));
    list('items', items);
  }
  if (base === 'selector' || base === 'lookup') {
    const options = collectionLabels(text('selectorOptionsFormula'));
    list('options', options);
  }
  if (base === 'numpad') {
    const items = Array.from({length: 12}, (_, index) => {
      const n = index + 1;
      return {
        label: text('dockItem' + n + 'Label'),
        icon: text('dockItem' + n + 'Icon'),
        badge: text('dockItem' + n + 'Badge'),
        visible: properties['dockItem' + n + 'Visible'] !== false,
      };
    }).filter(item => (item.label || item.icon || item.badge) && item.visible);
    list('items', items);
  }
  if (base === 'table') {
    const buttons = Array.from({length: 4}, (_, index) => {
      const n = index + 1;
      return {
        label: text('customButton' + n + 'Label'),
        icon: text('customButton' + n + 'Icon'),
        display: text('customButton' + n + 'Display') || 'text',
        placement: text('customButton' + n + 'Placement'),
      };
    }).filter(button => button.label || button.icon);
    list('rowButtons', buttons);
  }
  if (base === 'ticket_board') {
    list('actions', extraButtons(properties));
  }
  if (base === 'card_grid') {
    // The grid's two extra buttons are drawn on every card.
    list('actions', extraButtons(properties));
  }
  if (base === 'id_card') {
    const labels = Array.from({length: 10}, (_, index) => text('field' + (index + 1) + 'Label'))
      .filter(label => label !== '');
    list('labels', labels);
  }
  return out;
}
