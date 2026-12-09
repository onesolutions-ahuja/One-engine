import type { GoInput, GoIssue, GoPage } from '../types.js';
import { issue } from '../types.js';
import type { SqlPersistence } from '../../system-files/sql-persistence.js';
import { loadCompanyValues } from '../../system-support/tenant-formula-values.js';
import { loadNativeFields, nativeTableSql, nativeValueSql } from '../../system-files/native-object-query.js';

/** What the generated app has to read: tenant values, user values, page state and whole Objects. */
export type GoDataPlan = {
  /** @ThisTenant.Company.<Field> keys, lower case, as loadCompanyValues makes them. */
  tenantKeys: string[];
  /** @ThisTenant.User.<Field> keys, lower case. */
  userKeys: string[];
  /** page api → the page state names its components and formulas use. */
  pageState: Record<string, string[]>;
  /** Object api → fields read, plus the filter the design asks for. */
  objects: Array<{ apiName: string; fields: string[]; filters: string[] }>;
};

const PAGE_STATE = /@ThisPage\.([A-Za-z_][A-Za-z0-9_]*)/g;
const TENANT_FIELD = /@ThisTenant\.Company\.([A-Za-z_][A-Za-z0-9_]*)/g;
const USER_FIELD = /@ThisTenant\.User\.([A-Za-z_][A-Za-z0-9_]*)/g;
const OBJECT_FIELD = /@([A-Z][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)/g;
const RESERVED = new Set(['ThisPage', 'ThisTenant', 'Pages', 'event', 'value', 'input']);

const matches = (pattern: RegExp, text: string): string[] => {
  const out: string[] = [];
  for (const match of text.matchAll(pattern)) if (match[1]) out.push(match[1]);
  return out;
};

/**
 * Step 3: classify every binding of a page.
 *   @ThisTenant.Company.X   tenant value (the keys loadCompanyValues returns)
 *   @ThisPage.X.Value       page state
 *   @Object.Field           a field of that Object's records (the Object is loaded with its filter)
 */
export function resolveData(input: GoInput, issues: GoIssue[] = []): GoDataPlan {
  const plan: GoDataPlan = { tenantKeys: [], userKeys: [], pageState: {}, objects: [] };
  const tenant = new Set<string>();
  const user = new Set<string>();
  const objects = new Map<string, { apiName: string; fields: Set<string>; filters: Set<string> }>();
  const addObject = (apiName: string, field?: string, filter?: string) => {
    if (!apiName || RESERVED.has(apiName)) return;
    const entry = objects.get(apiName) ?? { apiName, fields: new Set<string>(), filters: new Set<string>() };
    if (field && field !== 'Id') entry.fields.add(field);
    if (filter) entry.filters.add(filter);
    objects.set(apiName, entry);
  };

  for (const page of input.pages) {
    const state = new Set<string>();
    const scan = (text: string, where: string) => {
      if (!text) return;
      matches(PAGE_STATE, text).forEach(name => state.add(name));
      matches(TENANT_FIELD, text).forEach(name => tenant.add(name.toLowerCase()));
      matches(USER_FIELD, text).forEach(name => user.add(name.toLowerCase()));
      for (const match of text.matchAll(OBJECT_FIELD)) {
        const apiName = match[1]!;
        if (RESERVED.has(apiName)) {
          if (apiName === 'Pages')
            issues.push(issue('data.pages', where,
              '@Pages reads another page\'s values, which a plain React app does not have.'));
          continue;
        }
        addObject(apiName, match[2]);
      }
      // A record filter names an Object first: "Status = 'Open' AND till__c = ..."
      const identifier = /@?([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)/g;
      for (const match of text.matchAll(identifier)) {
        const apiName = match[1]!;
        if (!RESERVED.has(apiName) && /^[A-Z]/.test(apiName) && !/^This/.test(apiName)) addObject(apiName, match[2]);
      }
    };
    for (const component of page.components) {
      const where = page.key + ' · ' + component.label;
      scan(component.label, where);
      for (const [name, value] of Object.entries(component.properties)) {
        if (name === 'actionFlows') continue;
        if (name === 'filterFormula' || name === 'collectionFormula' || name.endsWith('Source') || name.endsWith('Formula') || name === 'defaultValue')
          scan(typeof value === 'string' ? value : '', where + ' · ' + name);
        // The design's own object binding: the page reads that Object's records.
        if (name === 'objectApiName' && typeof value === 'string' && value) addObject(value, undefined,
          typeof component.properties.filterFormula === 'string' ? component.properties.filterFormula : undefined);
        // COLLECTION("Name", "a", "b") is a list of option names, not a record set: only a
        // component that also names its Object brings records in.
        if (name === 'collectionFormula' && typeof value === 'string') {
          const bound = typeof component.properties.objectApiName === 'string' ? component.properties.objectApiName : '';
          if (bound) addObject(bound, undefined,
            typeof component.properties.filterFormula === 'string' ? component.properties.filterFormula : undefined);
        }
      }
      for (const [event, flow] of Object.entries(component.actionFlows))
        scan(flow.formula ?? flow.code ?? '', where + ' · ' + event);
    }
    plan.pageState[page.pageApi] = [...state].sort();
  }
  plan.tenantKeys = [...tenant].sort();
  plan.userKeys = [...user].sort();
  plan.objects = [...objects.values()]
    .map(entry => ({ apiName: entry.apiName, fields: [...entry.fields].sort(), filters: [...entry.filters] }))
    .sort((a, b) => a.apiName.localeCompare(b.apiName));
  return plan;
}

/** The filter an Object is loaded with, when the design names one (first filter wins). */
export function objectFilter(plan: GoDataPlan, apiName: string): string {
  return plan.objects.find(entry => entry.apiName === apiName)?.filters[0] ?? '';
}

/** The records and company details copied into the app when it is generated. */
export type GoSnapshot = {
  tenant?: Record<string, string | number | boolean>;
  user?: Record<string, unknown>;
  objects?: Record<string, Array<Record<string, unknown>>>;
};

/** The objects a single page reads (used to keep each page's imports small). */
export function objectsOfPage(plan: GoDataPlan, page: GoPage): string[] {
  const text = JSON.stringify(page.components);
  return plan.objects.map(entry => entry.apiName).filter(apiName =>
    new RegExp('(^|[^A-Za-z0-9_])@?' + apiName + '\\.').test(text));
}

/**
 * The values the generated app is built with: the company details loadCompanyValues returns
 * (the same lower-case keys @ThisTenant.Company reads) and the records of every Object the
 * design reads. A snapshot, taken once: the plain app never writes back.
 */
export async function loadSnapshot(db: Pick<SqlPersistence, 'query'>, tenantId: string,
  userId: string, plan: GoDataPlan, issues: GoIssue[] = []): Promise<GoSnapshot> {
  const snapshot: GoSnapshot = { tenant: {}, user: {}, objects: {} };
  snapshot.tenant = await loadCompanyValues(db as never, tenantId).catch(() => ({}));
  const user = await db.query<{ id: string; email: string; reports_to_user_id: string | null }>(
    'SELECT id,email,reports_to_user_id FROM md_users WHERE tenant_id=$1 AND id=$2', [tenantId, userId]).catch(() => ({ rows: [] }));
  const found = user.rows[0];
  snapshot.user = found
    ? { id: found.id, name: found.email, email: found.email, manager: found.reports_to_user_id ?? found.id }
    : {};
  for (const entry of plan.objects) {
    try {
      const meta = await loadNativeFields(db as never, tenantId, entry.apiName);
      const names = [...meta.fields.keys()].filter(name => /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name));
      if (!names.length) { snapshot.objects![entry.apiName] = []; continue; }
      const { rows } = await db.query<Record<string, unknown>>(
        `SELECT nr.id,${names.map((name, index) => nativeValueSql(meta, name, 'nr') + ' AS "c' + index + '"').join(',')}
         FROM ${nativeTableSql(meta)} nr WHERE nr.tenant_id=$1 AND nr.is_deleted=false ORDER BY nr.created_at,nr.id LIMIT 2000`,
        [tenantId]);
      if (process.env['GO_PROGRESS']) console.error('loaded', entry.apiName, rows.length);
      snapshot.objects![entry.apiName] = rows.map(row => {
        const record: Record<string, unknown> = { Id: row.id };
        names.forEach((name, index) => {
          let value = row['c' + index];
          if (value instanceof Date) value = value.toISOString();
          else if (['number', 'currency', 'percent'].includes(meta.fields.get(name)?.dataType ?? '')
            && value !== null && value !== undefined) value = Number(value);
          record[name] = value === undefined ? null : value;
        });
        return record;
      });
    } catch (error) {
      snapshot.objects![entry.apiName] = [];
      issues.push(issue('data.load', entry.apiName, 'The records of ' + entry.apiName + ' could not be read: '
        + (error instanceof Error ? error.message : String(error))));
    }
  }
  return snapshot;
}

/** The two data modules of the generated app: src/data/records.ts and src/data/tenant.ts. */
export function dataModules(plan: GoDataPlan, snapshot: GoSnapshot, title: string):
  Array<{ path: string; content: string }> {
  const records: Record<string, Array<Record<string, unknown>>> = {};
  for (const entry of plan.objects) records[entry.apiName] = snapshot.objects?.[entry.apiName] ?? [];
  const tenant: Record<string, string | number | boolean> = {};
  for (const key of plan.tenantKeys) tenant[key] = snapshot.tenant?.[key] ?? '';
  const user: Record<string, unknown> = { ...(snapshot.user ?? {}) };
  const recordsFile = '/** Records copied from Une when this app was generated: the same fields the design reads. */\n' +
    'export type Row = Record<string, any>;\n\n' +
    'export const OBJECTS: Record<string, Row[]> = ' + JSON.stringify(records, null, 2) + ';\n';
  const tenantFile = '/** ' + title + ' */\n' +
    'export const tenant: Record<string, string | number | boolean> = ' + JSON.stringify(tenant, null, 2) + ';\n\n' +
    'export const user: Record<string, any> = ' + JSON.stringify(user, null, 2) + ';\n';
  return [{ path: 'src/data/records.ts', content: recordsFile }, { path: 'src/data/tenant.ts', content: tenantFile }];
}
