// System/setup objects the runtime serves from fixed SQL sources even if
// a definition row is missing/soft-deleted (setup-records.ts shapes,
// core-objects.ts SYSTEM_OBJECTS). Derived from runtime source at
// conversion time when present; fallback is that same list. An app
// querying/toggling one must never block publish for a missing row.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withSystemFields } from './system-fields.mjs';

const FALLBACK_SHAPES = {
  PermissionSet: ['Id', 'Name', 'Label', 'Description'],
  CustomPermission: ['Id', 'Name', 'Label'],
  UserPermissionSet: ['Id', 'User', 'PermissionSet'],
  PermissionSetCustomPermission: ['Id', 'PermissionSet', 'CustomPermission'],
  ObjectAccess: ['Id', 'PermissionSet', 'Object', 'Read', 'Create', 'Edit', 'Delete'],
  FieldAccess: ['Id', 'PermissionSet', 'Object', 'Field', 'Read', 'Edit'],
};
const FALLBACK_SYSTEM = [
  'User', 'Tenant', 'Role', 'PermissionSet', 'PermissionAssignment',
  'AppExchange', 'FieldDefinition', 'ComponentDefinition', 'PageDefinition',
  'FlowDefinition', 'NamedDevice', 'IncomingWebhook', 'CashLedger',
  'Communication', 'Company',
];

function runtimeFile(rel) {
  const here = dirname(fileURLToPath(import.meta.url));
  const roots = [
    join(here, '..'),
    join(here, '..', '..', 'One-engine', 'apps', 'server', 'src'),
    process.env.GO_CONVERTER_ONE_ENGINE
      ? join(process.env.GO_CONVERTER_ONE_ENGINE, 'apps', 'server', 'src') : null,
  ].filter(Boolean);
  for (const root of roots) {
    const path = join(root, rel);
    if (existsSync(path)) {
      try { return readFileSync(path, 'utf8'); } catch { /* fallback */ }
    }
  }
  return null;
}

function derive() {
  const shapes = { ...FALLBACK_SHAPES };
  const setup = runtimeFile('system-support/setup-records.ts');
  if (setup) {
    const at = setup.indexOf('const shapes');
    const block = at >= 0 ? setup.slice(at, setup.indexOf('};', at)) : '';
    for (const m of block.matchAll(/(\w+):\{([^}]*)\}/g)) {
      shapes[m[1]] = [...m[2].matchAll(/(\w+):/g)].map((x) => x[1]);
    }
  }
  const system = new Set(FALLBACK_SYSTEM);
  const core = runtimeFile('app-seeders/core-objects.ts');
  if (core) {
    const at = core.indexOf('SYSTEM_OBJECTS');
    const block = at >= 0 ? core.slice(core.indexOf('[', at), core.indexOf(']', at)) : '';
    for (const m of block.matchAll(/'([A-Za-z][A-Za-z0-9_]*)'/g)) system.add(m[1]);
  }
  const objects = {};
  for (const name of system) objects[name] = withSystemFields(shapes[name] ?? []);
  for (const [name, fields] of Object.entries(shapes)) {
    objects[name] = withSystemFields(fields);
  }
  return objects;
}

export const SYSTEM_OBJECTS = derive();

/** Schema objects + system/setup objects (supplied fields win/merge). */
export function withSystemObjects(objects = {}) {
  const out = {};
  const byLower = new Map();
  for (const [name, fields] of Object.entries(SYSTEM_OBJECTS)) {
    out[name] = [...fields];
    byLower.set(name.toLowerCase(), name);
  }
  for (const [name, fields] of Object.entries(objects ?? {})) {
    const list = Array.isArray(fields) ? fields
      : Array.isArray(fields?.fields) ? fields.fields : [];
    const canonical = byLower.get(name.toLowerCase()) ?? name;
    out[canonical] = withSystemFields([...(out[canonical] ?? []), ...list]);
  }
  return out;
}
