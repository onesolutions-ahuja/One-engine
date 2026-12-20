// Schema detail carry-through (GO Publish task 3): everything the SQL
// bundle reads about objects/fields must reach data.json, not just field
// names -- field types, picklists, global value sets, record types,
// field dependencies, validation rules, field default formulas, rollups,
// lookup filters and auto-numbers. Definitions copy exactly as supplied
// (secret-shaped scalar values stripped, same rule as the bundle);
// formula-shaped values (field formula, default formula, validation
// expression) also get a converted form from the existing formula
// converter. An unconvertible formula blocks publish, never ships raw
// hoping the runtime copes.
import { convertFormula } from './formula/convert.mjs';
import { looksLikeFormula } from './formula/bindings.mjs';

const SECRET_KEY_RE = /(password|pin_hash|token|secret|api_key|private_key|credential)/i;
const isSecretEntry = (k, v) => SECRET_KEY_RE.test(k)
  && (typeof v === 'string' || typeof v === 'number' || /(_hash|password)$/i.test(k));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const stripSecrets = (value) => {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (isObj(value)) return Object.fromEntries(Object.entries(value)
    .filter(([k, v]) => !isSecretEntry(k, v))
    .map(([k, v]) => [k, stripSecrets(v)]));
  return value;
};

/** Convert one formula-shaped schema value; null when it is plain text. */
function convertedFormula(value, stats, key, blocked) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  if (!value.trim().startsWith('=') && !looksLikeFormula(value)) return undefined;
  try {
    return convertFormula(value, { stats });
  } catch (error) {
    blocked.push({ key, reason: `schema formula blocked: ${error.message}` });
    return undefined;
  }
}

function fieldDetail(field, objectName, stats, blocked) {
  if (typeof field === 'string') return { apiName: field };
  if (!isObj(field)) return null;
  const detail = stripSecrets(field);
  const name = detail.apiName ?? detail.name;
  if (!name) return null;
  detail.apiName = name;
  const formula = convertedFormula(
    detail.formulaExpression, stats, `${objectName}.${name}/formulaExpression`, blocked);
  if (formula) detail.convertedFormula = formula;
  const defaultFormula = convertedFormula(
    detail.defaultFormula, stats, `${objectName}.${name}/defaultFormula`, blocked);
  if (defaultFormula) detail.convertedDefaultFormula = defaultFormula;
  return detail;
}

/**
 * Full schema detail from a supplied schema ({objects, globalValueSets?,
 * lookupFilters?}), or null when no detail was supplied (names-only
 * schema: nothing invented). Returns { objects, globalValueSets,
 * lookupFilters, counts, blocked } where objects maps name ->
 * { ...objectMeta, fieldDefinitions: {Field: def}, recordTypes,
 *   validationRules }.
 */
export function convertSchemaDetail(schema, stats) {
  const source = isObj(schema?.objects) ? schema.objects : null;
  if (!source) return null;
  const blocked = [];
  const objects = {};
  const counts = {
    fieldDefinitions: 0, picklistFields: 0, recordTypes: 0,
    validationRules: 0, globalValueSets: 0, lookupFilters: 0,
  };
  let hasDetail = false;
  for (const [name, def] of Object.entries(source)) {
    if (!isObj(def)) continue; // names-only entry: no detail to carry
    const { fields, recordTypes, validationRules, ...meta } = def;
    const fieldDefinitions = {};
    for (const field of Array.isArray(fields) ? fields : []) {
      const detail = fieldDetail(field, name, stats, blocked);
      if (!detail) continue;
      if (Object.keys(detail).length > 1) hasDetail = true;
      if (detail.picklistValues || detail.globalValueSet) counts.picklistFields += 1;
      fieldDefinitions[detail.apiName] = detail;
      counts.fieldDefinitions += 1;
    }
    const rules = (Array.isArray(validationRules) ? validationRules : []).map((rule) => {
      if (!isObj(rule)) return rule;
      const out = stripSecrets(rule);
      const converted = convertedFormula(
        out.expression, stats, `${name}/validation:${out.apiName ?? '?'}`, blocked);
      if (converted) out.convertedExpression = converted;
      return out;
    });
    if (rules.length || (Array.isArray(recordTypes) && recordTypes.length)) hasDetail = true;
    counts.validationRules += rules.length;
    counts.recordTypes += Array.isArray(recordTypes) ? recordTypes.length : 0;
    objects[name] = {
      ...stripSecrets(meta),
      fieldDefinitions,
      recordTypes: stripSecrets(Array.isArray(recordTypes) ? recordTypes : []),
      validationRules: rules,
    };
  }
  const globalValueSets = stripSecrets(
    Array.isArray(schema.globalValueSets) ? schema.globalValueSets : []);
  const lookupFilters = stripSecrets(
    Array.isArray(schema.lookupFilters) ? schema.lookupFilters : []);
  counts.globalValueSets = globalValueSets.length;
  counts.lookupFilters = lookupFilters.length;
  if (globalValueSets.length || lookupFilters.length) hasDetail = true;
  if (!hasDetail && !blocked.length) return null;
  return { objects, globalValueSets, lookupFilters, counts, blocked };
}
