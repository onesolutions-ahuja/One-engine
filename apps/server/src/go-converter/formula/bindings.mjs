// Convert one binding property value (phase 2).
// - actionFlows: each event formula -> action steps; VB code also converted
//   (proves the VB converter; steps taken from formula when both present,
//   from code when formula missing). Other event keys preserved exactly.
// - generalCode: VB Subs -> converted steps per Sub.
// - filterFormula / leading-= strings: converted expression (or action).
// - @field strings: typed data reference (data phase resolves).
// - anything else: data-ref/value preserved exactly for data phase.
// Throws FormulaBlocked on unknown command / parse failure.
import { convertFormula, typedReference } from './convert.mjs';
import { convertVbCode, convertGeneralCode } from './vb.mjs';

export function convertBindingValue(key, value, stats) {
  if (key === 'actionFlows' && value && typeof value === 'object' && !Array.isArray(value)) {
    const events = {};
    for (const [event, flow] of Object.entries(value)) {
      if (!flow || typeof flow !== 'object') { events[event] = { value: flow }; continue; }
      const { formula, code, ...rest } = flow;
      const converted = { ...rest };
      let steps = null;
      if (typeof code === 'string' && code.trim()) {
        const vbSteps = convertVbCode(code, stats);
        converted.codeConverted = true;
        converted.codeStepCount = vbSteps.length;
        if (!formula) steps = vbSteps;
      }
      if (typeof formula === 'string' && formula.trim() && formula.trim() !== '=') {
        const result = convertFormula(formula, { context: 'action', stats });
        steps = result.steps;
      } else if (formula === '=') {
        steps = [];
        converted.blankFormula = true;
      }
      if (steps) converted.steps = steps;
      events[event] = converted;
    }
    return { kind: 'action-flows', events };
  }
  if (key === 'generalCode' && typeof value === 'string') {
    if (!value.trim()) return { kind: 'general-code', subs: {} };
    return { kind: 'general-code', subs: convertGeneralCode(value, stats) };
  }
  if (key === 'filterFormula' && typeof value === 'string') {
    if (!value.trim()) return { kind: 'expression', expression: { kind: 'literal', value: null }, blank: true };
    return convertFormula(value, { context: 'filter', stats });
  }
  if (typeof value === 'string' && value.trim().startsWith('=')) {
    return convertFormula(value, { stats });
  }
  if (typeof value === 'string' && /^@[A-Za-z][A-Za-z0-9_.]*$/.test(value.trim())) {
    return { kind: 'data-reference', reference: typedReference(value.trim().slice(1)) };
  }
  return { kind: 'data-value', value };
}
