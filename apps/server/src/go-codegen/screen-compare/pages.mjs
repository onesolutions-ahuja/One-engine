// Whole made-up pages, drawn by the published app and by GO at several screen
// sizes. They cover how parts sit on a page: places, sizes, nesting, layers,
// tabs, hidden parts, templates with regions, and pages longer than the screen.
import { BASE } from './cases.mjs';

export const SCREENS = [[1280, 800], [1920, 1080], [1024, 768], [820, 1180], [390, 844]];

const part = (id, type, x, y, width, height, properties = {}, extra = {}) => ({
  id, type: `Custom:${type}`, label: extra.label ?? type, region: extra.region ?? 'main', visible: extra.visible ?? true,
  ...(extra.parentId ? { parentId: extra.parentId } : {}),
  ...(x === null ? {} : { position: { x, y, width, height } }), properties: { ...(BASE[type]?.[2] ?? {}), ...properties },
});
const canvas = (canvasWidth, canvasHeight, canvasFillColor, components) =>
  ({ layoutMode: 'free-canvas', template: 'one-region', canvasWidth, canvasHeight, canvasFillColor, components });
const template = (name, components, extra = {}) =>
  ({ layoutMode: 'template', template: name, canvasWidth: 1280, canvasHeight: 800, components, ...extra });
const box = (id, x, y, w, h, properties, extra) => part(id, 'smart_container', x, y, w, h, properties, extra);
const label = (id, x, y, text, properties, extra) => part(id, 'smart_label', x, y, 180, 40, { label: text, ...properties }, extra);

// What the server answers a report list with.
export const REPORT_LIST = {
  reports: Array.from({ length: 14 }, (_, index) => ({
    name: `Report${index}`, label: ['Allergen matrix', 'Data export - Customers', 'End of day', 'Monthly - Staff hours payroll export'][index % 4],
    description: '', inputs: [], folder: index % 3 ? 'Sales' : '', visibility: index % 5 ? 'app' : 'private', ownerId: '1',
    ownerName: index % 7 === 6 ? '' : 'owner@example.com', isOwner: true, canEdit: index % 6 !== 5, updatedAt: '' })),
  folders: ['Purchase', 'Sales'], canManage: true, canCreate: true, canBuild: true,
};

const regions = (prefix) => [
  label(`${prefix}h`, null, 0, 'Heading', { textSize: 24 }, { region: 'header' }),
  part(`${prefix}b`, 'smart_button', null, 0, 0, 0, {}, { region: 'header' }),
  part(`${prefix}g`, 'smart_card_grid', null),
  part(`${prefix}t`, 'smart_table', null, 0, 0, 0, { layoutStyle: { height: 260 } }),
  part(`${prefix}x`, 'smart_textbox', null, 0, 0, 0, { layoutStyle: { width: 300, margin: 12 } }),
  part(`${prefix}c`, 'smart_cart', null, 0, 0, 0, {}, { region: 'sidebar' }),
  part(`${prefix}s`, 'smart_button', null, 0, 0, 0, { label: 'Pay' }, { region: 'sidebar' }),
];

