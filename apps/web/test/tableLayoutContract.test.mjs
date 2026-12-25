import { readPageBuilderModules } from './helpers/builderSources.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const source = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');

test('workspace table behaviour is shared and lazy, without changing record-specific resizing', () => {
  const entry = source('main.tsx');
  const runtime = source('core/workspace/TableUsability/installWorkspaceTableResizing.ts');
  const css = source('core/workspace/TableUsability/tableResizing.css');
  assert.match(entry, /installWorkspaceTableResizing\(\)/);
  assert.match(runtime, /\.records-data-table/);
  assert.match(runtime, /role', 'separator'/);
  assert.match(runtime, /'pointermove'/);
  assert.match(runtime, /'ArrowRight'/);
  assert.match(css, /white-space: nowrap/);
  assert.match(css, /overflow-x: auto/);
});

test('page list keeps sortable identity and reachable actions at narrow widths', () => {
  const styles = source('core/workspace/WorkspaceTheme/styles.css');
  const css = source('core/workspace/WorkspaceTheme/adminTableControls.css');
  const responsive = source('core/workspace/WorkspaceTheme/setupUsability.css');
  const pages = readPageBuilderModules();
  const imports = [...styles.matchAll(/@import\s+["']([^"']+)["']/g)].map(match => match[1]);
  assert.equal(imports.at(-1), './adminTableControls.css', 'must load last so it wins the cascade');
  assert.match(css, /\.page-manager-table-scroll\s*\{[^}]*max-height/);
  assert.match(css, /thead th\s*\{[^}]*position:\s*sticky/);
  assert.doesNotMatch(css, /:last-child\s*\{[^}]*position:\s*sticky/);
  // A fixed actions column (wide enough for every icon), so it never squeezes or wraps.
  assert.match(css, /width:\s*(\d+)px;\s*min-width:\s*\1px;\s*max-width:\s*\1px/);
  assert.match(css, /\.page-manager-icon-action\s*\{[^}]*width:\s*32px/);
  assert.match(css, /\.page-status-badge\s*\{[^}]*min-width[^}]*height/);
  assert.match(pages, /className="page-manager-actions-heading">Actions<\/th>/);
  assert.match(pages, /\['label','Page name'\]/);
  assert.match(pages, /pageListSort/);
  assert.match(responsive, /\.page-manager-table td:last-child/);
  assert.match(pages, /<tbody>\{paginatedPages\.map\(item=><tr key=\{item\.apiName\}>\s*<td className="page-manager-actions">/);
  assert.match(pages, /<div className="page-manager-action-icons" role="group" aria-label=/);
  assert.doesNotMatch(pages, /aria-pressed=\{item\.status==='Active'\}/);
  assert.match(pages, /<Pencil size=\{16\}\/>/);
  assert.match(pages, /<PageDesignSplitAction label=\{item\.label\}/);
  const split = source('core/builders/PageBuilder/PageDesignSplitAction.tsx');
  assert.match(split, /<PanelsTopLeft size=\{16\}\/>/);
  assert.match(split, /page-manager-design-layout-trigger/);
  assert.match(split, /createPortal\(/);
  // Regression: the closed control is a chevron only; the open menu has its
  // own opaque, body-level surface so table cell text cannot show through.
  assert.match(split, /<ChevronDown size=\{13\}\/>/);
  assert.match(split, /<\/div>,document\.body\)\}/);
  assert.match(css, /\.page-manager-design-layout-menu\s*\{[^}]*opacity:\s*1;/);
  assert.match(split, /aria-haspopup="menu"/);
  assert.match(split, /onOpenLayout\(variant\)/);
  assert.doesNotMatch(split, /<select/);
  assert.doesNotMatch(split, /title="Choose Desktop/);
  assert.match(css, /\.page-manager-design-layout-menu\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*10000;/);
  assert.match(css, /\.page-manager-design-layout-menu\s*\{[^}]*background:\s*var\(--md-surface, #ffffff\)/);
  assert.match(pages, /<Power size=\{16\}\/>/);
  assert.match(pages, /<Trash2 size=\{16\}\/>/);
});

test('portalled page-layout menu uses an opaque readable surface outside workspace theme scope', () => {
  const css = source('core/workspace/WorkspaceTheme/adminTableControls.css');
  const menu = css.match(/\.page-manager-design-layout-menu\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(menu, /--md-surface:\s*#ffffff;/);
  assert.match(menu, /--md-text-primary:\s*#24354d;/);
  assert.match(menu, /color-scheme:\s*light;/);
  assert.match(menu, /background:\s*var\(--md-surface, #ffffff\)/);
  assert.match(css, /\.page-manager-design-layout-option:focus-visible\s*\{[^}]*box-shadow:\s*inset/);
});

test('left-docked Page Builder tabs have a light rail and readable active and inactive labels', () => {
  const css = source('core/builders/PageBuilder/PageBuilderDesignDock.css');
  const header = css.match(/\.page-builder-design-dock-header\s*\{([^}]+)\}/)?.[1] ?? '';
  const rail = css.match(/\.page-builder-design-dock-header \.office-ribbon-tabs\s*\{([^}]+)\}/)?.[1] ?? '';
  const tabs = css.match(/\.page-builder-design-dock-header \.office-ribbon-tabs>button\[role=tab\]\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(header, /background:\s*#f8fafc/);
  assert.match(rail, /background:\s*transparent!important/);
  assert.match(tabs, /color:\s*#475569!important/);
  assert.match(css, /\.page-builder-design-dock-header \.office-ribbon-tabs>button\[role=tab\]\.active/);
  assert.match(css, /border-bottom-color:\s*#176ce5!important/);
  assert.match(css, /\.page-builder-design-dock-header \.office-ribbon-tabs>button\[role=tab\]:focus-visible/);
});

test('independent values have independent labelled table columns', () => {
  const pages = source('core/builders/PageBuilder/editor/management/PageManagerView.tsx');
  assert.match(pages, /\['label','Page name'\],\['apiName','API name'\]/);
  assert.doesNotMatch(pages, /page-manager-page-link[^\n]*<small>\{item\.apiName\}/);

  const apps = source('core/applications/AppManagerList/AppManagerList.tsx');
  assert.match(apps, /<th scope="col">Description<\/th>/);
  assert.doesNotMatch(apps, /<small>\{app\.description\}/);

  const tenants = source('core/platform/TenantManagement/TenantManagement.tsx');
  assert.match(tenants, /<th scope="col">Organisation<\/th><th scope="col">Tenant ID<\/th>/);
  assert.doesNotMatch(tenants, /<small>\{item\.tenantId\}/);

  const interviews = source('core/automation/FlowInterviews/FlowInterviews.tsx');
  assert.match(interviews, /<th scope="col">Flow<\/th><th scope="col">Version<\/th>/);
  const routes = source('core/pages/PageRouteDirectory/PageRouteDirectory.tsx');
  assert.match(routes, /<th>Destination<\/th><th>Type<\/th><th>Destination API Name<\/th>/);
  const logs = source('core/automation/FlowLogs/FlowLogs.tsx');
  assert.match(logs, /<th scope="col">Flow<\/th>\s*<th scope="col">API Name<\/th>/);
  assert.doesNotMatch(logs, /log\.status\s*\?\?\s*'failed'/);
  assert.match(logs, /log\.status\s*\?\?\s*'unknown'/);
  const triggers = source('core/automation/FlowTriggerExplorer/FlowTriggerExplorer.tsx');
  assert.match(triggers, /<th scope="col">Flow<\/th><th scope="col">API Name<\/th>/);
  const permissions = source('core/security/Permissions/permissionsView.tsx');
  assert.match(permissions, /<th scope="col">Object<\/th><th scope="col">API Name<\/th><th scope="col">Policy status<\/th>/);
  assert.match(permissions, /<th scope="col">Field<\/th><th scope="col">API Name<\/th>/);
  assert.match(permissions, /<th scope="col">Mute Create<\/th><th scope="col">Mute Read<\/th><th scope="col">Mute Edit<\/th><th scope="col">Mute Delete<\/th>/);
  assert.match(permissions, /\(\['create', 'read', 'edit', 'delete'\] as const\)\.map\(\(permission\)/);
  assert.doesNotMatch(permissions, /<td><strong>\{field\.label\}<\/strong><small>\{field\.apiName\}<\/small>/);
});
