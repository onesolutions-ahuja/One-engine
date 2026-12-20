// Converted formula expression tree -> Go expression.
// References read from the handler's values map through the engine, so
// permission-checked data stays server-side. Pure formula functions map
// to named formula helpers (formula.IsBlank, formula.Round, ...). Data
// calls (SUMIFS, TABLE, VERIFYPIN, ...) must already be lifted into
// data.json by the converter; one appearing raw here fails clearly
// instead of generating a placeholder or a generic interpreter.
import { fail, goLiteral, goString, pascal } from './names.mjs';

export const PURE_FUNCTIONS = new Set([
  'IF', 'IFERROR', 'AND', 'OR', 'NOT', 'ISBLANK', 'ISNULL', 'ISNUMBER',
  'BLANKVALUE', 'NULLVALUE', 'TEXT', 'FORMAT', 'VALUE', 'LEN', 'CHAR',
  'SUM', 'LOWER', 'UPPER', 'PROPER', 'LEFT', 'RIGHT', 'FIND', 'SUBSTITUTE',
  'MID', 'TRIM', 'LPAD', 'RPAD', 'CONCAT', 'CONCATENATE', 'ABS', 'INT',
  'FLOOR', 'CEILING', 'MOD', 'RANDBETWEEN', 'CONTAINS', 'BEGINS',
  'ISPICKVAL', 'INCLUDES', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'MIN', 'MAX',
  'DATE', 'DATEVALUE', 'TODAY', 'NOW', 'DAY', 'MONTH', 'YEAR', 'HOUR',
  'MINUTE', 'SECOND', 'WEEKDAY', 'ADDDAYS', 'ADDMONTHS', 'TIMEVALUE',
  'TIMENOW',
]);

export const DATA_FUNCTIONS = new Set([
  'SUMIFS', 'COUNTIFS', 'AVERAGEIFS', 'MINIFS', 'MAXIFS', 'CONNECTED', 'GEOLOCATION', 'DISTANCE',
  'TENANT', 'FLOW', 'ISNEW', 'ISCHANGED', 'PRIORVALUE',
]);

const FUNCTION_HELPERS = {
  IFERROR: 'IfError', ISBLANK: 'IsBlank', ISNULL: 'IsNull',
  ISNUMBER: 'IsNumber', BLANKVALUE: 'BlankValue', NULLVALUE: 'NullValue',
  DATEVALUE: 'DateValue', TIMEVALUE: 'TimeValue', TIMENOW: 'TimeNow',
  ADDDAYS: 'AddDays', ADDMONTHS: 'AddMonths', ROUNDUP: 'RoundUp',
  ROUNDDOWN: 'RoundDown', ISPICKVAL: 'IsPickVal', RANDBETWEEN: 'RandBetween',
};

const BINARY = {
  '+': 'Add', '-': 'Subtract', '*': 'Multiply', '/': 'Divide',
  '%': 'Mod', '^': 'Power', '&': 'Concat',
  '=': 'Equal', '==': 'Equal', '<>': 'NotEqual', '!=': 'NotEqual',
  '<': 'Less', '<=': 'LessOrEqual', '>': 'Greater', '>=': 'GreaterOrEqual',
};

