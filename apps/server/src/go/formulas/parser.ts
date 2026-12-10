import type { GoIssue } from '../types.js';
import { issue } from '../types.js';
import { textFunctions } from './text.js';
import { mathFunctions } from './math.js';
import { dateFunctions } from './date.js';
import { logicFunctions, comparisonHelpers } from './logic.js';
import { dataExpression, dataStatements, emitPath } from './data.js';
import { actionStatements } from './actions.js';

/** A formula as a tree. The text never reaches the output: only the code built from this tree does. */
export type FormulaNode =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'null' }
  | { k: 'path'; parts: string[]; at: boolean }
  | { k: 'call'; name: string; args: FormulaNode[] }
  | { k: 'bin'; op: string; left: FormulaNode; right: FormulaNode }
  | { k: 'unary'; op: string; value: FormulaNode };

/** `record` is set while a per-record formula is emitted (a card's title, a row filter). */
export type EmitContext = {
  issues: GoIssue[]; where: string; record?: { object: string; name: string };
  /** True while an action is emitted: @record and @recordId are the event's own row. */
  event?: boolean;
  /** AS(name) variables of the page, renamed when the name would collide with the app's own. */
  rename?: Record<string, string>;
};
export type EmitFn = (node: FormulaNode, ctx: EmitContext) => string;

export class FormulaError extends Error {}

type Token = { t: 'num' | 'str' | 'id' | 'op' | 'at' | 'eof'; v: string };
const PUNCT = ['<=', '>=', '<>', '!=', '==', '=', '<', '>', '+', '-', '*', '/', '&', ',', '(', ')', '.', '[', ']', '%', '!'];

