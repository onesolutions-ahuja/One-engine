// Name and literal helpers for the GO Publish code generators.
// Real apiNames become readable Go/Dart identifiers; nothing is renamed
// silently -- a collision gets a numeric suffix in input order, so the
// same package always generates byte-identical output.

export class CodegenError extends Error {
  constructor(reason, where) {
    super(where ? `${where}: ${reason}` : reason);
    this.name = 'CodegenError';
    this.reason = reason;
    this.where = where ?? null;
  }
}

export const fail = (reason, where) => { throw new CodegenError(reason, where); };

const words = (value) => String(value ?? '')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean);

// "till_page" -> "TillPage", "Product" -> "Product", "TILL" -> "Till"
export function pascal(value) {
  const parts = words(value).map((word) => {
    const lower = word.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
  let name = parts.join('');
  if (!name) name = 'Unnamed';
  if (/^[0-9]/.test(name)) name = `N${name}`;
  return name;
}

// "tillPage" -> "till_page" (file names)
export function snake(value) {
  const name = words(value).map((word) => word.toLowerCase()).join('_');
  if (!name) return 'unnamed';
  return /^[0-9]/.test(name) ? `n_${name}` : name;
}

// "demo-stores" -> "demo-stores" (Go module path segment / pub name part)
export function slug(value, fallback) {
  const name = String(value ?? '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return name || fallback;
}

// Registry that hands out unique names deterministically.
export class NameRegistry {
  constructor() { this.used = new Map(); }
  claim(base) {
    const first = this.used.get(base) ?? 0;
    this.used.set(base, first + 1);
    return first === 0 ? base : `${base}${first + 1}`;
  }
}

export const goString = (value) => JSON.stringify(String(value));

export function goLiteral(value, where) {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'string') return goString(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`non-finite number ${value}`, where);
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[]any{${value.map((item) => goLiteral(item, where)).join(', ')}}`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, item]) => `${goString(key)}: ${goLiteral(item, where)}`);
    return `map[string]any{${entries.join(', ')}}`;
  }
  return fail(`unsupported literal of type ${typeof value}`, where);
}

export const dartString = (value) => `'${String(value)
  .replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  .replace(/\$/g, '\\$').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;

export function dartLiteral(value, where, indent = '') {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return dartString(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`non-finite number ${value}`, where);
    return String(value);
  }
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    const items = value.map((item) => `${indent}  ${dartLiteral(item, where, `${indent}  `)},`);
    return `[\n${items.join('\n')}\n${indent}]`;
  }
  if (typeof value === 'object') {
    // A converted binding property: the shell resolves it by key, the
    // saved property itself is never copied into generated code.
    if (value.kind === 'binding' && typeof value.functionsKey === 'string') {
      return `SmartBinding(${dartString(value.functionsKey)})`;
    }
    const entries = Object.entries(value);
    if (!entries.length) return '<String, Object?>{}';
    const lines = entries.map(([key, item]) =>
      `${indent}  ${dartString(key)}: ${dartLiteral(item, where, `${indent}  `)},`);
    return `<String, Object?>{\n${lines.join('\n')}\n${indent}}`;
  }
  return fail(`unsupported literal of type ${typeof value}`, where);
}
