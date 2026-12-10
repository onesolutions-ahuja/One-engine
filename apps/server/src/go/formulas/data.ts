import type { GoIssue } from '../types.js';
import { issue } from '../types.js';

/** A formula's tree, declared here so data/actions need no import cycle with the parser. */
export type DataNode =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'null' }
  | { k: 'path'; parts: string[]; at: boolean }
  | { k: 'call'; name: string; args: DataNode[] }
  | { k: 'bin'; op: string; left: DataNode; right: DataNode }
  | { k: 'unary'; op: string; value: DataNode };

export type DataContext = {
  issues: GoIssue[]; where: string; record?: { object: string; name: string };
  /** True while an action is emitted: @record and @recordId are the event's own row. */
  event?: boolean;
  rename?: Record<string, string>;
};
export type DataEmit = (node: DataNode, ctx: DataContext) => string;

/** Objects whose records are read by the generated app, in the order they were first seen. */
const OBJECTS = new Set<string>();

export const knownObjects = (): string[] => [...OBJECTS];
export const resetObjects = (): void => OBJECTS.clear();

const plural = (name: string) => name;

/** The Object a formula's first path part names, when it is a record reference. */
function objectName(parts: string[]): string {
  const name = parts[0] ?? '';
  OBJECTS.add(name);
  return name;
}

/** @ThisTenant.Company.X → tenant['x'] (the same lower-case keys loadCompanyValues makes). */
function tenantKey(parts: string[]): string {
  return String(parts[parts.length - 1] ?? '').toLowerCase();
}

/**
 * Every "@…" and "alias.Field" reference, as plain TS:
 *   @ThisTenant.Company.Name  → tenant['name']
 *   @ThisTenant.User.Email    → user['email']
 *   @ThisPage.pin.Value       → p.get('pin')
 *   @ThisPage.StaffGrid.Selected.Id → p.obj('StaffGrid.Selected')?.Id
 *   @event.recordId           → event.recordId
 *   @Object.Field             → field('Object', 'Field')
 *   alias.Field               → fld(alias, 'Field')
 */
export function emitPath(node: { parts: string[]; at: boolean }, ctx: DataContext, emit: DataEmit): string {
  const parts = node.parts;
  if (node.at) {
    const head = parts[0] ?? '';
    if (head === 'ThisTenant') {
      const who = parts[1] === 'User' ? 'user' : 'tenant';
      if (parts.length < 3) return who;
      return `${who}[${JSON.stringify(tenantKey(parts))}]`;
    }
    if (head === 'ThisPage') {
      const name = parts[1] ?? '';
      if (parts.length <= 2 || parts[2] === 'Value') return `p.get(${JSON.stringify(name)})`;
      if (parts[2] === 'Selected') {
        const rest = parts.slice(3);
        const base = `p.obj(${JSON.stringify(name + '.Selected')})`;
        return rest.length ? rest.reduce((code, key) => `${code}?.[${JSON.stringify(key)}]`, base) : base;
      }
      const rest = parts.slice(2);
      return rest.reduce((code, key) => `${code}?.[${JSON.stringify(key)}]`, `p.obj(${JSON.stringify(name)})`);
    }
    // An action's own record: the row the app passed as the event (a card, a cart line).
    if (ctx.event && head === 'record') {
      const rest = parts.slice(1);
      return rest.length
        ? rest.reduce((code, key) => `fld(${code}, ${JSON.stringify(key)})`, 'event.record')
        : 'event.record';
    }
    if (ctx.event && head === 'recordId') return 'event.recordId';
    if (head === 'event') {
      const rest = parts.slice(1);
      if (!rest.length) return 'event';
      return rest.reduce((code, key) => `${code}?.[${JSON.stringify(key)}]`, 'event');
    }
    if (head === 'value') return 'value';
    if (head === 'Pages') {
      ctx.issues.push(issue('formula.pages', ctx.where,
        '@Pages (another page\'s value) is not available in a plain React app.'));
      return 'undefined';
    }
    const fieldName = parts.slice(1).join('.');
    // Inside a per-record formula the Object's own record is the one in hand.
    if (ctx.record && ctx.record.object === head) return `fld(${ctx.record.name}, ${JSON.stringify(fieldName)})`;
    return `field(${JSON.stringify(objectName([head]))}, ${JSON.stringify(fieldName)})`;
  }
  if (parts.length === 1) {
    // A bare name is a literal keyword the formula writer used (popup, current, a tab id…).
    return JSON.stringify(parts[0]);
  }
  const head = ctx.rename?.[parts[0]!] ?? parts[0]!;
  // An Object named without "@" (Product.AgeRestricted) is still a record field, not a variable.
  if (!ctx.rename?.[parts[0]!] && /^[A-Z]/.test(parts[0]!))
    return `field(${JSON.stringify(objectName([parts[0]!]))}, ${JSON.stringify(parts.slice(1).join('.'))})`;
  return parts.slice(1).reduce((code, key) => `fld(${code}, ${JSON.stringify(key)})`, head);
}

