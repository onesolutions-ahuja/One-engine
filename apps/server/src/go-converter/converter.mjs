import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, lstatSync, readlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { COMPONENT_WIDGETS, classifyProperty, CATALOG_SOURCE, formulaScope, isFormulaValue, widgetForType } from './catalog.mjs';
import { collectionNames, componentInstanceNames, componentStateName, pageClears, pageUses } from './component-names.mjs';
import { convertBindingValue, collectSubs } from './formula/bindings.mjs';
import { newStats } from './formula/convert.mjs';
import { convertDataPackage } from './data/convert.mjs';
import { convertPermissionsPackage } from './permissions/convert.mjs';
import { componentDefaults } from './defaults.mjs';
import { convertSchemaDetail } from './schema-detail.mjs';
import { convertFlows, scheduledJobs } from './flows.mjs';
import { collectCredentialReferences } from './credentials.mjs';

// ARCHITECTURE (Vishal, 2026-12-19; defaults reversed by owner
// 2026-12-20): converter copies saved properties EXACTLY, and fills an
// unset UI property with exactly what the runtime uses — smartDefault()
// from SmartResolvedProperties.mjs, imported read-only (defaults.mjs),
// computed per component in context. Filled keys are listed in the
// component's defaultedProperties, so saved vs defaulted is never lost.
// Unset binding/data properties stay absent (absent = no source).
// Numbered families (dock items, custom buttons any count) pass through
// as saved keys and get family defaults for saved indices.
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const slugify = (s) => String(s ?? '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unnamed';
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');

// ---- Assets -----------------------------------------------------------------
// Pages reference tenant media as asset:<uuid>. The SQL bundle carries the
// bytes; the package must carry the files, or the shell has a logo reference
// and no logo. Emitted as assets/<uuid>.<ext>, manifest lists them, and ui /
// functions references resolve to that package path (manifest keeps the
// id -> path mapping, so the original reference is never lost).
const ASSET_REF_RE = /asset:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/g;
const ASSET_EXT_BY_TYPE = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/x-icon': 'ico',
  'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'application/pdf': 'pdf',
  'font/woff': 'woff', 'font/woff2': 'woff2',
};
function assetFileName(asset) {
  const id = String(asset.id).toLowerCase();
  const fromName = String(asset.name ?? '').match(/\.([A-Za-z0-9]{1,8})$/)?.[1]?.toLowerCase();
  const ext = ASSET_EXT_BY_TYPE[String(asset.contentType ?? '').toLowerCase()] ?? fromName ?? 'bin';
  return `${id}.${ext}`;
}
function referencedAssetIds(value) {
  const ids = new Set();
  for (const match of JSON.stringify(value ?? null).matchAll(ASSET_REF_RE)) ids.add(match[1].toLowerCase());
  return [...ids];
}
/** Deep-rewrite asset:<uuid> references to their package path. */
function resolveAssetRefs(value, pathById, seen = new WeakMap()) {
  if (!pathById.size) return value; // no assets: no walk over the package
  if (typeof value === 'string')
    return value.replace(ASSET_REF_RE, (whole, id) => pathById.get(id.toLowerCase()) ?? whole);
  if (Array.isArray(value) || (value && typeof value === 'object')) {
    if (seen.has(value)) return seen.get(value);
    const out = Array.isArray(value) ? [] : {};
    seen.set(value, out);
    if (Array.isArray(value)) value.forEach((item) => out.push(resolveAssetRefs(item, pathById, seen)));
    else for (const [k, v] of Object.entries(value)) out[k] = resolveAssetRefs(v, pathById, seen);
    return out;
  }
  return value;
}
const readJson = (path, fallback) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;

function requireId(value, what, memory = false) {
  // SQL storage needs no safe folder id; only folder mode does.
  if (memory) {
    if (!String(value ?? '')) throw new Error(`${what} is missing`);
    return String(value);
  }
  if (!ID_RE.test(String(value ?? ''))) throw new Error(`${what} must be a safe immutable ID, got: ${JSON.stringify(value)}`);
  return String(value);
}

// ---- Input adapters -------------------------------------------------------
// Sample format: {tenant:{id,name,slug}, app:{id,name,slug,apiName}, pages:[...]}
// Real export format: {app:{apiName,label,homePages,signIn,settings},
//   "<pageApiName>.<Variant>": {apiName,label,...,components:[...]}, ...}
// Real export has NO tenantId/appId: appId falls back to app.apiName (stable
// app key) and tenantId must be supplied by the platform at publish time
// (--tenant-id / GO_CONVERTER_TENANT_ID). Local test placeholder is flagged
// in the manifest, never invented silently. Real publish
// (requireTenantId, set by bundle mode) BLOCKS on a missing or placeholder
// tenantId: no local-test-tenant fallback ever reaches a real package.
export const PLACEHOLDER_TENANT_ID = 'local-test-tenant';
export function normalizeInput(input, { tenantId, appId, requireTenantId = false } = {}) {
  const requireRealTenant = (id) => {
    if (requireTenantId && (!id || id === PLACEHOLDER_TENANT_ID)) {
      throw new Error('real publish blocked: tenantId is missing '
        + '(platform must supply the real tenant id; no placeholder fallback)');
    }
  };
  if (Array.isArray(input.pages)) {
    requireRealTenant(tenantId ?? input.tenant?.id ?? input.tenantId);
    return {
      tenant: tenantId
        ? { ...(input.tenant ?? {}), id: tenantId }
        : input.tenant ?? { id: input.tenantId, name: input.tenantName },
      app: input.app ?? { id: input.appId, name: input.appName },
      tenantIdSource: 'input', appIdSource: 'input',
      version: input.version,
      homePages: input.app?.homePages ?? null,
      appMeta: input.app ? {
        apiName: input.app.apiName ?? null, label: input.app.label ?? input.app.name ?? null,
        homePages: input.app.homePages ?? null, signIn: input.app.signIn ?? null,
        settings: input.app.settings ?? null,
      } : null,
      pages: input.pages.map((p) => ({ ...p, variant: p.variant ?? null, variantKey: p.variant ? `${p.apiName}.${p.variant}` : p.apiName })),
      warnings: [], codeModules: input.codeModules ?? [], flows: input.flows ?? [],
      componentDefinitions: input.componentDefinitions ?? [],
      componentLibrary: input.componentLibrary ?? [],
    };
  }
  if (input.app && typeof input.app === 'object') {
    const warnings = [];
    const resolvedAppId = appId ?? input.app.apiName;
    const appIdSource = appId ? 'option' : 'export app.apiName (export has no appId)';
    let resolvedTenantId = tenantId ?? process.env.GO_CONVERTER_TENANT_ID;
    let tenantIdSource = tenantId ? 'option' : 'env GO_CONVERTER_TENANT_ID';
    requireRealTenant(resolvedTenantId);
    if (!resolvedTenantId) {
      resolvedTenantId = PLACEHOLDER_TENANT_ID;
      tenantIdSource = 'PLACEHOLDER local test only — platform must supply tenantId at publish';
      warnings.push('tenantId missing in export: using local-test placeholder; platform must supply real tenantId at publish time');
    }
    const pages = [];
    for (const [key, page] of Object.entries(input)) {
      if (key === 'app' || !page || typeof page !== 'object' || !Array.isArray(page.components)) continue;
      const dot = key.lastIndexOf('.');
      pages.push({
        ...page,
        variant: dot > 0 ? key.slice(dot + 1) : null,
        variantKey: key,
      });
    }
    if (!pages.length) throw new Error('real export format: no page variant entries with components[] found');
    return {
      tenant: {
        id: resolvedTenantId,
        name: input.tenant?.name
          ?? (resolvedTenantId === 'local-test-tenant' ? 'Local Test Tenant' : resolvedTenantId),
        slug: input.tenant?.slug,
      },
      app: { id: resolvedAppId, name: input.app.label ?? resolvedAppId, apiName: input.app.apiName },
      tenantIdSource, appIdSource, version: undefined,
      homePages: input.app.homePages ?? null,
      appMeta: {
        apiName: input.app.apiName ?? null, label: input.app.label ?? null,
        homePages: input.app.homePages ?? null, signIn: input.app.signIn ?? null,
        settings: input.app.settings ?? null,
      },
      pages, warnings,
      codeModules: input.codeModules ?? [], flows: input.flows ?? [],
      componentDefinitions: input.componentDefinitions ?? [],
      componentLibrary: input.componentLibrary ?? [],
    };
  }
  throw new Error('unrecognised input: expected {pages:[...]} sample format or real export {app:{...}, "<page>.<Variant>":{...}}');
}

