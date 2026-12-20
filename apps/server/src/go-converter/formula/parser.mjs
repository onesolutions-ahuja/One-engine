// Formula tokenizer + parser, replicating runtime semantics
// (One-engine expression-engine/FormulaTokenizer.ts + FormulaParser.ts):
// Excel-style leading '=', AND/OR/NOT as operators or calls, postfix %,
// left-to-right ^, SCREEN blank arguments, @references, {!ref} references,
// doubled-quote and backslash string escapes, page limits 8192/4096.
const LEGACY_REFERENCE = /\$(?:state|session|component|tenant|flow)\b|@[A-Za-z][A-Za-z0-9_]*\.state\.[A-Za-z]|@(?:state|session)\.[A-Za-z]/;
const LEGACY_ERROR = 'Old $ references are no longer used. Type @ and pick from ThisPage, ThisTenant or an Object.';
export const PAGE_LIMITS = { tokens: 4096, characters: 8192 };

export function tokenize(source, limits = PAGE_LIMITS) {
  if (source.length > limits.characters) throw new Error(`Formula exceeds the ${limits.characters}-character limit`);
  const tooMany = () => new Error(`Formula exceeds the ${limits.tokens}-token complexity limit`);
  const tokens = [];
  let index = 0;
  const push = (t) => { tokens.push(t); if (tokens.length > limits.tokens) throw tooMany(); };
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) { index++; continue; }
    if (char === '"' || char === "'") {
      const quote = char; index++; let value = ''; let closed = false;
      while (index < source.length) {
        if (source[index] === '\\' && index + 1 < source.length
          && (source[index + 1] === quote || source[index + 1] === '\\')) {
          value += source[index + 1]; index += 2; continue;
        }
        if (source[index] === quote) {
          if (source[index + 1] === quote) { value += quote; index += 2; continue; }
          index++; closed = true; break;
        }
        value += source[index++];
      }
      if (!closed) throw new Error('Unterminated Flow formula string');
      push({ kind: 'string', value }); continue;
    }
    const reference = /^\{!([A-Za-z_$][A-Za-z0-9_$.]*)\}/.exec(source.slice(index));
    if (reference) { push({ kind: 'reference', value: reference[1] }); index += reference[0].length; continue; }
    const shorthand = /^@([A-Za-z_$][A-Za-z0-9_$.]*)/.exec(source.slice(index));
    if (shorthand && LEGACY_REFERENCE.test('@' + shorthand[1])) throw new Error(LEGACY_ERROR);
    if (shorthand) { push({ kind: 'reference', value: shorthand[1] }); index += shorthand[0].length; continue; }
    const number = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+(?![A-Za-z0-9_$.]))?/.exec(source.slice(index));
    if (number) { push({ kind: 'number', value: number[0] }); index += number[0].length; continue; }
    const identifier = /^[A-Za-z_$][A-Za-z0-9_$.]*/.exec(source.slice(index));
    if (identifier) {
      const value = identifier[0];
      if (value.startsWith('$') && LEGACY_REFERENCE.test(value)) throw new Error(LEGACY_ERROR);
      // AND/OR/NOT: function form AND(a,b) vs operator form `x OR (y)`.
      // A parenthesised group with no top-level comma is the operator form
      // (runtime Select Case generates `= 1 OR (= 2)`); with commas, a call.
      let functionCall = false;
      if (/^(AND|OR|NOT)$/i.test(value)) {
        const rest = source.slice(index + value.length);
        const open = /^\s*\(/.exec(rest);
        if (open) {
          let depth = 0; let quote = ''; functionCall = true;
          for (let i = open[0].length - 1; i < rest.length; i++) {
            const ch = rest[i];
            if (quote) { if (ch === quote) quote = ''; continue; }
            if (ch === '"' || ch === "'") quote = ch;
            else if (ch === '(') depth++;
            else if (ch === ')') { if (--depth === 0) { functionCall = false; break; } }
            else if (ch === ',' && depth === 1) break;
          }
          if (/^NOT$/i.test(value)) functionCall = true;
        }
      }
      push({ kind: /^(AND|OR|NOT)$/i.test(value) && !functionCall ? 'operator' : 'identifier', value });
      index += value.length; continue;
    }
    const operator = /^(?:>=|<=|<>|!=|==|[+\-*/%^&=<>])/.exec(source.slice(index));
    if (operator) { push({ kind: 'operator', value: operator[0] }); index += operator[0].length; continue; }
    if ('(),'.includes(char)) { push({ kind: 'punctuation', value: char }); index++; continue; }
    throw new Error('Unsupported Flow formula character: ' + char);
  }
  return tokens;
}

