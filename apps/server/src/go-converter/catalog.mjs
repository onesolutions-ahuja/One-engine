// Fixed component catalog found in One-engine:
// apps/web/src/component-libraries/manifest.json (32 smart_* components).
// Each maps to the native Flutter widget the shell will build for it.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const COMPONENT_WIDGETS = {
  smart_button: 'ElevatedButton',
  smart_toggle: 'Switch',
  smart_lookup: 'LookupField',
  smart_search: 'SearchField',
  smart_selector: 'SelectorField',
  smart_tabs: 'TabBarView',
  smart_text: 'Text',
  smart_textbox: 'TextField',
  smart_label: 'Text',
  smart_card_grid: 'CardGrid',
  smart_spacemap: 'SpaceMap',
  smart_ticket_board: 'TicketBoard',
  smart_multipage: 'MultiPageTabs',
  smart_image: 'Image',
  smart_calendar: 'Calendar',
  smart_navigation: 'NavigationBar',
  smart_container: 'Container',
  smart_cart: 'Cart',
  smart_table: 'DataTable',
  smart_numpad: 'Numpad',
  smart_icon: 'Icon',
  smart_keyboard: 'Keyboard',
  smart_dock: 'Dock',
  smart_chart: 'Chart',
  smart_qr: 'QrCode',
  smart_scanner: 'Scanner',
  smart_video: 'VideoPlayer',
  smart_line_items: 'LineItems',
  smart_id_card: 'IdCard',
  smart_paired_screens: 'PairedScreens',
  smart_profile_grid: 'ProfileGrid',
  smart_report_builder: 'ReportBuilder',
  // Standard template-mode layout primitives (runtime layoutTypes +
  // Tabs/Accordion): runtime accepts them, so converter must not block.
  Container: 'Container', Row: 'Row', Column: 'Column', Card: 'Card',
  Grid: 'Grid', Tabs: 'TabBarView', Accordion: 'Accordion',
};

// Property knowledge generated from One-engine by tools/build-catalog.mjs:
// savedPropertyManifest.mjs (saved props per component), common-properties.mjs,
// standalone/components/properties.ts (LOGIC/BUILDER_ONLY/LAYOUT/PART_ALIAS/PROP).
const DATA = JSON.parse(readFileSync(new URL('./catalog-data.json', import.meta.url), 'utf8'));
export const SAVED_PROPERTIES = DATA.savedProperties;
export const COMMON_PROPERTIES = new Set(DATA.commonProperties);
export const LOGIC_PROPERTIES = new Set(DATA.logicProperties);
export const BUILDER_ONLY_PROPERTIES = new Set(DATA.builderOnlyProperties);
export const LAYOUT_PROPERTIES = new Set(DATA.layoutProperties);
export const PART_ALIAS_PROPERTIES = new Set(DATA.partAliasProperties);
export const PROP_KEYS = DATA.propKeys;