export function goExpression(node, where, options = {}) {
  if (!node || typeof node !== 'object') {
    fail(`expression is missing or not an object: ${JSON.stringify(node)}`, where);
  }
  switch (node.kind) {
    case 'literal':
      return goLiteral(node.value ?? null, where);
    case 'reference': {
      const path = Array.isArray(node.path) && node.path.length
        ? node.path.map(String)
        : String(node.raw ?? '').replace(/^@/, '').split('.').filter(Boolean);
      if (!path.length) fail('reference has no path', where);
      return `formula.Get(values, ${path.map(goString).join(', ')})`;
    }
    case 'unary': {
      const value = goExpression(node.value, where, options);
      if (node.operator === 'NOT') return `formula.Not(${value})`;
      if (node.operator === '-') return `formula.Negate(${value})`;
      if (node.operator === '+') return value;
      return fail(`unsupported unary operator ${JSON.stringify(node.operator)}`, where);
    }
    case 'binary': {
      const operator = String(node.operator ?? '').toUpperCase();
      const left = goExpression(node.left, where, options);
      const right = goExpression(node.right, where, options);
      if (operator === 'AND') return `formula.And(${left}, ${right})`;
      if (operator === 'OR') return `formula.Or(${left}, ${right})`;
      const helper = BINARY[operator];
      if (!helper) fail(`unsupported operator ${JSON.stringify(node.operator)}`, where);
      return `formula.${helper}(${left}, ${right})`;
    }
    case 'call': {
      const name = String(node.name ?? '').toUpperCase();
      const args = (node.args ?? []).map((arg) => goExpression(arg, where, options));
      if (name === 'IF') {
        if (args.length < 2 || args.length > 3) {
          fail(`IF takes 2 or 3 arguments, got ${args.length}`, where);
        }
        // Closures keep IF lazy: the untaken branch never runs.
        const otherwise = args[2] ?? 'nil';
        return `formula.IfElse(${args[0]}, func() any { return ${args[1]} }, func() any { return ${otherwise} })`;
      }
      if (name === 'VERIFYPIN') {
        if (!options.verifyPin) {
          fail('VERIFYPIN gate needs a statement context (VerifyPersonPIN)', where);
        }
        return options.verifyPin(node.args ?? []);
      }
      if (name === 'COLLECTION') {
        // COLLECTION(name, items...): name labels the collection, the
        // value is the flattened item list (runtime FormulaCollection).
        if (args.length < 2) fail('COLLECTION needs a name and at least one item', where);
        return `formula.Collection(${args.slice(1).join(', ')})`;
      }
      if (name === 'TABLE') {
        // TABLE(source, columns...): project named fields from rows
        // already authorised/resolved into values.
        if (args.length < 2) fail('TABLE needs a source and at least one column', where);
        const columns = (node.args ?? []).slice(1).map((arg) => {
          const column = arg.kind === 'literal' ? arg.value
            : arg.kind === 'reference' ? (arg.path ?? []).at(-1) : null;
          if (typeof column !== 'string' || !column) {
            fail('TABLE columns must be field names', where);
          }
          return goString(column);
        });
        return `formula.Table(${args[0]}, ${columns.join(', ')})`;
      }
      if (name === 'CONNECTED' && options.connected) {
        return options.connected(node.args ?? []);
      }
      if (DATA_FUNCTIONS.has(name)) {
        // Aggregates resolved into data.json read back by id.
        const aggregateId = options.aggregateFor?.(node);
        if (aggregateId) {
          return `formula.Get(values, "aggregates", ${goString(aggregateId)})`;
        }
        fail(`${name} is a data call and must be resolved into data.json by the converter, not generated inline`, where);
      }
      if (!PURE_FUNCTIONS.has(name)) {
        fail(`unsupported formula function ${name || '(unnamed)'}`, where);
      }
      const helper = FUNCTION_HELPERS[name] ?? pascal(name);
      return `formula.${helper}(${args.join(', ')})`;
    }
    default:
      return fail(`unsupported expression kind ${JSON.stringify(node.kind)}`, where);
  }
}

// A binding value that is a plain saved value (data-value / nested /
// data-reference) as a Go expression, or null when it is not one.
export function goBindingValue(binding, where, options = {}) {
  if (!binding || typeof binding !== 'object') return null;
  switch (binding.kind) {
    case 'expression':
      return goExpression(binding.expression, where, options);
    case 'data-value':
      return goLiteral(binding.value ?? null, where);
    case 'data-reference':
      return goExpression(binding.reference, where, options);
    case 'nested':
      return goLiteral(binding.value ?? null, where);
    default:
      return null;
  }
}
