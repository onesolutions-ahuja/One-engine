// SQL reader: assemble a go-publish input bundle (bundle.mjs) from
// One-engine Postgres, read-only, in one transaction snapshot.
//
//   const bundle = await readBundle(client, { tenantId, appApi, version? });
//   // client.query(sql, params) -> { rows }  (a pg client, not a pool:
//   // BEGIN/COMMIT must land on one connection)
//
// Tenant/app are resolved from the caller's session by the PublishGO
// endpoint (docs/SQL-INPUT.md) -- never from client-supplied metadata.
// This reader only SELECTs (queries.mjs, $1 = tenant id everywhere) and
// never reads password/PIN/token hashes. It returns the bundle even when
// validation would block (e.g. a referenced asset row is missing) so the
// caller can report every blocker at once via validateBundle; it throws
// only when the tenant/app itself cannot be found or a query fails.

import { BUNDLE_KIND, referencedAssetIds } from './bundle.mjs';
import { withSystemFields } from '../system-fields.mjs';
import * as Q from './queries.mjs';

const OBJECT_ACTIONS = ['create', 'read', 'edit', 'delete', 'viewAll', 'modifyAll'];
const FIELD_ACTIONS = ['read', 'create', 'edit', 'delete'];
// Bare resources that are system permissions, not object api names.
// This list is NOT the scope check (it can never be complete: live
// Administrator/Developer sets name ObjectDefinition, SetupAudit,
// NamedCredential, ...): buildRole scopes by the app schema instead --
// any bare/dotted resource whose object is not in the schema is a
// system/unused rule, kept in otherResources, granting nothing here.

const pick = (row, ...keys) => {
  for (const k of keys) if (row?.[k] !== undefined && row?.[k] !== null) return row[k];
  return undefined;
};
const clean = (obj) => Object.fromEntries(
  Object.entries(obj).filter(([, v]) => v !== undefined && v !== null));