// Real saved keys not in the manifest above but used by the runtime
// (SmartRuntime.jsx, SmartCart.jsx, layerPopups, canvasPartSnap, SmartRibbon).
export const EXTRA_UI_PROPERTIES = new Set([
  'layerPopup', 'layoutContainer', 'underlineWidth', 'underlineColor', 'iconPlacement',
  // Page-runtime presentation/layout keys read on any component type
  // (pageRuntimePresentation, pageRuntimeViews, pageComponentLayout):
  'standalonePresentation', 'presentationLayout', 'fillRegion', 'templatePlacement',
  'badgeOffsetX', 'badgeOffsetY', 'qtyInput', 'qtyPlacement', 'readonly', 'placeholder',
  'visible', 'text', 'value', 'icon', 'disabled', 'enabled', 'required', 'layout',
  'direction', 'columns', 'shape', 'activeTab', 'imageWidth', 'currencyCode',
  'showDays', 'firstDay', 'labelAlignment', 'textSize',
]);
// Page Builder's own bookkeeping, saved on a component but never read by a
// running page: Lock, Group, the parent copy, the print ribbon's page break.
export const EXTRA_BUILDER_PROPERTIES = new Set([
  'editorLocked', 'canvasGroupId', 'printBreakBefore',
]);
// Settings the running page reads on any component that are in no manifest
// (audit 2026-12-23 of pageRuntimeViews, CompiledPageRuntime, FlowScreen,
// RegisteredComponent, SmartRibbon). They pass through exactly as saved.
export const RUNTIME_READ_PROPERTIES = new Set([
  'partFonts', 'liveRefreshEnabled', 'liveFlowRefreshEnabled', 'liveFlowRefreshEvents',
  'liveFlowRefreshIntervalMs', 'hideOnTablet', 'hideOnDesktop', 'printRows',
  'topbarActionEvent', 'topbarActionLabel', 'topbarActionLabelProperty', 'topbarActionRequiresProperty',
  'stateSyncEnabled', 'stateReadFlowApiName', 'stateWriteFlowApiName', 'stateObjectApiName',
  'stateValueFieldApiName', 'stateVersionFieldApiName', 'stateKeyInput', 'stateValueInput',
  'stateValueOutput', 'stateVersionOutput', 'stateRecordIdOutput', 'stateSessionQueryParam',
  'statePollIntervalMs', 'recordPresenterApiName', 'channelAccessPath', 'contactsObjectApiName',
  'contactNameFieldApiName', 'contactPhoneFieldApiName', 'categoryFieldApiName',
  'relatedFieldApiName', 'relatedFilterKey', 'relatedLookupFieldApiName', 'recordFilterFieldApiName',
  'filterByCurrentRecord', 'inputRecordIdAs', 'filterKey', 'searchKey', 'selectedCategory',
  'pageSize', 'savedViewId', 'serverPaged', 'fieldRules', 'actionVisibility', 'tabVisibility',
  'validationRules', 'conditionalFormatting', 'readOnlyFieldApiNames', 'requiredFieldApiNames',
  'readOnlyOnLayout', 'requiredOnLayout', 'conversationAccessMode', 'conversationDefaultAccount',
  'conversationNameFromParticipant', 'conversationNormalizePhoneNumbers',
  'conversationOutgoingOccurredFieldApiName', 'sendEnabled', 'viewMode', 'restrictToAssigned',
  'enableAssignment', 'recordViewAdapter', 'primaryFieldApiNames', 'secondaryFieldApiNames',
  'stageFieldApiName', 'titleFieldApiName', 'priceFieldApiName', 'featuredFieldApiName',
  'reportApiName', 'dashboardApiName', 'listObjectApiName', 'flowApiName', 'fieldApiNames', 'fields',
  'embed', 'content', 'showCloneAction', 'showEditAction', 'tabLabel', 'tabGap', 'refreshInterval',
  'imageUrl', 'url', 'actionIds', 'actionOverrides', 'customLinks', 'layoutPane', 'iframeMinHeight',
  'platformSlotKey', 'controlLabel', 'controlDescription', 'controlHelpText', 'controlPlaceholder',
]);
// Page-code / data-source keys: preserved as bindings for function/data phase.
export const EXTRA_BINDING_PROPERTIES = new Set([
  'pageCodeHost', 'generalCode', 'objectSourceCount', 'filters', 'filterLogic',
  'actionFlowApiName', 'fieldApiName', 'relationshipName', 'reportApi',
  'dataCollection', 'dataFieldFilters', 'tableSort',
]);

// Structured containers the runtime editor saves (componentPropertiesView
// sourceKeys, page-property-contract, field-scoped filters): binding class
// so nested formulas inside convert recursively, never unknown-block.
export const CONTAINER_PROPERTIES = new Set([
  'actionFlows','columns','rowActions','stateBindings','pagePropertyContract',
  'visibilityRules','layoutStyle','layoutResponsive','actions','tabs',
  'dataFieldFilters','filters','filterLogic','generalCode','items','options',
  'relatedListSettings','guidanceByStage','keyFieldsByStage','relatedLists',
  'namedCollections','formulaCollectionSources','grouping','interactions','objects',
]);
const PART_PREFIX = ['header', 'supporting', 'rowSupporting', 'badge', 'footer', 'grid', 'image',
  'plot', 'row', 'summary', 'summary2', 'table', 'focused', 'numpadHeader', 'numpadKey',
  'customButton1', 'customButton2', 'customButton3', 'customButton4', 'cardButton',
  'qtyIncrease', 'qtyDecrease', 'cardBody'];
