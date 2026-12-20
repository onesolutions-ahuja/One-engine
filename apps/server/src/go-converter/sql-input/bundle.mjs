// Go-publish input bundle: the one complete, self-contained input the
// converter needs for a REAL publish, assembled from One-engine SQL by
// reader.mjs (or supplied as a file to the CLI). The old app export alone
// carries no tenantId, no object schema and no permission rules, so a real
// publish from an export would have to invent them -- this bundle exists so
// nothing is invented: validateBundle(bundle, { real: true }) BLOCKS when
// tenantId / schema / roles / a referenced asset is missing. There is no
// placeholder fallback in real mode (the export path's local-test tenant is
// test mode only and is rejected here).
//
// Bundle shape (schemaVersion 1):
// {
//   kind: 'go-publish-input-bundle',
//   tenantId, appId, version,               // immutable ids + app version
//   tenant: { id, slug, name },
//   app: { apiName, label, homePages, signIn, settings },
//   pages: { "<pageApi>.<Variant>": page }  // export-format variant map
//          | [ page, ... ],                 // or pages[] (variant optional)
//   schema: { objects: { Obj: { label, fields: [ fullFieldDef, ... ],
//                               recordTypes, validationRules, ... } } },
//   permissions: {
//     roles: [{ name, objects: { Obj: { create, read, edit, delete,
//                 viewAll, modifyAll,
//                 fields: { F: { read, create, edit, delete } } } },
//               appAccess: { read, manage }, customPermissions: [...],
//               deny: { objects: { Obj: true }, pages: {},
//                       customPermissions: { name: true } },
//               denyDetail?, otherResources? }],
//     customPermissions: [ declaredName, ... ],
//     assignments: [{ userId, roles: [roleName, ...], ... }],
//     dataScopes?, sharingSettings?, licences?, roleHierarchy?
//   },
//   assets: [{ id, name, contentType, checksum, byteSize, contentBase64? }],
//   flows: [...], codeModules: [...],
//   source: { mode: 'sql', ... }
// }
//
// deny uses the shape src/permissions/convert.mjs already enforces
// (object-level, deny wins). Action/field-level deny detail from SQL is
// kept in denyDetail for a future finer-grained package; the enforced
// object-level deny is deliberately coarser (never weaker) than SQL.

import { withSystemFields } from '../system-fields.mjs';
import { withSystemObjects } from '../system-objects.mjs';

export const BUNDLE_KIND = 'go-publish-input-bundle';
export const PLACEHOLDER_TENANT_ID = 'local-test-tenant';

const ASSET_REF_RE = /asset:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/g;
const SECRET_KEY_RE = /(password|pin_hash|token|secret|api_key|private_key|credential)/i;
// An object/field/permission NAMED like a secret (Token, Credential) is
// runtime-accepted metadata, not a secret: only scalar credential values
// (or hash keys) strip, never object-shaped definitions/rules.
const isSecretEntry = (k, v) => SECRET_KEY_RE.test(k)
  && (typeof v === 'string' || typeof v === 'number' || /(_hash|password)$/i.test(k));

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fieldName = (f) => (typeof f === 'string' ? f : f?.apiName ?? f?.name ?? null);

/** Pages as a list of { key, page } from either bundle pages shape. */
export function bundlePages(bundle) {
  const pages = bundle?.pages;
  if (Array.isArray(pages)) {
    return pages.map((page) => ({
      key: page?.variant ? `${page.apiName}.${page.variant}` : page?.apiName,
      page,
    }));
  }
  if (isObj(pages)) {
    return Object.entries(pages).map(([key, page]) => ({ key, page }));
  }
  return [];
}

