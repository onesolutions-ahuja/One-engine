/* Conditional formatting (Space Map seats): simple rules "when <field> is <value> → fill / border".
 * The rules are saved as the SAME two formulas the map already runs per row (colourFormula,
 * borderFormula), so saved pages and the runtime do not change. A formula that is not in this
 * rule shape (written by hand) is left alone and shown as it is. */

export type FormatRule = { value: string; fill: string; border: string };
export type FormatRules = { field: string; rules: FormatRule[] };

const quote = (text: string) => '"' + text.replaceAll('"', '""') + '"';
const unquote = (text: string) => text.replaceAll('""', '"');
const NAME = '[A-Za-z_][A-Za-z0-9_]*';
const STRING = '"((?:[^"]|"")*)"';
const HEAD = new RegExp('^IF\\(@(' + NAME + ')\\.(' + NAME + ') = ' + STRING + ', ' + STRING + ', ');

/** =IF(@Obj.Field = "a", "#1", IF(@Obj.Field = "b", "#2", "")); '' when there is nothing to save. */
export function rulesFormula(objectName: string, field: string, pairs: readonly (readonly [string, string])[]): string {
  if (!objectName || !field || !pairs.length) return '';
  const ref = '@' + objectName + '.' + field;
  return '=' + pairs.reduceRight((rest, [value, colour]) =>
    'IF(' + ref + ' = ' + quote(value) + ', ' + quote(colour) + ', ' + rest + ')', '""');
}

/** The rules a formula holds: {field:'',pairs:[]} for an empty formula, null for any other formula. */
export function parseRulesFormula(text: unknown, objectName: string): { field: string; pairs: [string, string][] } | null {
  if (text === undefined || text === null || (typeof text === 'string' && !text.trim())) return { field: '', pairs: [] };
  if (typeof text !== 'string' || !objectName) return null;
  let rest = text.trim();
  if (!rest.startsWith('=')) return null;
  rest = rest.slice(1).trim();
  let field = '';
  const pairs: [string, string][] = [];
  for (let match = HEAD.exec(rest); match; match = HEAD.exec(rest)) {
    if (match[1] !== objectName || (field && match[2] !== field)) return null;
    field = match[2];
    pairs.push([unquote(match[3]), unquote(match[4])]);
    rest = rest.slice(match[0].length);
  }
  if (!pairs.length || rest !== '""' + ')'.repeat(pairs.length)) return null;
  if (new Set(pairs.map(([value]) => value)).size !== pairs.length) return null;
  return { field, pairs };
}

/** Both saved formulas as one rule list, or null when either is a hand-written formula. */
export function readRules(fillFormula: unknown, borderFormula: unknown, objectName: string): FormatRules | null {
  const fill = parseRulesFormula(fillFormula, objectName);
  const border = parseRulesFormula(borderFormula, objectName);
  if (!fill || !border) return null;
  if (fill.field && border.field && fill.field !== border.field) return null;
  const rules: FormatRule[] = fill.pairs.map(([value, colour]) => ({ value, fill: colour, border: '' }));
  for (const [value, colour] of border.pairs) {
    const rule = rules.find(item => item.value === value);
    if (rule) rule.border = colour; else rules.push({ value, fill: '', border: colour });
  }
  return { field: fill.field || border.field, rules };
}

/** The two formulas to save for a rule list (a rule with no value is not saved yet). */
export function writeRules(objectName: string, model: FormatRules): { colourFormula: string; borderFormula: string } {
  const rules = model.rules.filter(rule => rule.value.trim() !== '');
  const seen = new Set<string>();
  const unique = rules.filter(rule => !seen.has(rule.value) && Boolean(seen.add(rule.value)));
  return {
    colourFormula: rulesFormula(objectName, model.field, unique.filter(rule => rule.fill).map(rule => [rule.value, rule.fill] as const)),
    borderFormula: rulesFormula(objectName, model.field, unique.filter(rule => rule.border).map(rule => [rule.value, rule.border] as const)),
  };
}
