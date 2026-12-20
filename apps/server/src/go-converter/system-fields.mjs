// System record fields: present on EVERY object at runtime, so they are
// never in the supplied schema field list -- and must never block publish
// (live blockers: OrderLine.CreatedAt, Order.CreatedDate, GRN.Name, ...).
//
// Derived from the runtime source at conversion time when it is present
// (server tree), so a runtime change needs no converter change:
//   object-engine/SystemFields.ts      systemRecordFields
//   page-compiler/code/checkPageFormulas.ts  SYSTEM_FIELDS (formula check)
//   page-compiler/code/generateCode.ts       SYSTEM_KIND
//   system-files/record-engine.ts            record shape Id/CreatedAt/...
// Fallback below is the union of those lists (standalone converter, where
// the runtime tree may not sit beside it); the drift test enumerates the
// runtime lists against this module and fails if they diverge.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FALLBACK = [
  'Id', 'Name', 'CreatedDate', 'CreatedAt', 'LastModifiedDate',
  'CreatedById', 'LastModifiedById', 'CreatedBy', 'LastModifiedBy',
  'OwnerId', 'Owner', 'RecordTypeId', 'IsDeleted', 'SystemModstamp',
];

// Canonical casing for names runtime lists carry lower-case.
const CANONICAL = new Map(FALLBACK.map((f) => [f.toLowerCase(), f]));

function quotedList(source, marker) {
  const at = source.indexOf(marker);
  if (at < 0) return [];
  const open = source.indexOf('[', at);
  const close = source.indexOf(']', open);
  if (open < 0 || close < 0) return [];
  return [...source.slice(open, close).matchAll(/'([A-Za-z][A-Za-z0-9_]*)'/g)]
    .map((m) => m[1]);
}

function runtimeSystemFields() {
  const here = dirname(fileURLToPath(import.meta.url));
  // Server: apps/server/src/go-converter -> apps/server/src/<...>
  // Standalone: go-converter/src -> ../One-engine/apps/server/src/<...>
  const roots = [
    join(here, '..'),
    join(here, '..', '..', 'One-engine', 'apps', 'server', 'src'),
    process.env.GO_CONVERTER_ONE_ENGINE
      ? join(process.env.GO_CONVERTER_ONE_ENGINE, 'apps', 'server', 'src') : null,
  ].filter(Boolean);
  const found = new Set();
  const read = (rel) => {
    for (const root of roots) {
      const path = join(root, rel);
      if (existsSync(path)) {
        try { return readFileSync(path, 'utf8'); } catch { /* fallback */ }
      }
    }
    return null;
  };
  const systemFields = read('object-engine/SystemFields.ts');
  if (systemFields) {
    for (const f of quotedList(systemFields, 'systemRecordFields')) found.add(f);
  }
  const check = read('page-compiler/code/checkPageFormulas.ts');
  if (check) {
    for (const f of quotedList(check, 'SYSTEM_FIELDS')) {
      found.add(CANONICAL.get(f.toLowerCase()) ?? f);
    }
  }
  const generate = read('page-compiler/code/generateCode.ts');
  if (generate) {
    const at = generate.indexOf('SYSTEM_KIND');
    if (at >= 0) {
      const slice = generate.slice(at, generate.indexOf('};', at));
      for (const m of slice.matchAll(/([A-Za-z][A-Za-z0-9_]*)\s*:/g)) {
        if (m[1] !== 'Record' && m[1] !== 'ValueKind') found.add(m[1]);
      }
    }
  }
  return found;
}

const derived = runtimeSystemFields();
// Union: runtime-derived (authoritative, grows with runtime) + fallback
// aliases runtime record shape carries (CreatedAt/SystemModstamp/...).
export const SYSTEM_FIELDS = [...new Set([...derived, ...FALLBACK])].sort();
const SYSTEM_LOWER = new Set(SYSTEM_FIELDS.map((f) => f.toLowerCase()));

export const isSystemField = (field) =>
  SYSTEM_LOWER.has(String(field ?? '').toLowerCase());

/** Field names + every system field (canonical casing, deduped ci). */
export function withSystemFields(fields = []) {
  const seen = new Map();
  for (const f of [...fields, ...SYSTEM_FIELDS]) {
    const name = typeof f === 'string' ? f : f?.apiName ?? f?.name;
    if (name && !seen.has(String(name).toLowerCase())) {
      seen.set(String(name).toLowerCase(), String(name));
    }
  }
  return [...seen.values()];
}