const STYLE_SUFFIX = ['Fill', 'BodyColor', 'BackgroundColor', 'BorderColor', 'BorderWidth', 'Radius',
  'CardBorderColor', 'CardHeight', 'CardWidth', 'CardShadow', 'Shadow', 'TextColor', 'LabelColor',
  'TextAlignment', 'Alignment', 'Bold', 'TextBold', 'TextWeight', 'WrapText', 'TextSize',
  'BoxHeight', 'Height', 'BoxWidth', 'BodyWidth', 'BodyHeight', 'Width', 'Shape', 'Padding'];
const LIST_PATTERNS = [
  /^dockItem\d+(Badge|Icon|Label|Visible)$/,
  /^cartColumn\d+(Header|Alignment|Width|Bold|TextSize)$/,
  /^customButton\d+(Label|Icon|Visible|Placement|Display)$/,
  /^chartColor\d+$/,
  /^field\d+Label$/,
];
const LOGIC_PATTERN = /(Source|Formula|Field|Value|pulseWhen|ShowWhen)$/;
const LOGIC_KEY = /^(autoRecordScope|contextApiName|objectApiName\d*)$/;

const FORMULA_RE = /^\s*=|^\s*@[A-Za-z][A-Za-z0-9_.]*\s*:=|@(?:ThisPage|ThisTenant|Pages|navigate|filter)\b|@\w+\.\w+\s*[-+*/^&<>=(]|^\s*[A-Za-z][A-Za-z0-9_]*\s*\([^)]*@/;
export function isFormulaValue(value) {
  return typeof value === 'string' && FORMULA_RE.test(value);
}

// Classify one saved property: 'ui' | 'binding' | 'builder' | 'layout' | null (unknown).
// Plain display text/tab settings: UI even though properties.ts groups them
// with logic (page logic may override them; a formula value still binds below).
const DISPLAY_UI_PROPERTIES = new Set([
  'label', 'title', 'emptyText', 'emptySubtitle', 'badgeText', 'pageKey',
  'multiPageVisible', 'multiPageTabBar', 'multiPageTabStyle', 'multiPageTabShape',
  'multiPageTabSize', 'multiPageTabAlign', 'multiPageIconColor', 'multiPageSelectedIconColor',
  // UI configuration misclassified as logic by properties.ts grouping (audit
  // 2026-12-19 vs real export): plain values are UI; formula values still
  // bind because isFormulaValue is checked first.
  'visualStyle', 'pageIcon', 'iconId', 'keypad', 'maskInput', 'mandatory',
  'allowImageUpload', 'inputRows', 'displayMode', 'tabIndex', 'tabCount',
  'dockItemCount', 'dockActiveItem', 'dockMagnify', 'dockIconSize',
  'cardsPerRow', 'cardsPerColumn', 'cardPadding', 'badgeVisible', 'badgeAlignment',
  'imagePlacement', 'imageIcon', 'imageIconSize', 'imageIconColor', 'imageShape',
  'selectionMode', 'detailsReveal', 'overlayBlur', 'overlayFrosted',
  'tableColumns', 'tableDateColumns', 'columnVisibility', 'summaryVisible', 'footerVisible',
  'selectorMultiSelect', 'defaultValue', 'multiPageActive', 'multiPageNextTab',
  'scannerAutoStart', 'scannerContinuous', 'mapMode', 'zoomToFit',
  'chartType', 'chartValuePrefix', 'chartDecimals', 'chartMaxItems',
  'chartShowLegend', 'chartShowGrid', 'chartShowValues', 'chartDays',
  'ticketColumnWidth', 'ticketLineVisible', 'ticketHideDone', 'ticketLinesOnCard',
  'ticketCardHeight', 'ticketMaxHeight', 'numpadInputMode', 'numpadMask',
  'numpadMaxDigits', 'numpadPlaceholder', 'numpadPrefix', 'numpadSuffix',
  'numpadDecimalPlaces', 'numpadKeyboardAlways', 'idCardFieldCount',
  'idCardFieldColumns', 'idCardFieldLayout', 'imageSourceMode',
]);
// Numbered UI sub-parts (dock items, custom buttons, cart columns, qty
// steppers): UI even when properties.ts lists them as logic.
const UI_PART_PATTERN = /^(dockItem\d+(Label|Icon|Visible)|customButton\d+(Label|Icon|Visible|Placement|Display)|cartColumn\d+(Header|Alignment|Width|Bold|TextSize|HeaderTextColor)|qty(Increase|Decrease)(Visible|Placement)|column\d+(Header|Align|Color)|field\d+(Label|Alignment|BackgroundColor|Bold|BorderColor|TextColor|TextSize|WrapText))$/;

export function familyKnownForType(type, prefix) {
  const manifest = RUNTIME_SAVED_PROPERTIES[type] ?? {};
  if (Object.keys(manifest).some((k) => k.startsWith(prefix))) return true;
  if (catalogFamilies(type)[prefix]) return true;
  return Object.keys(catalogProperties(type)).some((k) => k.startsWith(prefix));
}
// Memoised: classification depends only on type + key + formula-or-not,
// and a real app classifies ~50k properties (defaults fill included).
const classifyCache = new Map();
export function classifyProperty(type, key, value) {
  const cacheKey = `${type}|${key}|${isFormulaValue(value) ? 1 : 0}`;
  if (classifyCache.has(cacheKey)) return classifyCache.get(cacheKey);
  const result = classifyPropertyUncached(type, key, value);
  classifyCache.set(cacheKey, result);
  return result;
}
function classifyPropertyUncached(type, key, value) {
  if (CONTAINER_PROPERTIES.has(key)) return 'binding';
  // Runtime manifest property type drives class: data = binding.
  const manifestEntry = RUNTIME_SAVED_PROPERTIES[type]?.[key];
  if (manifestEntry && !isFormulaValue(value)) {
    // data control = may bind; plain display value stays UI, source/field
    // keys bind so data phase sees them. Formula values bind above.
    if (manifestEntry[1] !== 'data') return 'ui';
    return /(?:Source|Field)$|^objectApiName\d*$/.test(key) ? 'binding' : 'ui';
  }
  if (BUILDER_ONLY_PROPERTIES.has(key) || EXTRA_BUILDER_PROPERTIES.has(key) || key === 'navigatorName') return 'builder';
  if (key === 'layoutParentId' || key === 'parentId' || LAYOUT_PROPERTIES.has(key)) return 'layout';
  if (isFormulaValue(value)) return 'binding';
  if (DISPLAY_UI_PROPERTIES.has(key)) return 'ui';
  if (UI_PART_PATTERN.test(key)) {
    const prefix = key.match(/^[A-Za-z]+/)?.[0] ?? '';
    if (familyKnownForType(type, prefix) || COMMON_PROPERTIES.has(key)) return 'ui';
  }
  if (EXTRA_BINDING_PROPERTIES.has(key) || LOGIC_PROPERTIES.has(key)
      || LOGIC_KEY.test(key) || LOGIC_PATTERN.test(key)) return 'binding';
  if (RUNTIME_READ_PROPERTIES.has(key)) return 'ui';
  if (EXTRA_UI_PROPERTIES.has(key) || COMMON_PROPERTIES.has(key) || RUNTIME_COMMON_PROPERTIES.has(key)
      || PART_ALIAS_PROPERTIES.has(key) || key === 'gap') return 'ui';
  if ((SAVED_PROPERTIES[type] ?? []).includes(key)) return 'ui';
  if ((PROP_KEYS[type] ?? []).includes(key)) return 'ui';
  if (/^field\d+(Alignment|BackgroundColor|Bold|BorderColor|TextColor|TextSize|WrapText)$/.test(key)) return 'ui';
  if (/^column\d+(Header|Align|Color)$/.test(key) && familyKnownForType(type,'column')) return 'ui';
  if (LIST_PATTERNS.some((re) => re.test(key))
      && familyKnownForType(type, key.match(/^[A-Za-z]+/)?.[0] ?? '')) return 'ui';
  if (PART_PREFIX.some((p) => key.startsWith(p) && STYLE_SUFFIX.includes(key.slice(p.length)))) return 'ui';
  if (key.endsWith('Gradient') && classifyProperty(type, key.slice(0, -'Gradient'.length), value) === 'ui') return 'ui';
  // Runtime manifest read at conversion time (when available): a property
  // the runtime supports passes through generically, exactly as saved.
  if (RUNTIME_SAVED_PROPERTIES[type]?.[key]) return RUNTIME_SAVED_PROPERTIES[type][key][1] === 'data' && /(?:Source|Field)$/.test(key) ? 'binding' : 'ui';
  // Property catalog (runtime-generated checker): supported property /
  // numbered family item beyond catalog max (any count user added).
  const entry = catalogProperties(type)[key];
  if (entry) return entry.class === 'binding' ? 'binding' : entry.class;
  const template = familyTemplateKey(type, key);
  if (template) {
    const t = catalogProperties(type)[template];
    return t.class === 'binding' ? 'binding' : t.class;
  }
  return null;
}

// Back-compat exports (sample format / older tests).
// Settings a component reads once per row, with that row's record: the
// GO server answers them on every row (engine/pagebindings.go).
const CARD_ROW = /^(textSource|imageSource|badgeText|cardDescription|cardValue|cardButtonText|customButton\dLabel|itemDisabledWhen|field\d+(Source|Label))$/;
const LIST_ROW = /^(textSource|itemDisabledWhen)$/;
const ROW_SETTINGS = {
  smart_card_grid: CARD_ROW, smart_profile_grid: CARD_ROW, smart_id_card: CARD_ROW,
  smart_cart: /^(textSource|imageSource|rowSupportingSource|column\dSource|customButton\dLabel)$/,
  smart_table: /^(column\d+(Source|Color)|itemDisabledWhen)$/,
  smart_selector: LIST_ROW, smart_lookup: LIST_ROW, smart_tabs: LIST_ROW, smart_navigation: LIST_ROW,
  smart_ticket_board: /^(textSource|column\dSource|rowSupportingSource|cardDescription|badgeText|customButton\dLabel|ticket(Title|Accent|Time|LineVisible|Section|Selected))$/,
  smart_spacemap: /^(badge|colour|border)Formula$|^pulseWhen$/,
  smart_chart: /^(textSource|column\dSource)$/,
  smart_calendar: /^calendar\w+Source$/,
  smart_line_items: /^(textSource|column\dSource|itemDisabledWhen)$/,
};
// The setting a component shows as its text, or holds as its value: the
// first one filled in, in the web runtime's order.
const SHOWN_SETTINGS = {
  smart_label: ['text', 'textSource', 'defaultValue', 'value', 'label'],
  smart_text: ['text', 'textSource', 'defaultValue', 'value'],
  smart_textbox: ['text', 'textSource'],
  smart_numpad: ['text', 'textSource', 'defaultValue'],
  smart_qr: ['text', 'textSource'],
  smart_image: ['text', 'textSource'],
  smart_lookup: ['text', 'lookupValueFormula'],
  smart_toggle: ['value', 'textSource', 'defaultValue'],
};
const filled = (value) => value !== undefined && value !== null && value !== '';

/** 'row', 'text', 'value' or null: where the GO server's answer goes. */
export function formulaScope(type, key, properties) {
  if (ROW_SETTINGS[type]?.test(key)) return 'row';
  const [scope, ...order] = SHOWN_SETTINGS[type] ?? [];
  const shown = order.find((name) => filled(properties[name]));
  if (shown) return shown === key ? scope : null;
  // A Smart Text with only a caption formula and nothing to type in shows it.
  if (type === 'smart_text' && key === 'label' && properties.readonly !== false
    && !properties.actionFlows?.change) return 'text';
  return null;
}

export const KNOWN_PROPERTIES = new Set([...COMMON_PROPERTIES, ...EXTRA_UI_PROPERTIES]);
export const BINDING_PROPERTIES = new Set([...LOGIC_PROPERTIES, ...EXTRA_BINDING_PROPERTIES]);

// ---- Property catalog: CHECKER / DOCUMENTATION ONLY ---------------------
// Defaults rule reversed by owner 2026-12-20: unset UI properties are
// filled from the runtime smartDefault() imported read-only in
// defaults.mjs (never hardcoded/copied here), and filled keys are marked
// in defaultedProperties. This catalog only answers "is this property
// known / what class is it" for the checker; its own default values are
// documentation and are never read into output.
export const PROPERTY_CATALOG = JSON.parse(
  readFileSync(new URL('./property-catalog.json', import.meta.url), 'utf8'));
export const catalogProperties = (type) => PROPERTY_CATALOG.components[type]?.properties ?? {};
export const catalogFamilies = (type) => PROPERTY_CATALOG.components[type]?.families ?? {};

// Property list read from the runtime manifest/catalog at conversion time
// where possible, so a new runtime property passes through without a
// converter code change. In-repo location: this module lives at
// apps/server/src/go-converter/ in source and apps/server/dist-system/
// go-converter/ once built — both four levels below the repo root, so the
// same relative path resolves in either. GO_CONVERTER_ONE_ENGINE (repo
// root) overrides. Falls back to the generated checker catalog when the
// web tree is absent (e.g. a server-only deployment).
function runtimeRoots() {
  const here = new URL('.', import.meta.url).pathname;
  return [process.env.GO_CONVERTER_ONE_ENGINE,
    new URL('../../../../', import.meta.url).pathname,
    join(here, '..', '..', 'One-engine'), join(here, '..', '..', '..', 'One-engine'),
  ].filter(Boolean);
}
function loadRuntimeSavedProperties() {
  for (const root of runtimeRoots()) {
    const file = join(root, 'apps/web/src/component-libraries/smart/shared/savedPropertyManifest.mjs');
    if (!existsSync(file)) continue;
    try {
      const text = readFileSync(file, 'utf8');
      const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
      return { props: JSON.parse(json), source: `runtime manifest ${file}` };
    } catch { /* fall through to generated catalog */ }
  }
  return { props: {}, source: 'generated checker catalog (runtime not found)' };
}
const runtimeCatalog = loadRuntimeSavedProperties();
export const RUNTIME_SAVED_PROPERTIES = runtimeCatalog.props;
export const CATALOG_SOURCE = runtimeCatalog.source;
// Component types + common properties read live from the runtime too, so a
// new component/common property the runtime accepts never blocks publish
// waiting for a catalog regeneration (drift principle).
function loadRuntimeManifest() {
  const types = new Set(); const common = new Set();
  for (const root of runtimeRoots()) {
    const manifestFile = join(root, 'apps/web/src/component-libraries/manifest.json');
    const commonFile = join(root, 'apps/web/src/component-libraries/common-properties.mjs');
    try {
      if (existsSync(manifestFile)) {
        for (const m of readFileSync(manifestFile, 'utf8').matchAll(/smart_[a-z_]+/g)) types.add(m[0]);
      }
      if (existsSync(commonFile)) {
        for (const m of readFileSync(commonFile, 'utf8')
          .matchAll(/"propertyKey":\s*"([^"]+)"/g)) common.add(m[1]);
      }
    } catch { /* generated catalog fallback */ }
    if (types.size || common.size) break;
  }
  return { types, common };
}
const runtimeManifest = loadRuntimeManifest();
export const RUNTIME_COMPONENT_TYPES = runtimeManifest.types;
export const RUNTIME_COMMON_PROPERTIES = runtimeManifest.common;

// Numbered family key beyond catalog max (e.g. cart customButton3/5 when
// manifest lists 1-2): supported if the family + suffix exist in catalog.
// Runtime renders any count the user added; converter must too.
export function familyTemplateKey(type, key) {
  const m = /^([A-Za-z]+?)(\d+)([A-Z][A-Za-z]*)?$/.exec(key);
  if (!m) return null;
  const fam = catalogFamilies(type)[m[1]];
  if (!fam) return null;
  const suffix = m[3] ?? '';
  if (suffix && !fam.suffixes.includes(suffix)) return null;
  const templateIndex = Math.min(Number(m[2]), fam.maxIndex);
  const template = `${m[1]}${templateIndex}${suffix}`;
  return catalogProperties(type)[template] ? template : null;
}
export const isCatalogProperty = (type, key) =>
  Boolean(RUNTIME_SAVED_PROPERTIES[type]?.[key])
  || Boolean(catalogProperties(type)[key]) || Boolean(familyTemplateKey(type, key));

export function widgetForType(type) {
  if (COMPONENT_WIDGETS[type]) return COMPONENT_WIDGETS[type];
  // Component the runtime manifest knows but shell map predates: widget is
  // the type itself (shell registry decides), never a sample-list block.
  if (RUNTIME_SAVED_PROPERTIES[type]) return type;
  if (RUNTIME_COMPONENT_TYPES.has(type)) return type;
  if (PROPERTY_CATALOG.components[type]) return type;
  return null;
}
