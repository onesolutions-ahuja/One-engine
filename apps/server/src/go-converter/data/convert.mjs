// Data phase converter: converted UI + functions package -> typed data package.
//
// Order (Vishal, 2026-12-19): UI -> DATA RESOLVER -> FUNCTION execution.
// This file only converts; src/data/resolver.mjs executes. Wired into
// src/converter.mjs: every publish writes data.json beside ui.json /
// functions.json, and blocked data items block publish like unsupported
// UI/formula items (report kind `data-blocked`, stale packages removed).
//
// Input:  { ui, functions, schema? }
//   ui        ui.json object (pages[].components[] nested by children)
//   functions functions.json object (bindings keyed
//             "pageVariant/componentId/property", converted expression/step
//             trees from src/formula/*)
//   schema    optional { ObjectApiName: [fieldApiName, ...] } (or
//             { objects: { ... } }). The real export carries NO object schema,
//             so without one the schema below is OBSERVED from references and
//             marked unverified -- validity is never invented. With a schema,
//             an unknown object/field is blocked, never silently dropped.
//
// Output data package:
//   queries[]      SHARED component object queries (optimise.mjs: identical
//                  shape combined, fields merged; id + bindings[]), plus
//                  selector picklist queries; queryBindings[] maps each
//                  original component key to its shared query id
//   preload[]      per page variant: shared query/aggregate ids to fetch
//                  on load vs on-demand (hidden/popup/print), in order
//   steps[]        record CRUD / GETRECORD / FOREACH-over-object steps
//   aggregates[]   SUMIFS/COUNTIFS/AVERAGEIFS/MINIFS/MAXIFS typed queries
//   tables[]       TABLE(source, columns...) typed queries
//   collections[]  COLLECTION(name, items...) typed values
//   verifyPin[]    VERIFYPIN data calls (execution is a resolver hook)
//   references[]   every @reference, classified and deduped with counts:
//                  object-field, alias-field, ThisPage, ThisUser, ThisTenant
//                  (Company/Permission), event, variable-or-field,
//                  unresolved-root
//   blocked[]      { key, reason } -- unknown object/field/operator or a
//                  shape that cannot be represented exactly. Blocked items
//                  are excluded from the lists above; publish must stop.
//   schema         observed or supplied object/field catalog
//   counts         converted / blocked / unverified tallies
//
// Rules kept from earlier phases: outcome never changes; a missing property
// stays missing (no baked sort direction / limit / filter); value expressions
// are copied exactly from functions.json, only annotated by classification.
//
// Runtime semantics mirrored (One-engine, read-only reference):
//   expression-engine/PageReferences.ts   @ThisPage/@ThisTenant shapes,
//                                         USER_FIELDS / COMPANY_FIELDS /
//                                         TILL_FIELDS / DEVICE_FIELDS
//   web PageRuntime/recordFilterFormula.ts filterFormula -> server filters:
//                                         AND/OR/IF/ISBLANK/INCLUDES, flipped
//                                         comparisons, "" blank test, Excel
//                                         wildcard "=" -> matches, one-hop
//                                         Lookup.Field relationship path
//   object-engine/QueryBuilder.ts         RecordFilterOperator set, filter
//                                         logic default AND, Id system field
//   formula/evaluate.mjs                  criteria pairs for GETRECORD /
//                                         aggregates / FOREACH (field, value)

import { indexHints, optimiseDataQueries } from './optimise.mjs';
import { withSystemFields } from '../system-fields.mjs';
import { withSystemObjects } from '../system-objects.mjs';

// ---- runtime reference catalogs (PageReferences.ts) -------------------------
export const USER_FIELDS = [
  'Id', 'Email', 'Name', 'Locale', 'TimeZone', 'CurrencyIsoCode',
  'Manager', 'ManagerName', 'StaffId', 'StaffName',
];
export const COMPANY_FIELDS = [
  'Id', 'Name', 'Logo', 'LegalName', 'Description', 'Phone', 'Email',
  'Website', 'AddressLine1', 'AddressLine2', 'City', 'Postcode', 'Country',
  'Timezone', 'Locale', 'Currency', 'VatRate', 'VatNumber',
  'ReceiptDisplayName', 'ReceiptMessage', 'RefundDays', 'ReceiptQrCaption',
  'CardSurchargePercent', 'CashRoundingStep', 'ShowVatBreakdown',
  'AskReceiptChoice', 'AutoPrintReceipt', 'ShowReceiptBarcode',
  'ReceiptQrUrl', 'ShowCustomerBalance', 'GroupSameItems', 'ShowItemOptions',
  'TipLineEnabled', 'TipLinePercents', 'ReceiptEmailConnection',
  'CardSurchargeEnabled', 'CashRoundingEnabled', 'GiftCardValidMonths',
  'ServiceChargePercent', 'ServiceChargeFromCovers',
];
export const TILL_FIELDS = ['Id', 'Name', 'Code', 'Location', 'LocationCode'];
export const DEVICE_FIELDS = ['Key', 'Ip', 'Agent', 'MirrorKey'];
const COMPONENT_STATE_FIELDS = ['Id', 'Name', 'Value', 'Text', 'Field', 'Criteria'];

// Record API filter operators (QueryBuilder.ts RecordFilterOperator).
export const RECORD_FILTER_OPERATORS = [
  'eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith', 'matches',
  'includes', 'excludes', 'in', 'isBlank', 'isNotBlank',
];
// Structured `filters` property operator names -> Record API operators.
const STRUCTURED_OPERATORS = {
  'Not Equals': 'ne', 'Greater Than': 'gt', 'Greater Than Or Equals': 'gte',
  'Less Than': 'lt', 'Less Than Or Equals': 'lte', 'Is Blank': 'isBlank',
  'Is Not Blank': 'isNotBlank', 'Starts With': 'startsWith',
  Equals: 'eq', Equal: 'eq', eq: 'eq',
  NotEquals: 'ne', NotEqual: 'ne', ne: 'ne',
  LessThan: 'lt', lt: 'lt', LessThanOrEquals: 'lte', lte: 'lte',
  GreaterThan: 'gt', gt: 'gt', GreaterThanOrEquals: 'gte', gte: 'gte',
  Contains: 'contains', contains: 'contains',
  StartsWith: 'startsWith', startsWith: 'startsWith',
  Matches: 'matches', matches: 'matches',
  Includes: 'includes', includes: 'includes',
  Excludes: 'excludes', excludes: 'excludes',
  In: 'in', in: 'in',
  IsBlank: 'isBlank', isBlank: 'isBlank',
  IsNotBlank: 'isNotBlank', isNotBlank: 'isNotBlank',
};
const COMPARISON_OPERATORS = {
  '=': 'eq', '==': 'eq', '<>': 'ne', '!=': 'ne',
  '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte',
};
const FLIP = { gt: 'lt', gte: 'lte', lt: 'gt', lte: 'gte', eq: 'eq', ne: 'ne' };
const AGGREGATES = {
  SUMIFS: 'sum', COUNTIFS: 'count', AVERAGEIFS: 'average',
  MINIFS: 'min', MAXIFS: 'max',
};
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const isBlankValue = (v) => v === null || v === undefined || v === '';

