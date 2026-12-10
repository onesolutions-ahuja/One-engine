import type { GoIssue, GoPage } from '../types.js';
import { issue } from '../types.js';
import { cleanFormula, compileActions, emitExpression, parseFormula, FormulaError } from '../formulas/parser.js';

/** One generated action function: its name and its body, already plain TS. */
export type GoAction = { name: string; event: string; componentId: string; statements: string[] };

/** Everything a page's formulas became. No formula text survives this step. */
export type GoPageCode = {
  /** component id → property → TS expression */
  values: Map<string, Map<string, string>>;
  /** component id → event → action function name */
  handlers: Map<string, Map<string, string>>;
  actions: GoAction[];
  /** The page's AS(name)/LET(name…) variables, as they are written in the output. */
  aliases: string[];
  /** Formula name → the name written in the output (a reserved word is renamed). */
  rename: Record<string, string>;
  issues: GoIssue[];
};

/** Names the generated functions already use: an alias with one of these is renamed. */
const RESERVED_ALIASES = new Set(['p', 'd', 'value', 'event', 'row', 'r', 'next', 'index',
  'data', 'tenant', 'user', 'actions', 'layouts', 'View']);

/** The names a page defines itself with AS(name) or LET(name, …). */
const aliasNames = (page: GoPage): { aliases: string[]; rename: Record<string, string> } => {
  const found = new Set<string>();
  const read = (text: string) => {
    for (const match of text.matchAll(/\b(?:AS|LET)\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*[,)]/gi)) found.add(match[1]!);
  };
  for (const component of page.components) {
    for (const value of Object.values(component.properties)) if (isFormula(value)) read(value);
    for (const flow of Object.values(component.actionFlows)) read(flow.formula ?? flow.code ?? '');
  }
  const rename: Record<string, string> = {};
  for (const name of found) rename[name] = RESERVED_ALIASES.has(name) ? name + 'Record' : name;
  return { aliases: [...new Set(Object.values(rename))], rename };
};

const isFormula = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.startsWith('=') || trimmed.startsWith('@');
};

const safeName = (text: string): string => {
  const clean = text.replace(/[^A-Za-z0-9]+/g, ' ').trim();
  if (!clean) return 'component';
  const camel = clean.split(/\s+/).map((word, index) =>
    index === 0 ? word[0]!.toLowerCase() + word.slice(1) : word[0]!.toUpperCase() + word.slice(1)).join('');
  return /^[0-9]/.test(camel) ? 'c' + camel : camel;
};

/** A value formula becomes one plain expression; a formula that cannot be read becomes a TODO. */
export function convertValue(text: string, where: string, issues: GoIssue[],
  record?: { object: string; name: string }, rename?: Record<string, string>): string {
  // "=" alone is a blank formula: it has no value and nothing to report.
  if (!cleanFormula(text)) return 'undefined';
  try {
    return emitExpression(parseFormula(text), { issues, where, record, rename });
  } catch (error) {
    issues.push(issue('formula.parse', where,
      'Could not read this formula: ' + (error instanceof Error ? error.message : String(error))));
    return 'undefined /* TODO: this formula could not be read */';
  }
}

/**
 * Step 4: every formula of one page becomes plain TS.
 * Values (Visible, label, text source, filters…) become expressions;
 * action flows (click, change, start…) become named functions.
 */
export function convertPage(page: GoPage): GoPageCode {
  const issues: GoIssue[] = [];
  const { aliases, rename } = aliasNames(page);
  const values = new Map<string, Map<string, string>>();
  const handlers = new Map<string, Map<string, string>>();
  const actions: GoAction[] = [];

  for (const component of page.components) {
    const where = page.key + ' · ' + component.label;
    const converted = new Map<string, string>();
    for (const [property, value] of Object.entries(component.properties)) {
      if (property === 'actionFlows' || !isFormula(value)) continue;
      converted.set(property, convertValue(value, where + ' · ' + property, issues, undefined, rename));
    }
    if (converted.size) values.set(component.id, converted);

    const events = new Map<string, string>();
    for (const [event, flow] of Object.entries(component.actionFlows)) {
      const source = cleanFormula(flow.formula ?? '') ? flow.formula ?? '' : '';
      if (!source) {
        if (flow.code) {
          issues.push(issue('action.vb-code', where + ' · ' + event,
            'This ' + event + ' action is VB code, not a formula: it is not converted.'));
        }
        continue;
      }
      const name = safeName(component.properties.navigatorName as string || component.label) + '_' + safeName(event);
      const statements = compileActions(source, { issues, where: where + ' · ' + event, rename });
      actions.push({ name, event, componentId: component.id, statements });
      events.set(event, name);
    }
    if (events.size) handlers.set(component.id, events);
  }
  return { values, handlers, actions, aliases, rename, issues };
}

/** The expression for one property, if the design gave it a formula. */
export function valueOf(code: GoPageCode, componentId: string, property: string): string | undefined {
  return code.values.get(componentId)?.get(property);
}

/** The action name for one component event, if the design gave it one. */
export function handlerOf(code: GoPageCode, componentId: string, event: string): string | undefined {
  return code.handlers.get(componentId)?.get(event);
}

export { FormulaError };
