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
// until the platform supplies real rules. With a schema, a rule naming an
// unknown object/page/custom permission (against the supplied object
// schema), or an app reference to a custom permission the schema does not
// declare, BLOCKS publish -- never silently dropped or allowed.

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

function normalizeRole(role, block) {
  if (!role || typeof role !== 'object' || !role.name) {
    block('permission role without a name');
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
        create: (fieldRule?.create ?? fieldRule?.edit) === true,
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
      read: role.appAccess?.read === true || role.pages !== undefined,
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
    // Record/store scoping: rows whose scope field is blank are all-stores
    // (Quidtill manager cards); otherwise the row's store must be one of
    // the session's storeIds. Missing scope = no store restriction rule,
    // which under deny-by-default only applies when a rule declares it.
    ...(role.storeScope?.field
      ? { storeScope: { field: String(role.storeScope.field), blankMeansAllStores: role.storeScope.blankMeansAllStores !== false } }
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
    if (!action) continue;
    use(step.object, action);
    for (const f of step.fields ?? []) {
      use(step.object, action, f.field, action === 'create' || action === 'edit');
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
  if (supplied) {
    for (const role of permissionSchema.roles ?? []) {
      const normalized = normalizeRole(role, block);
      if (normalized) roles.push(normalized);
    }
    const roleNames = new Set();
    for (const role of roles) {
      if (roleNames.has(role.name)) block(`duplicate permission role ${role.name}`);
      roleNames.add(role.name);
    }
    // Unknown references block publish when a schema is supplied. Object
    // validity is checked against the supplied object schema (schema opt
    // or data.json schema when it was supplied); page/custom-permission
    // validity against the app pages and the schema's declared list.
    const knownObjects = schema
      ? new Set(Object.keys(schema.objects ?? schema))
      : data?.schema?.source === 'supplied'
        ? new Set(Object.keys(data.schema.objects ?? {}))
        : null;
    const declaredCustom = permissionSchema.customPermissions
      ? new Set(permissionSchema.customPermissions)
      : null;
    for (const role of roles) {
      if (knownObjects) {
        for (const object of Object.keys(role.objects)) {
          if (!knownObjects.has(object)) {
            block(`role ${role.name} names unknown object ${object} (not in supplied schema)`);
          }
        }
      }
      for (const page of Object.keys(role.pages ?? {})) {
        if (pages.length && !pages.includes(page)) {
          block(`role ${role.name} names unknown page ${page}`);
        }
      }
      if (declaredCustom) {
        for (const name of Object.keys(role.customPermissions)) {
          if (!declaredCustom.has(name)) {
            block(`role ${role.name} grants undeclared custom permission ${name}`);
          }
        }
      }
    }
    if (declaredCustom) {
      for (const name of Object.keys(customPermissionsReferenced)) {
        if (!declaredCustom.has(name)) {
          block(`app references undeclared custom permission ${name}`);
        }
      }
    }
  }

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
    pinGates: {
      total: (data?.verifyPin ?? []).length,
      byPage: pinGatesByPage,
      // PINs are verified server-side only; hashes never enter the package.
      approval: 'one-time, scoped to action+record, short expiry (session.mjs)',
    },
    roles,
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
      blocked: blocked.length,
    },
  };
}
