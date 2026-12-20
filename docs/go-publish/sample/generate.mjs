// Regenerates the sample GO Publish package in this folder. Saved
// properties use REAL saved-property names only (savedPropertyManifest),
// shaped like a builder-saved page, so the sample compiles against the
// real smart_widgets API: one page variant, a formula binding, an action
// flow, a component object query, app navigation/utilities/route aliases,
// a server flow definition, supplied schema detail and a permission role.
// Deterministic: fixed version + clock, so the committed JSON only
// changes when the contract changes.
//   node docs/go-publish/sample/generate.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convertApp } from '../../../apps/server/src/go-converter/index.mjs';

export const sampleInput = () => ({
  tenant: { id: 'tnt_1', name: 'Demo Stores', slug: 'demo-stores' },
  app: {
    id: 'app_1', name: 'Till App', slug: 'till-app', apiName: 'TILL',
    homePageApiName: 'home', homePages: { desktop: 'home' },
    settings: {
      navigation: [{ entryType: 'page', apiName: 'home', sortOrder: 1 }],
      utilities: [{ name: 'Search', sortOrder: 1 }],
      routeAliases: [{ slug: 'till', kind: 'app', targetApi: 'TILL', status: 'active', version: 1 }],
    },
  },
  pages: [{
    apiName: 'home', label: 'Home', pageType: 'App Page', layoutMode: 'template',
    template: 'one-region', canvasWidth: 1280, canvasHeight: 800, devices: ['Tablet'],
    components: [
      { id: 'root', type: 'smart_container', label: 'Root', visible: true, region: 'main',
        position: { x: 0, y: 0, width: 1280, height: 800 },
        properties: { backgroundColor: '#ffffff', radius: 0, shadow: 'none', visualStyle: 'iOS' } },
      { id: 'title', type: 'smart_label', label: 'Title', visible: true, parentId: 'root',
        position: { x: 16, y: 16, width: 400, height: 40 },
        properties: { textSource: '=@Product.Name', textSize: 20, labelColor: '#111111', headerBold: true } },
      { id: 'pay', type: 'smart_button', label: 'Pay', visible: true, parentId: 'root',
        position: { x: 16, y: 72, width: 160, height: 48 },
        properties: {
          backgroundColor: '#16a34a', labelColor: '#ffffff', textSize: 16, radius: 12,
          actionFlows: { click: { actionType: 'Formula', formula: 'INFOSCREEN("Paid")' } },
        } },
      { id: 'grid', type: 'smart_card_grid', label: 'Products', visible: true, parentId: 'root',
        position: { x: 16, y: 136, width: 900, height: 560 },
        properties: {
          objectApiName: 'Product', textSource: '=@Product.Name',
          filterFormula: '=@Product.Price > 0', cardsPerRow: 4, gap: 12,
        } },
      { id: 'dock', type: 'smart_dock', label: 'Dock', visible: true, parentId: 'root',
        position: { x: 0, y: 720, width: 1280, height: 80 },
        properties: {
          backgroundColor: '#e9ebef', labelColor: '#3c3c43', dockShowLabels: true,
          dockItemCount: 2,
          dockItem1Label: 'Till', dockItem1Visible: true,
          dockItem2Label: 'Orders', dockItem2Visible: true,
        } },
    ],
  }],
  flows: [{
    apiName: 'AfterSale', label: 'After sale', flowType: 'Record-Triggered Flow',
    version: 1, active: true,
    builder: {
      elements: [
        { id: 1, type: 'Start', label: 'Start', config: {} },
        { id: 2, type: 'Assignment', label: 'Set total',
          config: { variable: 'Total', value: '=@Product.Price * 2' } },
      ],
      connectors: [{ id: 'edge-0', from: 1, to: 2, kind: 'normal' }],
      resources: [{ name: 'Total', type: 'Variable', dataType: 'Number' }],
      startConfig: { object: 'Product', trigger: 'created' },
    },
    triggerSubscriptions: [
      { flowType: 'Record-Triggered Flow', triggerKey: 'Product.created', appApiName: 'TILL' },
    ],
  }, {
    apiName: 'NightlyReport', label: 'Nightly report',
    flowType: 'Schedule-Triggered Flow', version: 1, active: true,
    builder: {
      elements: [
        { id: 1, type: 'Start', label: 'Start', config: {
          object: 'Product', startDate: '2026-12-20', startTime: '02:00',
          timeZone: 'Europe/London', frequency: 'Daily' } },
        { id: 2, type: 'End', label: 'End', config: {} },
      ],
      connectors: [{ id: 'edge-0', from: 1, to: 2, kind: 'normal' }],
      resources: [], startConfig: {},
    },
    triggerSubscriptions: [
      { flowType: 'Schedule-Triggered Flow', triggerKey: 'schedule', appApiName: 'TILL' },
    ],
  }],
  translations: [
    { apiName: 'Welcome', language: 'en', label: 'Welcome', value: 'Welcome' },
    { apiName: 'Welcome', language: 'cy', label: 'Welcome', value: 'Croeso' },
  ],
});

