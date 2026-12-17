/**
 * What Go does with every property of the design.
 *
 * A component of the Page Builder saves its look in the same properties as its behaviour.
 * Go reads them in three ways:
 *
 *   look      → a CSS custom property on the component's own class (`--go-header-fill: #fff`).
 *               The component's stylesheet reads it, so a saved colour of a part is a real
 *               change of that part, and the value still reads like the design.
 *   behaviour → a prop of the plain React component (a label, a tab list, a row height).
 *   data      → a formula or a record set, which step 4 and step 6 turn into TypeScript.
 *
 * The builder's own property catalog (catalog.ts, built from the Page Builder's sources) says which
 * properties every component has, of which kind, and with which default. A look is found from the
 * catalog's kind (a colour, a number, a shadow…) and the name, so a property Go has never heard of
 * still becomes CSS. A property that is a behaviour the plain component does not have yet is reported as
 * "not implemented", and a key the builder does not draw either is reported as "not used", each with
 * the reason. Nothing is dropped without a line in the report.
 */
import type { GoComponent, GoInput, GoPropertyUse } from './types.js';
import { GO_CATALOG, type CatalogControl } from './catalog.js';

/** A part of a component and the kind of look saved for it. */
export type LookTarget = { part: string; style: string };

/** The end of a property name names the look it saves. */
const STYLE: Readonly<Record<string, string>> = {
  Fill: 'fill',
  BackgroundColor: 'fill',
  BodyColor: 'fill',
  HeaderBodyColor: 'fill',
  GridBackgroundColor: 'fill',
  TableBackgroundColor: 'fill',
  RowBackgroundColor: 'fill',
  SummaryBackgroundColor: 'fill',
  BadgeBodyColor: 'fill',
  SupportingBackgroundColor: 'fill',
  ImageBackgroundColor: 'fill',
  FooterBackgroundColor: 'fill',
  Color: 'ink',
  TextColor: 'ink',
  LabelColor: 'ink',
  HeaderTextColor: 'ink',
  RowLabelColor: 'ink',
  RowSupportingTextColor: 'ink',
  SupportingTextColor: 'ink',
  SummaryTextColor: 'ink',
  BadgeTextColor: 'ink',
  FooterTextColor: 'ink',
  ImageBorderColor: 'border',
  BorderColor: 'border',
  HeaderBorderColor: 'border',
  RowBorderColor: 'border',
  SummaryBorderColor: 'border',
  TableBorderColor: 'border',
  Radius: 'radius',
  RowRadius: 'radius',
  TableRadius: 'radius',
  SummaryRadius: 'radius',
  BadgeRadius: 'radius',
  Shadow: 'shadow',
  HeaderShadow: 'shadow',
  RowShadow: 'shadow',
  SummaryShadow: 'shadow',
  TextSize: 'size',
  HeaderTextSize: 'size',
  RowTextSize: 'size',
  SupportingTextSize: 'size',
  SummaryTextSize: 'size',
  Summary2TextSize: 'size',
  BadgeTextSize: 'size',
  FooterTextSize: 'size',
  Bold: 'bold',
  HeaderBold: 'bold',
  RowBold: 'bold',
  SupportingBold: 'bold',
  BadgeBold: 'bold',
  Alignment: 'align',
  TextAlignment: 'align',
  LabelAlignment: 'align',
  HeaderAlignment: 'align',
  SupportingAlignment: 'align',
  BadgeAlignment: 'align',
  RowAlignment: 'align',
  Height: 'height',
  HeaderBoxHeight: 'height',
  BoxHeight: 'height',
  BoxWidth: 'width',
  RowHeight: 'height',
  SummaryHeight: 'height',
  BadgeHeight: 'height',
  CardHeight: 'height',
  CardBodyHeight: 'height',
  TicketCardHeight: 'height',
  FooterHeight: 'height',
  Width: 'width',
  HeaderBoxWidth: 'width',
  CardWidth: 'width',
  CardBodyWidth: 'width',
  TicketColumnWidth: 'width',
  FooterWidth: 'width',
  WrapText: 'wrap',
  RowWrapText: 'wrap',
  Padding: 'pad',
  IconSize: 'iconSize',
  Size: 'size',
  // The cells and heading of a cart column.
  CellFill: 'cellFill',
  CellTextColor: 'cellInk',
  HeaderFill: 'headFill',
  // A weight saved as a switch (the builder's "Summary weight" is bold or normal).
  TextWeight: 'bold',
  // The box of a table or a cart.
  BodyHeight: 'height',
};