class DataBlocked extends Error {}
const block = (reason) => { throw new DataBlocked(reason); };

// ---- small helpers ----------------------------------------------------------
const splitBindingKey = (key) => {
  const first = key.indexOf('/');
  const last = key.lastIndexOf('/');
  if (first < 0 || last === first) return { pageVariant: key, componentId: '', property: '' };
  return {
    pageVariant: key.slice(0, first),
    componentId: key.slice(first + 1, last),
    property: key.slice(last + 1),
  };
};
const refPath = (node) => (Array.isArray(node?.path) && node.path.length
  ? node.path.map(String)
  : String(node?.raw ?? '').replace(/^@/, '').split('.').filter(Boolean));
/** Bare name from a converted argument: literal string or reference path. */
const nodeName = (node) => {
  if (!node || typeof node !== 'object') return null;
  if (node.kind === 'literal' && typeof node.value === 'string') return node.value;
  if (node.kind === 'reference') return refPath(node).join('.');
  return null;
};
const hasWildcard = (v) => typeof v === 'string'
  && (/[*?]/.test(v) || /~[*?~]/.test(v));

function* walkNodes(node) {
  if (!node || typeof node !== 'object') return;
  yield node;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const item of value) yield* walkNodes(item);
    else if (value && typeof value === 'object') yield* walkNodes(value);
  }
}

// ---- observed schema (pass 1) ----------------------------------------------
// Objects/fields the app actually references. This is evidence, not validity:
// every entry stays verified:false unless a schema is supplied.
function collectObserved(ui, bindings, components) {
  const objects = new Map(); // object -> Set(fields)
  const addObject = (name) => {
    if (typeof name === 'string' && NAME.test(name) && !objects.has(name)) {
      objects.set(name, new Set(['Id']));
    }
    return objects.get(name);
  };
  const addField = (object, field) => {
    const fields = addObject(object);
    if (fields && typeof field === 'string' && NAME.test(field)) fields.add(field);
  };
  for (const item of ui?.app?.navigationItems ?? []) addObject(item);
  for (const props of components.values()) {
    for (const [key, binding] of Object.entries(props)) {
      if (/^objectApiName\d*$/.test(key) && typeof binding?.value === 'string' && binding.value)
        addObject(binding.value);
      if (key === 'objects' && Array.isArray(binding?.value))
        for (const entry of binding.value) addObject(typeof entry === 'string' ? entry : entry?.apiName ?? entry?.objectApiName);
    }
    for (const key of ['boundField', 'selectorPicklistField']) {
      const value = props[key]?.value;
      if (typeof value === 'string' && value.includes('.')) {
        const [object, field] = value.split('.');
        addField(object, field);
      }
    }
  }
  for (const binding of Object.values(bindings)) {
    for (const node of walkNodes(binding)) {
      if (node.kind === 'call' && (AGGREGATES[node.name] || node.name === 'TABLE')) {
        const object = nodeName(node.args?.[0])?.split('.')[0];
        if (object) addObject(object);
      }
      if (typeof node.name === 'string' && typeof node.object === 'string'
        && ['GETRECORD', 'CREATERECORD', 'UPDATERECORD', 'DELETERECORD', 'FOREACH']
          .includes(node.name) && node.object) {
        addObject(node.object);
        for (const entry of node.fields ?? []) {
          if (typeof entry?.field === 'string') {
            addField(node.object, entry.field.split('.')[0]);
          }
        }
      }
    }
  }
  // Second sweep: @Object.Field where Object is now known to be an object.
  for (const binding of Object.values(bindings)) {
    for (const node of walkNodes(binding)) {
      if (node.kind === 'reference' && node.scope === 'object') {
        const path = refPath(node);
        if (path.length >= 2 && objects.has(path[0])) addField(path[0], path[1]);
      }
    }
  }
  return objects;
}

function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object') return null;
  const source = schema.objects && typeof schema.objects === 'object'
    ? schema.objects : schema;
  const objects = new Map();
  for (const [name, fields] of Object.entries(withSystemObjects(source))) {
    const list = Array.isArray(fields) ? fields
      : Array.isArray(fields?.fields) ? fields.fields : null;
    // System fields exist on every object at runtime (system-fields.mjs,
    // derived from runtime source): supplied schema never lists them.
    if (!list) { objects.set(name, new Set(withSystemFields())); continue; }
    objects.set(name, new Set(withSystemFields(list)));
  }
  return objects;
}

// ---- filter tree ------------------------------------------------------------
// One filterFormula expression -> typed filter tree for one component object.
// Field side: @Object.Field, @Field, or @Object.Lookup.Field (relationship).
// Value side: converted expression copied exactly (ThisPage/ThisTenant/literal/
// function), resolved by the resolver at query time -- never baked here.
function fieldSide(node, object, aliases) {
  // BLANKVALUE(@Object.Field, fallback): blank field reads as the fallback.
  if (node?.kind === 'call' && node.name === 'BLANKVALUE' && node.args?.length === 2) {
    const inner = fieldSide(node.args[0], object, aliases);
    if (inner) return { ...inner, blankValue: node.args[1] };
    return null;
  }
  if (node?.kind !== 'reference') return null;
  const path = refPath(node);
  if (['ThisPage', 'ThisTenant', 'event', 'Pages', 'Reports'].includes(path[0])) return null;
  if (path.length === 1) {
    // Bare @Field names a field of the component's own object.
    return object ? { field: path[0], relationshipPath: [path[0]] } : null;
  }
  if (aliases?.has(path[0])) {
    const aliasObject = aliases.get(path[0]);
    if (aliasObject && object && aliasObject !== object) return null;
    return { field: path[1], relationshipPath: path.slice(1), alias: path[0] };
  }
  if (object && path[0] !== object) return null;
  return { field: path[1], relationshipPath: path.slice(1) };
}
const containsFieldRef = (node, object, aliases) => {
  for (const child of walkNodes(node)) {
    if (child.kind === 'reference' && fieldSide(child, object, aliases)) return true;
  }
  return false;
};

