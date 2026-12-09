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
 * A key that falls in none of these is reported as "not used", with the reason. Nothing is
 * dropped without a line in the report.
 */
import type { GoComponent, GoInput, GoPropertyUse } from './types.js';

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
  imageFill: { part: 'image', style: 'fill' },
  iconFillColor: { part: 'icon', style: 'fill' },
  mapBackground: { part: 'map', style: 'fill' },
  gridBackgroundColor: { part: 'grid', style: 'fill' },
  selectedCardColor: { part: 'chosen', style: 'fill' },
  selectedRowColor: { part: 'chosen', style: 'fill' },
  selectedTabColor: { part: 'chosen', style: 'fill' },
  tabColor: { part: 'tab', style: 'fill' },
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
  smart_button: ['label', 'iconId', 'iconFillColor'],
  smart_icon: ['iconId', 'iconFillColor'],
  smart_image: ['imageSource', 'imageShape', 'imagePlacement', 'imageIcon', 'imageSourceMode'],
  smart_card_grid: ['objectApiName', 'collectionFormula', 'filterFormula', 'textSource', 'cardValue', 'cardDescription',
    'imageSource', 'cardsPerRow', 'cardsPerColumn', 'gap', 'selectionMode', 'emptyText', 'visualStyle',
    'imagePlacement', 'imageShape', 'imageIcon', 'badgeText', 'badgeVisible', 'filterMode',
    'customButton1Label', 'customButton1Visible', 'customButton1Shape',
    'customButton2Label', 'customButton2Visible', 'customButton2Shape'],
  smart_table: ['objectApiName', 'collectionFormula', 'filterFormula', 'tableColumns', 'rowHeight', 'emptyText',
    'customButton1Display', 'customButton2Display', 'customButton3Display', 'customButton4Display',
    'sortField', 'sortDirection', 'tableShowWhen', 'columnVisibility', 'filters', 'filterLogic'],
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
    'cardsPerRow'],
  smart_search: ['boundField', 'placeholder', 'keypad', 'maskInput'],
  smart_selector: ['boundField', 'selectorOptionsFormula', 'selectorOptions', 'selectorMultiSelect',
    'selectorPicklistField', 'displayMode', 'mandatory'],
  smart_lookup: ['boundField', 'objectApiName', 'selectorPicklistField'],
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
    'ticketColumnWidth', 'ticketMaxHeight', 'ticketLineVisible', 'customButton1Label', 'customButton2Label'],
  smart_chart: ['objectApiName', 'labelField', 'badgeFormula', 'chartType', 'chartValuePrefix', 'chartDecimals',
    'chartDays', 'chartMaxItems', 'chartShowGrid', 'chartShowValues', 'chartShowLegend'],
  smart_dock: ['dockIconSize', 'dockActiveItem', 'dockItemCount', 'dockItem1Label', 'dockItem2Label', 'dockItem3Label', 'dockItem4Label',
    'dockItem5Label', 'dockItem6Label', 'dockItem7Label', 'dockItem8Label', 'dockItem9Label', 'dockItem10Label',
    'dockItem1Icon', 'dockItem2Icon', 'dockItem3Icon', 'dockItem4Icon', 'dockItem5Icon', 'dockItem6Icon',
    'dockItem7Icon', 'dockItem8Icon', 'dockItem9Icon', 'dockItem10Icon', 'dockItem5Visible', 'dockItem7Visible',
    'dockItem8Visible', 'dockItem9Visible', 'dockActiveItem', 'dockMagnify', 'dockIconSize', 'label', 'numpadFocusedFill'],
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

/** Keys the Page Builder saves and Go has no use for, with the reason it says so. */
const IGNORED: Readonly<Record<string, string>> = {
  visualStyle: 'the reason is a look of the builder, not a value of the design',
  autoRecordScope: 'a builder setting: the converted app reads the Object itself',
  pageIcon: 'the menu of the builder (icons are not part of the app)',
  libraryComponentId: 'names the component library, not a value',
  layoutParentId: 'read by step 2, which builds the tree',
  shapeId: 'the shape of a container: the class of the component draws the box',
  filterMode: 'a builder setting: the grid shows the records the page gives it',
  multiPageNextTab: 'the pages of a multipage move by their tabs; no Next button is drawn',
  defaultValue: 'the page sets the value when it opens',
};


/** The part and look a property saves, or null when it saves no look. */
export function lookOf(key: string): LookTarget | null {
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
  return null;
}

/** The CSS custom property a look becomes: `header` + `fill` → `--go-header-fill`. */
export const varName = (target: LookTarget): string => '--go-' + target.part + '-' + target.style;

/** True for a value that can be a CSS value (a formula cannot). */
export const isLiteral = (value: unknown): boolean =>
  (typeof value === 'string' && value !== '' && !value.trim().startsWith('=')) ||
  typeof value === 'number' || typeof value === 'boolean';

/** What the generated app does with one key of one component. */
export function useOf(component: GoComponent, key: string): GoPropertyUse {
  const base = { component: component.library, property: key };
  const value = component.properties[key];
  if (key === 'x' || key === 'y' || key === 'width' || key === 'height')
    return { ...base, used: 'layout', effect: 'the place and size of the component' };
  // A shape name that is not a shape is an icon drawn inside the button.
  if (key === 'shapeId' && !/^shape:/.test(String(value ?? '')))
    return { ...base, used: 'not used', effect: 'an icon inside the button: the plain app draws no icon there yet' };
  const behaviour = BEHAVIOUR[component.library] ?? [];
  if (behaviour.includes(key))
    return { ...base, used: 'behaviour', effect: 'a prop of the component' };
  const look = lookOf(key);
  if (look) {
    if (!isLiteral(value))
      return { ...base, used: 'not used', effect: 'a look that is a formula: the plain app has no value for it' };
    return { ...base, used: 'css', effect: varName(look) };
  }
  if (DATA.has(key)) return { ...base, used: 'data', effect: 'read by the page logic' };
  return { ...base, used: 'not used', effect: IGNORED[key] ?? 'no plain React version of this setting' };
}

/** Every key of every component of the file, grouped by component type and key. */
export function propertyReport(input: GoInput): GoPropertyUse[] {
  const seen = new Map<string, GoPropertyUse>();
  for (const page of input.pages) {
    for (const component of page.components) {
      for (const key of Object.keys(component.properties)) {
        const id = component.library + '|' + key;
        if (seen.has(id)) continue;
        seen.set(id, useOf(component, key));
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.component.localeCompare(b.component)
    || a.property.localeCompare(b.property));
}

/** The report as the file a developer reads: one line per property. */
export function propertyReportMd(rows: readonly GoPropertyUse[]): string {
  const byComponent = new Map<string, GoPropertyUse[]>();
  for (const row of rows) {
    const list = byComponent.get(row.component) ?? [];
    list.push(row);
    byComponent.set(row.component, list);
  }
  const unused = rows.filter(row => row.used === 'not used');
  const lines = [
    '# What Go did with every property',
    '',
    rows.length + ' property keys of the design, ' + unused.length + ' of them not used.',
    '',
    '| component | property | used as | effect |',
    '| --- | --- | --- | --- |',
    ...rows.map(row => '| ' + row.component + ' | ' + row.property + ' | ' + row.used + ' | ' + row.effect + ' |')
  ];
  return lines.join('\n') + '\n';
}
