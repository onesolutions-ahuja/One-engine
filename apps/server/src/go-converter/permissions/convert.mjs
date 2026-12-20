// Permission/login phase converter: UI + data package -> permissions.json.
//
// Order (Vishal, 2026-12-20): UI -> PERMISSION/LOGIN -> DATA RESOLVING
// (enforced) -> FUNCTION execution. Permission decides whether data may be
// resolved at all, so this package is converted before the resolver runs
// and the resolver enforces it on every query/step (resolver.mjs).
//
// What the app export carries (observed, never invented):
//   app.signIn {enabled, idleMinutes}, settings.guestAccess, homePages,
//   @ThisTenant.Permission.<name> references, VERIFYPIN gates (data.json
//   verifyPin[]), SIGNIN steps, and every object/field/page the app touches
//   (data.json queries/steps/aggregates/tables + ui.json pages).
// What the export does NOT carry, so the platform must supply it at publish
// (permissionSchema): tenantId, roles/permission sets with object CRUD +
// field read/edit + page access + custom permissions + store scope, the
// user->role assignment, and PIN hashes (server-side only, never packaged).
//
// Deny by default: a missing role/object/field/page rule is a DENY, not an
// allow. Without a supplied permissionSchema the package is marked
// observed-unverified with zero roles -- enforcing it denies everything
// until the platform supplies real rules.
//
// Scope rule (live PublishGO blocker, 2026-12-20): platform roles
// (Administrator/Developer/...) carry rules for system objects
// (ObjectDefinition, SetupAudit, NamedCredential, ...) and objects this
// app never touches. Those rules grant nothing in this app, so they are
// STRIPPED from the package with a warning -- never granted, never a
// publish blocker. Same for a role rule naming an unknown field or page.
// A custom permission with no definition row (Till.Refund) is declared
// in the package deny-by-default and its role rules kept: runtime RBAC
// grants by rule, so blocking it would break an app that runs. System
// fields (CreatedAt/Name/...) exist on every object and never block.
// What still BLOCKS: an object/field the APP uses that is truly unknown
// to the runtime/schema.

import { withSystemFields } from '../system-fields.mjs';
import { withSystemObjects } from '../system-objects.mjs';

const ACTIONS = ['create', 'read', 'edit', 'delete'];
const stepAction = {
  get: 'read', 'foreach-query': 'read',
  create: 'create', update: 'edit', delete: 'delete',
};

const asBoolMap = (value) => {
  if (Array.isArray(value)) return Object.fromEntries(value.map((v) => [v, true]));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v === true]));
  }
  return {};
};

function normalizeRole(role, strip) {
  if (!role || typeof role !== 'object' || !role.name) {
    strip('permission role without a name stripped');
    return null;
  }
  const objects = {};
  for (const [object, rule] of Object.entries(role.objects ?? {})) {
    const fields = {};
    for (const [field, fieldRule] of Object.entries(rule?.fields ?? {})) {
      fields[field] = {
        read: fieldRule?.read === true,
        // Runtime field actions are read/create/edit/delete; create falls
        // back to the supplied edit grant only when not stated separately.
        create: fieldRule?.create === true,
        edit: fieldRule?.edit === true,
        delete: fieldRule?.delete === true,
      };
    }
    objects[object] = {
      create: rule?.create === true,
      read: rule?.read === true,
      edit: rule?.edit === true,
      delete: rule?.delete === true,
      viewAll: rule?.viewAll === true,
      modifyAll: rule?.modifyAll === true,
      ...(rule ? Object.fromEntries(Object.entries(rule)
        .filter(([k]) => !['create','read','edit','delete','viewAll','modifyAll','fields'].includes(k))) : {}),
      fields,
    };
  }
  return {
    name: String(role.name),
    objects,
    // Runtime has NO per-page permission: opening any page needs
    // App:<api>/read. Explicit page rules are an optional extra
    // restriction only when the platform supplies them; unsupplied
    // (null) must not invent a page deny the runtime does not have.
    appAccess: {
      read: role.appAccess?.read === true,
      manage: role.appAccess?.manage === true,
    },
    pages: role.pages === undefined ? null : asBoolMap(role.pages),
    // Explicit deny rules (runtime: deny always wins over allow).
    deny: {
      objects: asBoolMap(role.deny?.objects),
      pages: asBoolMap(role.deny?.pages),
      customPermissions: asBoolMap(role.deny?.customPermissions),
    },
    customPermissions: asBoolMap(role.customPermissions),
    // Unknown role members/actions preserved exactly, never dropped.
    ...(role.denyDetail ? { denyDetail: role.denyDetail } : {}),
    ...(role.otherResources ? { otherResources: role.otherResources } : {}),
    extra: Object.fromEntries(Object.entries(role).filter(([k]) =>
      !['name','objects','appAccess','pages','deny','customPermissions','storeScope','denyDetail','otherResources'].includes(k))),
    // Record/store scoping: rows whose scope field is blank are all-stores
    // (Quidtill manager cards); otherwise the row's store must be one of
    // the session's storeIds. Missing scope = no store restriction rule,
    // which under deny-by-default only applies when a rule declares it.
    ...(role.storeScope?.field
      ? { storeScope: { field: String(role.storeScope.field), blankMeansAllStores: role.storeScope.blankMeansAllStores === true } }
      : {}),
  };
}