// ---- EAV decode (component-runtime.ts encodeMetadataValue inverse) ----------
// Rows: property_path '/props/<key>/<sub>/<index>' or '/extra/...' (flows:
// '/builder/...'), '~' -> '~0' and '/' -> '~1' inside key names, container
// rows array/object with null text, scalars string/number/boolean/null.
// undefined was never written, so a missing property stays missing.
// Names after PRINT( or CREATEPDF( anywhere in saved formulas. Only used to
// pick what to load; the converter checks every target itself.
function printTargets(rows) {
  const names = new Set();
  for (const match of JSON.stringify(rows)
    .matchAll(/\b(?:PRINT|CREATEPDF)\s*\(\s*(?:\\*["'])?([A-Za-z][A-Za-z0-9_]*)/gi)) {
    names.add(match[1]);
  }
  return names;
}

export function decodeEavRows(rows) {
  const sorted = [...rows].sort((a, b) => {
    const pa = pick(a, 'property_path', 'propertyPath') ?? '';
    const pb = pick(b, 'property_path', 'propertyPath') ?? '';
    return pa.split('/').length - pb.split('/').length || pa.localeCompare(pb);
  });
  const root = {};
  for (const row of sorted) {
    const path = pick(row, 'property_path', 'propertyPath');
    if (!path) continue;
    const rawSegments = String(path).split('/');
    const segments = (rawSegments[0] === '' ? rawSegments.slice(1) : rawSegments)
      .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (segments.some((seg) => ['__proto__', 'constructor', 'prototype'].includes(seg)))
      throw new Error(`EAV path has forbidden key: ${path}`);
    if (!segments.length) continue;
    const kind = pick(row, 'value_kind', 'valueKind');
    const text = pick(row, 'value_text', 'valueText');
    let value;
    if (kind === 'array') value = [];
    else if (kind === 'object') value = {};
    else if (kind === 'number') value = Number(text);
    else if (kind === 'boolean') value = text === 'true';
    else if (kind === 'null') value = null;
    else value = text ?? '';
    let node = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = Array.isArray(node) ? Number(segments[i]) : segments[i];
      if (node[seg] === undefined || node[seg] === null || typeof node[seg] !== 'object') {
        // Container row should have created this; infer from the next
        // segment (numeric = array index) if it is missing.
        node[seg] = /^\d+$/.test(segments[i + 1]) ? [] : {};
      }
      node = node[seg];
    }
    const last = Array.isArray(node) ? Number(segments.at(-1)) : segments.at(-1);
    // A container row must not wipe children decoded before it (depth sort
    // normally prevents this; keep the guard for safety).
    if ((kind === 'array' || kind === 'object')
      && node[last] !== undefined && typeof node[last] === 'object') continue;
    node[last] = value;
  }
  return root;
}

// Sparse non-Desktop override merge by component_key: Desktop components in
// Desktop order, override node fields/properties shallow-merged over the
// base, override-only components appended. Runtime equivalent is
// applyDeviceComponentOverrides; exact deep-merge/deletion semantics are
// not pinned in the research, so the reader flags every inherited variant
// in source.inheritance (a component deleted only on a device variant
// cannot be expressed by this merge and would still appear).
const deepMerge = (base, over) => {
  if (Array.isArray(over) || !over || typeof over !== 'object'
    || !base || typeof base !== 'object' || Array.isArray(base)) return structuredClone(over);
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v);
  return out;
};
const SHARED_WIRING = ['actionFlows', 'actions', 'interactions', 'dataBindings'];
export function mergeDesktopOverrides(desktopComponents, overrideComponents) {
  const byId = new Map(desktopComponents.map((c) => [c.id, structuredClone(c)]));
  const order = desktopComponents.map((c) => c.id);
  for (const over of overrideComponents) {
    const marker = over.__deviceLayout ?? over.properties?.__deviceLayout;
    if (marker?.removed) { byId.delete(over.id); continue; }
    const base = byId.get(over.id);
    if (!base) { byId.set(over.id, structuredClone(over)); order.push(over.id); continue; }
    const merged = deepMerge(base, over);
    // Shared wiring is never device-overridden (runtime rule).
    for (const key of SHARED_WIRING)
      if (base.properties?.[key] !== undefined) merged.properties[key] = structuredClone(base.properties[key]);
    for (const cleared of marker?.clearedProperties ?? []) {
      const parts = String(cleared).split('.');
      let node = merged.properties;
      for (const part of parts.slice(0, -1)) node = node?.[part];
      if (node) delete node[parts.at(-1)];
    }
    delete merged.__deviceLayout;
    if (merged.properties) delete merged.properties.__deviceLayout;
    byId.set(over.id, merged);
  }
  return order.filter((id) => byId.has(id)).map((id) => byId.get(id));
}

function componentsFromRows(nodes, propertyRows) {
  const propsByKey = new Map();
  for (const row of propertyRows) {
    const key = row.component_key;
    if (!propsByKey.has(key)) propsByKey.set(key, []);
    propsByKey.get(key).push(row);
  }
  return [...nodes]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
      || String(a.component_key).localeCompare(String(b.component_key)))
    .map((node) => {
      const decoded = decodeEavRows(propsByKey.get(node.component_key) ?? []);
      const { props = {}, extra = {}, ...rest } = decoded;
      return clean({
        ...extra, ...rest,
        id: node.component_key,
        type: node.component_type,
        label: node.label ?? '',
        region: node.region,
        visible: node.visible !== false,
        properties: props,
      });
    });
}

// ---- schema assembly -----------------------------------------------------------
function assembleSchema(rows, warnings) {
  const objects = {};
  for (const o of rows.objects) {
    if (!o.api_name) { warnings.push('object definition without api_name stripped'); continue; }
    const existingKey = Object.keys(objects)
      .find((k) => k.toLowerCase() === String(o.api_name).toLowerCase());
    if (existingKey) {
      warnings.push(`duplicate object definition ${o.api_name} merged into ${existingKey}`);
      continue;
    }
    objects[o.api_name] = clean({
      apiName: o.api_name, label: o.label, pluralLabel: o.plural_label,
      description: o.description, helpText: o.help_text,
      isSystem: o.is_system, isStandard: o.is_standard,
      allowReports: o.allow_reports, allowActivities: o.allow_activities,
      allowSearch: o.allow_search, deploymentStatus: o.deployment_status,
      recordNameType: o.record_name_type, recordNameFormat: o.record_name_format,
      fields: [], recordTypes: [], validationRules: [],
    });
  }
  const ensureObject = (api) => {
    const existingKey = Object.keys(objects)
      .find((k) => k.toLowerCase() === String(api).toLowerCase());
    if (existingKey) return objects[existingKey];
    if (!objects[api]) {
      warnings.push(`schema rows reference object ${api} with no md_object_definitions row; stub created`);
      objects[api] = { apiName: api, label: api, fields: [], recordTypes: [], validationRules: [] };
    }
    return objects[api];
  };
  const fieldOf = (objectApi, fieldApi) => ensureObject(objectApi).fields
    .find((f) => f.apiName === fieldApi);

  for (const f of rows.fields) {
    if (!f.object_api || !f.api_name) {
      warnings.push('field definition without object/api name stripped'); continue;
    }
    const owner = ensureObject(f.object_api);
    if (owner.fields.some((x) => x.apiName.toLowerCase() === String(f.api_name).toLowerCase())) {
      warnings.push(`duplicate field ${f.object_api}.${f.api_name} stripped`); continue;
    }
    owner.fields.push(clean({
      apiName: f.api_name, label: f.label, dataType: f.data_type,
      relatedObject: f.related_object, relationshipType: f.relationship_type,
      relationshipName: f.relationship_name,
      childRelationshipName: f.child_relationship_name,
      deleteBehavior: f.delete_behavior, allowReparenting: f.allow_reparenting,
      isPrimaryMaster: f.is_primary_master,
      required: f.required, maxLength: f.max_length,
      precision: f.precision, scale: f.scale, isUnique: f.is_unique,
      externalId: f.external_id, caseSensitive: f.case_sensitive,
      defaultValue: f.default_value, helpText: f.help_text,
      description: f.description,
      formulaExpression: f.formula_expression,
      formulaReturnType: f.formula_return_type,
      autoNumberFormat: f.auto_number_format,
      autoNumberScopeField: pick(f, 'auto_number_scope_field'),
      rollup: (f.rollup_child_object || f.rollup_operation) ? clean({
        childObject: f.rollup_child_object,
        relationshipField: pick(f, 'rollup_relationship_field', 'relationship_field'),
        operation: pick(f, 'rollup_operation', 'operation'),
        sourceField: pick(f, 'rollup_source_field', 'source_field'),
        filterLogic: pick(f, 'rollup_filter_logic', 'filter_logic'),
      }) : undefined,
      picklistRestricted: f.picklist_restricted, trackHistory: f.track_history,
    }));
  }
  for (const obj of Object.values(objects)) {
    // Id is the implicit system field (data converter adds it too); making
    // it explicit keeps field-level permission rules on Id valid.
    if (!obj.fields.some((f) => f.apiName === 'Id')) {
      obj.fields.unshift({ apiName: 'Id', label: 'Id', dataType: 'id', system: true });
    }
  }
  for (const v of rows.picklistValues) {
    const field = fieldOf(v.object_api, v.field_api);
    if (field) (field.picklistValues ??= []).push({ value: v.value, sortOrder: v.sort_order });
  }
  const setApiById = new Map(rows.globalValueSets.map((s) => [String(s.id), s.api_name]));
  const globalValues = new Map();
  for (const v of rows.globalValueSetValues) {
    const api = pick(v, 'value_set_api', 'set_api', 'api_name')
      ?? setApiById.get(String(pick(v, 'value_set_id', 'set_id', 'global_value_set_id')));
    if (!api) continue;
    if (!globalValues.has(api)) globalValues.set(api, []);
    globalValues.get(api).push(clean({
      value: v.value, label: v.label, sortOrder: v.sort_order, active: v.active,
    }));
  }
  for (const link of rows.fieldGlobalValueSets) {
    const field = fieldOf(link.object_api, link.field_api);
    if (field) {
      field.globalValueSet = {
        apiName: link.value_set_api,
        values: globalValues.get(link.value_set_api) ?? [],
      };
    }
  }
  for (const dep of rows.fieldDependencies) {
    const field = fieldOf(dep.object_api, dep.field_api);
    if (field) {
      field.dependency = {
        controllerField: dep.controller_field_api,
        values: rows.fieldDependencyValues
          .filter((v) => v.object_api === dep.object_api && v.field_api === dep.field_api)
          .map((v) => ({ controllerValue: v.controller_value, picklistValue: v.picklist_value })),
      };
    }
  }
  for (const rt of rows.recordTypes) {
    ensureObject(rt.object_api).recordTypes.push(clean({
      id: rt.record_type_id, developerName: rt.developer_name, label: rt.label,
      active: rt.active, isDefault: rt.is_default, sortOrder: rt.sort_order,
      values: rows.recordTypeValues
        .filter((v) => v.object_api === rt.object_api
          && String(pick(v, 'record_type_id', 'record_type')) === String(rt.record_type_id)),
    }));
  }
  for (const rule of rows.validationRules) {
    ensureObject(rule.object_api).validationRules.push(clean({
      apiName: rule.api_name, label: rule.label, expression: rule.expression,
      errorMessage: rule.error_message, errorField: rule.error_field_api,
      active: rule.active, sortOrder: rule.sort_order, revision: rule.revision,
    }));
  }
  for (const df of rows.fieldDefaultFormulas) {
    const field = fieldOf(df.object_api, df.field_api);
    if (field) field.defaultFormula = df.expression;
  }
  for (const rf of rows.rollupFilters) {
    const field = fieldOf(rf.object_api, rf.rollup_field_api);
    if (field) {
      (field.rollupFilters ??= []).push(clean({
        sortOrder: rf.sort_order, childObject: rf.child_object,
        filterField: rf.filter_field_api, operator: rf.operator, value: rf.value_text,
      }));
    }
  }
  return {
    objects,
    globalValueSets: rows.globalValueSets.map((s) => clean({
      apiName: s.api_name, label: s.label, description: s.description,
      values: globalValues.get(s.api_name) ?? [],
    })),
    lookupFilters: rows.lookupFilters,
  };
}

// ---- permission assembly ---------------------------------------------------------
function buildRole(name, ruleLists, { schema, declaredCustom, appApi = null, mutes = new Set(), navDefaultAllow = false, warnings }) {
  const role = {
    name, objects: {},
    appAccess: { read: navDefaultAllow, manage: false },
    customPermissions: [],
    deny: { objects: {}, pages: {}, customPermissions: {} },
  };
  const denyDetail = { objects: {}, appAccess: {} };
  const other = new Map();
  const grantedCustom = new Set();
  const objectRule = (object) => (role.objects[object] ??= {
    create: false, read: false, edit: false, delete: false,
    viewAll: false, modifyAll: false, fields: {},
  });
  const fieldRule = (object, field) => (objectRule(object).fields[field] ??= {
    read: false, create: false, edit: false, delete: false,
  });
  // Schema scope, api names case-insensitive like SQL.
  const schemaByLower = new Map(Object.entries(schema.objects ?? {})
    .map(([object, def]) => [object.toLowerCase(), {
      name: object,
      fields: new Map(withSystemFields(def.fields ?? [])
        .map((f) => [f.toLowerCase(), f])),
    }]));
  const declaredCustomSet = new Set(declaredCustom);
  const strippedSeen = new Set();
  const stripWarn = (reason) => {
    if (strippedSeen.has(reason)) return;
    strippedSeen.add(reason);
    warnings.push(reason);
  };
  const keepOther = (resource, action, effect) => {
    other.set(`${resource}\0${action}\0${effect}`, { resource, action, effect });
  };
  const denyObject = (object, action, field) => {
    // Enforced deny is object-level (existing permissions package); the
    // exact action/field is preserved in denyDetail.
    role.deny.objects[object] = true;
    const detail = (denyDetail.objects[object] ??= { fields: {} });
    if (field) (detail.fields[field] ??= {})[action] = true;
    else detail[action] = true;
  };

  for (const rules of ruleLists) {
    for (const { resource, action, effect } of rules) {
      const deny = effect === 'deny';
      if (!deny && mutes.has(`${resource}\0${action}`)) continue; // group mute
      if (resource === '*') {
        const actions = action === '*' ? OBJECT_ACTIONS : [action];
        for (const object of Object.keys(schema.objects)) {
          for (const a of actions) {
            if (deny) denyObject(object, a);
            else if (OBJECT_ACTIONS.includes(a)) objectRule(object)[a] = true;
          }
          if (!deny && (action === '*' || FIELD_ACTIONS.includes(action))) {
            for (const f of withSystemFields(schema.objects[object].fields)) {
              const fr = fieldRule(object, f);
              for (const a of action === '*' ? FIELD_ACTIONS : [action]) fr[a] = true;
            }
          }
        }
        if (action === '*' || action === 'read') {
          if (deny) { denyDetail.appAccess.read = true; role.appAccess.read = false; }
          else { role.appAccess.read = true; for (const c of declaredCustom) grantedCustom.add(c); }
        }
        if (action === '*' || action === 'manage') {
          if (deny) { denyDetail.appAccess.manage = true; role.appAccess.manage = false; }
          else role.appAccess.manage = true;
        }
        continue;
      }
      if (resource.startsWith('App:')) {
        const ruleApp = resource.slice('App:'.length);
        if (appApi && ruleApp.toLowerCase() !== String(appApi).toLowerCase()) {
          // Access to a DIFFERENT app never grants this one.
          keepOther(resource, action, effect);
          stripWarn(`role ${name}: ${resource}/${action} stripped (different app; grants nothing in this app)`);
        } else if (action === 'read' || action === 'manage') {
          if (deny) {
            denyDetail.appAccess[action] = true;
            role.appAccess[action] = false;
            warnings.push(`role ${name}: App deny (${resource}/${action}) is kept in denyDetail; `
              + 'the current permissions package cannot enforce app-level deny across roles');
          } else role.appAccess[action] = true;
        } else keepOther(resource, action, effect);
        continue;
      }
      if (resource.startsWith('CustomPermission:')) {
        const perm = resource.slice('CustomPermission:'.length);
        // Runtime RBAC grants by rule, definition row or not (Till.Refund
        // has no definition row: setup create forbids dots). Keep the rule
        // exactly; assemblePermissions declares it in the bundle.
        if (!declaredCustomSet.has(perm)) {
          stripWarn(`role ${name}: ${deny ? 'deny' : 'grant'} of custom permission ${perm} `
            + 'kept (no definition row; declared in package, runtime decides by rule)');
        }
        if (deny) role.deny.customPermissions[perm] = true;
        else if (action === 'read') grantedCustom.add(perm);
        else keepOther(resource, action, effect);
        continue;
      }
      if (resource.includes(':')) {
        keepOther(resource, action, effect);
        stripWarn(`role ${name}: rule ${resource}/${action} stripped (not an app object rule; grants nothing here)`);
        continue;
      }
      const dot = resource.indexOf('.');
      const objectPart = dot > 0 ? resource.slice(0, dot) : resource;
      const known = schemaByLower.get(objectPart.toLowerCase());
      if (!known) {
        // System object (ObjectDefinition/SetupAudit/NamedCredential/...)
        // or an object outside this app's schema: strip, never grant,
        // never block. An object the APP uses but schema lacks still
        // blocks in conversion, where app usage is known.
        keepOther(resource, action, effect);
        stripWarn(`role ${name}: rule for ${objectPart} stripped `
          + '(system/unused object, not in app schema; grants nothing in this app)');
        continue;
      }
      if (dot > 0) {
        const fieldPart = resource.slice(dot + 1);
        const field = known.fields.get(fieldPart.toLowerCase());
        if (!field) {
          keepOther(resource, action, effect);
          stripWarn(`role ${name}: field rule ${known.name}.${fieldPart} stripped `
            + '(field not in app schema; grants nothing)');
        } else if (deny) denyObject(known.name, action, field);
        else if (FIELD_ACTIONS.includes(action)) fieldRule(known.name, field)[action] = true;
        else keepOther(resource, action, effect);
      } else if (deny) denyObject(known.name, action);
      else if (OBJECT_ACTIONS.includes(action)) objectRule(known.name)[action] = true;
      else keepOther(resource, action, effect);
    }
  }
  role.customPermissions = [...grantedCustom].sort();
  if (Object.keys(denyDetail.objects).length || Object.keys(denyDetail.appAccess).length) {
    role.denyDetail = denyDetail;
  }
  if (other.size) {
    role.otherResources = [...other.values()]
      .sort((a, b) => `${a.resource}/${a.action}`.localeCompare(`${b.resource}/${b.action}`));
  }
  return role;
}

function assemblePermissions(rows, schema, warnings, appApi = null) {
  const declaredCustom = [...new Set([
    ...rows.customPermissionDefinitions.map((r) => r.name).filter(Boolean).map(String),
    // Rule-referenced names are declared too: runtime grants by rule even
    // without a definition row, so the package must name them.
    ...rows.permissionRules.map((r) => String(r.resource ?? ''))
      .filter((r) => r.startsWith('CustomPermission:'))
      .map((r) => r.slice('CustomPermission:'.length)).filter(Boolean),
  ])].sort();
  const rulesBySet = new Map();
  for (const r of rows.permissionRules) {
    const key = String(r.permission_set_id);
    if (!rulesBySet.has(key)) rulesBySet.set(key, []);
    if (!r.resource || !r.action) {
      warnings.push('permission rule without resource/action stripped'); continue;
    }
    rulesBySet.get(key).push({
      resource: String(r.resource), action: String(r.action),
      effect: r.effect === 'deny' ? 'deny' : 'allow',
    });
  }
  const setById = new Map(rows.permissionSets.map((s) => [String(s.id), s]));
  // Role names must be unique in the package (assignments reference them
  // by name): a set/profile/group name collision (e.g. two groups with
  // one label) gets an id suffix instead of blocking publish or merging
  // two roles' grants into one ambiguous name.
  const usedRoleNames = new Set();
  const uniqueRoleName = (base, id) => {
    let name = String(base);
    if (usedRoleNames.has(name)) {
      name = `${base}#${id}`;
      warnings.push(`duplicate role name ${base} renamed ${name} in the Go package`);
    }
    usedRoleNames.add(name);
    return name;
  };
  const setNameById = new Map(rows.permissionSets.map(
    (set) => [String(set.id), uniqueRoleName(set.api_name ?? `Set:${set.id}`, set.id)]));
  const profileNameById = new Map(rows.profiles.map(
    (profile) => [String(profile.id), uniqueRoleName(`Profile:${profile.api_name ?? profile.id}`, profile.id)]));
  const groupNameById = new Map(rows.permissionGroups.map((group) => [
    String(group.id),
    uniqueRoleName(`Group:${pick(group, 'api_name', 'name', 'label') ?? group.id}`, group.id),
  ]));
  const setRoleName = (id) => setNameById.get(String(id)) ?? String(id);
  const navAllow = (setIds) => setIds.some(
    (id) => setById.get(String(id))?.navigation_default_access === 'Allow');
  const rulesFor = (setIds) => setIds.map((id) => rulesBySet.get(String(id)) ?? []);
  const groupIdOf = (row) => pick(row, 'group_id', 'permission_group_id', 'set_group_id');

  const roles = [];
  // One role per permission set (profile hidden sets included: they are
  // ordinary md_permission_sets rows named Profile_<id>).
  for (const set of rows.permissionSets) {
    roles.push(buildRole(setNameById.get(String(set.id)), rulesFor([set.id]), {
      schema, declaredCustom, warnings, appApi,
      navDefaultAllow: set.navigation_default_access === 'Allow',
    }));
  }
  // One merged role per profile: hidden editor set + inherited sets.
  const profileSets = new Map();
  for (const row of rows.profilePermissionSets) {
    const key = String(row.profile_id);
    if (!profileSets.has(key)) profileSets.set(key, []);
    profileSets.get(key).push(row.permission_set_id);
  }
  for (const profile of rows.profiles) {
    const setIds = [...new Set([
      ...(profile.editor_set_id ? [profile.editor_set_id] : []),
      ...(profileSets.get(String(profile.id)) ?? []),
    ].map(String))];
    roles.push(buildRole(profileNameById.get(String(profile.id)), rulesFor(setIds), {
      schema, declaredCustom, warnings, appApi, navDefaultAllow: navAllow(setIds),
    }));
  }
  // One merged role per permission-set group, mutes removing group allows.
  const groupSets = new Map();
  for (const row of rows.permissionGroupSets) {
    const key = String(groupIdOf(row));
    if (!groupSets.has(key)) groupSets.set(key, []);
    groupSets.get(key).push(row.permission_set_id);
  }
  const groupMutes = new Map();
  for (const row of rows.permissionGroupMutes) {
    const key = String(groupIdOf(row));
    if (!groupMutes.has(key)) groupMutes.set(key, new Set());
    groupMutes.get(key).add(`${row.resource}\0${row.action}`);
  }
  for (const group of rows.permissionGroups) {
    const setIds = (groupSets.get(String(group.id)) ?? []).map(String);
    roles.push(buildRole(groupNameById.get(String(group.id)), rulesFor(setIds), {
        schema, declaredCustom, warnings, appApi,
        mutes: groupMutes.get(String(group.id)) ?? new Set(),
        navDefaultAllow: navAllow(setIds),
      }));
  }

  // Assignments: profile (1) + direct sets + role hierarchy sets + groups,
  // expressed as converter role names.
  const roleById = new Map(rows.roles.map((r) => [String(r.id), r]));
  const roleSets = new Map();
  for (const row of rows.rolePermissionSets) {
    const key = String(row.role_id);
    if (!roleSets.has(key)) roleSets.set(key, []);
    roleSets.get(key).push(row.permission_set_id);
  }
  const hierarchySetIds = (roleId, seen = new Set()) => {
    if (!roleId || seen.has(String(roleId))) return [];
    seen.add(String(roleId));
    const role = roleById.get(String(roleId));
    return [...(roleSets.get(String(roleId)) ?? []),
      ...hierarchySetIds(role?.parent_role_id, seen)];
  };
  const profileById = new Map(rows.profiles.map((p) => [String(p.id), p]));
  const byUser = (list, keyOf) => {
    const map = new Map();
    for (const row of list) {
      const key = String(row.user_id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(keyOf(row));
    }
    return map;
  };
  const userProfile = new Map(rows.userProfiles.map((r) => [String(r.user_id), r.profile_id]));
  const userDirectSets = byUser(rows.permissionAssignments, (r) => r.permission_set_id);
  const userRoleIds = byUser(rows.userRoles, (r) => r.role_id);
  const userGroupIds = byUser(rows.userPermissionGroups, groupIdOf);

  const assignments = rows.users.map((user) => {
    const uid = String(user.id);
    const profile = profileById.get(String(userProfile.get(uid)));
    const hierarchyRoles = (userRoleIds.get(uid) ?? [])
      .map((id) => pick(roleById.get(String(id)) ?? {}, 'api_name', 'name', 'label') ?? String(id));
    const setIds = [...new Set([
      ...(userDirectSets.get(uid) ?? []),
      ...(userRoleIds.get(uid) ?? []).flatMap((id) => hierarchySetIds(id)),
    ].map(String))];
    const groups = (userGroupIds.get(uid) ?? []).map(
      (id) => groupNameById.get(String(id)) ?? `Group:${id}`);
    return clean({
      userId: user.id, email: user.email, displayName: user.display_name,
      enabled: user.enabled, userType: user.user_type,
      profile: profile?.api_name,
      hierarchyRoles,
      permissionSets: setIds.map(setRoleName),
      groups,
      roles: [...new Set([
        ...(profile ? [profileNameById.get(String(profile.id))] : []),
        ...setIds.map(setRoleName),
        ...groups,
      ])],
    });
  });

  return {
    roles,
    customPermissions: declaredCustom,
    assignments,
    dataScopes: rows.dataScopes.map((r) => clean({
      permissionSet: setRoleName(r.permission_set_id),
      object: r.object_api, scope: r.scope,
    })),
    sharingSettings: rows.sharingSettings.map((r) => clean({
      object: r.object_api, defaultAccess: r.default_access,
      useHierarchy: r.use_hierarchy, portalEnabled: r.portal_enabled,
      portalAccountField: r.portal_account_field,
    })),
    roleHierarchy: rows.roles.map((r) => clean({
      id: r.id, apiName: pick(r, 'api_name', 'name'), label: r.label,
      parentRoleId: r.parent_role_id,
    })),
    // Raw licence rows: allow rules are licence-gated in the runtime, deny
    // is not. The current permissions package does not enforce licences
    // (docs/SQL-INPUT.md gap); the data travels so nothing is lost.
    licences: {
      entitlements: rows.licenceEntitlements,
      permissionSetRequirements: rows.permissionSetLicenceRequirements,
    },
  };
}

// ---- main read ---------------------------------------------------------------------
export async function readBundle(client, { tenantId, appApi, version, isolation } = {}) {
  if (!client?.query) throw new Error('readBundle needs a client with query(sql, params)');
  if (!tenantId) throw new Error('readBundle needs tenantId (from the session, never a placeholder)');
  if (!appApi) throw new Error('readBundle needs appApi (public app api name)');
  if (isolation !== undefined && isolation !== 'repeatable-read') {
    throw new Error(`unsupported isolation ${JSON.stringify(isolation)} (use 'repeatable-read')`);
  }
  const warnings = [];
  const inheritance = [];
  const q = async (sql, params) => (await client.query(sql, params)).rows ?? [];

  await client.query('BEGIN');
  try {
    // Default READ COMMITTED: page snapshots are pinned by the app version,
    // but schema/permissions could shift mid-read. Pass
    // isolation:'repeatable-read' for one true snapshot of everything.
    await client.query(isolation === 'repeatable-read'
      ? 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'
      : 'SET TRANSACTION READ ONLY');

    const [tenant] = await q(Q.TENANT_QUERY, [tenantId]);
    if (!tenant) throw new Error(`tenant ${tenantId} not found`);
    if (tenant.status && tenant.status !== 'ACTIVE') {
      warnings.push(`tenant status is ${tenant.status}, not ACTIVE`);
    }
    const tenantSettings = await q(Q.TENANT_SETTINGS_QUERY, [tenantId]);

    const appRows = await q(Q.APP_QUERY, [tenantId, appApi]);
    if (appRows.length > 1) {
      throw new Error(`app ${appApi} is ambiguous: ${appRows.length} installed apps share this public name`);
    }
    const [app] = appRows;
    if (!app) {
      throw new Error(`app ${appApi} not installed/entitled for tenant ${tenantId}`);
    }
    const [navigation, utilities, homePageRows, routeAliases, signInRows, codeModules] =
      [await q(Q.APP_NAVIGATION_QUERY, [tenantId, app.app_id]),
        await q(Q.APP_UTILITIES_QUERY, [tenantId, app.app_id]),
        await q(Q.APP_HOME_PAGES_QUERY, [tenantId, app.app_id]),
        await q(Q.APP_ROUTE_ALIASES_QUERY, [tenantId, app.app_id]),
        await q(Q.SIGN_IN_SETTINGS_QUERY, [tenantId, appApi]),
        await q(Q.APP_CODE_MODULES_QUERY, [tenantId, appApi])];

    // Published app version -> exact page/variant snapshots. Without an app
    // version, fall back to menu/activation membership + published heads.
    const [appVersion] = await q(Q.APP_VERSION_QUERY, [tenantId, appApi, version ?? null]);
    if (version !== undefined && version !== null && !appVersion) {
      throw new Error(`app ${appApi} version ${version} not found`);
    }
    let tuples; // { pageApi, variant, pageVersion, menuPosition }
    if (appVersion) {
      if (appVersion.error_count > 0) {
        warnings.push(`app version ${appVersion.version} has ${appVersion.error_count} `
          + `broken-link error(s): ${appVersion.error_text ?? ''}`.trim());
      }
      const versionPages = await q(
        Q.APP_VERSION_PAGES_QUERY, [tenantId, appApi, appVersion.version]);
      tuples = versionPages.map((r) => ({
        pageApi: r.page_api, variant: r.layout_variant,
        pageVersion: r.page_version, menuPosition: r.menu_position,
      }));
    } else {
      warnings.push('no published app version; using menu/activation pages at published layout heads');
      const fallback = await q(Q.APP_PAGES_FALLBACK_QUERY, [tenantId, appApi]);
      tuples = fallback.map((r) => ({ pageApi: r.page_api, variant: null, pageVersion: null }));
    }
    const tupleSeen = new Set();
    tuples = tuples.filter((t) => {
      const key = `${String(t.pageApi).toLowerCase()}\0${String(t.variant ?? '').toLowerCase()}`;
      if (tupleSeen.has(key)) {
        warnings.push(`duplicate page ${t.pageApi}.${t.variant ?? ''} in app version; first kept`);
        return false;
      }
      tupleSeen.add(key);
      return true;
    });
    if (!tuples.length) throw new Error(`app ${appApi} has no pages in its published version`);

    const pageApis = [...new Set(tuples.map((t) => t.pageApi))];
    const definitions = await q(Q.PAGE_DEFINITIONS_QUERY, [tenantId, pageApis]);
    const defByApi = new Map();
    // A page is what its saved type says; one without a type is left out.
    const addDefinition = (d) => {
      if (d.page_type) defByApi.set(d.api_name, d);
      else warnings.push(`page ${d.api_name} has no page type saved; left out`);
    };
    definitions.forEach(addDefinition);
    const found = new Set(definitions.map((d) => d.api_name));
    for (const api of pageApis) {
      if (!found.has(api)) warnings.push(`page ${api} missing or disabled (enabled=false)`);
    }
    const pageIds = definitions.map((d) => d.id);
    const heads = pageIds.length ? await q(Q.LAYOUT_HEADS_QUERY, [tenantId, pageIds]) : [];
    const headOf = (pageId, variant) => heads.find(
      (h) => String(h.page_id) === String(pageId)
        && String(h.variant).toLowerCase() === String(variant).toLowerCase());

    // Resolve every tuple to a concrete (pageId, variant, version).
    const resolved = [];
    const resolve = (t) => {
      const def = defByApi.get(t.pageApi);
      if (!def) return;
      if (t.variant && t.pageVersion) {
        resolved.push({ ...t, pageId: def.id });
      } else {
        const pageHeads = heads.filter((h) => String(h.page_id) === String(def.id));
        if (!pageHeads.some((h) => h.published_version)) {
          warnings.push(`page ${t.pageApi} has no published layout version; skipped`);
        }
        for (const head of pageHeads) {
          if (head.published_version) {
            resolved.push({
              pageApi: t.pageApi, pageId: def.id, variant: head.variant,
              pageVersion: head.published_version, menuPosition: t.menuPosition ?? null,
            });
          }
        }
      }
    }
    tuples.forEach(resolve);
    if (!resolved.length) throw new Error(`app ${appApi} pages have no published layout versions`);

    const fetchLayouts = async (list) => {
      const params = [tenantId, list.map((t) => t.pageId),
        list.map((t) => t.variant), list.map((t) => t.pageVersion)];
      const [versions, nodes, properties] = [await q(Q.LAYOUT_VERSIONS_QUERY, params),
        await q(Q.LAYOUT_NODES_QUERY, params),
        await q(Q.LAYOUT_PROPERTIES_QUERY, params)];
      return { versions, nodes, properties };
    };
    let layouts = await fetchLayouts(resolved);
    // An app version can name a layout that is gone from the database. The
    // page is then shown as it is published now, and the report says so.
    const gone = resolved.filter((t) => !layouts.versions.some((v) =>
      String(v.page_id) === String(t.pageId) && v.variant === t.variant
      && Number(v.version) === Number(t.pageVersion)));
    for (const t of gone) {
      const now = headOf(t.pageId, t.variant)?.published_version;
      if (!now || Number(now) === Number(t.pageVersion)) continue;
      warnings.push(`page ${t.pageApi}.${t.variant}: layout version ${t.pageVersion} of this app version no longer exists; its published layout ${now} is used`);
      t.pageVersion = now;
    }
    if (gone.length) layouts = await fetchLayouts(resolved);

    // Print templates of the app that its version list leaves out: the ones
    // assigned to the app, and the shared ones its pages or code print.
    const listed = new Set(resolved.map((t) => t.pageApi));
    const candidates = (await q(Q.PRINT_TEMPLATES_QUERY, [tenantId, appApi]))
      .filter((t) => t.status === 'Active' && !listed.has(t.api_name) && (t.in_app || t.shared));
    const printed = candidates.some((t) => !t.in_app)
      ? printTargets([layouts.properties, codeModules]) : new Set();
    let templates = candidates.filter((t) => t.in_app || printed.has(t.api_name))
      .map((t) => t.api_name);
    while (templates.length) {
      const from = resolved.length;
      const defs = await q(Q.PAGE_DEFINITIONS_QUERY, [tenantId, templates]);
      defs.forEach(addDefinition);
      pageIds.push(...defs.map((d) => d.id));
      if (defs.length) {
        heads.push(...await q(Q.LAYOUT_HEADS_QUERY, [tenantId, defs.map((d) => d.id)]));
      }
      templates.forEach((api) => {
        listed.add(api);
        resolve({ pageApi: api, variant: null, pageVersion: null });
      });
      const added = resolved.slice(from);
      if (!added.length) break;
      const extra = await fetchLayouts(added);
      layouts = {
        versions: [...layouts.versions, ...extra.versions],
        nodes: [...layouts.nodes, ...extra.nodes],
        properties: [...layouts.properties, ...extra.properties],
      };
      // A template may itself print another one.
      const more = printTargets(extra.properties);
      templates = candidates.map((t) => t.api_name)
        .filter((api) => more.has(api) && !listed.has(api));
    }
    const layoutKey = (pageId, variant, ver) => `${pageId}\0${String(variant).toLowerCase()}\0${ver}`;
    const versionRowOf = (t) => layouts.versions.find((v) => layoutKey(v.page_id, v.variant, v.version)
      === layoutKey(t.pageId, t.variant, t.pageVersion));

    // Desktop bases for inherited variants not already in the tuple set.
    const desktopTuples = [];
    for (const t of resolved) {
      if (String(t.variant).toLowerCase() === 'desktop') continue;
      const row = versionRowOf(t);
      if (!row?.inherits_desktop) continue;
      const baseVersion = row.desktop_base_version
        ?? headOf(t.pageId, 'Desktop')?.published_version;
      if (!baseVersion) {
        warnings.push(`${t.pageApi}.${t.variant} inherits Desktop but no Desktop base version found`);
        continue;
      }
      const base = {
        pageApi: t.pageApi, pageId: t.pageId, variant: 'Desktop', pageVersion: baseVersion,
      };
      t.desktopBase = base;
      if (!resolved.some((r) => layoutKey(r.pageId, r.variant, r.pageVersion)
        === layoutKey(base.pageId, base.variant, base.pageVersion))) {
        desktopTuples.push(base);
      }
    }
    if (desktopTuples.length) {
      const extra = await fetchLayouts(desktopTuples);
      layouts = {
        versions: [...layouts.versions, ...extra.versions],
        nodes: [...layouts.nodes, ...extra.nodes],
        properties: [...layouts.properties, ...extra.properties],
      };
    }
    const componentsOf = (t) => componentsFromRows(
      layouts.nodes.filter((n) => layoutKey(n.page_id, n.variant, n.version)
        === layoutKey(t.pageId, t.variant, t.pageVersion)),
      layouts.properties.filter((p) => layoutKey(p.page_id, p.variant, p.version)
        === layoutKey(t.pageId, t.variant, t.pageVersion)));

    const activation = pageIds.length
      ? await q(Q.PAGE_ACTIVATION_QUERY, [tenantId, pageIds]) : [];
    const pages = {};
    for (const t of resolved) {
      const def = defByApi.get(t.pageApi);
      const row = versionRowOf(t) ?? {};
      let components = componentsOf(t);
      if (!versionRowOf(t)) {
        warnings.push(`page ${t.pageApi}.${t.variant} layout version ${t.pageVersion} missing; page ships empty`);
      }
      if (t.desktopBase) {
        components = mergeDesktopOverrides(componentsOf(t.desktopBase), components);
        inheritance.push(`${t.pageApi}.${t.variant}: sparse overrides merged over `
          + `Desktop v${t.desktopBase.pageVersion} by component_key `
          + '(device-only deletions cannot be expressed; verify against runtime)');
      }
      pages[`${t.pageApi}.${t.variant}`] = clean({
        apiName: t.pageApi,
        variant: t.variant,
        label: row.page_label ?? def.title ?? t.pageApi,
        pageType: def.page_type,
        targetObject: def.target_object,
        recordMode: def.record_mode,
        layoutMode: row.layout_mode ?? def.layout_mode,
        template: row.template ?? def.template,
        canvasWidth: row.canvas_width ?? def.canvas_width,
        canvasHeight: row.canvas_height ?? def.canvas_height,
        canvasFillColor: row.canvas_fill_color ?? def.canvas_fill_color,
        customTargetEnabled: row.custom_target_enabled ?? undefined,
        customTargetMinWidth: row.custom_target_min_width ?? undefined,
        customTargetMaxWidth: row.custom_target_max_width ?? undefined,
        devices: def.devices ?? [],
        status: def.status,
        version: t.pageVersion,
        menuPosition: t.menuPosition,
        activation: activation
          .filter((a) => String(a.page_id) === String(t.pageId))
          .map((a) => clean({
            scope: a.scope, appApi: a.app_api, profileId: a.profile_id,
            recordTypeId: a.record_type_id, desktop: a.desktop, phone: a.phone,
            tablet: a.tablet, custom: a.custom, sortOrder: a.sort_order,
          })),
        components,
      });
    }

    const [componentDefinitions, componentLibrary] = [await q(Q.COMPONENT_DEFINITIONS_QUERY, [tenantId]),
      await q(Q.COMPONENT_LIBRARY_QUERY, [tenantId])];

    // Schema first: permission wildcard/field assembly needs it.
    const schemaRows = {
      objects: await q(Q.OBJECTS_QUERY, [tenantId]),
      fields: await q(Q.FIELDS_QUERY, [tenantId]),
      picklistValues: await q(Q.PICKLIST_VALUES_QUERY, [tenantId]),
      globalValueSets: await q(Q.GLOBAL_VALUE_SETS_QUERY, [tenantId]),
      globalValueSetValues: await q(Q.GLOBAL_VALUE_SET_VALUES_QUERY, [tenantId]),
      fieldGlobalValueSets: await q(Q.FIELD_GLOBAL_VALUE_SETS_QUERY, [tenantId]),
      fieldDependencies: await q(Q.FIELD_DEPENDENCIES_QUERY, [tenantId]),
      fieldDependencyValues: await q(Q.FIELD_DEPENDENCY_VALUES_QUERY, [tenantId]),
      recordTypes: await q(Q.RECORD_TYPES_QUERY, [tenantId]),
      recordTypeValues: await q(Q.RECORD_TYPE_VALUES_QUERY, [tenantId]),
      validationRules: await q(Q.VALIDATION_RULES_QUERY, [tenantId]),
      fieldDefaultFormulas: await q(Q.FIELD_DEFAULT_FORMULAS_QUERY, [tenantId]),
      rollupFilters: await q(Q.ROLLUP_FILTERS_QUERY, [tenantId]),
      lookupFilters: await q(Q.LOOKUP_FILTERS_QUERY, [tenantId]),
    };
    const schema = assembleSchema(schemaRows, warnings);

    const permissionRows = {
      permissionSets: await q(Q.PERMISSION_SETS_QUERY, [tenantId]),
      permissionRules: await q(Q.PERMISSION_RULES_QUERY, [tenantId]),
      profiles: await q(Q.PROFILES_QUERY, [tenantId]),
      profilePermissionSets: await q(Q.PROFILE_PERMISSION_SETS_QUERY, [tenantId]),
      roles: await q(Q.ROLES_QUERY, [tenantId]),
      rolePermissionSets: await q(Q.ROLE_PERMISSION_SETS_QUERY, [tenantId]),
      permissionGroups: await q(Q.PERMISSION_GROUPS_QUERY, [tenantId]),
      permissionGroupSets: await q(Q.PERMISSION_GROUP_SETS_QUERY, [tenantId]),
      permissionGroupMutes: await q(Q.PERMISSION_GROUP_MUTES_QUERY, [tenantId]),
      customPermissionDefinitions: await q(Q.CUSTOM_PERMISSION_DEFINITIONS_QUERY, [tenantId]),
      dataScopes: await q(Q.PERMISSION_DATA_SCOPES_QUERY, [tenantId]),
      sharingSettings: await q(Q.SHARING_SETTINGS_QUERY, [tenantId]),
      users: await q(Q.USERS_QUERY, [tenantId]),
      userProfiles: await q(Q.USER_PROFILES_QUERY, [tenantId]),
      userRoles: await q(Q.USER_ROLES_QUERY, [tenantId]),
      permissionAssignments: await q(Q.PERMISSION_ASSIGNMENTS_QUERY, [tenantId]),
      userPermissionGroups: await q(Q.USER_PERMISSION_GROUPS_QUERY, [tenantId]),
      licenceEntitlements: await q(Q.LICENCE_ENTITLEMENTS_QUERY, [tenantId]),
      permissionSetLicenceRequirements:
        await q(Q.PERMISSION_SET_LICENCE_REQUIREMENTS_QUERY, [tenantId]),
    };
    const permissions = assemblePermissions(permissionRows, schema, warnings, appApi);

    // Flows: active versions referenced by the app's pages, subscribed to
    // this app, or record-triggered on one of its schema objects. Flows are
    // tenant-wide with no app FK, so unreferenced tenant flows stay out.
    const [activeFlows, subscriptions] = [await q(Q.FLOWS_ACTIVE_QUERY, [tenantId]),
      await q(Q.FLOW_TRIGGER_SUBSCRIPTIONS_QUERY, [tenantId])];
    // Credential existence by name only (id/name/enabled, never secrets)
    // and translations (custom labels).
    const namedCredentials = await q(Q.NAMED_CREDENTIALS_QUERY, [tenantId]);
    const customLabels = await q(Q.CUSTOM_LABELS_QUERY, [tenantId]);
    const pageText = JSON.stringify(pages);
    const objectNames = new Set(Object.keys(schema.objects));
    const includedFlows = activeFlows.filter((flow) => flow.api_name).filter((flow) => {
      if (new RegExp(`\\b${flow.api_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(pageText)) return true;
      return subscriptions.some((s) => String(s.flow_id) === String(flow.id)
        && (s.app_api_name === appApi
          || [...objectNames].some((o) => String(s.trigger_key ?? '').startsWith(o))));
    });
    // A flow brings the flows it runs itself (Subflow), and theirs.
    const builders = new Map();
    for (let from = 0; from < includedFlows.length;) {
      const found = includedFlows.slice(from);
      from = includedFlows.length;
      const values = await q(Q.FLOW_EDITOR_VALUES_QUERY, [tenantId, found.map((f) => f.id)]);
      for (const flow of found) {
        const decoded = decodeEavRows(values.filter((v) => String(v.flow_id) === String(flow.id)));
        const builder = decoded.builder ?? decoded;
        builders.set(flow, builder);
        for (const element of Array.isArray(builder.elements) ? builder.elements : []) {
          const inner = element?.type === 'Subflow'
            && activeFlows.find((other) => other.api_name === element.config?.flowApiName);
          if (inner && !includedFlows.includes(inner)) includedFlows.push(inner);
        }
      }
    }
    const flows = includedFlows.map((flow) => {
      return clean({
        id: flow.id, apiName: flow.api_name, label: flow.label,
        flowType: flow.flow_type, version: flow.version, active: flow.active,
        builder: builders.get(flow),
        triggerSubscriptions: subscriptions
          .filter((s) => String(s.flow_id) === String(flow.id))
          .map((s) => clean({
            flowType: s.flow_type, triggerKey: s.trigger_key, appApiName: s.app_api_name,
          })),
      });
    });

    const homePages = {};
    for (const row of homePageRows) homePages[row.form_factor] = row.page_api;
    if (!Object.keys(homePages).length && appVersion?.home_page) {
      homePages.desktop = appVersion.home_page;
    }

    const bundle = {
      kind: BUNDLE_KIND,
      schemaVersion: 1,
      tenantId: String(tenant.id),
      appId: String(app.app_id),
      version: appVersion?.version ?? version,
      tenant: clean({
        id: String(tenant.id), slug: tenant.slug, name: tenant.name,
        description: tenant.description, status: tenant.status,
        settings: Object.fromEntries(
          tenantSettings.map((s) => [s.setting_key, s.properties])),
      }),
      app: clean({
        apiName: app.api_name,
        label: app.label,
        homePages: Object.keys(homePages).length ? homePages : undefined,
        signIn: clean({
          // Missing md_app_sign_in_settings row = '1d' (service default).
          expiresAfter: signInRows[0]?.expires_after ?? '1d',
          lockEnabled: app.lock_enabled,
          idleMinutes: app.lock_idle_minutes,
        }),
        settings: clean({
          description: app.description, brandColor: app.brand_color,
          runPublishedCode: app.run_published_code,
          navigation: navigation.map((n) => ({
            entryType: n.entry_type, apiName: n.api_name, sortOrder: n.sort_order,
          })),
          utilities: utilities.map((u) => ({
            name: u.utility_name, sortOrder: u.sort_order,
          })),
          routeAliases: routeAliases.map((r) => clean({
            slug: r.slug, kind: r.kind, targetApi: r.target_api,
            status: r.status, version: r.version,
          })),
          guestAccess: app.guest_enabled ? clean({
            enabled: true, page: app.guest_page,
            profile: app.guest_profile, object: app.guest_object,
          }) : undefined,
        }),
      }),
      pages,
      schema,
      permissions,
      assets: [],
      flows,
      namedCredentials: namedCredentials.map((c) => clean({
        id: String(c.id), name: c.name, enabled: c.enabled,
      })),
      translations: customLabels.map((l) => clean({
        apiName: l.api_name, language: l.language, label: l.label, value: l.value,
      })),
      codeModules: codeModules.map((m) => clean({
        name: m.name, code: m.code, version: m.version,
      })),
      componentDefinitions: componentDefinitions.map((c) => clean({
        apiName: c.api_name, rendererKey: c.renderer_key, enabled: c.enabled,
      })),
      componentLibrary: componentLibrary.map((c) => clean({
        apiName: c.component_api, version: c.published_version, properties: c.properties,
      })),
      source: clean({
        mode: 'sql',
        tenantId: String(tenant.id),
        appApi,
        appVersion: appVersion?.version,
        published: appVersion?.published,
        readAt: new Date().toISOString(),
        inheritance: inheritance.length ? inheritance : undefined,
        warnings: warnings.length ? warnings : undefined,
      }),
    };

    // Assets last: scan everything assembled for asset:<uuid> and fetch
    // exactly those rows. A missing row stays missing so validateBundle
    // blocks with the id, instead of the publish silently losing an image.
    const assetIds = referencedAssetIds(bundle);
    if (assetIds.length) {
      const assetRows = await q(Q.ASSETS_BY_ID_QUERY, [tenantId, assetIds]);
      bundle.assets = assetRows.map((a) => clean({
        id: String(a.id), name: a.name, contentType: a.content_type,
        checksum: a.checksum,
        byteSize: a.byte_size ?? (a.content ? Buffer.byteLength(a.content) : undefined),
        contentBase64: a.content
          ? (Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content)).toString('base64')
          : undefined,
      }));
    }

    await client.query('COMMIT');
    return bundle;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* already aborted */ }
    throw err;
  }
}
