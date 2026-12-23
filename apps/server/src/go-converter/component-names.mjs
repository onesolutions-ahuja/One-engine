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

// ---- What a pick clears -----------------------------------------------------
// Picking another category clears the item picked under the old one: the
// published app's rule (PageRuntime/pageStateDependencies.ts), worked out
// here once from the saved settings.
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const DISPLAY_ONLY = /^(?:visibleFormula|disabledFormula|visibleSource|multiPageVisible|multiPageActive|label|caption|title|subtitle|placeholder|helpText|tooltip)$|(?:Color|Label|Caption|Text|Source)$/i;
const PICKS = ['change', 'select', 'itemSelect', 'rowSelect', 'click', 'itemClick', 'rowClick'];
const part = (name) => `part:${name.toLowerCase()}`;
const saved = (name) => `value:${name}`;
const outsideQuotes = (text) => text.replace(/"(?:[^"]|"")*"/g, '""');

/** Names a COLLECTION("Name", ...) setting publishes its pick under. */
export function collectionNames(properties) {
  const names = new Set();
  for (const value of Object.values(properties ?? {})) {
    if (typeof value !== 'string') continue;
    for (const match of value.matchAll(/\bCOLLECTION\(\s*(?:"([^"]+)"|([A-Za-z][A-Za-z0-9_]*)(?=\s*[,)]))/gi)) {
      const name = componentStateName(match[1] ?? match[2]);
      if (name) names.add(name);
    }
  }
  return [...names];
}

function readsOf(value, inputs) {
  if (typeof value !== 'string' || !/@ThisPage/i.test(value)) return;
  for (const [, first, second, third] of outsideQuotes(value)
    .matchAll(/@ThisPage\.([A-Za-z_]\w*)\.([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?/gi)) {
    if (/^Session$/i.test(first)) continue;
    if (/^(Till|Device)$/i.test(first) && !third) continue;
    if ((/^Selected$/i.test(second) && third) || (/^(Value|Text)$/i.test(second) && !third && !/^Input$/i.test(first))) {
      inputs.add(part(first));
    } else if (!third && KEY.test(second)) inputs.add(saved(second));
  }
}

/** "part:<name>" or "value:<key>" -> everything a change of it clears. */
export function pageClears(components, names) {
  const graph = new Map();
  for (const { id, properties: props = {} } of components) {
    const inputs = new Set();
    const outputs = new Set();
    const own = componentStateName(names.get(id));
    if (own) outputs.add(part(own));
    for (const name of collectionNames(props)) outputs.add(part(name));
    const byField = props.filterMode === 'Field';
    const noFields = !Array.isArray(props.filters) || !props.filters.length;
    for (const filter of props.filterMode === 'Formula' || !Array.isArray(props.filters) ? [] : props.filters) {
      const source = filter?.value;
      if (typeof source?.key !== 'string') continue;
      if (source.source === 'PageState' && KEY.test(source.key)) inputs.add(saved(source.key));
      const picked = source.source === 'CollectionState'
        && /^([A-Za-z]\w{0,79})\.state\.(?:Id|Name|Value|Text|Field|Criteria)$/i.exec(source.key);
      if (picked) inputs.add(part(picked[1]));
    }
    if (!byField || noFields) readsOf(props.filterFormula, inputs);
    for (const [name, value] of Object.entries(props)) {
      if (name === 'filterFormula' || (name !== 'collectionFormula' && DISPLAY_ONLY.test(name))) continue;
      readsOf(value, inputs);
    }
    if (typeof props.relatedFilterKey === 'string' && KEY.test(props.relatedFilterKey)) {
      inputs.add(saved(props.relatedFilterKey));
    }
    for (const event of PICKS) {
      const action = props.actionFlows?.[event];
      if (action?.actionType === 'PageState' && KEY.test(action.stateKey ?? '')) outputs.add(saved(action.stateKey));
      if (action?.actionType === 'Flow') {
        for (const key of Object.values(action.outputs ?? {})) {
          if (typeof key === 'string' && KEY.test(key)) outputs.add(saved(key));
        }
      }
      const assigned = action?.actionType === 'Formula' && typeof action.formula === 'string'
        && /^@ThisPage\.[A-Za-z_]\w{0,79}\.([A-Za-z]\w{0,63})\s*:=/i.exec(action.formula.trim());
      if (assigned) outputs.add(saved(assigned[1]));
    }
    for (const input of inputs) {
      for (const output of outputs) {
        if (input !== output) graph.set(input, (graph.get(input) ?? new Set()).add(output));
      }
    }
  }
  const clears = {};
  for (const root of [...graph.keys()].sort()) {
    const seen = new Set([root]);
    const pending = [root];
    while (pending.length) {
      for (const child of graph.get(pending.shift()) ?? []) {
        if (!seen.has(child)) { seen.add(child); pending.push(child); }
      }
    }
    seen.delete(root);
    if (seen.size) clears[root] = [...seen].sort();
  }
  return clears;
}

/** What a page needs from the device it is open on. asksTill: it reads the
 * till, so a device that is none yet is asked "Which till is this?".
 * sells: its rows belong to its own sale, which paired screens follow; a
 * page that follows another device (MirrorKey) never sells. */
export function pageUses(components) {
  const text = JSON.stringify(components.map((component) => component.properties ?? {}));
  const follows = /@ThisPage\.Device\.MirrorKey\b/i.test(text);
  return {
    ...(/@ThisPage\.Till\b/i.test(text) ? { asksTill: true } : {}),
    ...(!follows && /@ThisPage\.Session\.Id\b/i.test(text) ? { sells: true } : {}),
    ...(follows ? { follows: true } : {}),
  };
}
