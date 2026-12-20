// Regenerates the sample GO Publish package in this folder from the same
// fixture shapes the converter tests use (sample() + mockBundle() in
// apps/server/test/go-converter.test.mjs): one page variant, a formula
// binding, an action flow, a component object query, a supplied schema
// and a supplied permission role. Deterministic: fixed version + clock,
// so the committed JSON only changes when the contract changes.
//   node docs/go-publish/sample/generate.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convertApp } from '../../../apps/server/src/go-converter/index.mjs';

export const sampleInput = () => ({
  tenant: { id: 'tnt_1', name: 'Demo Stores', slug: 'demo-stores' },
  app: { id: 'app_1', name: 'Till App', slug: 'till-app', apiName: 'TILL', homePageApiName: 'home' },
  pages: [{
    apiName: 'home', label: 'Home', pageType: 'App Page', layoutMode: 'template',
    template: 'one-region', canvasWidth: 1280, canvasHeight: 800, devices: ['Tablet'],
    components: [
      { id: 'root', type: 'smart_container', label: 'Root', visible: true, region: 'main', properties: { gap: 12, backgroundColor: '#fff' } },
      { id: 'title', type: 'smart_label', label: 'Title', visible: true, parentId: 'root', properties: { text: '=@Product.Name', fontSize: 20, textColor: '#111' } },
      { id: 'pay', type: 'smart_button', label: 'Pay', visible: true, parentId: 'root', properties: {
        label: 'Pay', accentColor: '#16a34a', size: 'large', disabled: false,
        actionFlows: { click: { actionType: 'Formula', formula: 'INFOSCREEN("Paid")' } },
      } },
      { id: 'grid', type: 'smart_card_grid', label: 'Products', visible: true, parentId: 'root', properties: {
        objectApiName: 'Product', titleField: 'Name', filterFormula: '=@Product.Price > 0',
      } },
      { id: 'dock', type: 'smart_dock', label: 'Dock', visible: true, parentId: 'root', properties: {} },
    ],
  }],
});

export const sampleOptions = () => ({
  memory: true,
  version: 1,
  now: new Date('2026-12-20T00:00:00.000Z'),
  schema: {
    objects: {
      Product: { label: 'Product', fields: [
        { apiName: 'Id', dataType: 'id' },
        { apiName: 'Name', dataType: 'text' },
        { apiName: 'Price', dataType: 'currency' },
      ] },
    },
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
