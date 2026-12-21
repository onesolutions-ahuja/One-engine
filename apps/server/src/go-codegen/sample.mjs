// Small sample package in the current converter output shape, used by
// the golden-file tests until docs/go-publish/sample (Agent 1) lands.
// One page, one shared Product query, one click action.
export function samplePackage() {
  return {
    manifest: {
      tenantId: 'tnt_1', appId: 'app_1', tenantName: 'Demo Stores',
      appName: 'Till App', tenantSlug: 'demo-stores', appSlug: 'till-app',
      appApiName: 'TILL', version: 1, status: 'ok',
      homePageApiName: 'home', pages: ['home'], unsupportedCount: 0,
      assets: [{
        id: '11111111-2222-4333-8444-555555555555',
        path: 'assets/11111111-2222-4333-8444-555555555555.png',
        name: 'logo.png', contentType: 'image/png',
      }],
    },
    ui: {
      schemaVersion: 1, kind: 'go-publish-ui-package',
      tenantId: 'tnt_1', appId: 'app_1', version: 1,
      homePageApiName: 'home',
      pages: [{
        apiName: 'home', variant: null, variantKey: 'home', label: 'Home',
        pageType: 'App Page',
        components: [{
          id: 'root', type: 'smart_container', widget: 'Container',
          label: 'Root', visible: true, region: 'main',
          properties: { backgroundColor: '#fff' },
          children: [
            {
              id: 'title', type: 'smart_label', widget: 'Text',
              label: 'Title', visible: true, parentId: 'root',
              properties: {
                textSource: {
                  kind: 'binding', source: '=@Product.Name', phase: 'data',
                  functionsKey: 'home/title/textSource',
                },
                textSize: 20, labelColor: '#111',
              },
              children: [],
            },
            {
              id: 'pay', type: 'smart_button', widget: 'ElevatedButton',
              label: 'Pay', visible: true, parentId: 'root',
              properties: {
                backgroundColor: '#16a34a', labelColor: '#ffffff',
                actionFlows: {
                  kind: 'binding', phase: 'data',
                  functionsKey: 'home/pay/actionFlows',
                },
              },
              children: [],
            },
            {
              id: 'grid', type: 'smart_card_grid', widget: 'CardGrid',
              label: 'Products', visible: true, parentId: 'root',
              properties: {
                objectApiName: {
                  kind: 'binding', source: 'Product', phase: 'data',
                  functionsKey: 'home/grid/objectApiName',
                },
                titleField: {
                  kind: 'binding', source: 'Name', phase: 'data',
                  functionsKey: 'home/grid/titleField',
                },
                filterFormula: {
                  kind: 'binding', source: '=@Product.Price > 0',
                  phase: 'data', functionsKey: 'home/grid/filterFormula',
                },
              },
              children: [],
            },
            {
              id: 'dock', type: 'smart_dock', widget: 'Dock',
              label: 'Dock', visible: true, parentId: 'root',
              properties: {}, children: [],
            },
          ],
        }],
      }],
    },
    functions: {
      schemaVersion: 1, kind: 'go-publish-functions-package',
      tenantId: 'tnt_1', appId: 'app_1', version: 1,
      commands: { INFOSCREEN: 1 }, references: { object: 2 },
      bindings: {
        'home/title/textSource': {
          kind: 'expression',
          expression: {
            kind: 'reference', scope: 'object',
            path: ['Product', 'Name'], raw: 'Product.Name',
          },
        },
        'home/pay/actionFlows': {
          kind: 'action-flows',
          events: {
            click: {
              actionType: 'Formula',
              steps: [{
                name: 'INFOSCREEN', object: '',
                message: { kind: 'literal', value: 'Paid' }, body: [],
              }],
            },
          },
        },
        'home/grid/objectApiName': { kind: 'data-value', value: 'Product' },
        'home/grid/titleField': { kind: 'data-value', value: 'Name' },
        'home/grid/filterFormula': {
          kind: 'expression',
          expression: {
            kind: 'binary', operator: '>',
            left: {
              kind: 'reference', scope: 'object',
              path: ['Product', 'Price'], raw: 'Product.Price',
            },
            right: { kind: 'literal', value: 0 },
          },
        },
      },
      codeModules: [], flows: [], componentDefinitions: [],
    },
    data: {
      schemaVersion: 1, kind: 'go-publish-data-package',
      tenantId: 'tnt_1', appId: 'app_1', version: 1,
      schema: { source: 'supplied', objects: {} },
      queries: [{
        kind: 'query', object: 'Product', id: 'q1',
        filter: {
          op: 'gt', field: 'Price', relationshipPath: ['Price'],
          value: { kind: 'literal', value: 0 },
        },
        bindings: ['home/grid'], componentType: 'smart_card_grid',
        fields: [{ field: 'Name', relationshipPath: ['Name'], property: 'titleField' }],
        key: 'home/grid',
      }],
      queryBindings: [{
        key: 'home/grid', sharedId: 'q1', componentType: 'smart_card_grid',
        fields: [{ field: 'Name', relationshipPath: ['Name'], property: 'titleField' }],
      }],
      steps: [], aggregates: [], aggregateBindings: [], tables: [],
      tableBindings: [],
      preload: [{
        page: 'home', kind: 'page', preload: ['q1'], onDemand: [],
        aggregatePreload: [], aggregateOnDemand: [],
      }],
      collections: [], verifyPin: [], references: [], warnings: [],
      blocked: [],
    },
    permissions: {
      schemaVersion: 1, kind: 'go-publish-permissions-package',
      tenantId: 'tnt_1', appId: 'app_1', version: 1,
      source: 'supplied', denyByDefault: true,
      pages: ['home'],
      objectsUsed: {
        Product: { actions: ['read'], fieldsRead: ['Name', 'Price'], fieldsWritten: [] },
      },
      customPermissionsReferenced: {},
      customPermissions: ['Till.Discount'],
      roles: [], warnings: [], blocked: [],
    },
  };
}