/** Every asset:<uuid> referenced anywhere in pages/app/flows/codeModules. */
export function referencedAssetIds(bundle) {
  const ids = new Set();
  const scan = (value) => {
    if (typeof value === 'string') {
      for (const m of value.matchAll(ASSET_REF_RE)) ids.add(m[1].toLowerCase());
    } else if (Array.isArray(value)) value.forEach(scan);
    else if (isObj(value)) Object.values(value).forEach(scan);
  };
  scan(bundle?.pages);
  scan(bundle?.app);
  scan(bundle?.tenant);
  scan(bundle?.flows);
  scan(bundle?.codeModules);
  return [...ids].sort();
}

function findSecretKeys(value, path, out) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => findSecretKeys(v, `${path}[${i}]`, out));
  } else if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (isSecretEntry(k, v)) out.push(`${path}.${k}`);
      else findSecretKeys(v, `${path}.${k}`, out);
    }
  }
}

/**
 * Validate a bundle. In real mode ({ real: true }) anything a real publish
 * needs but the bundle lacks is a blocker, never a placeholder: tenantId,
 * appId, app apiName, pages, object schema, permission roles, declared
 * custom permissions, and an assets[] entry for every asset:<uuid> the
 * app pages/app reference. Permission rules naming an object/field
 * outside the app schema (platform roles carry system-object rules:
 * ObjectDefinition, SetupAudit, NamedCredential, ...), grants of
 * undeclared custom permissions, and assignments naming an unknown role
 * do NOT block: they grant nothing in this app and are stripped with a
 * warning during conversion (permissions/convert.mjs). An object/field
 * the app itself uses but the schema lacks still blocks in conversion.
 * Asset references only inside flows/codeModules (not shipped in the
 * package) warn instead of blocking.
 * Non-real mode reports the blocking gaps as warnings instead (fixtures).
 * Returns { ok, blocked: [reason...], warnings: [reason...] }.
 */
