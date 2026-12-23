// On-screen comparison, published app against GO: every component with each
// of its settings changed, one box per setting, the same input for both.
import { convertApp } from '../../go-converter/converter.mjs';
import { NO_EFFECT, DATA_SETTINGS, platformSettings } from '../ui-parity.mjs';

export const PAGE_WIDTH = 1900;
const PAGE_HEIGHT = 2600;
// Need a camera, a video file or a second screen: not compared here.
export const SKIPPED_TYPES = ['smart_scanner', 'smart_video', 'smart_paired_screens', 'smart_report_builder'];

const field = (apiName, dataType) => ({ apiName, label: apiName, dataType });
export const OBJECT = { apiName: 'Item', label: 'Item', fields: [field('Name', 'Text'), field('Price', 'Number'),
  field('Quantity', 'Number'), field('LineTotal', 'Number'), field('Note', 'Text'), field('Status', 'Text'),
  field('X', 'Number'), field('Y', 'Number'), field('W', 'Number'), field('H', 'Number')] };
export const ROWS = [
  { Id: 'r1', Name: 'Flat White', Price: 3.2, Quantity: 2, LineTotal: 6.4, Note: 'Oat milk', Status: 'New', X: 10, Y: 10, W: 90, H: 60 },
  { Id: 'r2', Name: 'Chicken Wrap', Price: 7.95, Quantity: 1, LineTotal: 7.95, Note: 'No sauce', Status: 'Ready', X: 130, Y: 20, W: 90, H: 60 },
  { Id: 'r3', Name: 'Green Tea', Price: 2.1, Quantity: 3, LineTotal: 6.3, Note: '', Status: 'New', X: 60, Y: 110, W: 90, H: 60 }];
const flow = { actionType: 'Formula', formula: 'INFOSCREEN("ok")' };
const flows = (...events) => ({ actionFlows: Object.fromEntries(events.map((event) => [event, flow])) });
const list = { objectApiName: 'Item', textSource: '=@Item.Name' };
const card = { ...list, cardDescription: '=@Item.Note', cardValue: '=@Item.Price', cardButtonText: 'Add', badgeText: 'New',
  customButton1Label: '+', customButton2Label: '-', customButton1Visible: true, customButton2Visible: true,
  cardsPerRow: 2, cardsPerColumn: 1, ...flows('click', 'customButton1', 'customButton2') };