const KEYS = (args: DataNode[], from: number, emit: DataEmit, ctx: DataContext): string => {
  const pairs: string[] = [];
  for (let i = from; i + 1 < args.length; i += 2) {
    const key = args[i]!;
    if (key.k !== 'path') continue;
    const name = key.at ? key.parts.slice(1).join('.') : key.parts.join('.');
    pairs.push(`${JSON.stringify(name)}: ${emit(args[i + 1]!, ctx)}`);
  }
  return `{ ${pairs.join(', ')} }`;
};

const isAlias = (node: DataNode | undefined): node is { k: 'call'; name: string; args: DataNode[] } =>
  !!node && node.k === 'call' && node.name === 'AS';

/**
 * Record formulas as expressions. The app keeps its records in memory (src/data), so a lookup
 * reads the same records the Une app would: no network, no eval, no formula text in the output.
 */
export function dataExpression(name: string, args: DataNode[], ctx: DataContext, emit: DataEmit): string | null {
  const first = args[0] && args[0].k === 'path' ? String(args[0].parts[0] ?? '') : '';
  const call = (object: string, rest: string) => {
    OBJECTS.add(object);
    return `d.${name.toLowerCase()}(${JSON.stringify(object)}${rest})`;
  };
  switch (name) {
    case 'GETRECORD': {
      // With AS(alias) a value cannot declare the name: the statement form does that.
      const alias = args.find(isAlias);
      if (alias) {
        ctx.issues.push(issue('formula.getrecord', ctx.where,
          'GETRECORD(…, AS(name)) used as a value: the app reads the first matching record.'));
      }
      return call(first, `, ${KEYS(args, 1, emit, ctx)}`);
    }
    case 'COUNTIFS': return call(first, `, ${KEYS(args, 1, emit, ctx)}`);
    case 'SUMIFS': {
      const field = args[1] && args[1].k === 'path' ? args[1].parts.join('.') : '';
      return call(first, `, ${JSON.stringify(field)}, ${KEYS(args, 2, emit, ctx)}`);
    }
    case 'AVERAGEIFS': case 'MINIFS': case 'MAXIFS': {
      const field = args[1] && args[1].k === 'path' ? args[1].parts.join('.') : '';
      return `d.${name.toLowerCase()}(${JSON.stringify(first)}, ${JSON.stringify(field)}, ${KEYS(args, 2, emit, ctx)})`;
    }
    case 'VERIFYPIN': return `d.verifypin(${args.map(arg => emit(arg, ctx)).join(', ')})`;
    case 'CONNECTED': return `connected(${args.map(arg => emit(arg, ctx)).join(', ')})`;
    case 'GEOLOCATION': return `geo(${args.map(arg => emit(arg, ctx)).join(', ')})`;
    case 'DISTANCE': return `dist(${args.map(arg => emit(arg, ctx)).join(', ')})`;
    case 'COLLECTION': case 'TABLE': return '[]';
    default: return null;
  }
}

/** Record formulas as statements: CREATERECORD, UPDATERECORD, DELETERECORD, GETRECORD AS(alias). */
export function dataStatements(name: string, args: DataNode[], ctx: DataContext, emit: DataEmit): string[] | null {
  const first = args[0] && args[0].k === 'path' ? String(args[0].parts[0] ?? '') : '';
  switch (name) {
    case 'GETRECORD': {
      const alias = args.find(isAlias);
      const read = `d.getrecord(${JSON.stringify(first)}, ${KEYS(args, 1, emit, ctx)})`;
      if (!alias) return [`void ${read};`];
      const arg = alias.args[0];
      const raw = arg && arg.k === 'path' ? arg.parts[0]! : 'row';
      const local = ctx.rename?.[raw] ?? raw;
      // Declared once at the top of the function: the alias is often used in a later branch.
      return [`${local} = ${read};`];
    }
    case 'CREATERECORD': {
      OBJECTS.add(first);
      return [`d.createrecord(${JSON.stringify(first)}, ${KEYS(args, 1, emit, ctx)});`];
    }
    case 'UPDATERECORD': {
      OBJECTS.add(first);
      const id = args[1] ? emit(args[1], ctx) : 'undefined';
      return [`d.updaterecord(${JSON.stringify(first)}, ${id}, ${KEYS(args, 2, emit, ctx)});`];
    }
    case 'DELETERECORD': {
      OBJECTS.add(first);
      const id = args[1] ? emit(args[1], ctx) : 'undefined';
      return [`d.deleterecord(${JSON.stringify(first)}, ${id});`];
    }
    case 'PRINT': {
      ctx.issues.push(issue('action.print', ctx.where,
        'PRINT() needs the Une print service: the plain app shows a message instead.'));
      const target = args.slice(1).map(arg => emit(arg, ctx)).join(', ');
      return [`// TODO: printing needs the Une print service\nprintMessage(${target});`];
    }
    default: return null;
  }
}

/** "StaffMember" → "StaffMember" (kept as-is: the generated data module exports that name). */
export const objectVariable = (apiName: string): string => plural(apiName);
