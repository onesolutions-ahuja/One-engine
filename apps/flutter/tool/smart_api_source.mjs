// Shared source-of-truth reader for the smart_widgets API generator and its coverage check.
//
// Reads (never edits) the web runtime sources:
//   apps/web/src/component-libraries/manifest.json            component list
//   apps/web/src/component-libraries/smart_*/component.json   label + events
//   apps/web/src/component-libraries/smart/shared/savedPropertyManifest.mjs
//                                                             every saved property + control kind
//   apps/web/src/component-libraries/smart/shared/SmartResolvedProperties.mjs
//                                                             smartDefault(): the value drawn when
//                                                             a property is missing
//
// A property default is "context dependent" when smartDefault() changes with the other
// properties or the layout position (for example headerTextColor follows labelColor, and
// width/height are the layout position). Those cannot be a Dart const constructor default:
// the API makes them nullable and the widget resolves them exactly like smartDefault().
import {readFileSync, readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import manifest from '../../web/src/component-libraries/smart/shared/savedPropertyManifest.mjs';
import {smartDefault} from '../../web/src/component-libraries/smart/shared/SmartResolvedProperties.mjs';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
export const componentLibrariesDirectory = join(
  toolDirectory, '..', '..', 'web', 'src', 'component-libraries');

// Properties the web runtime reads but the saved-property manifest does not list yet.
// Defaults are the catalog defaults (apps/web/test/fixtures/ribbon-catalog.json), which is
// also what the runtime falls back to: SmartCart.jsx shows all five columns when
// columnVisibility is not a list, SmartRuntime.jsx falls back to false for defaultCheck.
// Part offsets (smart/shared/SmartPartPlacement.js smartPartOffsetStyle):
// a part dragged in the Page Builder saves <prefix>OffsetX/Y in px, read
// with Number(), rounded and clamped to +-2000; no offset saved adds no
// style. They are real saved properties missing from the manifest, so
// they are carried here with the unset default '' (not typed = no offset).
const offsetProperties = (prefixes) => prefixes.flatMap((prefix) => [
  {name: `${prefix}OffsetX`, control: 'number', defaultValue: ''},
  {name: `${prefix}OffsetY`, control: 'number', defaultValue: ''},
]);

const manifestGaps = {
  // The fixed choices typed on the component (SmartRuntime.jsx SmartSelector:
  // p.options, used when no object, picklist or formula gives the choices).
  smart_selector: [{name: 'options', control: 'data', defaultValue: []}],
  smart_cart: [
    {name: 'columnVisibility', control: 'data',
     defaultValue: ['Column 1', 'Column 2', 'Column 3', 'Column 4', 'Column 5']},
    // Every part SmartCart.jsx offsets: qty buttons/box, header, product
    // image, the four custom buttons, summary and footer (total line).
    ...offsetProperties([
      'qtyDecrease', 'qtyBox', 'qtyIncrease', 'header', 'image',
      'customButton1', 'customButton2', 'customButton3', 'customButton4',
      'summary', 'footer',
    ]),
  ],
  smart_toggle: [
    {name: 'defaultCheck', control: 'data', defaultValue: false},
  ],
  // SmartNumpad.jsx shows custom button N unless customButtonNVisible
  // === false (the ribbon eye writes it); missing from the manifest.
  smart_numpad: [1, 2, 3].map((number) => ({
    name: `customButton${number}Visible`, control: 'boolean',
    defaultValue: true,
  })),
  // The badge part offset (SmartRuntime.jsx badge span) on every
  // component that renders a badge.
  smart_card_grid: offsetProperties(['badge']),
  smart_id_card: offsetProperties(['badge']),
  smart_image: offsetProperties(['badge']),
  smart_profile_grid: offsetProperties(['badge']),
};


// Parity audit 2026-12-20 (Agent 3 dropped keys vs web runtime): the
// properties below are read by the web runtime but missing from the
// saved-property manifest, so they are carried here with web defaults.
// - Gradient companions (<fill>Gradient, fillGradient.mjs
//   applyFillGradients): saved 'angle:#from:#to'; '' = solid base fill.
// - Page appearance (pageComponentLayout.ts resolvePageComponentStyle +
//   pageComponentAppearance.css): padding/borderWidth/gap/opacity are
//   read only as saved numbers in range, textColor/fontFamily as saved
//   strings; unset (null/'') adds no token, so numeric ones are
//   nullable with null = not set. Which components they affect depends
//   on the appearance target selector matching the rendered DOM —
//   audited per component, only real ones are carried.
// - Table column families (SmartTable.jsx slot(index, part)): listed
//   tableColumns mode only; '' = field label / no colour / default
//   alignment. Column sources are host formula/data, not widget props.
// - Cart customButton3 appearance (SmartCustomButtonAppearance.js):
//   buttons 1-4 share it; defaults from SmartResolvedProperties.
const gradientCompanion = (name) =>
  ({name, control: 'data', defaultValue: ''});
const appearanceNumber = (name) =>
  ({name, control: 'number', defaultValue: null, contextDependent: true});
const appearanceText = (name) =>
  ({name, control: 'data', defaultValue: ''});
const tableColumnProperties = () => {
  // SmartTable.jsx slot(index, part) reads Header/Source/Color/Align
  // for any listed column index; generate all 12 x 4, not only the
  // ones an app happened to save before.
  const properties = [];
  for (let column = 1; column <= 12; column++) {
    for (const part of ['Align', 'Color', 'Header', 'Source']) {
      properties.push({
        name: `column${column}${part}`,
        control: part === 'Color' ? 'color' : 'data',
        defaultValue: '',
      });
    }
  }
  return properties;
};
const parityProperties = {
  smart_button: [
    gradientCompanion('backgroundColorGradient'),
    appearanceNumber('borderWidth'),
    appearanceText('fontFamily'),
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
    appearanceText('textColor'),
  ],
  smart_card_grid: [
    gradientCompanion('backgroundColorGradient'),
    appearanceNumber('borderWidth'),
    appearanceText('fontFamily'),
    gradientCompanion('headerBodyColorGradient'),
    gradientCompanion('imageBackgroundColorGradient'),
    gradientCompanion('selectedCardColorGradient'),
  ],
  smart_cart: [
    {name: 'customButton3Alignment', control: 'align', defaultValue: 'center'},
    {name: 'customButton3Bold', control: 'boolean', defaultValue: true},
    {name: 'customButton3BorderColor', control: 'color', defaultValue: '#8badd8'},
    {name: 'customButton3Fill', control: 'color', defaultValue: '#ffffff'},
    {name: 'customButton3Height', control: 'number', defaultValue: ''},
    {name: 'customButton3Placement', control: 'choice', defaultValue: 'none'},
    {name: 'customButton3Radius', control: 'number', defaultValue: 6},
    {name: 'customButton3Shadow', control: 'shadow', defaultValue: 'none'},
    {name: 'customButton3Shape', control: 'choice', defaultValue: 'none'},
    {name: 'customButton3TextColor', control: 'color', defaultValue: '#245d9f'},
    {name: 'customButton3TextSize', control: 'number', defaultValue: 12},
    {name: 'customButton3Width', control: 'number', defaultValue: ''},
    {name: 'customButton3WrapText', control: 'boolean', defaultValue: true},
    appearanceText('fontFamily'),
  ],
  smart_container: [
    gradientCompanion('backgroundColorGradient'),
    appearanceNumber('borderWidth'),
    appearanceNumber('gap'),
    // SmartRuntime layerPopup === true: fixed dim/blur backdrop popup.
    {name: 'layerPopup', control: 'boolean', defaultValue: false},
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
    appearanceText('textColor'),
  ],
  smart_id_card: [
    gradientCompanion('badgeBodyColorGradient'),
    appearanceNumber('borderWidth'),
    gradientCompanion('imageBackgroundColorGradient'),
    gradientCompanion('selectedCardColorGradient'),
  ],
  smart_image: [
    appearanceNumber('borderWidth'),
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
  ],
  smart_label: [
    appearanceNumber('borderWidth'),
    // SmartRuntime.jsx label text priority: textSource, defaultValue,
    // value, label (first non-empty).
    {name: 'value', control: 'data', defaultValue: ''},
  ],
  smart_lookup: [
    // placeholder ?? label ?? 'Search records…': null = not set.
    {name: 'placeholder', control: 'data', defaultValue: null,
     contextDependent: true},
  ],
  smart_numpad: [gradientCompanion('numpadKeyFillGradient')],
  smart_search: [
    appearanceText('fontFamily'),
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
    {name: 'placeholder', control: 'data', defaultValue: null,
     contextDependent: true},
    appearanceText('textColor'),
  ],
  smart_selector: [
    appearanceNumber('borderWidth'),
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
    {name: 'placeholder', control: 'data', defaultValue: null,
     contextDependent: true},
    appearanceText('textColor'),
  ],
  smart_table: [
    ...tableColumnProperties(),
    // Made by the converter, never saved: the listed columns that hold a
    // stored date or time, which the web table shows as the raw value.
    {name: 'tableDateColumns', control: 'data', defaultValue: ''},
    // Shows if true, or not false with a customButtonN action; null
    // = not set, widget falls back to whether the callback is wired.
    ...[1, 2, 3].map((number) => ({
      name: `customButton${number}Visible`, control: 'boolean',
      defaultValue: null, contextDependent: true,
    })),
  ],
  smart_tabs: [
    appearanceNumber('borderWidth'),
    appearanceText('fontFamily'),
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
    appearanceText('textColor'),
  ],
  smart_text: [
    appearanceNumber('borderWidth'),
    {name: 'displayMode', control: 'choice', defaultValue: ''},
    appearanceNumber('opacity'),
    appearanceNumber('padding'),
    {name: 'placeholder', control: 'data', defaultValue: null,
     contextDependent: true},
    // Editable iff readonly === false or a change action exists.
    {name: 'readonly', control: 'boolean', defaultValue: null,
     contextDependent: true},
    appearanceText('textColor'),
  ],
};
for (const [apiName, properties] of Object.entries(parityProperties)) {
  manifestGaps[apiName] = [...(manifestGaps[apiName] ?? []), ...properties];
}

// Renderer-truth defaults (owner decision, 2026-12-20): for these five booleans
// smartDefault() gives false, but the web renderer treats a missing value as true
// (p.<name> !== false in smart_multipage/SmartComponent.jsx,
// smart_scanner/SmartComponent.jsx, smart_calendar/SmartScheduleCalendar.jsx).
// Renderer behaviour is truth, so the Flutter API default is true. Web is not
// touched. The coverage check expects true for exactly these five.
// Nullable three-state properties (owner decision, 2026-12-20):
// smart_button.headerBold - web unset renders weight 600, true 700,
// false 400, so the API parameter is bool? with null = unset = 600.
// Generator-side only; other components keep their boolean headerBold.
// Same treatment where the renderer default for unset differs from the
// generated boolean default (chart flags, video autoplay/muted/loop):
// null = unset, the widget applies the renderer fallback.
export const nullableProperties = {
  smart_button: ['headerBold'],
  // Unset is a medium weight of its own, measured on the web component.
  smart_navigation: ['headerBold'],
  smart_tabs: ['headerBold'],
  smart_table: ['customButton1Bold', 'customButton2Bold', 'customButton3Bold', 'customButton4Bold'],
  smart_ticket_board: ['customButton1Bold', 'customButton2Bold'],
  smart_cart: ['customButton1Bold', 'customButton2Bold', 'customButton3Bold'],
  // chartData.mjs flag(value, fallback): unset is values=true, grid=true
  // unless donut, legend=true only for donut; a saved false must stay
  // distinguishable from unset, so bool? with null = unset.
  smart_chart: ['chartShowValues', 'chartShowGrid', 'chartShowLegend'],
  // smart_video off(value): autoplay/muted/loop are on unless saved
  // false/'false'/0/'0'; unset must not read as the generated false.
  smart_video: ['videoAutoplay', 'videoMuted', 'videoLoop'],
};

export const rendererTruthDefaults = {
  smart_multipage: {multiPageTabBar: true},
  smart_scanner: {scannerContinuous: true},
  smart_calendar: {
    calendarShowDateStrip: true,
    calendarShowHeader: true,
    calendarShowEvents: true,
  },
};

// smart_report_builder is not in the saved-property manifest at all. Its properties and
// defaults below are read from its own renderer
// (smart_report_builder/SmartComponent.jsx, the `style` object and the header comment):
// colour(value, fallback) / size(value, fallback) give the fallback when the property is
// missing or blank. width/height are the layout position, like every other component.
// reportApi, builderPreview and viewRevision are injected by the page at runtime, not
// saved properties, so they are not part of this API.
const reportBuilderProperties = [
  {name: 'backgroundColor', control: 'color', defaultValue: '#ffffff'},
  {name: 'borderColor', control: 'color', defaultValue: ''},
  {name: 'filterFormula', control: 'data', defaultValue: ''},
  {name: 'headerBodyColor', control: 'color', defaultValue: 'transparent'},
  {name: 'headerBold', control: 'boolean', defaultValue: true},
  {name: 'headerTextColor', control: 'color', defaultValue: '#1d1d1f'},
  {name: 'headerTextSize', control: 'number', defaultValue: 17},
  {name: 'height', control: 'position', defaultValue: null, contextDependent: true},
  // label is the common component parameter on every widget (owner
  // decision 2026-12-20), so it is not repeated here.
  {name: 'labelColor', control: 'color', defaultValue: '#1d1d1f'},
  {name: 'radius', control: 'number', defaultValue: 14},
  {name: 'rowBold', control: 'boolean', defaultValue: false},
  {name: 'rowBorderColor', control: 'color', defaultValue: ''},
  {name: 'rowHeight', control: 'number', defaultValue: ''},
  {name: 'rowLabelColor', control: 'color', defaultValue: ''},
  {name: 'rowTextSize', control: 'number', defaultValue: ''},
  {name: 'shadow', control: 'shadow', defaultValue: ''},
  {name: 'summaryBackgroundColor', control: 'color', defaultValue: '#f5f5f7'},
  {name: 'summaryTextColor', control: 'color', defaultValue: '#1d1d1f'},
  {name: 'summaryTextSize', control: 'number', defaultValue: ''},
  {name: 'summaryTextWeight', control: 'number', defaultValue: ''},
  {name: 'tableBackgroundColor', control: 'color', defaultValue: 'transparent'},
  {name: 'tableBorderColor', control: 'color', defaultValue: ''},
  {name: 'tableRadius', control: 'number', defaultValue: 10},
  {name: 'textSource', control: 'data', defaultValue: ''},
  {name: 'width', control: 'position', defaultValue: null, contextDependent: true},
];

// Contexts used to detect a context-dependent default: empty properties at two layout
// sizes, then every property filled with two different sets of typed values (dark/light
// colours for the readable-text rules, both boolean values, left/right/top/rectangle/
// display choices, an icon shapeId and a plain shape shapeId).
function contextsFor(kind) {
  const plan = manifest[kind] ?? {};
  const filled = (values) => {
    const properties = {};
    for (const [name, [, control]] of Object.entries(plan)) {
      properties[name] = values[control] ?? values.data;
    }
    // Keys smartDefault() reads that are not always in the plan for this kind.
    Object.assign(properties, values.extra);
    return properties;
  };
  const dark = {
    color: '#123456', number: 42, boolean: true, align: 'right', choice: 'right',
    shadow: 'large', data: 'typed', position: 42,
    extra: {
      shapeId: 'icon:star', imagePlacement: 'left', displayMode: 'display',
      textSource: 'typed', title: 'typed', label: 'typed', defaultValue: 'typed',
      cardButtonShape: 'shape:rectangle', wrapText: false, headerBold: false,
      textSize: 20, radius: 5, imageHeight: 30, cardsPerRow: 2, cardsPerColumn: 2,
      gap: 4, cardMinWidth: 100, cardWidth: 110, cardMinHeight: 90,
    },
  };
  const light = {
    color: '#fedcba', number: 7, boolean: false, align: 'left', choice: 'left',
    shadow: 'small', data: 'other', position: 7,
    extra: {
      shapeId: 'shape:rectangle', imagePlacement: 'top', displayMode: 'edit',
      textSource: '', title: '', label: '', defaultValue: '',
      cardButtonShape: 'shape:round-rectangle', wrapText: true, headerBold: true,
      textSize: 12, radius: 9, imageHeight: 60, cardsPerRow: 5, cardsPerColumn: 1,
      gap: 20, cardMinWidth: 200, cardWidth: 210, cardMinHeight: 40,
    },
  };
  return [
    {p: {}, kind, position: {width: 0, height: 0}},
    {p: {}, kind, position: {width: 600, height: 350}},
    {p: filled(dark), kind, position: {width: 600, height: 350}},
    {p: filled(light), kind, position: {width: 320, height: 200}},
  ];
}

function manifestProperties(kind) {
  const contexts = contextsFor(kind);
  return Object.entries(manifest[kind]).map(([name, [savedClass, control]]) => {
    const values = contexts.map((context) => smartDefault(kind, name, context));
    const contextDependent = values.some(
      (value) => JSON.stringify(value) !== JSON.stringify(values[0]));
    return {
      name,
      control,
      savedClass,
      // The empty-context value: what smartDefault() gives with nothing else set.
      defaultValue: values[0],
      contextDependent,
    };
  });
}

/** Every smart component, in manifest.json order, with events and properties. */
export function loadComponents() {
  const componentList = JSON.parse(
    readFileSync(join(componentLibrariesDirectory, 'manifest.json'), 'utf8'));
  const directories = readdirSync(componentLibrariesDirectory)
    .filter((name) => name.startsWith('smart_')).sort();
  const listed = componentList.components.map((path) => path.split('/')[0]);
  const missing = directories.filter((name) => !listed.includes(name));
  if (missing.length) {
    throw new Error(`smart components missing from manifest.json: ${missing.join(', ')}`);
  }
  return listed.map((apiName) => {
    const definition = JSON.parse(readFileSync(
      join(componentLibrariesDirectory, apiName, 'component.json'), 'utf8'));
    const properties = apiName === 'smart_report_builder'
      ? reportBuilderProperties.map((property) => ({savedClass: 'open', contextDependent: false, ...property}))
      : manifestProperties(apiName);
    for (const gap of manifestGaps[apiName] ?? []) {
      if (properties.some((property) => property.name === gap.name)) continue;
      properties.push({savedClass: 'catalog', contextDependent: false, manifestGap: true, ...gap});
    }
    for (const property of properties) {
      if ((nullableProperties[apiName] ?? []).includes(property.name)) {
        property.nullable = true;
        property.contextDependent = true;
      }
      const rendererTruth = rendererTruthDefaults[apiName]?.[property.name];
      if (rendererTruth !== undefined) {
        property.smartDefaultValue = property.defaultValue;
        property.defaultValue = rendererTruth;
        property.rendererTruth = true;
        property.contextDependent = false;
      }
    }
    properties.sort((first, second) => (first.name < second.name ? -1 : 1));
    return {
      apiName,
      label: definition.label,
      events: (definition.eventDefinitions ?? []).map((event) => event.apiName),
      properties,
      inManifest: apiName in manifest,
    };
  });
}

/** smart_card_grid -> SmartCardGrid (mechanical, so codegen can derive it). */
export function widgetClassName(apiName) {
  return apiName.split('_')
    .map((word) => word[0].toUpperCase() + word.slice(1)).join('');
}

/** click -> onClick, customButton1 -> onCustomButton1. */
export function eventCallbackName(eventName) {
  return 'on' + eventName[0].toUpperCase() + eventName.slice(1);
}

// Saved JSON values are loosely typed and the web runtime coerces them (number(),
// String(), !== false, Array.isArray). The Dart types below accept exactly what the
// saved JSON can hold, so generated code copies a set property verbatim:
//   color/align/choice/shadow/data -> String (smartDefault is always a string)
//   boolean                        -> bool   (catalog default is a boolean)
//   number                         -> SmartNumber: a num, or a String such as
//                                     '' (not set), 'auto', '100%', '50%'
//   position (width/height)        -> SmartNumber, nullable: the layout position
// Known data properties that hold a list or a boolean instead of text use Object.
const objectValuedDataProperties = new Set([
  'options', 'tabs', 'showDays', 'columnVisibility', 'defaultCheck',
]);

export function dartTypeFor(property) {
  const {name, control, contextDependent} = property;
  let type;
  if (control === 'boolean') type = 'bool';
  else if (control === 'number' || control === 'position') type = 'SmartNumber';
  else if (objectValuedDataProperties.has(name)
    || /^dockItem\d+Visible$/.test(name) || name === 'ticketLineVisible') type = 'Object';
  else type = 'String';
  return contextDependent ? `${type}?` : type;
}

/** The Dart const literal for a default value. */
export function dartLiteralFor(value) {
  if (typeof value === 'string') {
    return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$')}'`;
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return `const [${value.map(dartLiteralFor).join(', ')}]`;
  throw new Error(`no Dart literal for default ${JSON.stringify(value)}`);
}