/** The beginning of a property name names the part it belongs to. */
const PART: ReadonlyArray<[string, string]> = [
  ['numpadFocused', 'keyFocused'],
  ['numpadKey', 'key'],
  ['customButton1', 'button'],
  ['customButton2', 'button2'],
  ['customButton3', 'button3'],
  ['customButton4', 'button4'],
  ['cartColumn1', 'col1'],
  ['cartColumn2', 'col2'],
  ['cartColumn3', 'col3'],
  ['cartColumn4', 'col4'],
  ['cartColumn5', 'col5'],
  ['qtyIncrease', 'stepUp'],
  ['qtyDecrease', 'stepDown'],
  ['cardBody', 'cardBody'],
  ['header', 'header'],
  ['supporting', 'supporting'],
  ['badge', 'badge'],
  ['footer', 'footer'],
  ['summary', 'summary'],
  ['grid', 'grid'],
  ['image', 'image'],
  ['ticket', 'ticket'],
  ['rowSupporting', 'rowSupporting'],
  ['row', 'row'],
  ['shape', 'body'],
  ['dock', 'dock'],
  ['cardButton', 'cardButton'],
  ['focusedCard', 'focusedCard'],
  ['focusedText', 'focusedText'],
  ['plot', 'plot'],
  ['table', 'table'],
  // field10 before field1: the longer name is tried first.
  ...Array.from({ length: 12 }, (_, index): [string, string] => ['field' + (12 - index), 'field' + (12 - index)]),
];

/** Properties that name one look on their own (they have no part in their name). */
const WHOLE: Readonly<Record<string, LookTarget>> = {
  backgroundColor: { part: 'body', style: 'fill' },
  labelColor: { part: 'body', style: 'ink' },
  textSize: { part: 'body', style: 'size' },
  labelAlignment: { part: 'body', style: 'align' },
  headerBold: { part: 'body', style: 'bold' },
  cardPadding: { part: 'cardBody', style: 'pad' },
  summary2TextSize: { part: 'summary2', style: 'size' },
  summary2TextColor: { part: 'summary2', style: 'ink' },
  borderColor: { part: 'body', style: 'border' },
  borderWidth: { part: 'body', style: 'borderWidth' },
  radius: { part: 'body', style: 'radius' },
  shadow: { part: 'body', style: 'shadow' },
  wrapText: { part: 'body', style: 'wrap' },
  shapeFill: { part: 'body', style: 'fill' },
  iconFillColor: { part: 'icon', style: 'fill' },
  mapBackground: { part: 'map', style: 'fill' },
  gridBackgroundColor: { part: 'grid', style: 'fill' },
  selectedCardColor: { part: 'chosen', style: 'fill' },
  selectedRowColor: { part: 'chosen', style: 'fill' },
  selectedTabColor: { part: 'chosen', style: 'fill' },
  tabColor: { part: 'tab', style: 'fill' },
  chartColor1: { part: 'series1', style: 'fill' },
  chartColor2: { part: 'series2', style: 'fill' },
  chartColor3: { part: 'series3', style: 'fill' },
  chartColor4: { part: 'series4', style: 'fill' },
  chartColor5: { part: 'series5', style: 'fill' },
  chartColor6: { part: 'series6', style: 'fill' },
  discountValue: { part: 'discount', style: 'ink' },
  subtotalValue: { part: 'subtotal', style: 'ink' },
  taxValue: { part: 'tax', style: 'ink' },
  totalValue: { part: 'total', style: 'ink' },
};