export function tokenize(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') {
      i++;
      let text = '';
      while (i < source.length) {
        const c = source[i]!;
        if (c === '\\' && i + 1 < source.length) {
          const next = source[i + 1]!;
          text += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          i += 2;
          continue;
        }
        if (c === '"') {
          if (source[i + 1] === '"') { text += '"'; i += 2; continue; }
          i++;
          break;
        }
        text += c;
        i++;
      }
      out.push({ t: 'str', v: text });
      continue;
    }
    if (ch === '@') { out.push({ t: 'at', v: '@' }); i++; continue; }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < source.length && /[0-9.]/.test(source[j]!)) j++;
      out.push({ t: 'num', v: source.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < source.length && /[A-Za-z0-9_]/.test(source[j]!)) j++;
      out.push({ t: 'id', v: source.slice(i, j) });
      i = j;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (PUNCT.includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if (PUNCT.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    // Anything else (stray characters) is skipped: a formula never crashes the conversion.
    i++;
  }
  out.push({ t: 'eof', v: '' });
  return out;
}

class Parser {
  private at = 0;
  constructor(private readonly tokens: Token[]) {}
  private peek(offset = 0): Token { return this.tokens[this.at + offset] ?? { t: 'eof', v: '' }; }
  private take(): Token { return this.tokens[this.at++] ?? { t: 'eof', v: '' }; }
  private accept(t: Token['t'], v?: string): boolean {
    const token = this.peek();
    if (token.t !== t || (v !== undefined && token.v !== v)) return false;
    this.at++;
    return true;
  }
  private expect(v: string): void {
    if (!this.accept('op', v)) throw new FormulaError('Expected "' + v + '"');
  }
  parse(): FormulaNode {
    const node = this.orExpr();
    if (this.peek().t !== 'eof') throw new FormulaError('Unexpected "' + this.peek().v + '"');
    return node;
  }
  /** AND/OR written as words, as filters and conditions often do. */
  private keyword(word: string): boolean {
    const token = this.peek();
    if (token.t !== 'id' || token.v.toUpperCase() !== word) return false;
    const next = this.peek(1);
    if (next.t === 'op' && next.v === '(') return false;
    this.at++;
    return true;
  }
  private orExpr(): FormulaNode {
    let left = this.andExpr();
    while (this.keyword('OR')) left = { k: 'call', name: 'OR', args: [left, this.andExpr()] };
    return left;
  }
  private andExpr(): FormulaNode {
    let left = this.comparison();
    while (this.keyword('AND')) left = { k: 'call', name: 'AND', args: [left, this.comparison()] };
    return left;
  }
  private comparison(): FormulaNode {
    let left = this.concat();
    for (;;) {
      const token = this.peek();
      if (token.t !== 'op' || !(token.v in comparisonHelpers)) return left;
      this.at++;
      left = { k: 'bin', op: token.v, left, right: this.concat() };
    }
  }
  private concat(): FormulaNode {
    let left = this.additive();
    for (;;) {
      if (!this.accept('op', '&')) return left;
      left = { k: 'bin', op: '&', left: left as FormulaNode, right: this.additive() };
    }
  }
  private additive(): FormulaNode {
    let left = this.multiplicative();
    for (;;) {
      const token = this.peek();
      if (token.t !== 'op' || (token.v !== '+' && token.v !== '-')) return left;
      this.at++;
      left = { k: 'bin', op: token.v, left, right: this.multiplicative() };
    }
  }
  private multiplicative(): FormulaNode {
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      if (token.t !== 'op' || (token.v !== '*' && token.v !== '/' && token.v !== '%')) return left;
      this.at++;
      left = { k: 'bin', op: token.v, left, right: this.unary() };
    }
  }
  private unary(): FormulaNode {
    if (this.accept('op', '-')) return { k: 'unary', op: '-', value: this.unary() };
    if (this.accept('op', '!')) return { k: 'unary', op: '!', value: this.unary() };
    if (this.keyword('NOT')) return { k: 'call', name: 'NOT', args: [this.unary()] };
    return this.primary();
  }
  private primary(): FormulaNode {
    const token = this.take();
    if (token.t === 'num') return { k: 'num', v: Number(token.v) };
    if (token.t === 'str') return { k: 'str', v: token.v };
    if (token.t === 'at') {
      const parts: string[] = [];
      const first = this.take();
      if (first.t !== 'id') throw new FormulaError('Expected a name after @');
      parts.push(first.v);
      while (this.accept('op', '.')) {
        const next = this.take();
        if (next.t !== 'id' && next.t !== 'num') throw new FormulaError('Expected a name after .');
        parts.push(next.v);
      }
      return { k: 'path', parts, at: true };
    }
    if (token.t === 'id') {
      const upper = token.v.toUpperCase();
      if (upper === 'TRUE') return { k: 'bool', v: true };
      if (upper === 'FALSE') return { k: 'bool', v: false };
      if (upper === 'NULL') return { k: 'null' };
      if (this.peek().t === 'op' && this.peek().v === '(') {
        this.at++;
        const args: FormulaNode[] = [];
        if (!this.accept('op', ')')) {
          for (;;) {
            args.push(this.orExpr());
            if (this.accept('op', ',')) continue;
            this.expect(')');
            break;
          }
        }
        return { k: 'call', name: upper, args };
      }
      const parts = [token.v];
      while (this.accept('op', '.')) {
        const next = this.take();
        if (next.t !== 'id' && next.t !== 'num') throw new FormulaError('Expected a name after .');
        parts.push(next.v);
      }
      return { k: 'path', parts, at: false };
    }
    if (token.t === 'op' && token.v === '(') {
      const inner = this.orExpr();
      this.expect(')');
      return inner;
    }
    throw new FormulaError('Unexpected "' + (token.v || token.t) + '"');
  }
}

/** Parse formula text (a leading "=" is allowed and ignored). */
export function parseFormula(source: string): FormulaNode {
  return new Parser(tokenize(cleanFormula(source))).parse();
}

/** Strip the "=" and the editor's FORMULA(...) wrapper. */
export function cleanFormula(source: string): string {
  let text = String(source ?? '').trim();
  if (text.startsWith('=')) text = text.slice(1).trim();
  const wrapper = /^FORMULA\s*\(([\s\S]*)\)$/i.exec(text);
  if (wrapper) text = wrapper[1]!.trim();
  return text;
}