// type -> box size and the settings every box of that type starts with.
export const BASE = {
  smart_button: [200, 70, { label: 'Take Payment', iconId: 'home', ...flows('click') }],
  smart_label: [200, 60, { label: 'Order total' }],
  smart_text: [220, 60, { label: 'Phone number', readonly: false }],
  smart_textbox: [260, 80, { label: 'Customer', ...list }],
  smart_toggle: [110, 60, { defaultCheck: true }],
  smart_icon: [90, 90, { iconId: 'home' }],
  smart_image: [220, 200, { textSource: 'Tea', badgeText: 'New', imageHeight: 120 }],
  smart_container: [220, 120, {}],
  smart_selector: [240, 60, { ...list, label: 'Pick one' }],
  smart_lookup: [240, 60, { ...list, label: 'Find a customer' }],
  smart_search: [240, 60, { label: 'Search products' }],
  smart_tabs: [380, 70, { tabs: ['All', 'Tables', 'Online'] }],
  smart_navigation: [380, 80, { ...list }],
  smart_card_grid: [460, 300, card],
  // A profile card has a name, one line under it and a badge; no price or buttons.
  smart_profile_grid: [460, 300, { ...list, cardDescription: '=@Item.Note', badgeText: 'New', cardsPerRow: 2,
    cardsPerColumn: 1, ...flows('click') }],
  smart_id_card: [460, 260, { ...list, badgeText: 'New', cardsPerRow: 1, cardsPerColumn: 1, field1Label: 'Note',
    field1Source: '=@Item.Note', field2Label: 'Price', field2Source: '=@Item.Price' }],
  smart_cart: [460, 480, { ...list, label: 'Order', column2Source: '=@Item.Price', column3Source: '=@Item.Quantity',
    column4Source: '=@Item.Price', column5Source: '=@Item.LineTotal', rowSupportingSource: '=@Item.Note',
    subtotalValue: 20.65, discountValue: 0, taxValue: 4.13, totalValue: 24.78,
    ...flows('qtyIcon', 'customButton1', 'customButton2') }],
  smart_table: [460, 240, { objectApiName: 'Item', tableColumns: 'Name,Price,Quantity', customButton1Visible: true,
    customButton1Label: 'View', ...flows('customButton1') }],
  smart_line_items: [300, 260, { ...list, column2Source: '=@Item.LineTotal' }],
  smart_ticket_board: [460, 320, { ...list, ticketGroupField: 'Status', ticketTitle: '=@Item.Status',
    column2Source: '=@Item.Quantity', rowSupportingSource: '=@Item.Note' }],
  smart_chart: [380, 260, { ...list, column2Source: '=@Item.LineTotal' }],
  smart_calendar: [620, 420, { defaultValue: '2026-12-23', objectApiName: 'Item' }],
  smart_numpad: [300, 420, { defaultValue: '12' }],
  smart_keyboard: [620, 260, {}],
  smart_dock: [460, 110, { dockItemCount: 3, dockItem1Label: 'Home', dockItem1Icon: 'home', dockItem2Label: 'Orders',
    dockItem2Icon: 'table', dockItem3Label: 'More', dockItem3Icon: 'search', dockItem2Badge: '3' }],
  smart_spacemap: [460, 300, { ...list, xField: 'X', yField: 'Y', widthField: 'W', heightField: 'H', labelField: 'Name' }],
  smart_qr: [180, 200, { textSource: 'https://example.com/a', label: 'Scan me' }],
  smart_multipage: [460, 160, {}],
};
// Choices of settings that are words from a list.
const WORDS = {
  iconPlacement: ['right', 'top'], imagePlacement: ['left', 'overlay'], imageFill: ['fit'], badgeAlignment: ['image-bottom-left'],
  shapeId: ['shape:oval', 'shape:round-rectangle'], navigationDirection: ['vertical'], tabOrientation: ['vertical'],
  chartType: ['line', 'donut', 'area'], calendarView: ['month', 'day'], keyboardLayout: ['numeric', 'email'],
  numpadInputMode: ['pin', 'decimal'], idCardFieldLayout: ['inline'], qtyPlacement: ['selected'], fontFamily: ['inter'],
  iconId: ['search'], displayMode: ['display'], mapBackground: ['Plain'], mapShape: ['Round'], multiPageTabStyle: ['Pills', 'Tabs'],
  imageIcon: ['home'], detailsReveal: ['selected'], lineItemsFont: ['mono'], placeholder: ['Type here'], emptyText: ['Nothing'],
};
export function valuesFor(type, key) {
  if (WORDS[key]) return WORDS[key];
  if (/Shape$/.test(key)) return ['shape:oval'];
  if (/Icon$/.test(key)) return ['search'];
  if (/Display$/.test(key)) return ['icon'];
  if (/(Color|Fill|Color\d)$/.test(key)) return ['#c2185b'];
  if (/(Bold|TextWeight)$/.test(key)) return [true, false];
  if (/(Visible|WrapText|ShowLabels|ShowIndicator|ShowGrid|ShowLegend|ShowValues|ShowHeader|ShowDateStrip|ShowEvents|Frosted|MultiSelect|Magnify|HideDone|TabBar|defaultCheck|mandatory|maskInput)$/i.test(key)) return [true, false];
  if (/(Alignment|Align)$/.test(key)) return ['center', 'right'];
  if (/Placement$/.test(key)) return ['left', 'right'];
  if (/hadow$/.test(key)) return ['large'];
  if (/TextSize$|^textSize$|LabelSize$|IconSize$/.test(key)) return [22];
  if (/Radius$|^radius$/.test(key)) return [20];
  if (/^gap$|Gap$|Padding$|^padding$/.test(key)) return [20];
  if (/Offset[XY]$/.test(key)) return [12];
  if (/(Width|Height)$/.test(key) && !['width', 'height'].includes(key)) return [70];
  if (/^borderWidth$/.test(key)) return [4];
  if (/(PerRow|PerColumn|ItemCount|inputRows|tabCount|FieldColumns|Decimals|LinesOnCard)$/.test(key)) return [2];
  if (/(Label|Header|EmptyText|emptySubtitle|Badge|Prefix|Suffix|Placeholder|^label)$/.test(key)) return ['Sample'];
  if (key === 'opacity') return [0.5];
  return [];
}