export const sampleOptions = () => ({
  memory: true,
  version: 1,
  now: new Date('2026-12-20T00:00:00.000Z'),
  schema: {
    objects: {
      Product: {
        label: 'Product',
        fields: [
          { apiName: 'Id', dataType: 'id' },
          { apiName: 'Name', dataType: 'text', required: true, maxLength: 120 },
          { apiName: 'Price', dataType: 'currency', precision: 10, scale: 2, defaultFormula: '=0' },
          { apiName: 'Kind', dataType: 'picklist', picklistRestricted: true,
            picklistValues: [{ value: 'Fruit', sortOrder: 1 }, { value: 'Box', sortOrder: 2 }] },
          { apiName: 'Code', dataType: 'autoNumber', autoNumberFormat: 'P-{0000}' },
        ],
        recordTypes: [
          { developerName: 'Standard', label: 'Standard', active: true, isDefault: true, values: [] },
        ],
        validationRules: [
          { apiName: 'PricePositive', label: 'Price positive', expression: '=@Product.Price > 0',
            errorMessage: 'Price must be positive', active: true },
        ],
      },
    },
    globalValueSets: [
      { apiName: 'ProductKinds', label: 'Product kinds',
        values: [{ value: 'Fruit', sortOrder: 1 }, { value: 'Box', sortOrder: 2 }] },
    ],
    lookupFilters: [
      { object_api: 'Product', field_api: 'Kind', operator: 'eq', value_text: 'Fruit' },
    ],
  },
  permissionSchema: {
    roles: [{
      name: 'Cashier',
      appAccess: { read: true, manage: false },
      objects: { Product: { read: true, fields: { Name: { read: true }, Price: { read: true } } } },
      customPermissions: ['Till.Discount'],
      deny: { objects: {}, pages: {}, customPermissions: {} },
    }],
    customPermissions: ['Till.Discount'],
    assignments: [{ userId: 'user_1', roles: ['Cashier'] }],
  },
  assets: [],
});

/** The five contract files as objects, exactly as convertApp emits them. */
export function generateSample() {
  const result = convertApp(sampleInput(), sampleOptions());
  if (result.status !== 'ok') {
    throw new Error(`sample blocked: ${JSON.stringify(result.report.unsupportedGrouped)}`);
  }
  return {
    'ui.json': result.packages.ui,
    'functions.json': result.packages.functions,
    'data.json': result.packages.data,
    'permissions.json': result.packages.permissions,
    'manifest.json': result.packages.manifest,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [file, data] of Object.entries(generateSample())) {
    writeFileSync(join(import.meta.dirname, file), JSON.stringify(data, null, 2) + '\n');
    console.log(`wrote ${file}`);
  }
}