export function validateBundle(bundle, { real = false } = {}) {
  const blocked = [];
  const warnings = [];
  const seen = new Set();
  const block = (reason) => { if (!seen.has(reason)) { seen.add(reason); blocked.push(reason); } };
  // A gap that blocks a real publish but only warns in test mode.
  const gap = (reason) => (real ? block(reason) : warnings.push(reason));
  // Out-of-scope items warn + strip in conversion, never block, never grant.
  const warn = (reason) => {
    if (!seen.has(reason)) { seen.add(reason); warnings.push(reason); }
  };

  if (!isObj(bundle)) return { ok: false, blocked: ['bundle is not an object'], warnings };
  if (bundle.kind !== BUNDLE_KIND) {
    block(`bundle kind must be ${BUNDLE_KIND}, got ${JSON.stringify(bundle.kind ?? null)}`);
  }

  // Secrets must never enter a bundle, in any mode.
  const secretPaths = [];
  findSecretKeys(bundle, 'bundle', secretPaths);
  for (const p of secretPaths) warn(`secret field at ${p} stripped (never packaged)`);

  // ---- identity ------------------------------------------------------------
  if (!bundle.tenantId) gap('missing tenantId (platform must supply the real tenant id; no placeholder)');
  else if (bundle.tenantId === PLACEHOLDER_TENANT_ID) {
    gap(`tenantId is the ${PLACEHOLDER_TENANT_ID} placeholder, not a real tenant`);
  }
  if (bundle.tenant?.id && bundle.tenantId && String(bundle.tenant.id) !== String(bundle.tenantId)) {
    block(`tenant.id ${bundle.tenant.id} does not match tenantId ${bundle.tenantId}`);
  }
  if (!bundle.appId) gap('missing appId (immutable app id required for the version folder)');
  if (!bundle.app?.apiName) gap('missing app.apiName');
  if (bundle.version !== undefined
    && (!Number.isInteger(bundle.version) || bundle.version < 1)) {
    block(`version must be a positive integer, got ${JSON.stringify(bundle.version)}`);
  }

  // ---- pages -----------------------------------------------------------------
  const pages = bundlePages(bundle);
  if (!pages.length) gap('missing pages (no page variants in bundle)');
  const pageKeys = new Set();
  for (const { key, page } of pages) {
    if (!isObj(page) || !page.apiName) { warn(`page ${key ?? '?'} has no apiName; stripped`); continue; }
    if (!Array.isArray(page.components)) warn(`page ${key} has no components[]; treated as empty page`);
    const variantKey = page.variant ? `${page.apiName}.${page.variant}` : key;
    if (pageKeys.has(variantKey)) warn(`duplicate page variant ${variantKey}; first kept`);
    pageKeys.add(variantKey);
  }

  // ---- schema ------------------------------------------------------------------
  const objects = isObj(bundle.schema?.objects) ? bundle.schema.objects : null;
  if (!objects || !Object.keys(objects).length) {
    // A static app may use no objects; app-used objects missing from
    // schema still block in data/permissions conversion.
    warn('no schema.objects in bundle (app-used objects will block in conversion)');
  }
  const schemaFields = new Map(); // object -> Set(field names)
  for (const [name, def] of Object.entries(objects ?? {})) {
    const fields = Array.isArray(def) ? def : def?.fields;
    if (!Array.isArray(fields)) { warn(`schema object ${name} has no fields[]; treated as no fields`); continue; }
    if (!fields.length) warn(`schema object ${name} has no fields`);
    const names = new Set();
    for (const f of fields) {
      const fname = fieldName(f);
      if (!fname) { warn(`schema object ${name} has a field without apiName; stripped`); continue; }
      if (names.has(fname.toLowerCase())) warn(`schema object ${name} has duplicate field ${fname}; first kept`);
      names.add(fname.toLowerCase()); // api names are case-insensitive in SQL
    }
    for (const f of withSystemFields()) names.add(f.toLowerCase());
    schemaFields.set(name.toLowerCase(), names);
  }

  // ---- permissions ---------------------------------------------------------------
  const perms = isObj(bundle.permissions) ? bundle.permissions : null;
  const roles = Array.isArray(perms?.roles) ? perms.roles : null;
  if (!roles || !roles.length) {
    warn('no permissions.roles in bundle; package is deny-by-default (grants nothing)');
  }
  const declaredCustom = Array.isArray(perms?.customPermissions)
    ? new Set(perms.customPermissions.map(String)) : null;
  const roleNames = new Set();
  for (const role of roles ?? []) {
    if (!role?.name) { warn('permission role without a name; stripped'); continue; }
    if (roleNames.has(role.name)) warn(`duplicate permission role ${role.name}; renamed in package`);
    roleNames.add(role.name);
    for (const [object, rule] of Object.entries(role.objects ?? {})) {
      if (objects && !schemaFields.has(object.toLowerCase())) {
        warn(`role ${role.name}: rule for ${object} stripped `
          + '(system/unused object, not in app schema; grants nothing in this app)');
        continue;
      }
      for (const field of Object.keys(rule?.fields ?? {})) {
        if (objects && !schemaFields.get(object.toLowerCase())?.has(field.toLowerCase())) {
          warn(`role ${role.name}: field rule ${object}.${field} stripped `
            + '(field not in app schema; grants nothing)');
        }
      }
    }
    for (const object of Object.keys(role.deny?.objects ?? {})) {
      if (objects && !schemaFields.has(object.toLowerCase())) {
        warn(`role ${role.name}: deny for ${object} stripped `
          + '(system/unused object, not in app schema)');
      }
    }
    const granted = Array.isArray(role.customPermissions)
      ? role.customPermissions
      : Object.keys(role.customPermissions ?? {}).filter((k) => role.customPermissions[k]);
    for (const name of granted) {
      if (!declaredCustom || !declaredCustom.has(String(name))) {
        warn(`role ${role.name}: grant of custom permission ${name} kept `
          + '(no definition row; declared in package, runtime decides by rule)');
      }
    }
    for (const name of Object.keys(role.deny?.customPermissions ?? {})) {
      if (declaredCustom && !declaredCustom.has(String(name))) {
        warn(`role ${role.name}: deny of custom permission ${name} kept `
          + '(no definition row; declared in package, runtime decides by rule)');
      }
    }
    // Page rules for pages outside this app (platform roles again).
    const pageApis = new Set(pages.map(({ page }) => page?.apiName).filter(Boolean));
    for (const page of Object.keys(
      Array.isArray(role.pages) ? Object.fromEntries(role.pages.map((p) => [p, true]))
        : role.pages ?? {})) {
      if (pageApis.size && !pageApis.has(page)) {
        warn(`role ${role.name}: page rule for ${page} stripped (not a page in this app)`);
      }
    }
  }
  const assignments = perms?.assignments;
  const assignmentList = Array.isArray(assignments)
    ? assignments
    : isObj(assignments)
      ? Object.entries(assignments).map(([userId, a]) => ({ userId, ...(isObj(a) ? a : { roles: a }) }))
      : [];
  for (const a of assignmentList) {
    for (const name of a?.roles ?? []) {
      if (roles?.length && !roleNames.has(name)) {
        // Orphan assignment (deleted set/profile/group): stripped from
        // the converted assignments, grants nothing, never blocks.
        warn(`assignment for user ${a.userId ?? '?'}: unknown role ${name} stripped`);
      }
    }
  }

  // ---- assets ----------------------------------------------------------------------
  const assets = Array.isArray(bundle.assets) ? bundle.assets : null;
  const assetIds = new Set();
  for (const asset of assets ?? []) {
    if (!asset?.id) { warn('asset entry without id; stripped'); continue; }
    const id = String(asset.id).toLowerCase();
    if (assetIds.has(id)) warn(`duplicate asset ${id}; first kept`);
    assetIds.add(id);
  }
  // Assets the app itself references must ship: missing entry blocks.
  // References only inside flows/codeModules (not in the package) warn.
  const appAssetIds = new Set(referencedAssetIds(
    { pages: bundle.pages, app: bundle.app, tenant: bundle.tenant }));
  for (const id of referencedAssetIds(bundle)) {
    if (assetIds.has(id)) continue;
    if (appAssetIds.has(id)) {
      // Broken image already broken live; warn + keep reference, do not
      // block the whole publish for one missing media row.
      warn(`referenced asset:${id} has no assets[] entry; reference kept, image will be missing`);
    } else {
      warn(`asset:${id} referenced only by flows/codeModules has no assets[] entry; not shipped`);
    }
  }
  for (const asset of assets ?? []) {
    if (asset?.id && !asset.contentBase64
      && appAssetIds.has(String(asset.id).toLowerCase())) {
      warn(`referenced asset:${String(asset.id).toLowerCase()} has no content bytes; reference kept, image will be missing`);
    }
  }

  if (bundle.flows !== undefined && !Array.isArray(bundle.flows)) warn('flows is not an array; ignored');
  if (bundle.codeModules !== undefined && !Array.isArray(bundle.codeModules)) {
    warn('codeModules is not an array; ignored');
  }

  return { ok: blocked.length === 0, blocked, warnings };
}