export function convertFilterExpression(node, object, aliases = new Map()) {
  if (!node || typeof node !== 'object') block('filter is not an expression');
  if (node.kind === 'literal') {
    if (typeof node.value === 'boolean') return { op: 'const', value: node.value };
    if (node.value === null) return { op: 'const', value: true, blank: true };
    return { op: 'expression-test', expression: node };
  }
  if (node.kind === 'call' && (node.name === 'AND' || node.name === 'OR')) {
    if (!node.args?.length) return { op: 'const', value: true };
    return {
      op: node.name.toLowerCase(),
      children: node.args.map((arg) => convertFilterExpression(arg, object, aliases)),
    };
  }
  if (node.kind === 'binary' && (node.operator === 'AND' || node.operator === 'OR')) {
    return {
      op: node.operator.toLowerCase(),
      children: [
        convertFilterExpression(node.left, object, aliases),
        convertFilterExpression(node.right, object, aliases),
      ],
    };
  }
  if (node.kind === 'call' && node.name === 'NOT' && node.args?.length === 1) {
    const inner = node.args[0];
    if (inner?.kind === 'call' && inner.name === 'ISBLANK') {
      const side = fieldSide(inner.args?.[0], object, aliases);
      if (side) return { op: 'isNotBlank', ...side };
    }
    return { op: 'not', child: convertFilterExpression(inner, object, aliases) };
  }
  if (node.kind === 'unary' && node.operator === 'NOT') {
    return { op: 'not', child: convertFilterExpression(node.value, object, aliases) };
  }
  if (node.kind === 'call' && node.name === 'ISBLANK' && node.args?.length === 1) {
    const side = fieldSide(node.args[0], object, aliases);
    if (side) return { op: 'isBlank', ...side };
    return { op: 'expression-test', expression: node };
  }
  // INCLUDES(tickedValues, @Object.Field): field equals any ticked value
  // (runtime expands to OR of eq; resolver keeps that outcome).
  if (node.kind === 'call' && node.name === 'INCLUDES' && node.args?.length === 2) {
    const side = fieldSide(node.args[1], object, aliases);
    if (!side) return { op: 'expression-test', expression: node };
    return { op: 'includesAny', ...side, value: node.args[0] };
  }
  // IF(pageCondition, filterA, filterB): condition reads no record field.
  if (node.kind === 'call' && node.name === 'IF' && node.args?.length === 3
    && !containsFieldRef(node.args[0], object, aliases)) {
    return {
      op: 'if',
      condition: node.args[0],
      then: convertFilterExpression(node.args[1], object, aliases),
      else: convertFilterExpression(node.args[2], object, aliases),
    };
  }
  if (node.kind === 'binary') {
    const operator = COMPARISON_OPERATORS[node.operator];
    if (!operator) block(`unsupported filter operator ${node.operator}`);
    let side = fieldSide(node.left, object, aliases);
    let value = node.right;
    let op = operator;
    if (!side) {
      side = fieldSide(node.right, object, aliases);
      value = node.left;
      op = FLIP[operator];
    }
    if (!side) {
      // No record field: a page/aggregate test, kept exact as a typed node
      // (e.g. SUMIFS(...) > 0, @ThisPage.Tabs1.Selected.Id = "*").
      return { op: 'expression-test', expression: node };
    }
    if (containsFieldRef(value, object, aliases)) {
      // Field-to-field: not a server filter; keep exact for the resolver.
      return { op: 'expression-test', expression: node };
    }
    // A written "" is a blank test (runtime recordFilterFormula).
    if (value?.kind === 'literal' && value.value === '' && (op === 'eq' || op === 'ne')) {
      return { op: op === 'ne' ? 'isNotBlank' : 'isBlank', ...side };
    }
    // Excel wildcard criterion on "=" is a matches filter (runtime).
    if (op === 'eq' && value?.kind === 'literal' && hasWildcard(value.value)) {
      if (value.value === '*' && side.relationshipPath.length === 1) {
        // "*" on a relationship selector matches any populated value; without
        // schema we cannot tell a lookup from text, so keep matches and let
        // the resolver match populated text -- flagged unverified.
        return { op: 'matches', ...side, value, wildcardStar: true };
      }
      return { op: 'matches', ...side, value };
    }
    return { op, ...side, value };
  }
  // Anything else (a lone call, a reference): a truth test kept exact.
  return { op: 'expression-test', expression: node };
}

/**
 * A filter value picked from the page ({source: 'Session' | 'PageState' |
 * 'CollectionState' | 'CurrentRecord', key}) -> the reference the server
 * reads (web resolvePageFilterValue). Null for one nobody knows.
 */
function pageFilterReference(value) {
  const path = value.source === 'Session' ? ['Session', 'Id']
    : value.source === 'CurrentRecord' ? ['Input', 'recordId']
      : value.source === 'CollectionState' ? componentStatePath(value.key)
        : value.source === 'PageState' && typeof value.key === 'string' && value.key
          ? value.key.split('.') : null;
  return path && { kind: 'reference', scope: 'ThisPage', path: ['ThisPage', ...path], raw: ['ThisPage', ...path].join('.') };
}

/**
 * A picked part's value, saved as `CategoryTabs.state.Id` (web
 * FormulaComponentState). The GO app and server hold it as
 * @ThisPage.CategoryTabs.Selected.Id, so that is what is read.
 */
function componentStatePath(key) {
  const match = typeof key === 'string'
    && /^([A-Za-z][A-Za-z0-9_]{0,79})\.state\.(Id|Name|Value|Text|Field|Criteria)$/i.exec(key);
  if (!match) return null;
  const field = COMPONENT_STATE_FIELDS.find((name) => name.toLowerCase() === match[2].toLowerCase());
  return [match[1], 'Selected', field];
}

const EXPRESSION_OPERATORS = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
/**
 * "Field equals another field of the same record" (web FieldExpression with
 * key @OtherField): checked on each record. Null when it is not that shape.
 */
function fieldToFieldCondition(node, value) {
  const other = typeof value.key === 'string' && /^@([A-Za-z_][A-Za-z0-9_]*)$/.exec(value.key);
  const operator = EXPRESSION_OPERATORS[node.op];
  if (!other || !operator || node.relationshipPath.length !== 1) return null;
  const field = (name) => ({ kind: 'reference', scope: 'variable', path: [name], raw: name });
  return { op: 'expression-test',
    expression: { kind: 'binary', operator, left: field(node.field), right: field(other[1]) } };
}

/**
 * The condition with such a value. While the page has no value the web shows
 * no rows, or leaves the condition out when it is set to be skipped.
 */
