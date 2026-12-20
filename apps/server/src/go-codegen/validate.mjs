// Validate a GO Publish JSON package before any code is generated.
// Input is the converter output: { manifest, ui, functions, data,
// permissions } (docs/go-publish/CONTRACT.md, Agent 1). Anything blocked,
// unknown or secret-bearing fails here with a clear reason -- codegen
// never emits a placeholder for something it cannot represent.
import { fail } from './names.mjs';

const KINDS = {
  ui: 'go-publish-ui-package',
  functions: 'go-publish-functions-package',
  data: 'go-publish-data-package',
  permissions: 'go-publish-permissions-package',
};

// Named credentials are referenced by name only; a secret value in the
// package must never reach generated code or a tenant folder.
const SECRET_KEY = /^(password|passwd|secret|api[-_]?key|access[-_]?token|refresh[-_]?token|private[-_]?key|pin[-_]?hash|credential[-_]?value)$/i;

function scanForSecrets(value, path) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanForSecrets(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key) && typeof item === 'string' && item) {
      fail(`secret value at ${path}.${key} must not be in a publish package`, 'validate');
    }
    scanForSecrets(item, `${path}.${key}`);
  }
}

export function validatePackage(pkg) {
  if (!pkg || typeof pkg !== 'object') fail('package must be an object', 'validate');
  const { manifest, ui, functions, data, permissions } = pkg;
  for (const [name, part] of Object.entries({ ui, functions, data, permissions })) {
    if (!part || typeof part !== 'object') fail(`missing ${name}.json package`, 'validate');
    if (part.schemaVersion !== 1) {
      fail(`${name}.json schemaVersion ${JSON.stringify(part.schemaVersion)} is not supported (expected 1)`, 'validate');
    }
    if (part.kind && part.kind !== KINDS[name]) {
      fail(`${name}.json kind ${JSON.stringify(part.kind)} is not ${KINDS[name]}`, 'validate');
    }
  }
  if (manifest) {
    if (manifest.status && manifest.status !== 'ok') {
      fail(`manifest status is ${JSON.stringify(manifest.status)}, not "ok"`, 'validate');
    }
    if (manifest.unsupportedCount) {
      fail(`manifest reports ${manifest.unsupportedCount} unsupported item(s)`, 'validate');
    }
  }
  for (const [name, part] of [['data', data], ['permissions', permissions]]) {
    const blocked = part.blocked ?? [];
    if (!Array.isArray(blocked)) fail(`${name}.json blocked must be an array`, 'validate');
    if (blocked.length) {
      const first = blocked[0];
      fail(`${name}.json has ${blocked.length} blocked item(s), first: ${first?.key ?? ''} ${first?.reason ?? ''}`.trim(), 'validate');
    }
  }
  if (permissions.denyByDefault !== true) {
    fail('permissions.json must set denyByDefault: true', 'validate');
  }
  if (!Array.isArray(ui.pages) || !ui.pages.length) {
    fail('ui.json must contain at least one page', 'validate');
  }
  const pageKeys = new Set();
  for (const page of ui.pages) {
    if (!page?.apiName) fail('every page needs an apiName', 'validate');
    const key = page.variantKey ?? page.apiName;
    if (pageKeys.has(key)) fail(`duplicate page variant ${JSON.stringify(key)}`, 'validate');
    pageKeys.add(key);
    if (!Array.isArray(page.components)) {
      fail(`page ${page.apiName} components must be an array`, 'validate');
    }
    const ids = new Set();
    const walk = (components) => {
      for (const component of components) {
        if (!component?.id || !component?.type) {
          fail(`page ${page.apiName} has a component without id/type`, 'validate');
        }
        if (ids.has(component.id)) {
          fail(`page ${page.apiName} has duplicate component id ${JSON.stringify(component.id)}`, 'validate');
        }
        ids.add(component.id);
        walk(component.children ?? []);
      }
    };
    walk(page.components);
  }
  if (!functions.bindings || typeof functions.bindings !== 'object'
      || Array.isArray(functions.bindings)) {
    fail('functions.json bindings must be an object', 'validate');
  }
  scanForSecrets(pkg, 'package');
  return pkg;
}