const isPath = (node: FormulaNode | undefined): node is { k: 'path'; parts: string[]; at: boolean } =>
  !!node && node.k === 'path';

const reportArity = (name: string, count: number, min: number, max: number, ctx: EmitContext): void => {
  if (count < min || count > max)
    ctx.issues.push(issue('formula.arity', ctx.where,
      name + ' got ' + count + ' argument(s); the app expects ' + min + '-' + max + '.'));
};

function unsupported(name: string, ctx: EmitContext): string {
  ctx.issues.push(issue('formula.unsupported', ctx.where, name + '() is not supported in a plain React app.'));
  return 'TODO_FUNCTION("' + name + '"/* TODO: ' + name + '() is not supported yet */)';
}

/** One formula value as plain TS (an expression, no statements). */
export function emitExpression(node: FormulaNode, ctx: EmitContext): string {
  switch (node.k) {
    case 'num': return String(node.v);
    case 'str': return JSON.stringify(node.v);
    case 'bool': return node.v ? 'true' : 'false';
    case 'null': return 'null';
    case 'path': return emitPath(node, ctx, emitExpression);
    case 'unary': return node.op === '-' ? `-num(${emitExpression(node.value, ctx)})` : `not(${emitExpression(node.value, ctx)})`;
    case 'bin': {
      const left = emitExpression(node.left, ctx);
      const right = emitExpression(node.right, ctx);
      const helper = comparisonHelpers[node.op];
      if (helper) return `${helper}(${left}, ${right})`;
      if (node.op === '&') return `cat(${left}, ${right})`;
      if (node.op === '+') return `add(${left}, ${right})`;
      if (node.op === '-') return `sub(${left}, ${right})`;
      if (node.op === '*') return `mul(${left}, ${right})`;
      if (node.op === '/') return `div(${left}, ${right})`;
      return `modOf(${left}, ${right})`;
    }
    case 'call': return emitCall(node.name, node.args, ctx);
  }
}

function emitCall(name: string, args: FormulaNode[], ctx: EmitContext): string {
  if (name === 'IF') {
    reportArity(name, args.length, 2, 3, ctx);
    const test = emitExpression(args[0] ?? { k: 'bool', v: false }, ctx);
    const yes = emitExpression(args[1] ?? { k: 'null' }, ctx);
    const no = args[2] ? emitExpression(args[2], ctx) : 'false';
    return `(${test} ? ${yes} : ${no})`;
  }
  if (name === 'ACTIONS') {
    // A value formula that also acts: run the actions, then hand back their last value (none).
    const statements = args.flatMap(arg => emitStatementNode(arg, ctx));
    return `runActions(() => {\n${indent(statements)}})`;
  }
  const data = dataExpression(name, args, ctx, emitExpression);
  if (data !== null) return data;
  const group = textFunctions[name] ?? mathFunctions[name] ?? dateFunctions[name] ?? logicFunctions[name];
  if (group) {
    reportArity(name, args.length, group.min, group.max, ctx);
    return group.emit(args.map(arg => emitExpression(arg, ctx)));
  }
  return unsupported(name, ctx);
}

/** Every statement a formula performs, one string per line (already indented by the caller). */
export function compileActions(source: string, ctx: EmitContext): string[] {
  let node: FormulaNode;
  try {
    node = parseFormula(source);
  } catch (error) {
    ctx.issues.push(issue('formula.parse', ctx.where,
      'Could not read this formula: ' + (error instanceof Error ? error.message : String(error))));
    return ['// TODO: this formula could not be read'];
  }
  return emitStatementNode(node, ctx);
}