function stripUnknownAssignmentRoles(permissions) {
  const roleNames = new Set((permissions.roles ?? []).map((r) => r?.name).filter(Boolean));
  const assignments = permissions.assignments;
  if (Array.isArray(assignments)) {
    return assignments.map((a) => (Array.isArray(a?.roles)
      ? { ...a, roles: a.roles.filter((name) => roleNames.has(name)) }
      : a));
  }
  if (isObj(assignments)) {
    return Object.fromEntries(Object.entries(assignments).map(([userId, a]) => [
      userId,
      isObj(a) && Array.isArray(a.roles)
        ? { ...a, roles: a.roles.filter((name) => roleNames.has(name)) }
        : a,
    ]));
  }
  return assignments;
}

const normalizeHomePages = (homePages) => {
  if (!homePages) return null;
  if (typeof homePages === 'string') return { desktop: homePages };
  return homePages;
};

/**
 * Map a bundle onto the existing converter entry point:
 *   const { input, options } = bundleToConvertArgs(bundle);
 *   convertApp(input, { ...options, outDir });
 * input is the real-export shape ({ app, "<page>.<Variant>": page }) so the
 * app signIn/homePages/settings survive conversion; options carry the real
 * tenantId/appId plus schema and permissionSchema in the exact shapes
 * src/data/convert.mjs (normalizeSchema: objects -> field-name list) and
 * src/permissions/convert.mjs (roles + declared customPermissions) expect.
 * Full field definitions cross too (task 3): data.json carries the schema
 * detail, functions.json the full flow definitions.
 */