// Accept nested children too: flatten to the real flat parentId format.
function flatten(components, parentId, out) {
  for (const c of components ?? []) {
    const { children, ...node } = c;
    out.push(parentId && !node.parentId ? { ...node, parentId } : node);
    if (children?.length) flatten(children, node.id, out);
  }
  return out;
}

const normalizeType = (t) => String(t ?? '').replace(/^Custom:/, '');

function convertPage(page, report, context = {}) {
  const pageKey = page.variantKey ?? page.apiName;
  const flat = flatten(page.components, null, []);
  const ids = new Set(flat.map((c) => c.id));
  const byId = new Map(flat.map((c) => [c.id, c]));
  const seenIds = new Set();
  for (const c of flat) {
    if (!c.id || seenIds.has(c.id)) {
      // Keep the component (runtime renders it); give the copy a stable
      // unique id in the package and warn, never block the publish.
      const base = c.id ?? 'component';
      let n = 2;
      while (seenIds.has(`${base}#${n}`)) n += 1;
      report.warnings.push(`${pageKey}: duplicate/missing component id ${c.id ?? '(none)'} renamed ${base}#${n} in package`);
      c.id = `${base}#${n}`;
    }
    seenIds.add(c.id);
  }
  const nodes = new Map();
  // @ThisPage.<name> of every part, by the published app's rule.
  const stateNames = componentInstanceNames(flat);
  const clears = pageClears(flat, stateNames);
  const uses = pageUses(flat);
  for (const c of flat) {
    const type = normalizeType(c.type);
    const stateName = componentStateName(stateNames.get(c.id));
    const collections = collectionNames(c.properties);
    const widget = widgetForType(type);
    if (!widget) {
      // It cannot be drawn: left out and named as an error, the rest of
      // the app is published (owner, 2026-12-23: errors never block).
      report.linkErrors.push({ page: pageKey, componentId: c.id, property: null,
        reason: `page "${pageKey}": ${c.label || c.id} is left out: GO has no component ${c.type}` });
      continue;
    }
    // The caption saved on the component itself is its label setting while
    // that setting is not saved (web MetadataBoundPageComponent).
    if (isFormulaValue(c.label) && !Object.hasOwn(c.properties ?? {}, 'label')) {
      c.properties = { ...c.properties, label: c.label };
    }
    const properties = {};
    let rowsBroken = false;
    const builder = {};
    for (const [key, value] of Object.entries(c.properties ?? {})) {
      // The published MultiPage has no Show when: it always draws, and its
      // pages follow their own rule (component-libraries/smart_multipage).
      if (type === 'smart_multipage' && key === 'visibleFormula') continue;
      const cls = classifyProperty(type, key, value);
      if (cls === 'binding') {
        // Phase 2: formula/action bindings convert to structured trees in
        // functions.json; ui.json keeps the exact source. Unknown command
        // or parse failure blocks publish (never silently dropped).
        let converted = null;
        let scope = null;
        try {
          converted = convertBindingValue(key, value, report.formulaStats, context);
          report.functionsConverted += 1;
        } catch (e) {
          const at = { page: pageKey, componentId: c.id, property: key };
          const name = c.properties?.navigatorName || c.label || c.id;
          if (key === 'actionFlows') {
            // One broken action never stops the app: its event says so
            // when it is tapped, the other events of the component work.
            converted = convertEvents(value, report.formulaStats, context, (event, error) =>
              report.linkErrors.push({ ...at, reason: `page "${pageKey}": ${name} (${event}) cannot run: ${error.message}` }));
          } else if (!ROWS_SETTING.test(key)) {
            // Nothing is shown for it: a "show when" stays hidden.
            report.linkErrors.push({ ...at, reason: `page "${pageKey}": ${name}, setting ${key}: ${e.message}` });
          } else {
            // Without its filter a list would show rows it must not show:
            // it shows no rows at all.
            rowsBroken = true;
            report.linkErrors.push({ ...at, reason: `page "${pageKey}": ${name} shows no rows, setting ${key}: ${e.message}` });
          }
        }
        scope = ['expression', 'data-reference'].includes(converted?.kind)
          ? formulaScope(type, key, c.properties ?? {}) : null;
        if (scope) converted = { ...converted, scope };
        if (converted) report.convertedBindings[`${pageKey}/${c.id}/${key}`] = converted;
        properties[key] = {
          kind: 'binding', source: value, phase: 'data', functionsKey: `${pageKey}/${c.id}/${key}`,
          // For the phone app, which draws ui.json itself: a plain value,
          // or a formula and where its answer goes.
          ...(converted ? { answer: converted.kind === 'data-value' ? 'plain' : scope ?? 'setting' } : {}),
        };
        // Report carries no source values (could be sensitive); ui.json keeps them.
        report.bindings.push({ page: pageKey, variant: page.variant, componentId: c.id, property: key });
      } else if (cls === 'builder') {
        builder[key] = value;
        report.builderOnlyCount += 1;
      } else if (cls === 'ui' || cls === 'layout') {
        properties[key] = value;
      } else {
        // A setting no list knows: kept exactly as saved and named in the
        // publish warnings, never a blocked publish (owner, 2026-12-23).
        properties[key] = value;
        const name = `${type}.${key}`;
        report.unknownSettings ??= {};
        report.unknownSettings[name] = (report.unknownSettings[name] ?? 0) + 1;
      }
    }
    if (rowsBroken) withoutRows(properties, report.convertedBindings, `${pageKey}/${c.id}`);
    // Runtime defaults for unset UI properties (defaults.mjs): filled
    // plain values, keys listed in defaultedProperties. Saved typed
    // values are never overwritten; unset bindings stay absent.
    let defaultedProperties = [];
    try {
      const savedWidth = c.properties?.width;
      const savedHeight = c.properties?.height;
      const position = c.position && typeof c.position === 'object' ? c.position
        : (savedWidth !== undefined && savedWidth !== null && savedWidth !== ''
          || savedHeight !== undefined && savedHeight !== null && savedHeight !== '')
          ? { width: savedWidth, height: savedHeight } : undefined;
      const defaults = componentDefaults(type, c.properties ?? {}, position);
      for (const key of defaults.keys) properties[key] = defaults.values[key];
      defaultedProperties = defaults.keys;
      // A saved search fill looks different on a page from the same colour
      // left unset: capitals tell the widget it was saved.
      if (type === 'smart_search' && typeof properties.backgroundColor === 'string'
        && !defaults.keys.includes('backgroundColor') && properties.backgroundColor.startsWith('#'))
        properties.backgroundColor = properties.backgroundColor.toUpperCase();
      // The same for a picture icon saved as none: it leaves the picture area
      // empty, one never set shows the stripes.
      if (properties.imageIcon === 'none' && !defaults.keys.includes('imageIcon')) properties.imageIcon = 'None';
      // A picture shape without its own corner setting is rounded by 12.
      if (String(properties.imageShape ?? '').startsWith('shape:') && defaults.keys.includes('imageRadius')
        && ['smart_card_grid', 'smart_id_card', 'smart_profile_grid'].includes(type)) properties.imageRadius = 12;
      report.defaultedCount = (report.defaultedCount ?? 0) + defaults.keys.length;
    } catch (e) {
      report.linkErrors.push({ page: pageKey, componentId: c.id, property: null,
        reason: `page "${pageKey}": ${c.label || c.id}: ${e.message}` });
    }
    const events = {};
    for (const [key, value] of Object.entries(c.events ?? {})) {
      // Any event name (renamed/new/family any count): handler converts
      // through the same formula path as actionFlows, unknown blocks.
      try {
        const handler = typeof value === 'string'
          ? convertBindingValue('actionFlows', { [key]: { actionType: 'Formula', formula: value } }, report.formulaStats, context).events[key]
          : convertBindingValue('actionFlows', { [key]: value }, report.formulaStats, context).events[key];
        events[key] = { kind: 'binding', source: value, converted: handler };
        report.convertedBindings[`${pageKey}/${c.id}/event:${key}`] = { kind: 'action-flows', events: { [key]: handler } };
      } catch (e) {
        const handler = brokenAction(e);
        events[key] = { kind: 'binding', source: value, converted: handler };
        report.convertedBindings[`${pageKey}/${c.id}/event:${key}`] = { kind: 'action-flows', events: { [key]: handler } };
        report.linkErrors.push({ page: pageKey, componentId: c.id, property: `event:${key}`,
          reason: `page "${pageKey}": ${c.properties?.navigatorName || c.label || c.id} (${key}) cannot run: ${e.message}` });
      }
      report.bindings.push({ page: pageKey, variant: page.variant, componentId: c.id, property: `event:${key}` });
    }
    // Real parent linkage: parentId, else parent, else properties.layoutParentId.
    // Runtime rule (pageComponentLayout.validParentIdFrom): parent must be a
    // layout container (Container/Row/Column/Card/Grid/Tabs/Accordion,
    // smart_container unless layoutContainer=false, smart_multipage, or any
    // Custom type with layoutContainer=true); otherwise the component is a
    // page root. Nesting under e.g. a button would move it in the shell.
    // Runtime precedence: layoutParentId first, then parentId (pageComponentLayout.rawLayoutParentId).
    const rawParent = c.properties?.layoutParentId ?? c.parentId ?? c.parent ?? null;
    const parentComp = rawParent ? byId.get(rawParent) : null;
    const parentType = normalizeType(parentComp?.type);
    const parentIsContainer = !!parentComp && (
      ['Container', 'Row', 'Column', 'Card', 'Grid', 'Tabs', 'Accordion'].includes(parentComp.type)
      || parentType === 'smart_multipage' || parentType === 'ui_container'
      || (parentType === 'smart_container' && parentComp.properties?.layoutContainer !== false)
      || (String(parentComp.type).startsWith('Custom:') && parentComp.properties?.layoutContainer === true));
    const parentId = rawParent && rawParent !== c.id && ids.has(rawParent) && parentIsContainer ? rawParent : null;
    if (rawParent && !parentId) {
      // Runtime behaviour: missing/non-container parent = root on page.
      // Keep component, flag orphan in report/manifest, do not block or drop.
      report.orphans.push({ kind: parentComp ? 'non-container-parent' : 'missing-parent', page: pageKey, variant: page.variant, componentId: c.id, type, parentId: rawParent });
    }
    const knownTop = new Set(['id','type','label','name','visible','region','position','parentId','parent','properties','events','children']);
    const extraTop = Object.fromEntries(Object.entries(c).filter(([k]) => !knownTop.has(k)));
    nodes.set(c.id, {
      id: c.id, type, ...(c.type !== type ? { sourceType: c.type } : {}), widget,
      ...(c.label !== undefined ? { label: c.label } : {}), ...(c.name ? { name: c.name } : {}),
      ...(stateName ? { stateName } : {}),
      ...(collections.length ? { collections } : {}),
      ...(c.visible !== undefined ? { visible: c.visible } : {}),
      ...(Object.keys(extraTop).length ? { meta: extraTop } : {}),
      ...(c.region ? { region: c.region } : {}),
      ...(c.position ? { position: c.position } : {}),
       ...(parentId ? { parentId } : {}), ...(rawParent && !parentId ? { orphanParentId: rawParent } : {}),
      // Saved properties exactly as set (+ binding wrappers), plus
      // runtime defaults for unset UI properties. defaultedProperties
      // lists the filled keys; every other key was saved.
      properties,
      ...(defaultedProperties.length ? { defaultedProperties } : {}),
      ...(Object.keys(builder).length ? { builder } : {}),
      ...(Object.keys(events).length ? { events } : {}),
      children: [],
    });
    report.converted.push({ page: pageKey, variant: page.variant, componentId: c.id, type, widget });
  }
  const roots = [];
  const parentOf = new Map(flat.map((c) => [c.id, nodes.get(c.id)?.parentId ?? null]));
  const inCycle = (id) => {
    const seen = new Set(); let cur = id;
    while (cur) { if (seen.has(cur)) return true; seen.add(cur); cur = parentOf.get(cur); }
    return false;
  };
  for (const c of flat) {
    const node = nodes.get(c.id);
    if (!node) continue;
    const parent = node.parentId && !inCycle(c.id) ? nodes.get(node.parentId) : null;
    if (node.parentId && inCycle(c.id))
      report.warnings.push(`${pageKey}/${c.id}: component parent cycle; promoted to page root`);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const seen = new Set();
  const walk = (n) => { if (seen.has(n.id)) return; seen.add(n.id); n.children.forEach(walk); };
  roots.forEach(walk);
  for (const [id, node] of nodes) {
    if (!seen.has(id)) {
      report.warnings.push(`${pageKey}/${id}: component parent cycle; promoted to page root`);
      node.children = node.children.filter((child) => child.id !== id);
      roots.push(node);
    }
  }
  inheritBoxLook(roots);
  const { components: _drop, ...pageMeta } = page;
  // Standalone presentation derives exactly like the runtime
  // (pageRuntimePresentation): page flag, or any component flag; the
  // layout variant rides on that component's presentationLayout.
  const standaloneComponent = flat.find(
    (c) => c.properties?.standalonePresentation === true);
  const standalonePresentation = page.standalonePresentation === true
    || Boolean(standaloneComponent);
  return {
    apiName: page.apiName, variant: page.variant ?? null, variantKey: pageKey,
    ...(page.label !== undefined ? { label: page.label } : {}),
    ...(page.pageType !== undefined ? { pageType: page.pageType } : {}),
    ...(standalonePresentation ? { standalonePresentation: true } : {}),
    ...(typeof standaloneComponent?.properties?.presentationLayout === 'string'
      ? { presentationLayout: standaloneComponent.properties.presentationLayout } : {}),
    layout: Object.fromEntries(['layoutMode','template','canvasWidth','canvasHeight','canvasFillColor','devices']
      .filter((k) => page[k] !== undefined).map((k) => [k === 'layoutMode' ? 'mode' : k, page[k]])),
    meta: pageMeta,
    componentCount: flat.length,
    ...(Object.keys(clears).length ? { clears } : {}),
    ...uses,
    components: roots,
  };
}

/**
 * A listed table column with nothing typed for it takes both from its field,
 * like the web table: the heading is the field's label, and a lookup shows
 * the linked record's Name, never its id.
 */
function nameTableColumns(pages, schema) {
  const walk = (components) => {
    for (const component of components ?? []) {
      if (normalizeType(component.type) === 'smart_table')
        component.properties = namedColumns(component.properties ?? {}, schema?.objects?.[component.properties?.objectApiName]);
      walk(component.children);
    }
  };
  for (const page of pages) walk(page.components);
}

function namedColumns(saved, object) {
  if (!object?.fields?.length) return saved;
  const blank = (value) => !String(value ?? '').trim();
  if (blank(saved.tableColumns)) return everyColumn(saved, object);
  const fieldOf = (name) => object.fields.find((field) => field.apiName === name);
  // A name that is no field and has no formula is no column.
  const names = saved.tableColumns.split(',').map((name) => name.trim())
    .filter((name) => /^[A-Za-z][A-Za-z0-9_]*$/.test(name)).slice(0, 12)
    .filter((name, index) => !['Id', 'id'].includes(name)
      && (fieldOf(name) || !blank(saved[`column${index + 1}Source`])));
  if (!names.length) return saved;
  const named = { ...saved, tableColumns: names.join(', ') };
  names.forEach((name, index) => {
    const field = fieldOf(name);
    const slot = `column${index + 1}`;
    if (field?.label && blank(saved[`${slot}Header`])) named[`${slot}Header`] = field.label;
    if (field?.relatedObject && blank(saved[`${slot}Source`]))
      named[`${slot}Source`] = `@${object.apiName ?? saved.objectApiName}.${name}.Name`;
  });
  // A stored date is shown as the raw value, time and all.
  const dates = names.filter((name, index) => /^date(time)?$/i.test(fieldOf(name)?.dataType ?? '')
    && blank(named[`column${index + 1}Source`]));
  if (dates.length) named.tableDateColumns = dates.join(', ');
  return named;
}

/** No columns chosen: the published app shows every field by its label. */
function everyColumn(saved, object) {
  const chosen = Object.entries(saved).some(([key, value]) => /collection/i.test(key) && value);
  const names = object.fields.map((field) => field.apiName)
    .filter((name) => /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !['Id', 'id'].includes(name) && !name.startsWith('__'));
  // The widget has twelve columns to name; a longer table keeps its field names.
  if (chosen || !names.length || names.length > 12) return saved;
  const plain = { ...saved, tableColumns: names.join(', ') };
  // Without a list only the sources of columns 2 to 5 count.
  for (let slot = 1; slot <= 12; slot += 1) {
    for (const part of ['Header', 'Color', 'Align']) delete plain[`column${slot}${part}`];
    if (slot === 1 || slot > 5) delete plain[`column${slot}Source`];
  }
  return namedColumns(plain, object);
}

// Settings that choose which rows are shown.
const ROWS_SETTING = /filter|collection|aggregate|query|object/i;

/** A list whose rows cannot be chosen safely has no data source: it stays empty. */
function withoutRows(properties, bindings, componentKey) {
  const rows = (key) => ROWS_SETTING.test(key) || key === 'selectorPicklistField';
  for (const key of Object.keys(properties)) if (rows(key)) delete properties[key];
  for (const key of Object.keys(bindings)) {
    if (key.startsWith(`${componentKey}/`) && rows(key.slice(componentKey.length + 1))) delete bindings[key];
  }
}

// The published page passes the saved look of a box or tab page on to every
// box inside it that has not set the same thing itself
// (pageComponentAppearance.css: the nearest saved value wins).
const NUMBER = (max) => (value) => typeof value === 'number' && value >= 0 && value <= max;
const COLOUR = (value) => typeof value === 'string' && /^(?:#[0-9a-f]{3,8}|transparent|[a-z]+)$/i.test(value);
const BOX_LOOK = {
  radius: NUMBER(128), padding: NUMBER(128), borderWidth: NUMBER(24), gap: NUMBER(160), opacity: NUMBER(100),
  borderColor: COLOUR, backgroundColor: COLOUR, textColor: COLOUR,
  shadow: (value) => ['none', 'small', 'medium', 'large'].includes(value),
};
function inheritBoxLook(nodes, outer = {}, seen = new Set()) {
  for (const node of nodes) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    let look = outer;
    if (node.type === 'smart_container' || node.type === 'smart_multipage') {
      look = { ...outer };
      const saved = (key) => node.properties[key] !== undefined && node.properties[key] !== null && node.properties[key] !== ''
        && !node.defaultedProperties?.includes(key);
      for (const [key, valid] of Object.entries(BOX_LOOK)) {
        if (saved(key)) {
          if (valid(node.properties[key])) look[key] = node.properties[key];
        } else if (node.type === 'smart_container' && outer[key] !== undefined
          // A colour alone draws no line.
          && (key !== 'borderColor' || saved('borderWidth') || outer.borderWidth !== undefined)) {
          node.properties[key] = outer[key];
          if (node.defaultedProperties) node.defaultedProperties = node.defaultedProperties.filter((name) => name !== key);
        }
      }
    }
    inheritBoxLook(node.children, look, seen);
  }
}

/**
 * Data the app names but does not have (an object or field that was removed,
 * a wrong command): only the part that uses it stops working, and the
 * publish names it. An action says so when tapped, a text shows nothing, a
 * list shows no rows - never rows it must not show.
 */
function dropBrokenData(item, ui, bindings, report) {
  const [page, componentId, ...rest] = String(item.key).split('#')[0].split('/');
  const property = rest.join('/') || null;
  const componentKey = `${page}/${componentId}`;
  let node = null;
  const find = (list) => list.forEach((c) => {
    if (c.id === componentId) node = c;
    find(c.children ?? []);
  });
  find(ui.pages.find((p) => (p.variantKey ?? p.apiName) === page)?.components ?? []);
  const name = node?.properties?.navigatorName || node?.label || componentId;
  const { holder } = item;
  if (Array.isArray(holder?.steps)) {
    holder.steps = brokenAction({ message: item.reason }).steps;
    holder.broken = true;
  } else if (holder) {
    for (const key of Object.keys(holder)) delete holder[key];
    Object.assign(holder, { kind: 'literal', value: null });
  } else if (property && !ROWS_SETTING.test(property)) {
    delete bindings[item.key.split('#')[0]];
  } else {
    withoutRows(node?.properties ?? {}, bindings, componentKey);
  }
  report.linkErrors.push({ page, componentId: componentId ?? null, property,
    reason: `page "${page}": ${name}${property ? `, setting ${property}` : ''}: ${item.reason}` });
}

/** An action that could not be converted: it tells the person, and does nothing else. */
const brokenAction = (error) => ({ actionType: 'Formula', broken: true, steps: [{ name: 'INFOSCREEN', object: '',
  message: { kind: 'literal', value: `This action cannot run: ${error.message}` }, body: [] }] });

/** Every event by itself; a broken one is reported and says so when tapped. */
function convertEvents(value, stats, context, onError) {
  let flows = value;
  if (typeof value === 'string') {
    try { flows = JSON.parse(value); } catch { flows = null; }
    if (!flows || typeof flows !== 'object') flows = { click: { actionType: 'Formula', formula: value } };
  }
  const events = {};
  for (const [event, flow] of Object.entries(flows)) {
    try {
      events[event] = convertBindingValue('actionFlows', { [event]: flow }, stats, context).events[event];
    } catch (error) {
      onError(event, error);
      events[event] = brokenAction(error);
    }
  }
  return { kind: 'action-flows', events };
}

const PRINT_TEMPLATE = 'Print Template';
const PAGE_OPENERS = new Set(['SCREEN', 'PAIRDISPLAY']);

function printLinkIssues({ bindings, flows }, pages, templates) {
  const where = (at) => (at.page ? `page "${at.page}"` : at.property);
  const issues = [];
  const walk = (node, at) => {
    if (Array.isArray(node)) { node.forEach((item) => walk(item, at)); return; }
    if (!node || typeof node !== 'object') return;
    const target = node.object;
    if (typeof target !== 'string') {
      // Not a step: look inside.
    } else if (node.name === 'PRINT' || node.name === 'CREATEPDF') {
      if (!pages.has(target)) {
        issues.push({ ...at, reason: `${where(at)}: ${node.name} names page "${target}", which this app does not have` });
      } else if (!templates.has(target)) {
        issues.push({ ...at, reason: `${where(at)}: ${node.name} names page "${target}", which is not a print template` });
      }
    } else if (PAGE_OPENERS.has(node.name) && templates.has(target)) {
      issues.push({ ...at, reason: `${where(at)}: ${node.name} opens "${target}", a print template; use PRINT` });
    }
    Object.values(node).forEach((value) => walk(value, at));
  };
  for (const [key, binding] of Object.entries(bindings)) {
    const [page, componentId, ...property] = key.split('/');
    walk(binding, { key, page, componentId: componentId ?? null, property: property.join('/') || null });
  }
  for (const flow of flows) {
    walk(flow, { key: flow.apiName, page: null, componentId: null, property: `flow ${flow.apiName}` });
  }
  return issues;
}

function groupUnsupported(unsupported) {
  const groups = new Map();
  for (const u of unsupported) {
    const key = `${u.kind}|${u.type ?? ''}|${u.property ?? ''}|${u.reason ?? ''}`;
    if (!groups.has(key)) {
      groups.set(key, { kind: u.kind, type: u.type ?? null, property: u.property ?? null, ...(u.reason ? { reason: u.reason } : {}), count: 0, examples: [] });
    }
    const g = groups.get(key);
    g.count += 1;
    if (g.examples.length < 3) g.examples.push({ page: u.page, variant: u.variant ?? null, componentId: u.componentId });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

function nextVersion(versionsDir) {
  if (!existsSync(versionsDir)) return 1;
  const nums = readdirSync(versionsDir).map(Number).filter(Number.isInteger);
  return nums.length ? Math.max(...nums) + 1 : 1;
}

function pruneVersions(versionsDir, keep) {
  if (!existsSync(versionsDir)) return [];
  const nums = readdirSync(versionsDir).map(Number).filter(Number.isInteger).sort((a, b) => b - a);
  const removed = nums.slice(keep);
  for (const n of removed) rmSync(join(versionsDir, String(n)), { recursive: true, force: true });
  return removed;
}

// Readable alias: by-name/<slug> -> ../<tenantId>. On rename the alias moves,
// the real ID folder never does. Slug collision: alias gets a short ID suffix.
function setAlias(byNameDir, slug, tenantId, index) {
  mkdirSync(byNameDir, { recursive: true });
  let alias = slug;
  const takenBy = Object.entries(index.tenants).find(([id, t]) => id !== tenantId && t.alias === alias);
  if (takenBy) alias = `${slug}-${tenantId.slice(-6).toLowerCase()}`;
  for (const name of readdirSync(byNameDir)) {
    const p = join(byNameDir, name);
    try {
      if (lstatSync(p).isSymbolicLink() && readlinkSync(p) === join('..', tenantId) && name !== alias) rmSync(p, { force: true });
    } catch { /* not a link we own */ }
  }
  const linkPath = join(byNameDir, alias);
  if (existsSync(linkPath) || (() => { try { lstatSync(linkPath); return true; } catch { return false; } })()) {
    rmSync(linkPath, { force: true, recursive: true });
  }
  symlinkSync(join('..', tenantId), linkPath, 'dir');
  return alias;
}

// Memory mode ({ memory: true }): convert only — no folder is created,
// written, indexed or pruned, and outDir/keepVersions are ignored. The
// caller gets the packages back (result.packages) and stores them itself
// (PublishGO stores them in SQL). Folder mode is unchanged and also
// The layouts a page really shows. The page says for which devices it is made
// (page-runtime.ts resolveAppPage); a layout kept for another device, often
// empty, is never shown.
export function shownLayouts(pages) {
  const shown = (page) => !Array.isArray(page.devices) || !page.devices.length || !page.variant
    || page.devices.some((device) => (device === 'Phone' ? 'Mobile' : device) === page.variant);
  const kept = new Set(pages.filter(shown).map((page) => page.apiName));
  return pages.filter((page) => shown(page) || !kept.has(page.apiName));
}

// returns result.packages. A blocked conversion returns packages with
// ui/data/functions/permissions null and no assets: there is no loadable
// package to store, only manifest + report explaining why.
export function convertApp(input, { outDir = 'output', version, keepVersions = 10, now = new Date(), tenantId, appId, schema, permissionSchema, assets, memory = false, requireTenantId = false, tenantCredentialNames, credentialNameById } = {}) {
  if (!Number.isInteger(keepVersions) || keepVersions < 1)
    throw new Error(`keepVersions must be a positive integer, got: ${keepVersions}`);
  const norm = normalizeInput(input, { tenantId, appId, requireTenantId });
  const tenantIdResolved = requireId(norm.tenant?.id, 'tenant.id', memory);
  const appIdResolved = requireId(norm.app?.id, 'app.id', memory);
  const tenantName = norm.tenant?.name ?? tenantIdResolved;
  const appName = norm.app?.name ?? norm.app?.label ?? appIdResolved;
  const tenantSlug = slugify(norm.tenant?.slug ?? tenantName);
  const appSlug = slugify(norm.app?.slug ?? appName);
  if (!norm.pages.length) throw new Error('input has no pages');

  const tenantsDir = join(outDir, 'tenants');
  const appDir = join(tenantsDir, tenantIdResolved, 'apps', appIdResolved);
  const versionsDir = join(appDir, 'versions');
  // Memory mode never scans a folder for the next version: the caller
  // allocates it (PublishGO: from SQL) and passes it in.
  const ver = version ?? norm.version ?? (memory ? 1 : nextVersion(versionsDir));
  if (!Number.isInteger(ver) || ver < 1) throw new Error(`version must be a positive integer, got: ${ver}`);
  const versionDir = memory ? null : join(versionsDir, String(ver));
  if (!memory) mkdirSync(versionDir, { recursive: true });

  const report = {
    status: 'ok', tenantId: tenantIdResolved, appId: appIdResolved, version: ver,
    tenantIdSource: norm.tenantIdSource, appIdSource: norm.appIdSource,
    warnings: norm.warnings, converted: [], bindings: [], unsupported: [], orphans: [], builderOnlyCount: 0, defaultedCount: 0,
    functionsConverted: 0, formulaStats: newStats(), convertedBindings: {}, linkErrors: [],
  };
  norm.pages = shownLayouts(norm.pages);
  const subs = collectSubs(norm.pages, norm.codeModules ?? input.codeModules);
  nameTableColumns(norm.pages, schema);
  const pages = norm.pages.map((p) => convertPage(p, report, { subs }));
  const uniquePages = [...new Set(pages.map((p) => p.apiName))];
  const homePageApiName = norm.app?.homePageApiName
    ?? norm.homePages?.custom ?? norm.homePages?.desktop
    ?? Object.values(norm.homePages ?? {}).find(Boolean)
    // Never a print template: that is paper, not a screen.
    ?? pages.find((p) => p.pageType !== PRINT_TEMPLATE)?.apiName;
  if (!homePageApiName) throw new Error('app has no page to open: it only has print templates');
  if (!uniquePages.includes(homePageApiName))
    report.warnings.push(`home page ${homePageApiName} is not in the published pages`);
  const printTemplates = new Set(
    pages.filter((p) => p.pageType === PRINT_TEMPLATE).map((p) => p.apiName));
  // GO is matched to the published app on free-canvas pages only.
  for (const page of pages) {
    if (page.pageType === PRINT_TEMPLATE || page.layout.mode === 'free-canvas') continue;
    report.warnings.push(`${page.variantKey}: this is a template page (header/main/sidebar); GO shows it, but it can look a little different from the published app`);
  }
  const startPages = new Set([homePageApiName, ...Object.values(norm.homePages ?? {}),
    norm.appMeta?.settings?.guestAccess?.page]);
  for (const page of startPages) {
    if (printTemplates.has(page)) {
      report.unsupported.push({ kind: 'page-link', page, variant: null,
        componentId: null, property: null,
        reason: `start page "${page}" is a print template; choose an app page` });
    }
  }
  // Phase order (Vishal): UI -> PERMISSION/LOGIN -> DATA RESOLVING
  // (enforced) -> FUNCTION execution. The data
  // package is converted from the UI + functions packages in memory; blocked
  // data items are taken out one by one and named (dropBrokenData).
  // Assets: referenced asset:<uuid> must arrive with bytes when the caller
  // supplies an assets list (SQL bundle / Publish GO) — a missing one blocks
  // publish instead of shipping a broken image. No list at all (local export
  // test, which carries no media) only warns: there is nothing to emit.
  const assetRefs = referencedAssetIds({ pages: norm.pages, app: norm.appMeta });
  const suppliedAssets = new Map();
  for (const a of assets ?? []) {
    if (a?.id && !suppliedAssets.has(String(a.id).toLowerCase()))
      suppliedAssets.set(String(a.id).toLowerCase(), a);
  }
  const emittedAssets = [];
  const assetPathById = new Map();
  for (const id of assetRefs) {
    const asset = suppliedAssets.get(id);
    if (!asset?.contentBase64) {
      if (assets !== undefined) {
        report.warnings.push(`referenced asset:${id} ${asset ? 'has no content bytes' : 'is not in the bundle'}; reference kept, image will be missing`);
      } else {
        report.warnings.push(`referenced asset:${id} has no file in this input (export carries no media); reference kept as-is`);
      }
      continue;
    }
  }
  for (const [id, asset] of suppliedAssets) {
    if (!asset?.contentBase64) continue;
    const path = `assets/${assetFileName(asset)}`;
    assetPathById.set(id, path);
    emittedAssets.push({
      id, path, name: asset.name ?? null, contentType: asset.contentType ?? null,
      checksum: asset.checksum ?? null,
      byteSize: asset.byteSize ?? Buffer.byteLength(asset.contentBase64, 'base64'),
      contentBase64: asset.contentBase64,
    });
  }
  emittedAssets.sort((a, b) => a.path.localeCompare(b.path));
  // App navigation / utilities / route aliases ride in app.settings from
  // the bundle; lift them to named app keys so consumers never dig.
  const appMeta = norm.appMeta ? {
    ...norm.appMeta,
    ...(Array.isArray(norm.appMeta.settings?.navigation)
      ? { navigation: norm.appMeta.settings.navigation.filter((entry) => {
        // Paper has no place in the menu.
        const paper = entry.entryType === 'App Page' && printTemplates.has(entry.apiName);
        if (paper) report.warnings.push(`menu entry ${entry.apiName} is a print template; left out of the menu`);
        return !paper;
      }) } : {}),
    ...(Array.isArray(norm.appMeta.settings?.utilities)
      ? { utilities: norm.appMeta.settings.utilities } : {}),
    ...(Array.isArray(norm.appMeta.settings?.routeAliases)
      ? { routeAliases: norm.appMeta.settings.routeAliases } : {}),
  } : null;
  const uiPackage = {
    schemaVersion: 1, kind: 'go-publish-ui-package',
    tenantId: tenantIdResolved, appId: appIdResolved, version: ver,
    tenantIdSource: norm.tenantIdSource, appIdSource: norm.appIdSource,
    homePageApiName, homePages: norm.homePages, app: appMeta, pages,
    // Translations = tenant custom labels (md_custom_labels), carried
    // sorted; absent when the input supplied none.
    ...(Array.isArray(input.translations) && input.translations.length
      ? { translations: [...input.translations].sort((a, b) =>
        `${a.apiName}.${a.language}`.localeCompare(`${b.apiName}.${b.language}`)) }
      : {}),
  };
  // Server flows: full definitions converted, trigger subscriptions kept.
  const convertedFlows = convertFlows(
    norm.flows ?? input.flows ?? [], report.formulaStats, { subs });
  for (const warning of convertedFlows.warnings) {
    if (!report.warnings.includes(warning)) report.warnings.push(warning);
  }
  // A flow that cannot be converted does not run (never half of it); the
  // rest of the app is published and the report names it.
  for (const b of convertedFlows.blocked) {
    report.linkErrors.push({ page: null, componentId: null, property: b.key, key: b.key, reason: b.reason });
  }
  // Scheduled jobs (Schedule-Triggered Flows) + named credentials.
  const scheduled = scheduledJobs(convertedFlows.flows);
  for (const b of scheduled.blocked) {
    report.linkErrors.push({ page: null, componentId: null, property: b.key, key: b.key, reason: b.reason });
  }
  const credentialRefs = collectCredentialReferences({
    bindings: report.convertedBindings, flows: convertedFlows.flows,
    credentialNameById: credentialNameById ?? {},
  });
  // Every page a formula or flow names for printing must be a print template
  // of this app, and a print template is never opened as a screen.
  const knownPages = new Set(uniquePages);
  for (const issue of printLinkIssues(
    { bindings: report.convertedBindings, flows: convertedFlows.flows }, knownPages, printTemplates)) {
    // Named as an error in the publish report; the rest of the app is
    // published, and that one button says it too when it is tapped.
    report.linkErrors.push({
      page: issue.page, componentId: issue.componentId,
      property: issue.property, key: issue.key, reason: issue.reason,
    });
  }
  // A missing named credential does not block publish (same as the current
  // publish: connections are non-blocking). The action that uses it fails
  // at call time, like the runtime. Warn so the owner sees it.
  if (requireTenantId && Array.isArray(tenantCredentialNames)) {
    const existing = new Set(tenantCredentialNames);
    for (const ref of credentialRefs.namedCredentials) {
      if (!existing.has(ref.name)) {
        report.warnings.push(`named credential ${ref.name} does not exist (enabled) for this tenant; actions using it will fail until it is set up`);
      }
    }
    for (const ref of credentialRefs.unresolved) {
      report.warnings.push(`flow credential id ${ref.id} does not exist for this tenant; the flow step using it will fail until it is set up`);
    }
  }
  const functionsPackage = {
    schemaVersion: 1, kind: 'go-publish-functions-package',
    tenantId: tenantIdResolved, appId: appIdResolved, version: ver,
    commands: { ...report.formulaStats.commands },
    references: { ...report.formulaStats.references },
    bindings: report.convertedBindings,
    codeModules: (norm.codeModules ?? input.codeModules ?? []).map((m) => m.name),
    flows: convertedFlows.flows,
    scheduledJobs: scheduled.scheduledJobs,
    namedCredentials: credentialRefs.namedCredentials,
    componentDefinitions: norm.componentDefinitions ?? input.componentDefinitions ?? [],
    componentLibrary: norm.componentLibrary ?? input.componentLibrary ?? [],
  };
  const resolvedUiPackage = resolveAssetRefs(uiPackage, assetPathById);
  const resolvedFunctionsPackage = resolveAssetRefs(functionsPackage, assetPathById);
  const convertData = () => convertDataPackage({ ui: resolvedUiPackage, functions: resolvedFunctionsPackage, schema });
  let dataPackage = convertData();
  // Taking one broken part out can show the next one.
  for (let round = 0; dataPackage.blocked.length && round < 20; round += 1) {
    for (const item of dataPackage.blocked) {
      dropBrokenData(item, resolvedUiPackage, resolvedFunctionsPackage.bindings, report);
    }
    dataPackage = convertData();
  }
  // Schema detail: field types/picklists/record types/validation/default
  // formulas/rollups/lookup filters/global value sets into data.json.
  const schemaDetail = convertSchemaDetail(schema, report.formulaStats);
  if (schemaDetail) {
    for (const [name, detail] of Object.entries(schemaDetail.objects)) {
      if (dataPackage.schema.objects[name]) {
        Object.assign(dataPackage.schema.objects[name], detail);
      } else {
        dataPackage.schema.objects[name] = {
          fields: Object.keys(detail.fieldDefinitions).sort(),
          verified: true, ...detail,
        };
      }
    }
    dataPackage.schema.globalValueSets = schemaDetail.globalValueSets;
    dataPackage.schema.lookupFilters = schemaDetail.lookupFilters;
    dataPackage.counts.schemaDetail = schemaDetail.counts;
    // The server reads the saved formula itself when it needs it, and
    // refuses the save if it cannot work it out.
    for (const b of schemaDetail.blocked) {
      report.linkErrors.push({ page: null, componentId: null, property: b.key, key: b.key, reason: `${b.key}: ${b.reason}` });
    }
  }
  // Permission package converted before data resolves at runtime: login,
  // roles/object/field/page rules, PIN gates. Blocked permission items
  // block publish exactly like unsupported UI/formula/data items.
  const permissionsPackage = convertPermissionsPackage({
    ui: resolvedUiPackage, data: dataPackage, permissionSchema, schema,
  });
  report.permissionCounts = permissionsPackage.counts;
  report.permissionSource = permissionsPackage.source;
  for (const warning of permissionsPackage.warnings ?? []) {
    if (!report.warnings.includes(warning)) report.warnings.push(warning);
  }
  for (const b of permissionsPackage.blocked) {
    report.unsupported.push({
      kind: 'permission-blocked', page: null, variant: null,
      componentId: null, property: null, key: b.key, reason: b.reason,
    });
  }
  for (const warning of dataPackage.warnings ?? []) {
    if (!report.warnings.includes(warning)) report.warnings.push(warning);
  }
  report.dataCounts = dataPackage.counts;
  report.dataBlocked = dataPackage.blocked;
  report.dataSchemaSource = dataPackage.schema.source;
  for (const b of dataPackage.blocked) {
    const [page, componentId, ...rest] = String(b.key).split('#')[0].split('/');
    report.unsupported.push({
      kind: 'data-blocked', page: page ?? null, variant: null,
      componentId: componentId ?? null,
      property: rest.join('/') || null, key: b.key, reason: b.reason,
    });
  }
  for (const [name, count] of Object.entries(report.unknownSettings ?? {}))
    report.warnings.push(`setting ${name} is not known to GO; kept as saved (x${count})`);
  report.unsupportedGrouped = groupUnsupported(report.unsupported);
  report.orphansGrouped = groupUnsupported(report.orphans);
  report.warnings.unshift(...new Set(report.linkErrors.map((issue) => `ERROR: ${issue.reason}`)));
  if (report.unsupported.length) report.status = 'blocked';

  const componentCounts = {};
  for (const c of report.converted) componentCounts[c.type] = (componentCounts[c.type] ?? 0) + 1;
  const variantCounts = {};
  for (const p of pages) {
    const v = p.variant ?? '(none)';
    variantCounts[v] = variantCounts[v] ?? { pageVariants: 0, components: 0 };
    variantCounts[v].pageVariants += 1;
    variantCounts[v].components += p.componentCount;
  }
  const manifest = {
    tenantId: tenantIdResolved, appId: appIdResolved, tenantName, appName, tenantSlug, appSlug,
    tenantIdSource: norm.tenantIdSource, appIdSource: norm.appIdSource, warnings: norm.warnings,
    appApiName: norm.app?.apiName ?? null, version: ver, status: report.status,
    createdAt: now.toISOString(), homePageApiName, homePages: norm.homePages,
    pages: uniquePages, pageCount: uniquePages.length,
    pageVariants: pages.map((p) => p.variantKey), variantCount: pages.length, variantCounts,
    componentCounts, convertedCount: report.converted.length,
    bindingCount: report.bindings.length, builderOnlyCount: report.builderOnlyCount,
    defaultedCount: report.defaultedCount,
    flowCount: convertedFlows.flows.length,
    functionsConverted: report.functionsConverted,
    formulaCommands: report.formulaStats.commands,
    formulaReferences: report.formulaStats.references,
    packages: ['ui.json', 'permissions.json', 'functions.json', 'data.json',
      ...emittedAssets.map((a) => a.path)],
    assets: emittedAssets.map(({ contentBase64, ...rest }) => rest),
    assetCount: emittedAssets.length,
    data: {
      file: 'data.json', schemaSource: dataPackage.schema.source,
      counts: dataPackage.counts, blockedCount: dataPackage.blocked.length,
    },
    dataCounts: dataPackage.counts,
    permissions: {
      file: 'permissions.json', source: permissionsPackage.source,
      counts: permissionsPackage.counts,
      blockedCount: permissionsPackage.blocked.length,
    },
    unsupportedCount: report.unsupported.length, orphanCount: report.orphans.length,
    orphansGrouped: report.orphansGrouped,
    unsupportedGrouped: report.unsupportedGrouped,
  };
  report.formulaCommands = report.formulaStats.commands;
  report.formulaReferences = report.formulaStats.references;
  delete report.formulaStats;
  delete report.convertedBindings;
  const packages = report.status === 'ok' ? {
    ui: resolvedUiPackage, data: dataPackage,
    functions: resolvedFunctionsPackage, permissions: permissionsPackage,
    assets: emittedAssets, manifest, report,
  } : {
    ui: null, data: null, functions: null, permissions: null,
    assets: [], manifest, report,
  };
  if (memory) {
    return { status: report.status, tenantId: tenantIdResolved, appId: appIdResolved, version: ver, versionDir: null, report, manifest, packages, dataCounts: dataPackage.counts, permissionCounts: permissionsPackage.counts, pruned: [], alias: null };
  }
  writeJson(join(versionDir, 'manifest.json'), manifest);
  writeJson(join(versionDir, 'conversion-report.json'), report);
  if (report.status === 'ok') {
    writeJson(join(versionDir, 'ui.json'), resolvedUiPackage);
    writeJson(join(versionDir, 'functions.json'), resolvedFunctionsPackage);
    if (emittedAssets.length) {
      mkdirSync(join(versionDir, 'assets'), { recursive: true });
      for (const asset of emittedAssets)
        writeFileSync(join(versionDir, asset.path), Buffer.from(asset.contentBase64, 'base64'));
    }
    writeJson(join(versionDir, 'data.json'), dataPackage);
    writeJson(join(versionDir, 'permissions.json'), permissionsPackage);
  } else {
    // Blocked publish leaves no loadable package behind (stale or partial).
    rmSync(join(versionDir, 'assets'), { recursive: true, force: true });
    for (const file of ['ui.json', 'functions.json', 'data.json', 'permissions.json']) {
      rmSync(join(versionDir, file), { force: true });
    }
  }
  const pruned = report.status === 'ok' ? pruneVersions(versionsDir, keepVersions) : [];

  const indexPath = join(tenantsDir, 'index.json');
  const index = readJson(indexPath, { tenants: {} });
  const prev = index.tenants[tenantIdResolved] ?? { apps: {} };
  const prevApp = prev.apps?.[appIdResolved] ?? {};
  index.tenants[tenantIdResolved] = {
    name: tenantName, slug: tenantSlug, alias: prev.alias ?? null,
    apps: {
      ...prev.apps,
      [appIdResolved]: {
        name: appName, slug: appSlug, apiName: manifest.appApiName,
        latestVersion: report.status === 'ok' ? ver : (prevApp.latestVersion ?? null),
        folder: relative(outDir, appDir),
      },
    },
  };
  index.tenants[tenantIdResolved].alias = setAlias(join(tenantsDir, 'by-name'), tenantSlug, tenantIdResolved, index);
  writeJson(indexPath, index);

  return { status: report.status, tenantId: tenantIdResolved, appId: appIdResolved, version: ver, versionDir, report, manifest, packages, dataCounts: dataPackage.counts, permissionCounts: permissionsPackage.counts, pruned, alias: index.tenants[tenantIdResolved].alias };
}

export function findInIndex(outDir, query) {
  const index = readJson(join(outDir, 'tenants', 'index.json'), { tenants: {} });
  const q = String(query ?? '').toLowerCase();
  const hits = [];
  for (const [tenantId, t] of Object.entries(index.tenants)) {
    for (const [appId, a] of Object.entries(t.apps ?? {})) {
      const hay = `${t.name} ${t.slug} ${t.alias ?? ''} ${a.name} ${a.slug} ${a.apiName ?? ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        hits.push({ tenantName: t.name, tenantSlug: t.slug, alias: t.alias, tenantId, appName: a.name, appSlug: a.slug, appId, latestVersion: a.latestVersion, folder: join(outDir, a.folder) });
      }
    }
  }
  return hits;
}