/** What a property of a component type really changes, when it is not a look. */
const BEHAVIOUR: Readonly<Record<string, readonly string[]>> = {
  smart_container: ['layoutContainer', 'pageIndex'],
  smart_text: ['textSource', 'boundField', 'defaultValue', 'keypad', 'displayMode', 'mandatory', 'maskInput', 'placeholder'],
  smart_label: ['label', 'textSource'],
  smart_button: ['label', 'iconId', 'iconFillColor', 'visible'],
  smart_icon: ['iconId', 'iconFillColor'],
  // imageFill is how the image fits its box (fit, fill, stretch), never a colour.
  smart_image: ['imageSource', 'imageShape', 'imagePlacement', 'imageIcon', 'imageSourceMode', 'imageFill', 'imageRadius', 'textSource'],
  smart_card_grid: ['objectApiName', 'collectionFormula', 'filterFormula', 'textSource', 'cardValue', 'cardDescription',
    'imageSource', 'cardsPerRow', 'cardsPerColumn', 'gap', 'selectionMode', 'emptyText', 'visualStyle',
    'imagePlacement', 'imageShape', 'imageIcon', 'badgeText', 'badgeVisible', 'filterMode',
    'overlayFrosted', 'overlayBlur', 'detailsReveal',
    'customButton1Label', 'customButton1Visible', 'customButton1Shape',
    'customButton2Label', 'customButton2Visible', 'customButton2Shape'],
  smart_table: ['objectApiName', 'collectionFormula', 'filterFormula', 'tableColumns', 'rowHeight', 'emptyText',
    'customButton1Display', 'customButton2Display', 'customButton3Display', 'customButton4Display',
    'sortField', 'sortDirection', 'tableShowWhen', 'columnVisibility', 'filters', 'filterLogic', 'tableSort',
    ...Array.from({ length: 8 }, (_, index) => ['Source', 'Header', 'Align', 'Color'].map(part => 'column' + (index + 1) + part)).flat(),
    'customButton1Label', 'customButton2Label', 'customButton3Label', 'customButton4Label'],
  smart_cart: ['objectApiName', 'filterFormula', 'cartColumn1Header', 'cartColumn2Header', 'cartColumn3Header',
    'cartColumn4Header', 'cartColumn5Header', 'cartSupportingSource', 'cartColumn1Header', 'subtotalLabel',
    'discountLabel', 'taxLabel', 'totalLabel', 'subtotalValue', 'discountValue', 'taxValue', 'totalValue',
    'emptyText', 'qtyIncreaseVisible', 'qtyDecreaseVisible',
    // The look of the table box and the buttons of a row.
    'imageSource', 'imageHeight', 'tableBackgroundColor', 'tableBorderColor', 'tableRadius', 'headerBoxHeight',
    'textSource', 'customButton1Label', 'customButton1Visible', 'customButton2Label', 'customButton2Visible',
    'customButton1Fill', 'customButton1TextColor', 'customButton1Radius', 'customButton1Height',
    'customButton2Fill', 'customButton2TextColor', 'customButton2Radius', 'customButton2Height',
    'cartColumn1Alignment', 'cartColumn2Alignment', 'cartColumn3Alignment', 'cartColumn4Alignment',
    'cartColumn5Alignment', 'column2Source', 'column3Source', 'column4Source', 'column5Source',
    'cardsPerRow', 'columnVisibility',
    'cartColumn1Width', 'cartColumn2Width', 'cartColumn3Width', 'cartColumn4Width', 'cartColumn5Width'],
  smart_search: ['boundField', 'placeholder', 'keypad', 'maskInput', 'searchMinChars'],
  smart_selector: ['boundField', 'selectorOptionsFormula', 'selectorOptions', 'selectorMultiSelect',
    'selectorPicklistField', 'displayMode', 'mandatory', 'placeholder', 'label'],
  smart_lookup: ['boundField', 'objectApiName', 'selectorPicklistField', 'placeholder'],
  smart_toggle: ['boundField', 'label'],
  smart_tabs: ['collectionFormula', 'tabs', 'tabCount', 'tabIndex', 'tabWidth', 'tabHeight', 'tabShape', 'tabAlign',
    'defaultValue', 'textSource'],
  smart_multipage: ['tabs', 'multiPageActive', 'multiPageTabBar', 'multiPageTabStyle', 'multiPageTabShape',
    'multiPageTabSize', 'multiPageTabAlign', 'multiPageIconColor', 'multiPageSelectedIconColor',
    'multiPageVisible', 'pageIndex', 'pageKey'],
  smart_id_card: ['objectApiName', 'field1Source', 'field1Label', 'field2Source', 'field2Label',
    'field3Source', 'field3Label', 'field4Source', 'field4Label', 'idCardFieldCount',
    'imageSource', 'imageHeight', 'cardsPerRow', 'cardsPerColumn', 'gap', 'headerBoxHeight',
    'idCardLabelColor', 'idCardLabelSize', 'badgeText', 'badgeVisible', 'selectionMode', 'textSource'],
  smart_ticket_board: ['objectApiName', 'filterFormula', 'ticketGroupField', 'ticketTitle', 'ticketTime',
    'ticketSection', 'ticketLinesOnCard', 'ticketLineTaps', 'ticketHideDone', 'ticketSelected',
    'column2Source', 'column3Source', 'column4Source', 'column2Header', 'column3Header', 'column4Header',
    'rowSupportingSource', 'badgeText', 'badgeVisible', 'cardDescription', 'textSource',
    'ticketColumnWidth', 'ticketMaxHeight', 'ticketLineVisible', 'customButton1Label', 'customButton2Label', 'emptyText'],
  smart_chart: ['objectApiName', 'labelField', 'badgeFormula', 'chartType', 'chartValuePrefix', 'chartDecimals',
    'chartDays', 'chartMaxItems', 'chartShowGrid', 'chartShowValues', 'chartShowLegend'],
  smart_dock: ['dockIconSize', 'dockActiveItem', 'dockItemCount', 'label', 'dockMagnify', 'numpadFocusedFill',
    ...Array.from({ length: 12 }, (_, index) => ['Label', 'Icon', 'Visible'].map(part => 'dockItem' + (index + 1) + part)).flat()],
  smart_spacemap: ['objectApiName', 'labelField', 'xField', 'yField', 'shapeField', 'colourFormula', 'badgeFormula',
    'widthField', 'heightField', 'rotationField', 'subLabelField', 'mapMode'],
  smart_qr: ['textSource', 'imageSource', 'defaultValue'],
};