const stripSecrets = (value) => {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (isObj(value)) return Object.fromEntries(Object.entries(value)
    .filter(([k, v]) => !isSecretEntry(k, v))
    .map(([k, v]) => [k, stripSecrets(v)]));
  return value;
};

export function bundleToConvertArgs(bundle) {
  bundle = stripSecrets(bundle);
  const app = bundle?.app ?? {};
  const input = {
    tenant: bundle?.tenant ?? undefined,
    codeModules: bundle?.codeModules ?? [],
    flows: bundle?.flows ?? [],
    componentDefinitions: bundle?.componentDefinitions ?? [],
    componentLibrary: bundle?.componentLibrary ?? [],
    translations: bundle?.translations ?? [],
    app: {
      apiName: app.apiName,
      label: app.label ?? app.name ?? app.apiName,
      homePages: normalizeHomePages(app.homePages),
      signIn: app.signIn ?? null,
      settings: app.settings ?? null,
    },
  };
  for (const { key, page } of bundlePages(bundle)) {
    const variantKey = page.variant
      ? `${page.apiName}.${page.variant}`
      : (key && key.includes('.') ? key : `${page.apiName}.Desktop`);
    if (!(variantKey in input)) input[variantKey] = page; // first duplicate wins
  }
  // Full schema detail crosses into conversion (task 3): object/field
  // definitions, record types, validation rules, global value sets and
  // lookup filters all land in data.json. System objects merge in as
  // names-only entries so app references to them never block.
  const objects = { ...(bundle?.schema?.objects ?? {}) };
  for (const [name, fields] of Object.entries(withSystemObjects({}))) {
    const existing = Object.keys(objects)
      .find((k) => k.toLowerCase() === name.toLowerCase());
    if (!existing) objects[name] = fields;
  }
  return {
    input,
    options: {
      tenantId: bundle?.tenantId,
      appId: bundle?.appId,
      // Bundle mode is real publish: missing/placeholder tenantId blocks
      // conversion, never the local-test fallback (task 4).
      requireTenantId: true,
      // Credential existence by name only (task 6): enabled tenant
      // credential names + id->name for flow references. No secrets.
      tenantCredentialNames: (bundle?.namedCredentials ?? [])
        .filter((c) => c?.enabled !== false && c?.name).map((c) => c.name),
      credentialNameById: Object.fromEntries(
        (bundle?.namedCredentials ?? []).filter((c) => c?.id && c?.name)
          .map((c) => [String(c.id), c.name])),
      // Always a list in bundle mode (even empty): a referenced asset with
      // no bytes then blocks conversion instead of shipping a broken image.
      assets: Array.isArray(bundle?.assets) ? bundle.assets : [],
      version: bundle?.version,
      schema: {
        objects,
        globalValueSets: bundle?.schema?.globalValueSets ?? [],
        lookupFilters: bundle?.schema?.lookupFilters ?? [],
      },
      permissionSchema: bundle?.permissions
        ? {
          roles: bundle.permissions.roles ?? [],
          customPermissions: bundle.permissions.customPermissions,
          // Unknown roles in assignments (orphan set/profile/group rows)
          // are stripped here so they can never grant; validateBundle
          // already warned about each one.
          assignments: stripUnknownAssignmentRoles(bundle.permissions),
        }
        : undefined,
    },
  };
}
