// Query optimisation (Vishal, 2026-12-20): "converter should list and
// combine unique ones" -- a GENERIC rule for any app, no app-specific
// objects/pages anywhere in this file.
//
//   identical query (object+filter+sort+limit+scope) -> ONE shared query,
//     every binding points at it
//   same object+filter+sort+limit, different fields   -> merged field list,
//     one query (subset bindings reuse the superset)
//   different filter / sort / limit / aggregate       -> kept separate,
//     correctness first: merging those would change rows or order
//
// Output: shared queries/aggregates/tables (each with `id` + `bindings`),
// per-binding maps (original key -> shared id, own fields/expressionFields),
// a per-page preload plan (visible on load vs on-demand popup/hidden), and
// before/after stats. Runtime caching/invalidation is resolver.mjs; the
// cache key there is tenant + permission scope + this shared shape +
// resolved filter values, so a filter/page-value change re-runs only the
// affected shared query.

/** Stable stringify: object keys sorted, undefined dropped. */
export function canonical(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const parts = Object.keys(value).sort()
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`);
  return `{${parts.join(',')}}`;
}

const pageOf = (key) => String(key ?? '').split('/')[0];
const componentOf = (key) => String(key ?? '').split('/').slice(0, 2).join('/');

// Shape that decides row identity. Fields/expressionFields/componentType
// do NOT change which rows come back, so they never split a shared query.
function queryShape(q) {
  const { key, componentType, fields, expressionFields, readsFormulas, ...shape } = q;
  return shape;
}
function aggregateShape(a) {
  const { key, ...shape } = a;
  return shape;
}

function mergeFields(shared, q) {
  if (!q.fields?.length || q.readsFormulas) {
    // A binding with no field list reads component-internal fields the
    // converter cannot enumerate: the shared fetch must not be narrowed
    // to another binding's fields.
    shared.allFields = true;
    return;
  }
  shared.fields ??= [];
  for (const field of q.fields) {
    const path = (field.relationshipPath ?? [field.field]).join('.');
    if (!shared.fields.some((f) => (f.relationshipPath ?? [f.field]).join('.') === path)) {
      shared.fields.push(field);
    }
  }
}

function dedupe(items, shapeOf, prefix, merge) {
  const shared = [];
  const byShape = new Map();
  const bindings = [];
  for (const item of items) {
    const shapeKey = canonical(shapeOf(item));
    let entry = byShape.get(shapeKey);
    if (!entry) {
      entry = { ...shapeOf(item), id: `${prefix}${shared.length + 1}`, bindings: [] };
      byShape.set(shapeKey, entry);
      shared.push(entry);
    }
    entry.bindings.push(item.key);
    if (item.componentType) {
      entry.componentType ??= item.componentType;
      entry.componentTypes = [...new Set(
        [...(entry.componentTypes ?? []), item.componentType])];
    }
    if (merge) merge(entry, item);
    bindings.push({
      key: item.key,
      sharedId: entry.id,
      ...(item.componentType ? { componentType: item.componentType } : {}),
      ...(item.fields?.length ? { fields: item.fields } : {}),
      ...(item.expressionFields?.length
        ? { expressionFields: item.expressionFields } : {}),
    });
  }
  // First binding key stays as `key` for existing consumers.
  for (const entry of shared) entry.key = entry.bindings[0];
  return { shared, bindings };
}

/**
 * Component visibility per page variant from ui.json: visible !== false
 * preloads; hidden components and In-Screen/Print pages are on-demand.
 * A visibleFormula component still preloads (it may show on load; fetching
 * early is the point of preload, and correctness does not depend on it).
 */
function visibilityByComponent(ui) {
  const map = new Map();
  const pageKind = new Map();
  const walk = (component, variantKey, onDemandPage) => {
    map.set(`${variantKey}/${component.id}`,
      !(onDemandPage || component.visible === false));
    for (const child of component.children ?? []) walk(child, variantKey, onDemandPage);
  };
  for (const page of ui?.pages ?? []) {
    const variantKey = page.variantKey ?? page.apiName;
    const onDemandPage = page.pageType !== undefined && page.pageType !== 'App Page';
    pageKind.set(variantKey, onDemandPage ? 'on-demand' : 'page');
    for (const component of page.components ?? []) walk(component, variantKey, onDemandPage);
  }
  return { map, pageKind };
}

function preloadPlan(sharedQueries, sharedAggregates, ui) {
  const { map: visible, pageKind } = visibilityByComponent(ui);
  const pages = new Map();
  const ensure = (page) => {
    if (!pages.has(page)) {
      pages.set(page, {
        page, kind: pageKind.get(page) ?? 'page',
        preload: [], onDemand: [], aggregatePreload: [], aggregateOnDemand: [],
        bindings: 0,
      });
    }
    return pages.get(page);
  };
  const place = (entry, preloadList, onDemandList) => {
    const byPage = new Map(); // page -> needs preload?
    for (const key of entry.bindings) {
      const page = pageOf(key);
      ensure(page).bindings += 1;
      // Unknown component (no ui): preload -- never delay data we cannot
      // prove is hidden.
      const needs = visible.get(componentOf(key)) !== false;
      byPage.set(page, (byPage.get(page) ?? false) || needs);
    }
    for (const [page, needs] of byPage) {
      const plan = ensure(page);
      (needs ? plan[preloadList] : plan[onDemandList]).push(entry.id);
    }
  };
  for (const q of sharedQueries) place(q, 'preload', 'onDemand');
  for (const a of sharedAggregates) place(a, 'aggregatePreload', 'aggregateOnDemand');
  return [...pages.values()].map((plan) => ({
    ...plan,
    counts: {
      bindings: plan.bindings,
      preload: plan.preload.length,
      onDemand: plan.onDemand.length,
      aggregatePreload: plan.aggregatePreload.length,
      aggregateOnDemand: plan.aggregateOnDemand.length,
      fetchesOnLoad: plan.preload.length + plan.aggregatePreload.length,
    },
  }));
}

/**
 * optimiseDataQueries({queries, aggregates, tables, ui}) ->
 * { queries, queryBindings, aggregates, aggregateBindings, tables,
 *   tableBindings, preload, stats }
 * Pure and generic: same input shape for every app.
 */
export function optimiseDataQueries({
  queries = [], aggregates = [], tables = [], steps = [], ui = null,
} = {}) {
  const q = dedupe(queries, queryShape, 'q', mergeFields);
  const a = dedupe(aggregates, aggregateShape, 'a', null);
  const t = dedupe(tables, aggregateShape, 't', null);
  const preload = preloadPlan(q.shared, a.shared, ui);
  // Function reads reuse shared query ids (one id per unique read).
  // After preload: function-origin queries never preload on page load.
  const sharedReads = attachSharedReads({
    queries: q.shared, steps, aggregates: a.shared, tables: t.shared,
  });

  const perPage = {};
  for (const plan of preload) {
    perPage[plan.page] = {
      bindings: plan.counts.bindings,
      sharedOnPage: plan.preload.length + plan.onDemand.length
        + plan.aggregatePreload.length + plan.aggregateOnDemand.length,
      fetchesOnLoad: plan.counts.fetchesOnLoad,
    };
  }
  const worst = Object.entries(perPage)
    .sort((x, y) => y[1].bindings - x[1].bindings)[0] ?? null;

  return {
    queries: q.shared,
    queryBindings: q.bindings,
    aggregates: a.shared,
    aggregateBindings: a.bindings,
    tables: t.shared,
    tableBindings: t.bindings,
    steps: sharedReads.steps,
    preload,
    stats: {
      queriesBefore: queries.length,
      queriesAfter: q.shared.length,
      queriesSaved: queries.length - q.shared.length,
      sharedReads: sharedReads.stats,
      aggregatesBefore: aggregates.length,
      aggregatesAfter: a.shared.length,
      aggregatesSaved: aggregates.length - a.shared.length,
      tablesBefore: tables.length,
      tablesAfter: t.shared.length,
      perPage,
      worstPage: worst ? { page: worst[0], ...worst[1] } : null,
    },
  };
}

// ---- shared reads: function steps reuse UI query ids --------------------
// One query id per unique read (owner, 2026-12-20): a GETRECORD / FOREACH
// step, an aggregate or a TABLE that reads the same object with the same
// filter/criteria as a UI component query points at that query's shared
// id (`sharedQueryId`) instead of fetching the same rows twice. Reads
// with no UI match still dedupe among themselves into one function-origin
// shared query (never preloaded: functions run on action, not page load).
// Matching is correctness-first: a limited UI query never serves an
// unlimited function read (it would truncate), sort must match for
// row-returning reads, and the shared fetch merges the function read's
// fields so it stays a superset.

const normalizeFilter = (filter) => {
  if (!filter || typeof filter !== 'object') return null;
  if ((filter.op === 'and' || filter.op === 'or') && Array.isArray(filter.children)) {
    const children = filter.children.map(normalizeFilter).filter(Boolean)
      .map((child) => [canonical(child), child])
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, child]) => child);
    if (!children.length) return null;
    return children.length === 1 ? children[0] : { op: filter.op, children };
  }
  const { field, relationshipPath, operator, op, value, blankValue } = filter;
  // Unwrap literal expressions so a structured-filter raw value and a
  // criteria literal compare equal.
  const unwrap = (v) => (v?.kind === 'literal' ? v.value : v);
  return {
    field, relationshipPath: relationshipPath ?? [field],
    operator: operator ?? op ?? 'eq',
    ...(value !== undefined ? { value: unwrap(value) } : {}),
    ...(blankValue !== undefined ? { blankValue } : {}),
  };
};

const criteriaFilter = (criteria) => normalizeFilter({
  op: 'and',
  children: (criteria ?? []).map((c) => ({
    field: c.field, relationshipPath: c.relationshipPath ?? [c.field],
    operator: c.operator ?? 'eq', value: c.value,
  })),
});

const sameJson = (a, b) => canonical(a ?? null) === canonical(b ?? null);

/** Read candidate from a step / aggregate / table, or null if not a read. */
function readCandidate(item, source) {
  if (!item?.object) return null;
  if (source === 'step') {
    if (item.kind !== 'get' && item.kind !== 'foreach-query') return null;
    return {
      source, key: item.key, object: item.object,
      filter: criteriaFilter(item.criteria),
      limit: item.kind === 'get' ? (item.limit ?? 1) : undefined,
      fields: [], allFields: true, // alias fields are read later, unknown here
      sortSensitive: true,
    };
  }
  if (source === 'aggregate') {
    return {
      source, key: item.key, object: item.object,
      filter: criteriaFilter(item.criteria),
      limit: undefined,
      fields: item.valueField ? [item.valueField] : [],
      sortSensitive: false,
    };
  }
  // table
  return {
    source, key: item.key, object: item.object, filter: null,
    limit: undefined,
    fields: (item.columns ?? []).filter((c) => c.field),
    sortSensitive: true,
  };
}

function matchesSharedQuery(candidate, query) {
  if (query.kind !== 'query' || query.secondary) return false;
  if (query.object !== candidate.object) return false;
  if (!sameJson(normalizeFilter(query.filter), candidate.filter)) return false;
  if (candidate.sortSensitive && query.sort?.length) return false;
  // A limited fetch can serve a smaller-or-equal limited read, never an
  // unlimited one (truncation would change rows).
  if (query.limit !== undefined
    && (candidate.limit === undefined || query.limit < candidate.limit)) return false;
  return true;
}

/**
 * Attach sharedQueryId to steps/aggregates/tables. Mutates the shared
 * query list (function-origin reads appended, fields merged) and returns
 * { steps, stats } with steps copied carrying sharedQueryId.
 */
export function attachSharedReads({ queries, steps = [], aggregates = [], tables = [] }) {
  const stats = { functionReads: 0, reusedUiQuery: 0, functionQueries: 0 };
  const functionReads = new Map(); // read shape -> shared query entry
  const attach = (item, source) => {
    const candidate = readCandidate(item, source);
    if (!candidate) return item;
    stats.functionReads += 1;
    let shared = queries.find((q) => matchesSharedQuery(candidate, q));
    if (shared) stats.reusedUiQuery += 1;
    if (!shared) {
      const shapeKey = canonical({
        object: candidate.object, filter: candidate.filter,
        limit: candidate.limit, sortSensitive: candidate.sortSensitive,
      });
      shared = functionReads.get(shapeKey);
      if (!shared) {
        shared = {
          id: `q${queries.length + 1}`, key: candidate.key, kind: 'query',
          object: candidate.object, origin: 'function', bindings: [],
          ...(candidate.filter ? { filter: candidate.filter } : {}),
          ...(candidate.limit !== undefined ? { limit: candidate.limit } : {}),
        };
        functionReads.set(shapeKey, shared);
        queries.push(shared);
        stats.functionQueries += 1;
      }
    }
    if (!shared.bindings.includes(candidate.key)) shared.bindings.push(candidate.key);
    mergeFields(shared, candidate);
    return { ...item, sharedQueryId: shared.id };
  };
  const outSteps = steps.map((step) => attach(step, 'step'));
  for (let i = 0; i < aggregates.length; i += 1) {
    aggregates[i] = attach(aggregates[i], 'aggregate');
  }
  for (let i = 0; i < tables.length; i += 1) tables[i] = attach(tables[i], 'table');
  return { steps: outSteps, stats };
}

// ---- index hints ---------------------------------------------------------
// Every object+field used in filters/sorts (UI queries + function reads)
// so the Go server can ensure indexes (owner, 2026-12-20). Deduped,
// sorted, with use kinds and counts. Relationship paths hint the first
// hop field on the object (the column an index can cover).
export function indexHints({ queries = [], steps = [], aggregates = [] } = {}) {
  const hints = new Map();
  const add = (object, field, relationshipPath, use) => {
    if (!object || !field) return;
    const path = relationshipPath ?? [field];
    const key = `${object}.${path.join('.')}`;
    if (!hints.has(key)) {
      hints.set(key, { object, field, relationshipPath: path, uses: new Set(), count: 0 });
    }
    const hint = hints.get(key);
    hint.uses.add(use);
    hint.count += 1;
  };
  const walkFilter = (object, filter) => {
    if (!filter || typeof filter !== 'object') return;
    if (Array.isArray(filter.children)) {
      filter.children.forEach((child) => walkFilter(object, child));
    }
    if (filter.child) walkFilter(object, filter.child);
    if (filter.field) add(object, filter.field, filter.relationshipPath, 'filter');
  };
  for (const query of queries) {
    walkFilter(query.object, query.filter);
    for (const sort of query.sort ?? []) {
      add(query.object, sort.field, sort.relationshipPath, 'sort');
    }
  }
  for (const step of steps) {
    for (const criterion of step.criteria ?? []) {
      add(step.object, criterion.field, criterion.relationshipPath, 'filter');
    }
  }
  for (const aggregate of aggregates) {
    for (const criterion of aggregate.criteria ?? []) {
      add(aggregate.object, criterion.field, criterion.relationshipPath, 'filter');
    }
  }
  return [...hints.values()]
    .map((hint) => ({ ...hint, uses: [...hint.uses].sort() }))
    .sort((a, b) => `${a.object}.${a.relationshipPath.join('.')}`
      .localeCompare(`${b.object}.${b.relationshipPath.join('.')}`));
}
