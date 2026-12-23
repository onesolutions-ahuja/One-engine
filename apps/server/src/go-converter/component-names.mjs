// What formulas and actions call each part of a page: @ThisPage.<Name>.
// Same rule as the published app (system-support/page-component-names.ts
// and FormulaComponentState.ts componentStateName): the name typed in Page
// Builder, else the type and a number (smarttextbox1), in saved order.
const canonical = (name) => name.trim().toLocaleLowerCase('en');
const usable = (name) => name.length <= 110 && !/[\u0000-\u001f\u007f]/.test(name);
const stemOf = (type) => {
  const api = type.startsWith('Custom:') ? type.slice(7) : type;
  return (api.replace(/[^A-Za-z0-9]/g, '').toLowerCase().replace(/^[0-9]+/, '') || 'component').slice(0, 64);
};

/** Component id -> its name on the page. */
export function componentInstanceNames(components) {
  const names = new Map();
  const used = new Set();
  for (const item of components) {
    const raw = item.properties?.navigatorName;
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const name = raw.trim();
    if (!usable(name) || used.has(canonical(name))) continue;
    used.add(canonical(name));
    names.set(item.id, name);
  }
  const last = new Map();
  for (const item of components) {
    const name = names.get(item.id);
    const stem = stemOf(String(item.type));
    const match = name && new RegExp(`^${stem}([0-9]+)$`, 'i').exec(name);
    if (match) last.set(stem, Math.max(last.get(stem) ?? 0, Number(match[1])));
  }
  for (const item of components) {
    if (names.has(item.id)) continue;
    const stem = stemOf(String(item.type));
    let number = (last.get(stem) ?? 0) + 1;
    while (used.has(stem + number)) number += 1;
    last.set(stem, number);
    names.set(item.id, stem + number);
    used.add(stem + number);
  }
  return names;
}

/** The name as formulas spell it; null when no formula can. */
export function componentStateName(name) {
  if (typeof name !== 'string') return null;
  const token = name.trim().replace(/[ -]+/g, '_');
  return /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(token) ? token : null;
}