const precedence = (operator) => {
  switch (operator.toUpperCase()) {
    case 'OR': return 1;
    case 'AND': return 2;
    case '=': case '==': case '!=': case '<>': case '<': case '<=': case '>': case '>=': return 3;
    case '&': return 4;
    case '+': case '-': return 5;
    case '*': case '/': case '%': return 6;
    case '^': return 7;
    default: return -1;
  }
};
const MAX_DEPTH = 64;

// AST: literal | reference{value} | unary | binary | call{name,args}
// (same shape as runtime Expression).
export class Parser {
  constructor(tokens, maxNodes = PAGE_LIMITS.tokens) {
    this.tokens = tokens; this.maxNodes = maxNodes; this.position = 0; this.nodeCount = 0;
  }
  parse() {
    if (this.tokens.length > this.maxNodes) throw new Error(`Formula exceeds the ${this.maxNodes}-token complexity limit`);
    if (this.tokens[0]?.kind === 'operator' && this.tokens[0].value === '=') this.position = 1;
    const value = this.expression(0, 0);
    if (this.position !== this.tokens.length) throw new Error('Invalid Flow formula syntax');
    return value;
  }
  addNode(node) {
    if (++this.nodeCount > this.maxNodes) throw new Error(`Formula exceeds the ${this.maxNodes}-node complexity limit`);
    return node;
  }
  expression(minimum, depth) {
    if (depth > MAX_DEPTH) throw new Error('Formula exceeds the 64-level nesting limit');
    let left = this.primary(depth);
    for (;;) {
      const token = this.tokens[this.position];
      if (token?.kind !== 'operator') break;
      const level = precedence(token.value);
      if (level < minimum) break;
      this.position++;
      if (token.value === '%') {
        const after = this.tokens[this.position];
        if (!after || (after.kind === 'punctuation' && after.value !== '(')
          || (after.kind === 'operator' && after.value !== '-' && after.value !== '+')) {
          left = this.addNode({ kind: 'binary', operator: '/', left, right: this.addNode({ kind: 'literal', value: 100 }) });
          continue;
        }
      }
      const right = this.expression(level + 1, depth + 1);
      left = this.addNode({ kind: 'binary', operator: token.value.toUpperCase(), left, right });
    }
    return left;
  }
  primary(depth) {
    const token = this.tokens[this.position++];
    if (!token) throw new Error('Incomplete Flow formula');
    if (token.kind === 'operator' && (token.value === '-' || token.value === '+' || token.value.toUpperCase() === 'NOT')) {
      const operator = token.value.toUpperCase();
      return this.addNode({ kind: 'unary', operator, value: this.expression(operator === 'NOT' ? 3 : 8, depth + 1) });
    }
    if (token.value === '(' && token.kind === 'punctuation') {
      const value = this.expression(0, depth + 1);
      if (this.tokens[this.position++]?.value !== ')') throw new Error('Unclosed Flow formula parenthesis');
      return value;
    }
    if (token.kind === 'number') {
      const value = Number(token.value);
      if (!Number.isFinite(value)) throw new Error('Formula numeric literals must be finite');
      return this.addNode({ kind: 'literal', value });
    }
    if (token.kind === 'string') return this.addNode({ kind: 'literal', value: token.value });
    if (token.kind === 'reference') return this.addNode({ kind: 'reference', value: token.value });
    if (token.kind === 'identifier') {
      const name = token.value.toUpperCase();
      if (this.tokens[this.position]?.value === '(') {
        this.position++;
        const args = [];
        if (this.tokens[this.position]?.value !== ')') {
          do {
            const blank = name === 'SCREEN' && args.length > 0
              && [',', ')'].includes(String(this.tokens[this.position]?.value));
            args.push(blank ? this.addNode({ kind: 'literal', value: null }) : this.expression(0, depth + 1));
            if (this.tokens[this.position]?.value !== ',') break;
            this.position++;
          } while (true);
        }
        if (this.tokens[this.position++]?.value !== ')') throw new Error('Invalid Flow formula function call');
        return this.addNode({ kind: 'call', name, args });
      }
      if (name === 'TRUE') return this.addNode({ kind: 'literal', value: true });
      if (name === 'FALSE') return this.addNode({ kind: 'literal', value: false });
      if (name === 'NULL') return this.addNode({ kind: 'literal', value: null });
      return this.addNode({ kind: 'reference', value: token.value });
    }
    throw new Error('Invalid Flow formula expression');
  }
}

export function parseFormula(source) {
  return new Parser(tokenize(String(source))).parse();
}