/** Properties every component may hold that change the page, not the component. */
const DATA = new Set([
  'objectApiName', 'collectionFormula', 'filterFormula', 'visibleFormula', 'disabledFormula', 'actionFlows',
  'navigatorName', 'layoutParentId', 'pageIcon', 'pageKey', 'autoRecordScope', 'visualStyle', 'libraryComponentId',
  'filters', 'filterLogic', 'recordMode',
]);

/**
 * Behaviours the component's list above names (or the builder has) that the plain React component does not
 * do yet. They are reported as "not implemented", never as a working behaviour.
 */
const NOT_YET: Readonly<Record<string, readonly string[]>> = {
  smart_text: ['keypad', 'displayMode', 'mandatory', 'maskInput'],
  smart_image: ['imageShape', 'imageIcon', 'imageSourceMode'],
  smart_card_grid: ['imageShape', 'imageIcon', 'customButton1Shape', 'customButton2Shape'],
  smart_table: ['customButton1Display', 'customButton2Display', 'customButton3Display', 'customButton4Display',
    'sortField', 'sortDirection', 'tableShowWhen'],
  smart_search: ['keypad', 'maskInput'],
  smart_selector: ['selectorMultiSelect', 'displayMode', 'mandatory'],
  smart_tabs: ['tabShape', 'tabAlign'],
  smart_multipage: ['multiPageTabStyle', 'multiPageTabShape', 'multiPageTabSize', 'multiPageTabAlign',
    'multiPageIconColor', 'multiPageSelectedIconColor', 'multiPageVisible'],
  smart_ticket_board: ['ticketTitle', 'ticketSection', 'ticketLinesOnCard', 'ticketLineTaps', 'ticketHideDone', 'ticketSelected'],
  smart_chart: ['chartDays', 'chartMaxItems', 'chartShowGrid', 'chartShowValues', 'chartShowLegend'],
  smart_dock: ['dockMagnify', 'numpadFocusedFill'],
  smart_spacemap: ['shapeField'],
};

/**
 * Properties the builder saves on every component that a Smart component does not draw: the generic
 * "Component Properties" of the builder, which only the old non-Smart components read.
 */
