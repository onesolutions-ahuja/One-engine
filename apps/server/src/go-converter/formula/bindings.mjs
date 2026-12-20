// Convert one binding property value.
// Runtime truth (codeEditorModel.ts): a saved Formula action keeps
// actionType "Formula" with `formula` generated from VB `code` by
// vbCodeToFormula; runtime runs the formula, editor reopens the code.
// So formula is authoritative when present — code is converted only when
// formula is missing. Converting both let either side block publish even
// when the side runtime runs was fine (live PublishGO 29 blockers).
// Nested containers (any depth/count): walk generically; any nested
// formula/code/action object converts, plain scalars copy exactly.
import { convertFormula, typedReference, FUNCTIONS, ACTIONS } from './convert.mjs';
import { convertVbCode, convertGeneralCode, parseSubs } from './vb.mjs';

const COMMANDS = new Set([...Object.keys(FUNCTIONS), ...Object.keys(ACTIONS)]);
export function looksLikeFormula(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text) return false;
  // Runtime formulaTexts.looksLikeFormula: URLs/emails/dates are values,
  // COLLECTION(...) without '=' stays display text.
  if (/^(?:https?:\/\/|asset:|data:image\/)/i.test(text)) return false;
  if (/^[^\s@=(),"&]+@[^\s@]+\.[^\s@]+$/.test(text)) return false;
  if (/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?$/.test(text)) return false;
  if (/^COLLECTION\s*\(/i.test(text)) return false;
  if (text.startsWith('=')) return text.length > 1;
  if (/^@[A-Za-z][A-Za-z0-9_.]*\s*:=/.test(text)) return true;
  if (/^@[A-Za-z][A-Za-z0-9_.]*\s*[-+*/^&<>]/.test(text)) return true;
  const call = /^([A-Za-z][A-Za-z0-9_]*)\s*\(/.exec(text);
  if (call && COMMANDS.has(call[1].toUpperCase())) return true;
  // Display formula without '=': "£" & @Product.Price, @Product.Price + 1
  if (/@[A-Za-z][A-Za-z0-9_.]*/.test(text) && /[-+*/^&<>=(]/.test(text)) return true;
  return false;
}

function convertFlow(flow, stats, context) {
  if (!flow || typeof flow !== 'object' || Array.isArray(flow)) return { value: flow };
  const { formula, code, actionType, ...rest } = flow;
  const converted = { ...(actionType ? { actionType } : {}), ...convertNested(rest, stats, context) };
  let steps = null;
  const hasFormula = typeof formula === 'string' && formula.trim() && formula.trim() !== '=';
  if (hasFormula) {
    steps = convertFormula(formula, { context: 'action', stats }).steps;
    if (typeof code === 'string' && code.trim()) converted.codePresent = true;
  } else if (typeof code === 'string' && code.trim()) {
    steps = convertVbCode(code, stats, context.subs ?? new Map());
    converted.codeConverted = true;
  } else if (formula === '=') {
    steps = []; converted.blankFormula = true;
  }
  // AdjustNumber and friends carry sibling formulas beside the main one.
  for (const key of ['incrementFormula', 'decrementFormula']) {
    if (typeof flow[key] === 'string' && flow[key].trim())
      converted[key] = convertFormula(flow[key], { context: 'value', stats });
  }
  if (steps) converted.steps = steps;
  return converted;
}

// Generic recursive conversion of any nested container value.
export function convertNested(value, stats, context = {}, keyHint = '') {
  if (Array.isArray(value)) return value.map((item) => convertNested(item, stats, context, keyHint));
  if (value && typeof value === 'object') {
    if (typeof value.actionType === 'string' || typeof value.formula === 'string'
      || typeof value.code === 'string') return convertFlow(value, stats, context);
    return Object.fromEntries(Object.entries(value)
      .map(([k, v]) => [k, convertNested(v, stats, context, k)]));
  }
  if (typeof value === 'string') {
    if (/formula$/i.test(keyHint) && value.trim())
      return convertFormula(value, { stats });
    if (keyHint === 'code' && value.trim())
      return { kind: 'vb-code', steps: convertVbCode(value, stats, context.subs ?? new Map()) };
    if (value.trim() === '=') return convertFormula(value, { stats });
    if (looksLikeFormula(value)) return convertFormula(value, { stats });
    if (/^@[A-Za-z][A-Za-z0-9_.]*$/.test(value.trim()))
      return { kind: 'data-reference', reference: typedReference(value.trim().slice(1)) };
    // Flow input sources: $event.x / $state.x / $session stay typed.
    const dollar = /^\$(event|state|session)(?:\.([A-Za-z][A-Za-z0-9_.]*))?$/.exec(value.trim());
    if (dollar) return { kind: 'data-reference', reference: { kind: 'reference', scope: dollar[1], path: [dollar[1], ...(dollar[2] ? dollar[2].split('.') : [])], raw: value.trim() } };
  }
  return value;
}

export function collectSubs(pages, codeModules, stats) {
  // General code on any page + app code modules: one sub registry so event
  // code calling Helper()/Module.Helper() converts with its body.
  const subs = new Map();
  const addCode = (code, module) => {
    if (typeof code !== 'string' || !code.trim()) return;
    for (const sub of parseSubs(code).values()) {
      subs.set(sub.name.toLowerCase(), { ...sub, module });
      if (module) subs.set(`${module.toLowerCase()}.${sub.name.toLowerCase()}`, { ...sub, module });
    }
  };
  for (const page of pages ?? []) {
    for (const c of page.components ?? []) {
      addCode(c.properties?.generalCode, undefined);
      for (const child of c.children ?? []) addCode(child.properties?.generalCode, undefined);
    }
  }
  for (const mod of codeModules ?? []) addCode(mod.code, mod.name);
  return subs;
}

export function convertBindingValue(key, value, stats, context = {}) {
  if (key === 'actionFlows') {
    let flows = value;
    if (typeof value === 'string' && value.trim()) {
      try { flows = JSON.parse(value); } catch { flows = null; }
      if (!flows || typeof flows !== 'object')
        flows = { click: { actionType: 'Formula', formula: value } };
    }
    if (flows && typeof flows === 'object' && !Array.isArray(flows)) {
      const events = {};
      for (const [event, flow] of Object.entries(flows))
        events[event] = convertFlow(flow, stats, context);
      return { kind: 'action-flows', events };
    }
    return { kind: 'data-value', value };
  }
  if (key === 'generalCode' && typeof value === 'string') {
    if (!value.trim()) return { kind: 'general-code', subs: {} };
    return { kind: 'general-code', subs: convertGeneralCode(value, stats, context.subs) };
  }
  if (key === 'filterFormula' && typeof value === 'string') {
    if (!value.trim()) return { kind: 'expression', expression: { kind: 'literal', value: null }, blank: true };
    return convertFormula(value, { context: 'filter', stats });
  }
  if (typeof value === 'string') {
    if (value.trim() === '=') return convertFormula(value, { stats });
    if (looksLikeFormula(value)) return convertFormula(value, { stats });
    if (/^@[A-Za-z][A-Za-z0-9_.]*$/.test(value.trim()))
      return { kind: 'data-reference', reference: typedReference(value.trim().slice(1)) };
    return { kind: 'data-value', value };
  }
  if (value && typeof value === 'object') {
    // Any nested container: exact value for data phase + converted tree
    // (nested formulas/actions/refs at any depth are never plain-copied).
    return { kind: 'nested', value, converted: convertNested(value, stats, context, key) };
  }
  return { kind: 'data-value', value };
}