/** One parsed node as statements: assignments, ACTIONS, IF branches, FOREACH loops, data changes. */
export function emitStatementNode(node: FormulaNode, ctx: EmitContext): string[] {
  if (node.k === 'call') {
    if (node.name === 'ACTIONS') return node.args.flatMap(arg => emitStatementNode(arg, ctx));
    if (node.name === 'IF') {
      reportArity('IF', node.args.length, 2, 3, ctx);
      const test = emitExpression(node.args[0] ?? { k: 'bool', v: false }, ctx);
      const yes = emitStatementNode(node.args[1] ?? { k: 'null' }, ctx);
      const no = node.args[2] ? emitStatementNode(node.args[2], ctx) : [];
      const lines = [`if (${test}) {`, ...indent(yes)];
      if (no.length) lines.push('} else {', ...indent(no));
      lines.push('}');
      return lines;
    }
    if (node.name === 'FOREACH') return emitForeach(node.args, ctx);
    const data = dataStatements(node.name, node.args, ctx, emitExpression);
    if (data) return data;
    const action = actionStatements(node.name, node.args, ctx, emitExpression);
    if (action) return action;
  }
  // A top-level "path = value" is an assignment (the same "=" is a comparison inside a condition).
  if (node.k === 'bin' && node.op === '=' && isPath(node.left)) {
    return [emitAssignment(node.left, node.right, ctx)];
  }
  // A bare value (usually the "" of an IF branch) does nothing: keep it out of the output.
  if (node.k === 'str' || node.k === 'num' || node.k === 'bool' || node.k === 'null') return [];
  return [`void ${emitExpression(node, ctx)};`];
}

/** FOREACH(Object, filter, value, …, AS(alias), body) — one loop over the records that match. */
function emitForeach(args: FormulaNode[], ctx: EmitContext): string[] {
  const object = args[0] && args[0].k === 'path' && !args[0].at ? args[0].parts[0]! : '';
  let alias = 'row';
  let body: FormulaNode | undefined;
  const filters: string[] = [];
  for (const arg of args.slice(1)) {
    if (arg.k === 'call' && arg.name === 'AS') {
      if (arg.args[0] && arg.args[0].k === 'path') alias = arg.args[0].parts[0]!;
      continue;
    }
    if (arg === args[args.length - 1] && filters.length % 2 === 0) { body = arg; continue; }
    filters.push(emitExpression(arg, ctx));
  }
  const where = filters.length ? `, [${filters.join(', ')}]` : '';
  const lines = emitStatementNode(body ?? { k: 'null' }, ctx);
  return [`for (const ${alias} of d.records('${object}'${where})) {`, ...indent(lines), '}'];
}

/** @ThisPage.X.Value = … becomes a page-state write; anything else is reported. */
function emitAssignment(target: { k: 'path'; parts: string[]; at: boolean }, value: FormulaNode, ctx: EmitContext): string {
  const parts = target.parts;
  const right = emitExpression(value, ctx);
  if (target.at && parts[0] === 'ThisPage') {
    const name = parts[1] ?? '';
    const tail = parts[2];
    if (tail === undefined || tail === 'Value') return `p.set(${JSON.stringify(name)}, ${right});`;
    if (tail === 'Selected') return `p.setObj(${JSON.stringify(name + '.Selected')}, ${right});`;
    return `p.setObj(${JSON.stringify(name)}, { ...(p.obj(${JSON.stringify(name)}) ?? {}), ${JSON.stringify(tail)}: ${right} });`;
  }
  ctx.issues.push(issue('formula.assign', ctx.where,
    'Writing to ' + (target.at ? '@' : '') + parts.join('.') + ' is not supported in a plain React app.'));
  return '// TODO: ' + (target.at ? '@' : '') + parts.join('.') + ' is read elsewhere and not written here';
}

export function indent(lines: string[], by = '  '): string[] {
  return lines.map(line => (line ? by + line : line)).flatMap(line => line.split('\n'));
}

/** Split the arguments of ACTIONS(...) / any comma list, honouring quotes and brackets. */
export function splitArguments(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last) out.push(last);
  return out;
}