const NOT_DRAWN = new Set([
  'size', 'accentColor', 'textColor', 'glassBlur', 'opacity', 'padding', 'align',
  'desktopColumns', 'tabletColumns', 'mobileColumns', 'fieldApiName', 'actionFlowApiName',
]);

/** Keys the Page Builder saves and Go has no use for, with the reason it says so. */
const IGNORED: Readonly<Record<string, string>> = {
  visualStyle: 'the reason is a look of the builder, not a value of the design',
  autoRecordScope: 'a builder setting: the converted app reads the Object itself',
  pageIcon: 'the menu of the builder (icons are not part of the app)',
  libraryComponentId: 'names the component library, not a value',
  layoutParentId: 'read by step 2, which builds the tree',
  filterMode: 'a builder setting: the grid shows the records the page gives it',
  multiPageNextTab: 'the pages of a multipage move by their tabs; no Next button is drawn',
  defaultValue: 'the page sets the value when it opens',
};

/** The shapes the page's own CSS draws (a circle, an oval, a rectangle, a rounded rectangle). */
const DRAWN_SHAPES = new Set(['shape:circle', 'shape:oval', 'shape:rectangle', 'shape:round-rectangle']);

/**
 * How a suffix of a property name names a look, for a property the catalog has: the catalog's kind
 * of control and the end of the name decide. Longest names first.
 */
const GENERIC: ReadonlyArray<[string, string, CatalogControl]> = [
  ['BackgroundColor', 'fill', 'color'], ['BodyColor', 'fill', 'color'], ['Fill', 'fill', 'color'],
  ['TextColor', 'ink', 'color'], ['LabelColor', 'ink', 'color'], ['BorderColor', 'border', 'color'],
  ['Color', 'ink', 'color'],
  ['Radius', 'radius', 'number'], ['TextSize', 'size', 'number'], ['Height', 'height', 'number'],
  ['Width', 'width', 'number'], ['Padding', 'pad', 'number'],
  ['TextWeight', 'bold', 'boolean'], ['Bold', 'bold', 'boolean'], ['WrapText', 'wrap', 'boolean'],
  ['Alignment', 'align', 'align'], ['Shadow', 'shadow', 'shadow'],
];

/** Sizes of the cards and boxes a grid works out itself: a layout, not a look. */
const SIZING = new Set(['cardWidth', 'cardMinWidth', 'cardMinHeight', 'focusedCardWidth', 'focusedCardHeight']);

/** The catalog of the builder for one key of one component type, or undefined. */
export const catalogEntry = (library: string, key: string) => GO_CATALOG[library]?.[key];

/** The part and look a property saves, or null when it saves no look. */
export function lookOf(key: string, control?: CatalogControl): LookTarget | null {
  // The size of a card or box is worked out by the grid: a layout, not a look.
  if (SIZING.has(key)) return null;
  const whole = WHOLE[key];
  if (whole) return whole;
  for (const [prefix, part] of PART) {
    if (!key.startsWith(prefix) || key.length === prefix.length) continue;
    const style = STYLE[key.slice(prefix.length)];
    if (style) return { part, style };
  }
  // A Style whose part is not in its name belongs to the component itself.
  const style = STYLE[key];
  if (style && !key.startsWith('multiPage')) return { part: 'body', style };
  // The builder's catalog says the key is a colour, a number, a shadow…: the end of its name says which look.
  if (control) {
    for (const [suffix, kind, wanted] of GENERIC) {
      if (control !== wanted || !key.endsWith(suffix) || key.length === suffix.length) continue;
      const rest = key.slice(0, key.length - suffix.length);
      // `cartColumn1Cell` + `Fill`: the part reads like the name; a digit-only end names no part.
      if (/^\d+$/.test(rest)) continue;
      return { part: rest, style: kind };
    }
  }
  return null;
}

/** A saved gradient companion ('180:#2b3d55:#101a28', see fillGradient.mjs in the
 * web component libraries) as CSS, or null. It sits beside the flat fill key and wins. */