/** only: comma-separated types to compare in full; of the others just the plain component. */
export function buildCases(only) {
  const full = only === undefined ? null : new Set(only.split(','));
  const cases = [], notCompared = [];
  for (const [type, keys] of Object.entries(platformSettings())) {
    if (SKIPPED_TYPES.includes(type)) continue;
    const [w, h, base] = BASE[type];
    const add = (key, value) => cases.push({ id: `c${cases.length}`, type, key, value, w, h,
      properties: key ? { ...base, [key]: value } : base });
    add('', null);
    if (full && !full.has(type)) continue;
    for (const key of [...keys].sort()) {
      if (NO_EFFECT['*'].includes(key) || NO_EFFECT[type]?.includes(key) || DATA_SETTINGS.has(key)
        || DATA_SETTINGS.has(`${type}.${key}`) || ['actionFlows', 'width', 'height', 'visibleFormula', 'disabledFormula'].includes(key)) continue;
      const values = valuesFor(type, key);
      if (!values.length) { notCompared.push(`${type}.${key}`); continue; }
      for (const value of values) add(key, value);
    }
  }
  // Shelves: boxes of one type side by side, a new page when full.
  let page = 0, x = 10, y = 10, shelf = 0;
  for (const item of cases) {
    if (x + item.w + 10 > PAGE_WIDTH) { x = 10; y += shelf + 14; shelf = 0; }
    if (y + item.h + 10 > PAGE_HEIGHT) { page += 1; x = 10; y = 10; shelf = 0; }
    Object.assign(item, { page, x, y });
    x += item.w + 14; shelf = Math.max(shelf, item.h);
  }
  return { cases, pages: page + 1, height: PAGE_HEIGHT, notCompared };
}

const component = (item) => ({ id: item.id, type: item.type, label: item.type, region: 'main', visible: true, parentId: null,
  position: { x: item.x, y: item.y, width: item.w, height: item.h }, properties: item.properties });
export function goPackage({ cases, pages, height }) {
  const input = { app: { apiName: 'compare', label: 'Compare', homePages: [{ pageApiName: 'sheet_0' }] } };
  for (let page = 0; page < pages; page += 1) {
    const own = cases.filter((item) => item.page === page);
    const kids = own.filter((item) => item.type === 'smart_multipage').flatMap((item) => ['One', 'Two'].map((label, index) => ({
      ...component({ ...item, id: `${item.id}t${index}`, type: 'smart_container', x: 0, y: 0, properties: {} }), label, parentId: item.id })));
    input[`sheet_${page}.Desktop`] = { apiName: `sheet_${page}`, label: `Sheet ${page}`, pageType: 'App Page', layoutMode: 'free-canvas',
      template: 'one-region', canvasWidth: PAGE_WIDTH, canvasHeight: height, canvasFillColor: '#ffffff', devices: ['Desktop'],
      status: 'Active', components: [...own.map(component), ...kids] };
  }
  const result = convertApp(input, { memory: true, version: 1 });
  if (result.status === 'blocked') throw new Error(JSON.stringify(result.report.unsupportedGrouped ?? result.report.unsupported).slice(0, 2000));
  return result.packages;
}

/** What the GO server would send: only plain @Item.Field formulas are used. */
export function goPageData(packages) {
  const data = {};
  const read = (binding, row) => {
    const node = binding.expression ?? binding.reference;
    if (node?.kind !== 'reference') throw new Error('the comparison uses only plain field formulas');
    return row[node.path.at(-1)] ?? null;
  };
  for (const query of packages.data.queries)
    for (const key of query.bindings.filter((name) => name.split('/').length === 2)) {
      const rows = ROWS.map((row) => ({ ...row }));
      for (const [name, binding] of Object.entries(packages.functions.bindings)) {
        if (!name.startsWith(`${key}/`) || !['expression', 'data-reference'].includes(binding.kind)) continue;
        if (binding.scope === 'row') rows.forEach((row, index) => {
          row.__props = { ...row.__props, [name.split('/')[2]]: read(binding, ROWS[index]) };
        });
        else {
          data[name] = read(binding, ROWS[0]);
          if (binding.scope) data[`${key}/@${binding.scope}`] = data[name];
        }
      }
      data[key] = { Records: rows, Total: rows.length };
    }
  return data;
}