export const PAGES = {
  // Maps being edited, and tables wider than their place.
  wide: canvas(1280, 800, '#ffffff', [
    part('w1', 'smart_spacemap', 20, 20, 460, 300, { mapMode: 'Edit', mapBackground: 'Grid' }),
    part('w2', 'smart_spacemap', 500, 20, 460, 300, { mapMode: 'Edit', mapBackground: 'Grid', gridSize: 20 }),
    part('w3', 'smart_table', 20, 340, 240, 300),
    part('w4', 'smart_table', 280, 340, 240, 130),
    part('w5', 'smart_table', 540, 340, 300, 300, { rowWidth: 500 }),
  ]),
  till: canvas(1280, 800, '#f2f4f8', [
    label('t1', 20, 16, 'Shop till', { textSize: 24, headerBold: true }),
    part('t2', 'smart_search', 220, 14, 420, 48),
    part('t3', 'smart_tabs', 20, 76, 800, 56),
    part('t4', 'smart_card_grid', 20, 140, 800, 540),
    part('t5', 'smart_cart', 840, 16, 420, 664),
    part('t6', 'smart_dock', 20, 696, 800, 92),
    part('t7', 'smart_button', 840, 696, 420, 88, { label: 'Take Payment' }),
  ]),
  tabs: canvas(1366, 768, '#ffffff', [
    part('m1', 'smart_multipage', 0, 0, 1366, 768),
    box('m2', 0, 0, 1366, 768, {}, { parentId: 'm1', label: 'Sales' }),
    box('m3', 0, 0, 1366, 768, {}, { parentId: 'm1', label: 'Stock' }),
    part('m4', 'smart_table', 24, 24, 860, 420, {}, { parentId: 'm2' }),
    part('m5', 'smart_chart', 910, 24, 420, 420, {}, { parentId: 'm2' }),
    box('m6', 24, 470, 860, 200, { backgroundColor: '#fff4e5', radius: 24, borderColor: '#f59e0b' }, { parentId: 'm2' }),
    label('m7', 20, 20, 'In a box in a tab', {}, { parentId: 'm6' }),
    part('m8', 'smart_button', 20, 90, 200, 60, {}, { parentId: 'm6' }),
    part('m9', 'smart_table', 0, 0, 400, 300, {}, { parentId: 'm3' }),
  ]),
  nested: canvas(1000, 700, '#e8edf5', [
    box('n1', 40, 40, 500, 420, { backgroundColor: '#ffffff', radius: 20, shadow: 'large', borderColor: '#c2185b' }),
    box('n2', 30, 30, 300, 260, { backgroundColor: '#dbeafe', radius: 12 }, { parentId: 'n1' }),
    part('n3', 'smart_button', 20, 20, 200, 60, {}, { parentId: 'n2' }),
    // Sticks out of its box on two sides.
    part('n4', 'smart_button', 220, 210, 160, 60, { label: 'Outside' }, { parentId: 'n2' }),
    part('n5', 'smart_image', 300, 240, 240, 220, {}, { parentId: 'n1' }),
    // Layers: the first of the list lies on top.
    part('n6', 'smart_label', 600, 60, 200, 80, { label: 'On top', backgroundColor: '#fde047', layoutStyle: { zIndex: 5 } }),
    part('n7', 'smart_label', 640, 100, 200, 80, { label: 'Below', backgroundColor: '#86efac' }),
    part('n8', 'smart_label', 600, 220, 200, 60, { label: 'Never shown' }, { visible: false }),
    part('n9', 'smart_label', 600, 220, 200, 60, { label: 'Hidden', layoutStyle: { hidden: true } }),
    // Partly off the page.
    part('n10', 'smart_button', 880, 600, 240, 160, { label: 'Over the edge' }),
    part('n11', 'smart_text', 600, 300, 260, 60),
    part('n12', 'smart_selector', 600, 380, 260, 60),
    part('n13', 'smart_label', 600, 470, 200, 60, { label: 'Moved', backgroundColor: '#fecaca',
      layoutStyle: { left: 640, top: 500, width: 220, height: 70, opacity: 60 } }),
  ]),
  // Boxes that set nothing themselves take the look of the tab page round them;
  // a shadow stops at the edge of the page; tabs that do not fit get an arrow.
  inherit: canvas(1366, 768, '#ffffff', [
    part('i1', 'smart_multipage', 0, 0, 1366, 768, { borderColor: '#0f766e', borderWidth: 3, radius: 24, backgroundColor: '#eef0f3', multiPageTabBar: false }),
    { ...box('i2', 0, 0, 1366, 768, {}, { parentId: 'i1', label: 'One' }), properties: { layoutContainer: true } },
    { ...box('i3', 60, 60, 500, 300, {}, { parentId: 'i2' }), properties: { layoutContainer: true, backgroundColor: '#ffffff' } },
    { ...box('i4', 40, 40, 300, 160, {}, { parentId: 'i3' }), properties: { layoutContainer: true, backgroundColor: '#fde68a', borderColor: '#b45309', radius: 4 } },
    part('i5', 'smart_tabs', 620, 60, 260, 56, { backgroundColor: '#eef0f3' }, { parentId: 'i2' }),
    part('i6', 'smart_card_grid', 620, 160, 700, 420, { imageShape: 'shape:rounded', imagePlacement: 'top', imageHeight: 76, imageBackgroundColor: '#93a9c4' }, { parentId: 'i2' }),
  ]),
  shadow: canvas(1366, 768, '#f2f2f7', [
    box('w1', 0, 0, 1366, 768, { backgroundColor: '#f2f2f7', shadow: 'large', radius: 0 }),
  ]),
  reports: canvas(1366, 768, '#ffffff', [
    part('r1', 'smart_report_builder', 20, 20, 1300, 700, { backgroundColor: '#ffffff', borderColor: '#000000', headerTextColor: '#1d1d1f', radius: 14, rowHeight: 64, tableRadius: 8 }),
  ]),
  popup: canvas(1366, 768, '#dbeafe', [
    box('q1', 0, 0, 1366, 768, { backgroundColor: '#dbeafe', radius: 0 }),
    box('q2', 283, 134, 800, 500, { layerPopup: true, backgroundColor: '#ffffff', borderColor: '#dde4ee', radius: 12 }, { parentId: 'q1' }),
    label('q3', 60, 40, 'Which one?', { textSize: 28 }, { parentId: 'q2' }),
  ]),
  long: canvas(1000, 2400, '#ffffff', [
    label('l1', 40, 30, 'Long form', { textSize: 28 }),
    ...[0, 1, 2, 3, 4, 5].flatMap((row) => [
      part(`l${row}a`, 'smart_text', 40, 120 + row * 110, 440, 70, { label: `Question ${row + 1}` }),
      part(`l${row}b`, 'smart_textbox', 520, 120 + row * 110, 440, 70)]),
    part('l8', 'smart_calendar', 40, 820, 920, 600),
    part('l9', 'smart_table', 40, 1460, 920, 400),
    part('l10', 'smart_button', 40, 2300, 920, 70),
  ]),
  phone: canvas(390, 844, '#ffffff', [
    label('p1', 16, 20, 'My orders', { textSize: 22 }),
    part('p2', 'smart_id_card', 16, 80, 358, 300),
    part('p3', 'smart_line_items', 16, 396, 358, 260),
    part('p4', 'smart_button', 16, 680, 358, 56),
    part('p5', 'smart_dock', 0, 752, 390, 92),
  ]),
  one: template('one-region', regions('o').filter((item) => item.region === 'main')),
  headed: template('header-main', regions('h').filter((item) => item.region !== 'sidebar'), { canvasFillColor: '#f2f4f8' }),
  side: template('header-main-sidebar', regions('s')),
  boxes: template('one-region', [
    box('b1', null, 0, 0, 0, { layoutStyle: { gap: 16, padding: 20, backgroundColor: '#eef2ff', borderRadius: 18 } }),
    label('b2', null, 0, 'First', {}, { parentId: 'b1' }),
    part('b3', 'smart_button', null, 0, 0, 0, {}, { parentId: 'b1' }),
    part('b4', 'smart_text', null),
    part('b5', 'smart_button', null, 0, 0, 0, { label: 'Moved', templatePlacement: { x: 40, y: 10, rotation: 0 } }),
    part('b6', 'smart_label', null, 0, 0, 0, { label: 'Hidden', layoutStyle: { hidden: true } }),
  ]),
  full: template('header-main-sidebar', regions('f').map((item) => item.id === 'fh'
    ? { ...item, properties: { ...item.properties, standalonePresentation: true } } : item)),
  rail: template('header-main-sidebar', regions('r').map((item) => item.id === 'rh'
    ? { ...item, properties: { ...item.properties, standalonePresentation: true, presentationLayout: 'rail-checkout' } } : item)
    .filter((item) => item.id !== 'rc')),
};
export const pageList = () => Object.entries(PAGES).map(([apiName, page]) => ({
  apiName: `page_${apiName}`, label: apiName, pageType: 'App Page', status: 'Active', devices: ['Desktop'], ...page }));