function pageValueCondition(node, value, logic, warn) {
  if (value.source === 'FieldExpression') {
    const condition = fieldToFieldCondition(node, value);
    if (condition) return condition;
  }
  const reference = pageFilterReference(value);
  if (!reference) {
    warn(`ERROR: filter on ${node.field}: unknown value ${JSON.stringify(value)}; it shows no rows`);
    return { op: 'const', value: false };
  }
  const state = ['PageState', 'CollectionState'].includes(value.source);
  const leftOut = { op: 'const', value: logic !== 'OR' };
  const blank = { kind: 'call', name: 'ISBLANK', category: 'universal', args: [reference] };
  const condition = { op: 'if', condition: blank,
    then: state && value.skipWhenBlank === true ? leftOut : { op: 'const', value: false },
    else: { ...node, value: reference } };
  if (!state || value.allWhenStar !== true) return condition;
  return { op: 'if', then: leftOut, else: condition,
    condition: { kind: 'binary', operator: '=', left: reference, right: { kind: 'literal', value: '*' } } };
}

function convertStructuredFilters(filters, filterLogic, warn = () => {}) {
  const logicOf = String(filterLogic ?? 'AND').toUpperCase();
  if (!Array.isArray(filters)) { warn('filters property is not a list; ignored'); return null; }
  const children = filters.flatMap((filter) => {
    if (!filter || typeof filter !== 'object') { warn('structured filter is not an object; stripped'); return []; }
    const operator = STRUCTURED_OPERATORS[filter.operator];
    if (!operator) { warn(`unknown filter operator ${JSON.stringify(filter.operator)}; filter stripped`); return []; }
    if (typeof filter.field !== 'string' || !FIELD_PATH.test(filter.field)) {
      warn(`invalid filter field ${JSON.stringify(filter.field)}; filter stripped`); return [];
    }
    const [field, related] = filter.field.split('.');
    const node = {
      op: operator,
      field,
      relationshipPath: related ? [field, related] : [field],
    };
    if (operator !== 'isBlank' && operator !== 'isNotBlank') {
      if (filter.value && typeof filter.value === 'object' && !Array.isArray(filter.value)) {
        return [pageValueCondition(node, filter.value, logicOf, warn)];
      }
      // Value copied exactly: scalar or list.
      node.value = filter.value;
    }
    return [node];
  });
  if (!children.length) return null;
  if (children.length === 1 && filterLogic === undefined) return children[0];
  let logic = filterLogic === undefined ? 'AND' : String(filterLogic).toUpperCase();
  if (logic !== 'AND' && logic !== 'OR') {
    warn(`unknown filterLogic ${JSON.stringify(filterLogic)}; AND used`);
    logic = 'AND';
  }
  return { op: logic.toLowerCase(), children };
}

// ---- reference classification ----------------------------------------------
function classifyReference(node, ctx, knownObjects) {
  const path = refPath(node);
  const raw = path.join('.');
  const ci = (v) => String(v ?? '').toLowerCase();
  const inCi = (list, v) => list.some((x) => ci(x) === ci(v));
  const scope = node.scope ?? 'object';
  if (ci(scope) === 'thistenant' || ci(path[0]) === 'thistenant') {
    const [, subject, ...rest] = path;
    if (ci(subject) === 'user' && rest.length >= 1) {
      return {
        type: 'ThisUser', raw, field: rest[0],
        ...(inCi(USER_FIELDS, rest[0]) ? {} : { unverified: true, note: 'custom User field' }),
      };
    }
    if (ci(subject) === 'company' && rest.length >= 1) {
      return {
        type: 'ThisTenant', subject: 'Company', raw, field: rest[0],
        ...(inCi(COMPANY_FIELDS, rest[0]) ? {} : { unverified: true, note: 'custom Company field' }),
      };
    }
    if (ci(subject) === 'permission' && rest.length >= 1 && rest.length <= 3) {
      return { type: 'ThisTenant', subject: 'Permission', raw, permission: rest.join('.') };
    }
    block(`unknown tenant reference @${raw}`);
  }
  if (ci(scope) === 'thispage' || ci(path[0]) === 'thispage') {
    const [, second, third, fourth] = path;
    if (path.length < 3) block(`incomplete page reference @${raw}`);
    if (ci(second) === 'session' && ci(third) === 'id' && path.length === 3) {
      return { type: 'ThisPage', kind: 'session', raw };
    }
    if (ci(second) === 'till' && path.length === 3 && inCi(TILL_FIELDS, third)) {
      return { type: 'ThisPage', kind: 'till', raw, field: third };
    }
    if (ci(second) === 'device' && path.length === 3 && inCi(DEVICE_FIELDS, third)) {
      return { type: 'ThisPage', kind: 'device', raw, field: third };
    }
    if (ci(second) === 'input' && path.length === 3) {
      return { type: 'ThisPage', kind: 'input', raw, key: third };
    }
    if (path.length === 4 && ci(third) === 'selected') {
      if (!inCi(COMPONENT_STATE_FIELDS, fourth)) {
        block(`unknown selection reference @${raw}`);
      }
      return { type: 'ThisPage', kind: 'selected', raw, component: second, field: fourth };
    }
    if (path.length >= 3) {
      return { type: 'ThisPage', kind: 'component', raw, component: second, key: path.slice(2).join('.') };
    }
    block(`invalid page reference @${raw}`);
  }
  if (scope === 'event' || path[0] === 'event') {
    return { type: 'event', raw, path: path.slice(1) };
  }
  if (scope === 'Pages' || scope === 'Reports' || scope === 'state' || scope === 'session') {
    return { type: scope, raw, path: path.slice(1) };
  }
  if (path.length === 1) {
    if (ctx.aliases.has(path[0])) {
      return {
        type: 'alias', raw, alias: path[0],
        ...(ctx.aliases.get(path[0]) ? { object: ctx.aliases.get(path[0]) } : {}),
      };
    }
    // Bare @Name: a LET variable, or a field of the component's object.
    return {
      type: 'variable-or-field', raw, name: path[0], unverified: true,
      ...(ctx.componentObject ? { componentObject: ctx.componentObject } : {}),
    };
  }
  const [root, ...rest] = path;
  if (ctx.aliases.has(root)) {
    const object = ctx.aliases.get(root);
    return {
      type: 'alias-field', raw, alias: root, field: rest[0],
      relationshipPath: rest,
      ...(object ? { object } : { unverified: true, note: 'alias object unknown' }),
    };
  }
  if (root === 'record') {
    return {
      type: 'current-record-field', raw, field: rest[0], relationshipPath: rest,
      ...(ctx.componentObject ? { object: ctx.componentObject } : { unverified: true }),
    };
  }
  if (knownObjects.has(root) || root === ctx.componentObject) {
    return {
      type: 'object-field', raw, object: root, field: rest[0],
      relationshipPath: rest,
    };
  }
  // Root is neither a known object nor an alias defined in this flow: it may
  // be a variable set by another event. Never guess its object.
  return {
    type: 'unresolved-root', raw, root, field: rest[0],
    relationshipPath: rest, unverified: true,
  };
}