export function convertPermissionsPackage({
  ui = null, data = null, permissionSchema = null, schema = null,
} = {}) {
  const blocked = [];
  const blockedSeen = new Set();
  const block = (reason) => {
    if (blockedSeen.has(reason)) return;
    blockedSeen.add(reason);
    blocked.push({ key: 'permissions', reason });
  };
  const warnings = [];
  const warningsSeen = new Set();
  let stripped = 0;
  const strip = (reason) => {
    stripped += 1;
    if (warningsSeen.has(reason)) return;
    warningsSeen.add(reason);
    warnings.push(reason);
  };

  // ---- observed from the app ------------------------------------------------
  const pages = [...new Set((ui?.pages ?? []).map((p) => p.apiName).filter(Boolean))].sort();
  const usage = new Map(); // object -> {actions:Set, fieldsRead:Set, fieldsWritten:Set}
  const use = (object, action, field, written = false) => {
    if (!object) return;
    if (!usage.has(object)) {
      usage.set(object, { actions: new Set(), fieldsRead: new Set(), fieldsWritten: new Set() });
    }
    const entry = usage.get(object);
    if (action) entry.actions.add(action);
    if (field) (written ? entry.fieldsWritten : entry.fieldsRead).add(field);
  };
  for (const q of data?.queries ?? []) {
    use(q.object, 'read');
    for (const f of q.fields ?? []) use(q.object, 'read', f.field);
    if (q.field) use(q.object, 'read', q.field); // picklist
  }
  for (const a of data?.aggregates ?? []) {
    use(a.object, 'read', a.valueField?.field);
  }
  for (const t of data?.tables ?? []) {
    use(t.object, 'read');
    for (const c of t.columns ?? []) if (c.field) use(t.object, 'read', c.field);
  }
  for (const step of data?.steps ?? []) {
    const action = stepAction[step.kind];
    // Any step naming an object counts as app usage (role rules for it
    // are kept), even kinds with no CRUD action mapping.
    use(step.object, action);
    for (const f of step.fields ?? []) {
      use(step.object, action, f.field, action === 'create' || action === 'edit');
    }
  }
  // Object-field references (@Product.Name in formulas) are app usage too.
  for (const ref of data?.references ?? []) {
    if ((ref.type === 'object-field' || ref.type === 'alias-field') && ref.object) {
      use(ref.object, 'read', ref.field);
    }
  }
  const customPermissionsReferenced = {};
  for (const ref of data?.references ?? []) {
    if (ref.type === 'ThisTenant' && ref.subject === 'Permission' && ref.permission) {
      customPermissionsReferenced[ref.permission] =
        (customPermissionsReferenced[ref.permission] ?? 0) + (ref.count ?? 1);
    }
  }
  const pinGatesByPage = {};
  for (const gate of data?.verifyPin ?? []) {
    const page = String(gate.key ?? '').split('/')[0].replace(/\.[^.]+$/, '');
    pinGatesByPage[page] = (pinGatesByPage[page] ?? 0) + 1;
  }
  const signIn = ui?.app?.signIn ?? null;
  const guestAccess = ui?.app?.settings?.guestAccess ?? null;

  // ---- supplied rules (platform) ---------------------------------------------
  const supplied = Boolean(permissionSchema);
  const roles = [];
  let packageCustomPermissions = [];
  if (supplied) {
    for (const role of permissionSchema.roles ?? []) {
      const normalized = normalizeRole(role, strip);
      if (normalized) roles.push(normalized);
    }
    const roleNames = new Set();
    for (const role of roles) {
      if (roleNames.has(role.name)) {
        let n = 2;
        while (roleNames.has(`${role.name}#${n}`)) n += 1;
        strip(`duplicate permission role ${role.name} renamed ${role.name}#${n} in package`);
        role.name = `${role.name}#${n}`;
      }
      roleNames.add(role.name);
    }
    // Supplied object schema (schema opt, else data.json schema when it
    // was supplied), api names case-insensitive like SQL: lower-case name
    // -> { name: canonical, fields: lower-case field -> canonical }.
    const schemaSource = schema
      ? (schema.objects ?? schema)
      : data?.schema?.source === 'supplied' ? (data.schema.objects ?? {}) : null;
    const knownObjects = schemaSource && new Map(
      Object.entries(withSystemObjects(schemaSource)).map(([name, def]) => {
        const list = Array.isArray(def) ? def : def?.fields ?? [];
        return [name.toLowerCase(), {
          name,
          fields: new Map(withSystemFields(list.map(String))
            .map((f) => [f.toLowerCase(), f])),
        }];
      }));
    // Declared = definition rows. Runtime grants by RULE even with no
    // definition row (Till.Refund: setup create forbids dots, app checks
    // it, rule grants it), so a permission the app references or a role
    // grants/denies is declared in the package deny-by-default with a
    // warning -- never invented as a grant, never a publish blocker.
    const declaredCustom = new Set(permissionSchema.customPermissions ?? []);
    const packageCustom = new Set(declaredCustom);
    packageCustomPermissions = [...packageCustom];
    for (const name of Object.keys(customPermissionsReferenced)) {
      if (!declaredCustom.has(name)) {
        packageCustom.add(name);
        strip(`custom permission ${name} referenced by app but not declared; `
          + 'declared in package deny-by-default (role rules still decide)');
      }
    }
    for (const role of roles) {
      for (const name of [...Object.keys(role.customPermissions),
        ...Object.keys(role.deny.customPermissions)]) {
        if (!declaredCustom.has(name) && !packageCustom.has(name)) {
          packageCustom.add(name);
          strip(`custom permission ${name} granted/denied by role ${role.name} `
            + 'but not declared; declared in package, rule kept as runtime runs it');
        }
      }
    }
    // App-used objects must exist in the supplied schema: the app itself
    // breaks without them, so this blocks (data converter blocks too;
    // this catches usage only visible here, e.g. tables).
    if (knownObjects) {
      for (const object of usage.keys()) {
        if (!knownObjects.has(object.toLowerCase())) {
          block(`app uses unknown object ${object} (not in supplied schema)`);
        }
      }
    }
    const usedLower = new Set([...usage.keys()].map((o) => o.toLowerCase()));
    for (const role of roles) {
      // Object rules: keep only objects this app uses (canonical schema
      // casing). System/unused/unknown objects strip with a warning.
      const keptObjects = {};
      for (const [object, rule] of Object.entries(role.objects)) {
        const known = knownObjects?.get(object.toLowerCase());
        if (knownObjects && !known) {
          strip(`role ${role.name}: rule for ${object} stripped `
            + '(system/unused object, not in app schema; grants nothing in this app)');
          continue;
        }
        if (!usedLower.has(object.toLowerCase())) {
          strip(`role ${role.name}: rule for ${known?.name ?? object} stripped `
            + '(app does not use this object)');
          continue;
        }
        const fields = {};
        for (const [field, fieldRule] of Object.entries(rule.fields ?? {})) {
          const canonical = known?.fields.get(field.toLowerCase());
          if (known && !canonical) {
            strip(`role ${role.name}: field rule ${known.name}.${field} stripped `
              + '(field not in app schema; grants nothing)');
            continue;
          }
          fields[canonical ?? field] = fieldRule;
        }
        keptObjects[known?.name ?? object] = { ...rule, fields };
      }
      role.objects = keptObjects;
      // Deny rules follow the same scope: a deny for an object/page/
      // custom permission outside this app cannot grant anything, but
      // keeping it would name things the package does not contain.
      for (const object of Object.keys(role.deny.objects)) {
        if (!usedLower.has(object.toLowerCase())) {
          delete role.deny.objects[object];
          strip(`role ${role.name}: deny for ${object} stripped (app does not use this object)`);
        }
      }
      if (role.pages) {
        for (const page of Object.keys(role.pages)) {
          if (pages.length && !pages.includes(page)) {
            delete role.pages[page];
            strip(`role ${role.name}: page rule for ${page} stripped (not a page in this app)`);
          }
        }
      }
      for (const page of Object.keys(role.deny.pages)) {
        if (pages.length && !pages.includes(page)) {
          delete role.deny.pages[page];
          strip(`role ${role.name}: page deny for ${page} stripped (not a page in this app)`);
        }
      }
      // Custom grants/denies kept exactly: runtime RBAC decides by rule,
      // definition row or not. Undeclared ones were declared above.
    }
  }

  if (supplied) packageCustomPermissions = [...new Set([
    ...(permissionSchema.customPermissions ?? []),
    ...Object.keys(customPermissionsReferenced),
    ...roles.flatMap((r) => [...Object.keys(r.customPermissions),
      ...Object.keys(r.deny.customPermissions)]),
  ])].sort();
  const objectsUsed = {};
  let fieldsRead = 0;
  let fieldsWritten = 0;
  for (const [object, entry] of [...usage.entries()].sort()) {
    objectsUsed[object] = {
      actions: ACTIONS.filter((a) => entry.actions.has(a)),
      fieldsRead: [...entry.fieldsRead].sort(),
      fieldsWritten: [...entry.fieldsWritten].sort(),
    };
    fieldsRead += entry.fieldsRead.size;
    fieldsWritten += entry.fieldsWritten.size;
  }

  return {
    schemaVersion: 1,
    kind: 'go-publish-permissions-package',
    ...(data?.tenantId ? { tenantId: data.tenantId } : {}),
    ...(data?.appId ? { appId: data.appId } : {}),
    ...(data?.version !== undefined ? { version: data.version } : {}),
    source: supplied ? 'supplied' : 'observed-unverified',
    denyByDefault: true,
    login: {
      signIn,
      guestAccess,
      homePages: ui?.app?.homePages ?? ui?.homePages ?? null,
      // Shell model: platform login -> tenant/app list -> scoped session.
      // The app export's own signIn may be disabled (Quidtill: in-page PIN
      // login on the `login` home page); platform login still gates data.
      model: 'platform-login -> tenant app list -> session{tenantId,appId,userId,roles,storeIds,expiresAt}',
    },
    pages,
    objectsUsed,
    customPermissionsReferenced,
    customPermissions: packageCustomPermissions,
    pinGates: {
      total: (data?.verifyPin ?? []).length,
      byPage: pinGatesByPage,
      // PINs are verified server-side only; hashes never enter the package.
      approval: 'one-time, scoped to action+record, short expiry (session.mjs)',
    },
    roles,
    // Role rules stripped as out of this app's scope (system/unused
    // objects, unknown field/page/custom permission): listed, never
    // granted, never a publish blocker.
    warnings,
    platformMustSupply: supplied ? [] : [
      'tenantId (export has none)',
      'roles/permission sets: object CRUD, field read/edit, page access, custom permissions, store scope',
      'user -> role/permission-set assignment and storeIds at login',
      'object schema (field validity) and PIN verification (server-side)',
    ],
    blocked,
    counts: {
      pages: pages.length,
      objectsUsed: Object.keys(objectsUsed).length,
      fieldsRead,
      fieldsWritten,
      // All fields observed on used objects (data.json schema). fieldsRead
      // alone undercounts: many bindings fetch all fields, so supplied
      // field rules must cover the observed set, not just fieldsRead.
      fieldsObserved: Object.values(data?.schema?.objects ?? {})
        .reduce((n, o) => n + (o.fields?.length ?? 0), 0),
      customPermissionsReferenced: Object.keys(customPermissionsReferenced).length,
      pinGates: (data?.verifyPin ?? []).length,
      roles: roles.length,
      strippedRules: stripped,
      blocked: blocked.length,
    },
  };
}