export function fillGradientCss(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const match = /^(180|135|90|45):(#[0-9a-f]{6}):(#[0-9a-f]{6})$/i.exec(raw.trim());
  return match ? 'linear-gradient(' + match[1] + 'deg,' + match[2]!.toLowerCase() + ',' + match[3]!.toLowerCase() + ')' : null;
}

/** The look of one key of one component type, found from the name and from the builder's catalog. */
export const lookFor = (library: string, key: string): LookTarget | null => {
  // A gradient companion paints the same part as its flat fill key.
  if (key.endsWith('Gradient')) {
    const flat = lookFor(library, key.slice(0, -'Gradient'.length));
    return flat && ['fill', 'cellFill', 'headFill'].includes(flat.style) ? flat : null;
  }
  // The value colour is the text colour of a card's title; on a text it is an input's colour and on a
  // selector the colour of its focus ring, which the plain components do not draw.
  if (key === 'defaultValueColor' && !CARD_KINDS.has(library)) return null;
  return lookOf(key, catalogEntry(library, key)?.[1]);
};

const CARD_KINDS: ReadonlySet<string> = new Set(['smart_card_grid', 'smart_id_card', 'smart_image']);

/** The CSS custom property a look becomes: `header` + `fill` → `--go-header-fill`. */
export const varName = (target: LookTarget): string => '--go-' + target.part + '-' + target.style;

/** True for a value that can be a CSS value (a formula cannot). */
export const isLiteral = (value: unknown): boolean =>
  (typeof value === 'string' && value !== '' && !value.trim().startsWith('=')) ||
  typeof value === 'number' || typeof value === 'boolean';

/**
 * The properties of a component as the builder draws them: what the design saved, and for every
 * property of the builder's catalog that the design does not have at all, the value the builder draws.
 * A value the design saved as blank stays blank: the builder saves a blank on purpose (a button with an
 * icon has no Label alignment) and draws it as it is.
 */
export function effectiveProperties(component: GoComponent): Record<string, unknown> {
  const out: Record<string, unknown> = { ...component.properties };
  const catalog = GO_CATALOG[component.library];
  if (!catalog) return out;
  for (const [key, entry] of Object.entries(catalog)) {
    if (entry.length < 3 || (out[key] !== undefined && out[key] !== null)) continue;
    out[key] = entry[2];
  }
  // A button with an icon draws its text on the left with the icon beside it: its alignment stays blank.
  const shape = typeof component.properties.shapeId === 'string' ? component.properties.shapeId.trim() : '';
  if (component.library === 'smart_button' && shape && !shape.startsWith('shape:') && component.properties.labelAlignment === undefined)
    out.labelAlignment = '';
  return out;
}

/** The builder's default of a property of a component type (undefined: it has none). */
export const defaultOf = (library: string, key: string): unknown => {
  const entry = catalogEntry(library, key);
  return entry && entry.length === 3 ? entry[2] : undefined;
};

/** Everything the plain app's stylesheet and components read: names of CSS custom properties. */
export type GoDrawn = ReadonlySet<string>;

/** The CSS custom properties a text reads: `var(--go-header-fill, …)` → `--go-header-fill`. */
export function drawnVariables(...texts: string[]): Set<string> {
  const names = new Set<string>();
  for (const text of texts) for (const match of text.matchAll(/var\((--go-[A-Za-z0-9]+-[A-Za-z0-9]+)/g)) names.add(match[1]!);
  return names;
}

/** What the generated app does with one key of one component. */
export function useOf(component: GoComponent, key: string, drawn?: GoDrawn): GoPropertyUse {
  const base = { component: component.library, property: key };
  const value = component.properties[key];
  const library = component.library;
  if (key === 'x' || key === 'y' || key === 'width' || key === 'height')
    return { ...base, used: 'layout', effect: 'the place and size of the component' };
  const behaviour = BEHAVIOUR[library];
  if (!behaviour)
    return { ...base, used: 'not implemented', effect: 'the component is not converted yet: the plain app draws a grey box for it' };
  const pending = NOT_YET[library]?.includes(key);
  // A border width the design saves is drawn for every component (0 takes the border
  // away); with none saved the builder draws 1px whenever a border colour is set.
  if (key === 'borderWidth')
    return { ...base, used: 'css', effect: BODY_LOOKS.borderWidth! };
  // The shape of the component: the page's CSS draws four of them; the others are masks the plain app does not draw.
  if (key === 'shapeId') {
    const shape = String(value ?? '').trim().toLowerCase();
    if (library === 'smart_button' && shape && !shape.startsWith('shape:'))
      return { ...base, used: 'behaviour', effect: 'the icon drawn inside the button (copied into the app from the builder\'s icon library)' };
    if (!shape || DRAWN_SHAPES.has(shape))
      return { ...base, used: 'css', effect: 'border-radius of the shape' };
    return { ...base, used: 'not implemented', effect: 'a shape outline (' + shape + '): the plain app draws a rounded box instead' };
  }
  if (behaviour.includes(key) && !pending)
    return { ...base, used: 'behaviour', effect: 'a prop of the component' };
  if (NOT_DRAWN.has(key) && !(catalogEntry(library, key) && lookFor(library, key)))
    return { ...base, used: 'not used', effect: 'saved on every component by the builder; a Smart component does not draw it there either' };
  const entry = catalogEntry(library, key);
  const look = pending ? null : lookFor(library, key);
  if (look) {
    if (!isLiteral(value))
      return { ...base, used: 'not used', effect: 'a look that is a formula: the plain app has no value for it' };
    const name = varName(look);
    const own = look.part === 'body' && (look.style in BODY_LOOKS);
    if (own || !drawn || drawn.has(name)) return { ...base, used: 'css', effect: own ? BODY_LOOKS[look.style]! : name };
    return { ...base, used: 'not implemented', effect: 'look kept as ' + name + ': no part of the plain app draws it yet' };
  }
  if (pending) return { ...base, used: 'not implemented', effect: 'behaviour not implemented yet: the plain component does not do it' };
  if (DATA.has(key)) return { ...base, used: 'data', effect: 'read by the page logic' };
  if (IGNORED[key]) return { ...base, used: 'not used', effect: IGNORED[key]! };
  if (entry) {
    const kind = entry[1] === 'data' ? 'a formula or binding' : 'a ' + (entry[1] === 'choice' ? 'choice' : entry[1] === 'boolean' ? 'switch' : 'value');
    return { ...base, used: 'not implemented', effect: 'behaviour not implemented yet: ' + kind + ' the plain component does not use' };
  }
  return { ...base, used: 'not used', effect: 'not in the builder\'s property catalog for this component' };
}

/** The CSS a look of the component's own box becomes (it has no custom property). */
const BODY_LOOKS: Readonly<Record<string, string>> = {
  fill: 'background of the component', ink: 'text colour of the component', size: 'font size of the component',
  align: 'text alignment of the component', radius: 'border-radius of the component', bold: 'font weight of the component',
  shadow: 'box-shadow of the component', wrap: 'white-space of the component', pad: 'padding of the component',
  border: 'border of the component (1px when a colour is set, as the builder draws it)',
  borderWidth: 'border width of the component',
};

/** Every key of every component of the file, grouped by component type and key. */
export function propertyReport(input: GoInput, drawn?: GoDrawn): GoPropertyUse[] {
  const seen = new Map<string, GoPropertyUse>();
  for (const page of input.pages) {
    for (const component of page.components) {
      for (const key of Object.keys(component.properties)) {
        const id = component.library + '|' + key;
        if (seen.has(id)) continue;
        seen.set(id, useOf(component, key, drawn));
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.component.localeCompare(b.component)
    || a.property.localeCompare(b.property));
}

/** The report as the file a developer reads: one line per property. */
export function propertyReportMd(rows: readonly GoPropertyUse[]): string {
  const unused = rows.filter(row => row.used === 'not used');
  const pending = rows.filter(row => row.used === 'not implemented');
  const lines = [
    '# What Go did with every property',
    '',
    rows.length + ' property keys of the design: ' + pending.length + ' not implemented yet (the plain app does not do it),'
      + ' ' + unused.length + ' not used (the builder does not draw them either, or they are not in its catalog).',
    '',
    '| component | property | used as | effect |',
    '| --- | --- | --- | --- |',
    ...rows.map(row => '| ' + row.component + ' | ' + row.property + ' | ' + row.used + ' | ' + row.effect + ' |')
  ];
  return lines.join('\n') + '\n';
}