// ---- main conversion --------------------------------------------------------
export function convertDataPackage({ ui = null, functions = null, bindings = null, schema = null } = {}) {
  const bindingMap = bindings ?? functions?.bindings ?? {};
  const supplied = normalizeSchema(schema);
  const blocked = [];
  const warnings = [];
  const warn = (reason) => { if (!warnings.includes(reason)) warnings.push(reason); };
  const blockedSeen = new Set();
  // One entry per distinct problem per component: the same unknown field in
  // a component query and its filterFormula reference is one publish block.
  // holder: the action, sub or nested part it sits in, so the converter can
  // take out that part alone.
  const pushBlocked = (key, reason, holder) => {
    const componentKey = String(key).split('#')[0].split('/').slice(0, 2).join('/');
    const dedupeKey = `${componentKey}|${reason}`;
    if (!holder && blockedSeen.has(dedupeKey)) return;
    if (holder && blocked.some((item) => item.holder === holder)) return;
    blockedSeen.add(dedupeKey);
    const item = { key, reason };
    if (holder) Object.defineProperty(item, 'holder', { value: holder, enumerable: false });
    blocked.push(item);
  };
  const counts = {
    bindings: Object.keys(bindingMap).length,
    componentQueries: 0, picklistQueries: 0,
    steps: {}, aggregates: {}, tables: 0, collections: 0, verifyPin: 0,
    references: 0, uniqueReferences: 0, referencesByType: {},
    unverifiedReferences: 0, blocked: 0, objects: 0, fields: 0,
  };
  const queries = [];
  const steps = [];
  const aggregates = [];
  const tables = [];
  const collections = [];
  const verifyPin = [];
  const referenceCatalog = new Map();

  // Component binding groups + UI component lookup (type, plain properties).
  const components = new Map(); // componentKey -> {property: binding}
  for (const [key, binding] of Object.entries(bindingMap)) {
    const { pageVariant, componentId, property } = splitBindingKey(key);
    const componentKey = `${pageVariant}/${componentId}`;
    if (!components.has(componentKey)) components.set(componentKey, {});
    components.get(componentKey)[property] = binding;
  }
  const uiComponents = new Map();
  const collectUi = (component, variantKey, seen = new Set()) => {
    if (seen.has(component)) return;
    seen.add(component);
    uiComponents.set(`${variantKey}/${component.id}`, component);
    for (const child of component.children ?? []) collectUi(child, variantKey, seen);
  };
  for (const page of ui?.pages ?? []) {
    for (const component of page.components ?? []) {
      collectUi(component, page.variantKey ?? page.apiName);
    }
  }

  const observed = collectObserved(ui, bindingMap, components);
  const knownObjects = supplied ?? observed;
  // Field/object api names are unique case-insensitively in SQL
  // (md_fields_api_name_ci_uq): VatRate in a formula is VATRate in schema.
  const suppliedCi = supplied && new Map([...supplied].map(([name, fields]) =>
    [name.toLowerCase(), new Set([...fields].map((f) => f.toLowerCase()))]));
  const checkObjectField = (key, object, field) => {
    if (!supplied) return;
    const fields = suppliedCi.get(String(object).toLowerCase());
    if (!fields) {
      block(`unknown object ${object} (not in supplied schema)`);
      return;
    }
    if (field && !fields.has(String(field).toLowerCase())) {
      block(`unknown field ${object}.${field} (not in supplied schema)`);
    }
  };
  // A column or sort order on a field that is gone: that one shows nothing.
  const hasField = (key, object, field) => {
    try { checkObjectField(key, object, field); return true; } catch (error) {
      if (!(error instanceof DataBlocked)) throw error;
      warn(`ERROR: ${key}: ${error.message}`);
      return false;
    }
  };
  const checkFilterFields = (key, object, tree) => {
    if (!supplied || !tree) return;
    for (const node of walkNodes(tree)) {
      if (node.field && node.op && node.op !== 'expression-test') {
        checkObjectField(key, object, node.field);
      }
    }
  };

  const recordReference = (node, ctx) => {
    let typed;
    try {
      typed = classifyReference(node, ctx, knownObjects);
    } catch (error) {
      if (error instanceof DataBlocked) {
        pushBlocked(ctx.key, error.message, ctx.holder);
        counts.references += 1;
        counts.referencesByType.blocked = (counts.referencesByType.blocked ?? 0) + 1;
        return null;
      }
      throw error;
    }
    counts.references += 1;
    counts.referencesByType[typed.type] = (counts.referencesByType[typed.type] ?? 0) + 1;
    if (typed.unverified) counts.unverifiedReferences += 1;
    if (supplied && (typed.type === 'object-field' || typed.type === 'alias-field')
      && typed.object) {
      try {
        checkObjectField(ctx.key, typed.object, typed.field);
      } catch (error) {
        pushBlocked(ctx.key, error.message, ctx.holder);
        return typed;
      }
    }
    const catalogKey = JSON.stringify(typed);
    const existing = referenceCatalog.get(catalogKey);
    if (existing) existing.count += 1;
    else referenceCatalog.set(catalogKey, { ...typed, count: 1, exampleKey: ctx.key });
    return typed;
  };

  // Expression walk: classify references; lift data calls into typed queries.
  // Name-position arguments (aggregate object/field, TABLE columns) are not
  // references and are consumed by their call, not classified.
  const walkExpression = (node, ctx, pathLabel) => {
    if (!node || typeof node !== 'object') return;
    if (node.kind === 'reference') { recordReference(node, ctx); return; }
    if (node.kind === 'call' && AGGREGATES[node.name]) {
      emitAggregate(node, ctx, pathLabel);
      return;
    }
    if (node.kind === 'call' && node.name === 'TABLE') {
      emitTable(node, ctx, pathLabel);
      return;
    }
    if (node.kind === 'call' && node.name === 'COLLECTION') {
      emitCollection(node, ctx, pathLabel);
      return;
    }
    if (node.kind === 'call' && node.name === 'VERIFYPIN') {
      const args = node.args ?? [];
      if (args.length < 1 || args.length > 2) {
        pushBlocked(ctx.key, `VERIFYPIN takes 1-2 arguments, got ${args.length}`, ctx.holder);
      } else {
        verifyPin.push({ key: `${ctx.key}#${pathLabel}`, kind: 'verify-pin', args });
        counts.verifyPin += 1;
      }
      args.forEach((arg, i) => walkExpression(arg, ctx, `${pathLabel}.${i}`));
      return;
    }
    for (const [name, value] of Object.entries(node)) {
      if (Array.isArray(value)) {
        value.forEach((item, i) => walkExpression(item, ctx, `${pathLabel}.${name}${i}`));
      } else if (value && typeof value === 'object') {
        walkExpression(value, ctx, `${pathLabel}.${name}`);
      }
    }
  };

  const criteriaPairs = (args, object, ctx, label) => {
    if (args.length % 2) block(`${label} needs field, value criteria pairs`);
    const criteria = [];
    for (let i = 0; i < args.length; i += 2) {
      const name = nodeName(args[i]);
      if (!name || !FIELD_PATH.test(name)) {
        block(`${label} criteria field ${JSON.stringify(name)} is not a field name`);
      }
      const fieldPath = name.startsWith(`${object}.`)
        ? name.slice(object.length + 1).split('.') : name.split('.');
      checkObjectField(ctx.key, object, fieldPath[0]);
      criteria.push({
        field: fieldPath[0], relationshipPath: fieldPath,
        operator: 'eq', value: args[i + 1],
      });
      walkExpression(args[i + 1], ctx, `${label}.criteria${i / 2}`);
    }
    return criteria;
  };

  function emitAggregate(node, ctx, pathLabel) {
    const key = `${ctx.key}#${pathLabel}`;
    try {
      const args = node.args ?? [];
      const object = nodeName(args[0])?.split('.')[0];
      if (!object || !NAME.test(object)) block(`${node.name} needs an object name first`);
      checkObjectField(key, object, null);
      let valueField = null;
      let criteriaArgs;
      if (node.name === 'COUNTIFS') {
        criteriaArgs = args.slice(1);
      } else {
        if (args.length < 2) block(`${node.name} needs object and value field`);
        const name = nodeName(args[1]);
        if (!name || !FIELD_PATH.test(name)) block(`${node.name} value field is not a field name`);
        const fieldPath = name.startsWith(`${object}.`)
          ? name.slice(object.length + 1).split('.') : name.split('.');
        valueField = { field: fieldPath[0], relationshipPath: fieldPath };
        checkObjectField(key, object, fieldPath[0]);
        criteriaArgs = args.slice(2);
      }
      const criteria = criteriaPairs(criteriaArgs, object, ctx, pathLabel);
      aggregates.push({
        key, kind: 'aggregate', aggregate: AGGREGATES[node.name],
        function: node.name, object,
        ...(valueField ? { valueField } : {}),
        criteria,
        ...(!supplied && !observed.has(object) ? { unverified: true } : {}),
      });
      counts.aggregates[node.name] = (counts.aggregates[node.name] ?? 0) + 1;
    } catch (error) {
      if (!(error instanceof DataBlocked)) throw error;
      pushBlocked(key, error.message, ctx.holder);
    }
  }

  function emitTable(node, ctx, pathLabel) {
    const key = `${ctx.key}#${pathLabel}`;
    try {
      const args = node.args ?? [];
      if (!args.length) block('TABLE needs a source');
      const sourceName = nodeName(args[0]);
      const object = sourceName && NAME.test(sourceName.split('.')[0])
        && (knownObjects.has(sourceName.split('.')[0]) || !sourceName.includes('.'))
        ? sourceName.split('.')[0] : null;
      const columns = args.slice(1).map((arg) => {
        if (arg?.kind === 'column') {
          walkExpression(arg.expr, ctx, `${pathLabel}.column`);
          return { name: arg.name ?? null, expression: arg.expr ?? null };
        }
        const name = nodeName(arg);
        if (name && FIELD_PATH.test(name)) {
          const fieldPath = object && name.startsWith(`${object}.`)
            ? name.slice(object.length + 1).split('.') : name.split('.');
          if (object) checkObjectField(key, object, fieldPath[0]);
          return { field: fieldPath[0], relationshipPath: fieldPath };
        }
        walkExpression(arg, ctx, `${pathLabel}.column`);
        return { expression: arg };
      });
      if (object) checkObjectField(key, object, null);
      tables.push({
        key, kind: 'table',
        ...(object ? { object } : { source: args[0] }),
        columns,
      });
      counts.tables += 1;
      if (!object) walkExpression(args[0], ctx, `${pathLabel}.source`);
    } catch (error) {
      if (!(error instanceof DataBlocked)) throw error;
      pushBlocked(key, error.message, ctx.holder);
    }
  }

  function emitCollection(node, ctx, pathLabel) {
    const key = `${ctx.key}#${pathLabel}`;
    const args = node.args ?? [];
    const name = nodeName(args[0]);
    if (!name || args.length < 2) {
      pushBlocked(key, 'COLLECTION needs a name and at least one item', ctx.holder);
    } else {
      collections.push({ key, kind: 'collection', name, items: args.slice(1) });
      counts.collections += 1;
    }
    args.slice(1).forEach((arg, i) => walkExpression(arg, ctx, `${pathLabel}.${i}`));
  }

  // Action steps: record steps become typed data steps; aliases are tracked
  // in flow order so @alias.Field resolves to its object where known.
  const walkSteps = (stepList, ctx, pathLabel) => {
    (stepList ?? []).forEach((step, index) => {
      if (!step || typeof step !== 'object') return;
      const label = `${pathLabel}.${index}`;
      for (const guard of step.guards ?? []) {
        walkExpression(guard.condition, ctx, `${label}.guard`);
      }
      const name = String(step.name ?? '').toUpperCase();
      const isRecordStep = ['GETRECORD', 'CREATERECORD', 'UPDATERECORD',
        'DELETERECORD'].includes(name)
        || (name === 'FOREACH' && step.object);
      if (step.id) walkExpression(step.id, ctx, `${label}.id`);
      if (step.source) walkExpression(step.source, ctx, `${label}.source`);
      for (const value of step.values ?? []) walkExpression(value, ctx, `${label}.value`);
      if (step.message) walkExpression(step.message, ctx, `${label}.message`);
      if (step.screen?.record) walkExpression(step.screen.record, ctx, `${label}.record`);
      for (const entry of step.fields ?? []) {
        walkExpression(entry?.value, ctx, `${label}.field.${entry?.field}`);
      }
      if (isRecordStep) emitRecordStep(step, ctx, label);
      // Alias becomes visible to later steps (and to a FOREACH body).
      // LET(name, value) defines a variable too; LET(x, @alias) inherits
      // the alias object, any other value stays unknown-typed.
      const definedAlias = step.alias ?? (name === 'LET' ? step.object : null);
      let aliasObject = isRecordStep && step.object ? step.object : null;
      if (name === 'LET' && step.values?.[0]?.kind === 'reference') {
        const sourcePath = refPath(step.values[0]);
        if (sourcePath.length === 1 && ctx.aliases.has(sourcePath[0])) {
          aliasObject = ctx.aliases.get(sourcePath[0]);
        }
      }
      const bodyCtx = step.alias
        ? { ...ctx, aliases: new Map(ctx.aliases).set(step.alias, aliasObject) }
        : ctx;
      if (step.body) walkSteps(step.body, bodyCtx, `${label}.body`);
      if (step.elseBody) walkSteps(step.elseBody, ctx, `${label}.elseBody`);
      if (definedAlias) ctx.aliases.set(definedAlias, aliasObject);
    });
  };

  function emitRecordStep(step, ctx, label) {
    const key = `${ctx.key}#${label}`;
    const name = String(step.name).toUpperCase();
    try {
      const object = step.object;
      if (!object || !NAME.test(object)) block(`${name} needs an object API name`);
      checkObjectField(key, object, null);
      const fields = (step.fields ?? []).map((entry) => {
        if (typeof entry?.field !== 'string' || !FIELD_PATH.test(entry.field)) {
          block(`${name} field ${JSON.stringify(entry?.field)} is not a field name`);
        }
        const fieldPath = entry.field.split('.');
        checkObjectField(key, object, fieldPath[0]);
        return { field: fieldPath[0], relationshipPath: fieldPath, value: entry.value };
      });
      const kind = {
        GETRECORD: 'get', CREATERECORD: 'create', UPDATERECORD: 'update',
        DELETERECORD: 'delete', FOREACH: 'foreach-query',
      }[name];
      const dataStep = { key, kind, command: name, object };
      if (kind === 'get' || kind === 'foreach-query') {
        // Criteria pairs: blank matches blank, wildcards, day match
        // (evaluate.mjs criteriaMatch). GETRECORD reads the first match.
        dataStep.criteria = fields.map((f) => ({ ...f, operator: 'eq' }));
        if (kind === 'get') dataStep.limit = 1;
      } else if (kind === 'create' || kind === 'update') {
        dataStep.fields = fields;
      }
      if (step.id) dataStep.id = step.id;
      if (step.alias) dataStep.alias = step.alias;
      if (step.guards?.length) dataStep.guards = step.guards;
      steps.push(dataStep);
      counts.steps[name] = (counts.steps[name] ?? 0) + 1;
    } catch (error) {
      if (!(error instanceof DataBlocked)) throw error;
      pushBlocked(key, error.message, ctx.holder);
    }
  }

  // Component queries from sibling bindings.
  const FIELD_PROPS = /(?:Source|Field)$/;
  const emitComponentQueries = () => {
    for (const [componentKey, props] of components) {
      const uiComponent = uiComponents.get(componentKey);
      const objectSources = Object.entries(props)
        .filter(([k]) => /^objectApiName\d*$/.test(k))
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([k, b]) => [k, b?.value]);
      if (Array.isArray(props.objects?.value))
        props.objects.value.forEach((entry, i) => objectSources.push([`objects${i}`,
          typeof entry === 'string' ? entry : entry?.apiName ?? entry?.objectApiName]));
      const picklist = props.selectorPicklistField?.value;
      if (typeof picklist === 'string' && picklist.includes('.')) {
        const [pickObject, pickField] = picklist.split('.');
        try {
          checkObjectField(componentKey, pickObject, pickField);
          queries.push({
            key: `${componentKey}/selectorPicklistField`, kind: 'picklist',
            object: pickObject, field: pickField,
            ...(uiComponent?.type ? { componentType: uiComponent.type } : {}),
          });
          counts.picklistQueries += 1;
        } catch (error) {
          pushBlocked(componentKey, error.message);
        }
      }
      const emitOne = (objectName, suffix, secondary) => {
        if (typeof objectName !== 'string' || !objectName) return;
        try {
          if (!NAME.test(objectName)) block(`invalid object API name ${JSON.stringify(objectName)}`);
          checkObjectField(componentKey, objectName, null);
          const query = {
            key: componentKey + suffix, kind: 'query', object: objectName,
            ...(uiComponent?.type ? { componentType: uiComponent.type } : {}),
            ...(secondary ? { secondary: true, unverified: true, note: 'second object source; join semantics unverified' } : {}),
          };
          if (!secondary) {
            const fields = [];
            const expressionFields = [];
            for (const [property, binding] of Object.entries(props)) {
              if (!FIELD_PROPS.test(property)) continue;
              const value = binding?.value;
              if (typeof value === 'string' && value) {
                const fieldPath = value.startsWith(`${objectName}.`)
                  ? value.slice(objectName.length + 1).split('.')
                  : !value.includes('.') ? [value] : null;
                if (fieldPath && FIELD_PATH.test(fieldPath.join('.'))
                  && hasField(componentKey, objectName, fieldPath[0])) {
                  if (!fields.some((f) => f.field === fieldPath[0]
                    && f.relationshipPath.join('.') === fieldPath.join('.'))) {
                    fields.push({ field: fieldPath[0], relationshipPath: fieldPath, property });
                  }
                }
              } else if (binding?.expression) {
                expressionFields.push({ property, expression: binding.expression });
              }
            }
            if (fields.length) query.fields = fields;
            if (expressionFields.length) query.expressionFields = expressionFields;
            // A formula on any setting reads this component's rows: every
            // readable field is loaded, never only the named columns.
            if (Object.entries(props).some(([property, binding]) =>
              !['filterFormula', 'filters', 'collectionFormula'].includes(property)
              && ['expression', 'data-reference'].includes(binding?.kind))) query.readsFormulas = true;
            let filter = null;
            const filterBinding = props.filterFormula;
            if (filterBinding?.expression
              && !(filterBinding.expression.kind === 'literal'
                && filterBinding.expression.value === null)) {
              filter = convertFilterExpression(filterBinding.expression, objectName);
            }
            if (props.filters?.value !== undefined
              && !(Array.isArray(props.filters.value) && !props.filters.value.length)) {
              const structured = convertStructuredFilters(
                props.filters.value, props.filterLogic?.value, warn);
              filter = filter && structured
                ? { op: 'and', children: [filter, structured] }
                : filter ?? structured;
            }
            if (filter) {
              checkFilterFields(componentKey, objectName, filter);
              query.filter = filter;
            }
            const sort = [];
            const tableSort = props.tableSort?.value;
            if (typeof tableSort === 'string' && tableSort.trim()) {
              for (const part of tableSort.split(',')) {
                const match = /^\s*([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?)(?:\s+(asc|desc))?\s*$/i
                  .exec(part);
                if (!match) { warn(`${componentKey}: unknown tableSort part ${JSON.stringify(part)} stripped`); continue; }
                let fieldPath = match[1].split('.');
                if (fieldPath.length > 1 && fieldPath[0].toLowerCase() === objectName.toLowerCase())
                  fieldPath = fieldPath.slice(1);
                if (!hasField(componentKey, objectName, fieldPath[0])) continue;
                sort.push({
                  field: fieldPath[0], relationshipPath: fieldPath,
                  // Direction only when saved; missing stays missing and the
                  // resolver/shell fallback applies (runtime default asc).
                  ...(match[2] ? { direction: match[2].toLowerCase() } : {}),
                });
              }
            }
            const sortField = props.sortField?.value;
            if (typeof sortField === 'string' && sortField) {
              if (!FIELD_PATH.test(sortField)) warn(`${componentKey}: invalid sortField ${JSON.stringify(sortField)} stripped`);
              if (FIELD_PATH.test(sortField)) {
                let fieldPath = sortField.split('.');
                if (fieldPath.length > 1 && fieldPath[0].toLowerCase() === objectName.toLowerCase())
                  fieldPath = fieldPath.slice(1);
                const known = hasField(componentKey, objectName, fieldPath[0]);
                let direction = props.sortDirection?.value;
                if (direction !== undefined && direction !== ''
                  && !['asc', 'desc'].includes(String(direction).toLowerCase())) {
                  warn(`${componentKey}: unknown sortDirection ${JSON.stringify(direction)} stripped`);
                  direction = undefined;
                }
                if (known) sort.push({
                  field: fieldPath[0], relationshipPath: fieldPath,
                  ...(direction ? { direction: String(direction).toLowerCase() } : {}),
                });
              }
            }
            if (sort.length) query.sort = sort;
            const limitValue = props.limit?.value ?? props.pageSize?.value
              ?? props.maxRecords?.value ?? props.chartMaxItems?.value
              ?? (typeof uiComponent?.properties?.chartMaxItems === 'number'
                ? uiComponent.properties.chartMaxItems : undefined);
            if (limitValue !== undefined && limitValue !== null && limitValue !== '') {
              // Saved props are often strings ("10"): coerce, don't block.
              const limitNumber = typeof limitValue === 'string'
                && /^\d+$/.test(limitValue.trim()) ? Number(limitValue) : limitValue;
              if (!Number.isInteger(limitNumber) || limitNumber < 1) {
                warn(`${componentKey}: invalid limit ${JSON.stringify(limitValue)} stripped`);
              } else query.limit = limitNumber;
            }
            // Follow the current sale (web usePageComponentRelatedScope): a
            // cart does unless switched off or filtered by device.
            const autoScope = props.autoRecordScope?.value
              ?? uiComponent?.properties?.autoRecordScope;
            const byDevice = /@?ThisPage\.Device\.MirrorKey\b/i.test(JSON.stringify(query.filter ?? null));
            if (autoScope === true || (uiComponent?.type === 'smart_cart' && autoScope !== false && !byDevice)) {
              query.autoRecordScope = true;
            }
            const contextName = props.contextApiName?.value
              ?? uiComponent?.properties?.contextApiName;
            if (typeof contextName === 'string' && NAME.test(contextName)) query.context = contextName;
          }
          queries.push(query);
          counts.componentQueries += 1;
        } catch (error) {
          if (!(error instanceof DataBlocked)) throw error;
          pushBlocked(componentKey + suffix, error.message);
        }
      };
      objectSources.forEach(([key, name], i) =>
        emitOne(name, i === 0 ? '' : `#${key}`, i > 0));
    }
  };
  emitComponentQueries();

  // Walk every binding for references + data calls + record steps.
  for (const [key, binding] of Object.entries(bindingMap)) {
    const { pageVariant, componentId, property } = splitBindingKey(key);
    const componentKey = `${pageVariant}/${componentId}`;
    const componentObject = components.get(componentKey)?.objectApiName?.value || null;
    const ctx = { key, componentObject, aliases: new Map() };
    if (!binding || typeof binding !== 'object') continue;
    if (binding.kind === 'action-flows') {
      for (const [event, flow] of Object.entries(binding.events ?? {})) {
        walkSteps(flow?.steps, { ...ctx, aliases: new Map(), holder: flow }, `event.${event}`);
      }
    } else if (binding.kind === 'nested') {
      for (const node of walkNodes(binding.converted)) {
        if (node.kind === 'reference') recordReference(node, { ...ctx, holder: node });
        if (Array.isArray(node.steps)) walkSteps(node.steps, { ...ctx, aliases: new Map(), holder: node }, 'nested');
      }
    } else if (binding.kind === 'general-code') {
      for (const [sub, subBody] of Object.entries(binding.subs ?? {})) {
        walkSteps(Array.isArray(subBody) ? subBody : subBody?.steps,
          { ...ctx, aliases: new Map(), ...(Array.isArray(subBody?.steps) ? { holder: subBody } : {}) }, `sub.${sub}`);
      }
    } else if (binding.kind === 'action') {
      walkSteps(binding.steps, { ...ctx, holder: binding }, 'action');
    } else if (binding.kind === 'expression') {
      walkExpression(binding.expression, ctx, property);
    } else if (binding.kind === 'data-reference') {
      recordReference(binding.reference, ctx);
    } else if (binding.kind !== 'data-value') {
      pushBlocked(key, `unknown binding kind ${JSON.stringify(binding.kind)}`);
    }
    // data-value bindings (objectApiName, tableSort, ...) are consumed by
    // the component query above; nothing else to classify.
  }

  const schemaObjects = {};
  for (const [name, fields] of [...knownObjects.entries()].sort()) {
    schemaObjects[name] = {
      fields: [...fields].sort(),
      verified: Boolean(supplied),
    };
    counts.fields += fields.size;
  }
  counts.objects = knownObjects.size;
  counts.uniqueReferences = referenceCatalog.size;
  counts.blocked = blocked.length;

  // Generic optimisation (any app): list every query, combine unique ones.
  // Identical shape -> one shared query; same object+filter, different
  // fields -> merged fields; different filter/sort/limit/aggregate stays
  // separate. Per-page preload plan: visible on load, hidden/popup
  // on-demand. See src/data/optimise.mjs.
  const optimised = optimiseDataQueries({ queries, aggregates, tables, steps, ui });
  counts.optimisation = optimised.stats;

  return {
    schemaVersion: 1,
    kind: 'go-publish-data-package',
    ...(functions?.tenantId ? { tenantId: functions.tenantId } : {}),
    ...(functions?.appId ? { appId: functions.appId } : {}),
    ...(functions?.version !== undefined ? { version: functions.version } : {}),
    schema: {
      source: supplied ? 'supplied' : 'observed-unverified',
      objects: schemaObjects,
    },
    queries: optimised.queries,
    queryBindings: optimised.queryBindings,
    steps: optimised.steps,
    aggregates: optimised.aggregates,
    aggregateBindings: optimised.aggregateBindings,
    tables: optimised.tables,
    tableBindings: optimised.tableBindings,
    indexHints: indexHints({
      queries: optimised.queries, steps: optimised.steps,
      aggregates: optimised.aggregates,
    }),
    preload: optimised.preload,
    collections, verifyPin,
    references: [...referenceCatalog.values()],
    warnings,
    blocked,
    counts,
  };
}
