// Named credential references (owner, 2026-12-20): list every credential
// the app references, by NAME only — secrets are never read or packaged;
// the Go server resolves the name server-side. References come from
// EMAIL/WHATSAPP/SMS steps (first argument is the named credential, see
// expression-engine/FormulaActions.ts) anywhere in bindings (including
// nested subs/flows), and from flow element config namedCredentialId
// resolved to a name through the tenant credential list the bundle read
// (id + name + enabled only, never secret columns). CALLOUT references a
// Connector.Operation; its credential is bound server-side per connector
// app, not named in the app, so it is not listed here.

const CREDENTIAL_STEPS = new Set(['EMAIL', 'WHATSAPP', 'SMS']);
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/**
 * collectCredentialReferences({bindings, flows, credentialNameById})
 * -> [{name, usedBy: [bindingKey|flow:<apiName>]}] sorted by name,
 * plus unresolved flow credential ids [{id, usedBy}] (name unknown).
 */
export function collectCredentialReferences({
  bindings = {}, flows = [], credentialNameById = {},
} = {}) {
  const byName = new Map();
  const unresolved = [];
  const add = (name, usedBy) => {
    if (!name || typeof name !== 'string') return;
    if (!byName.has(name)) byName.set(name, new Set());
    byName.get(name).add(usedBy);
  };
  const walk = (node, usedBy) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((item) => walk(item, usedBy)); return; }
    if (CREDENTIAL_STEPS.has(String(node.name ?? '').toUpperCase())
      && typeof node.object === 'string' && node.object) {
      add(node.object, usedBy);
    }
    // Steps live under steps/body/elseBody/subs/events; expression trees
    // (kind: literal/reference/binary/call) never contain steps.
    if (node.kind && node.kind !== 'action' && node.kind !== 'action-flows'
      && node.kind !== 'general-code' && node.kind !== 'nested') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'expression' || key === 'values' || key === 'fields') continue;
      walk(value, usedBy);
    }
  };
  for (const [key, binding] of Object.entries(bindings)) walk(binding, key);
  for (const flow of flows) {
    const usedBy = `flow:${flow.apiName}`;
    walk(flow.elements, usedBy);
    const scan = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(scan); return; }
      const id = node.namedCredentialId;
      if (typeof id === 'string' && UUID.test(id)) {
        const name = credentialNameById[id];
        if (name) add(name, usedBy);
        else unresolved.push({ id, usedBy });
      }
      Object.values(node).forEach(scan);
    };
    scan(flow.elements);
  }
  return {
    namedCredentials: [...byName.entries()]
      .map(([name, usedBy]) => ({ name, usedBy: [...usedBy].sort() }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    unresolved,
  };
}
