import type {PageComponentMetadata} from '../../metadata/Definitions/metadata';
import {childrenOf, isLayoutContainer, multiPageKey, multiPageName, multiPageTabId, rawLayoutParentId} from '../../pages/TemplatePageRuntime/pageComponentLayout';

/**
 * Page Builder rules for Smart MultiPage (any app). Each direct child of a MultiPage is one
 * tab (page). In the designer a tab is opened by clicking it; the open tab is remembered per
 * MultiPage, new components go INTO the open tab, and "+" adds a new tab.
 */
export const MULTIPAGE_TYPE = 'Custom:smart_multipage';
type Components = PageComponentMetadata[];
const isMultiPage = (component: PageComponentMetadata | undefined) => component?.type === MULTIPAGE_TYPE;

/** Tabs (pages) of a MultiPage, in tab order. */
export function multiPageTabs(components: Components, multiPageId: string): Components {
  return childrenOf(components, multiPageId);
}

/** The tab shown in the designer: the tab holding the selection, else the remembered tab, else the first. */
export function openMultiPageTab(components: Components, multiPageId: string,
  selectedId?: string | null, rememberedId?: string): PageComponentMetadata | undefined {
  const tabs = multiPageTabs(components, multiPageId);
  if (!tabs.length) return undefined;
  const byId = new Map(components.map(item => [item.id, item]));
  const seen = new Set<string>();
  let cursor = selectedId ? byId.get(selectedId) : undefined;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const parentId = rawLayoutParentId(cursor);
    if (parentId === multiPageId) return tabs.find(tab => tab.id === cursor!.id);
    cursor = parentId ? byId.get(parentId) : undefined;
  }
  return tabs.find(tab => tab.id === rememberedId) ?? tabs[0];
}

/** For every MultiPage around the selection: the tab that holds it (so it stays open later). */
export function multiPageTabsHolding(components: Components, selectedId?: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const byId = new Map(components.map(item => [item.id, item]));
  const seen = new Set<string>();
  let cursor = selectedId ? byId.get(selectedId) : undefined;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const parentId = rawLayoutParentId(cursor);
    const parent = parentId ? byId.get(parentId) : undefined;
    if (parent && isMultiPage(parent)) out[parent.id] = cursor.id;
    cursor = parent;
  }
  return out;
}

/** Where an inserted component goes: inserting "into" a MultiPage puts it inside the open
 * tab (when that tab is a container); only "Add tab" makes a new tab. */
export function multiPageInsertParent(components: Components, parentId: string | null,
  remembered: Readonly<Record<string, string>>, asNewTab = false): string | null {
  if (!parentId || asNewTab) return parentId;
  const parent = components.find(item => item.id === parentId);
  if (!isMultiPage(parent)) return parentId;
  const open = openMultiPageTab(components, parentId, null, remembered[parentId]);
  return open && isLayoutContainer(open) ? open.id : parentId;
}

/** The MultiPage the selection is (or sits inside): its tabs show in the MultiPage bar. */
export function selectedMultiPage(components: readonly PageComponentMetadata[], selectedId?: string | null): PageComponentMetadata | undefined {
  const byId = new Map(components.map(item => [item.id, item]));
  const seen = new Set<string>();
  for (let item = selectedId ? byId.get(selectedId) : undefined; item && !seen.has(item.id); item = byId.get(rawLayoutParentId(item) ?? '')) {
    seen.add(item.id);
    if (isMultiPage(item)) return item;
  }
  return undefined;
}

/** "Page 1", "Page 2"... not used by another tab of this MultiPage (case-insensitive). */
export function nextTabName(components: Components, multiPageId: string): string {
  const used = new Set(multiPageTabs(components, multiPageId)
    .flatMap(tab => [tab.label, multiPageKey(tab)]).map(name => name.trim().toLowerCase()));
  for (let n = used.size + 1; ; n++) if (!used.has(`page ${n}`)) return `Page ${n}`;
}

/** Id for a new tab: one more than any tab has had (deleted ids are not reused). */
export function nextTabId(components: Components, multiPageId: string): number {
  const tabs = multiPageTabs(components, multiPageId);
  const used = tabs.map(tab => multiPageTabId(tab, tabs));
  const kept = Number(components.find(item => item.id === multiPageId)?.properties?.multiPageNextTab);
  return Math.max(tabs.length, ...used.map(id => id + 1), Number.isInteger(kept) ? kept : 0);
}

/** Every tab of the MultiPage with its id written down, so moving tabs keeps their ids. */
export function stampTabIds(components: Components, multiPageId: string): Components {
  const tabs = multiPageTabs(components, multiPageId);
  const ids = new Map(tabs.map(tab => [tab.id, multiPageTabId(tab, tabs)]));
  if (tabs.every(tab => tab.properties?.pageIndex === ids.get(tab.id))) return components;
  return components.map(item => ids.has(item.id) && item.properties?.pageIndex !== ids.get(item.id)
    ? {...item, properties: {...item.properties, pageIndex: ids.get(item.id)}} : item);
}

/** A tab that had the same id as an earlier tab of its MultiPage and was given a new one. */
export type RenumberedTab = {multiPage: string; tab: string; from: number; to: number};

/** Two tabs of one MultiPage must never share an id (SCREEN(page, Pages, 7) would be ambiguous).
 * The first tab (in tab order) keeps the id; each later copy gets a new, never-used id. */
export function fixDuplicateTabIds(components: Components): {components: Components; renumbered: RenumberedTab[]} {
  const renumbered: RenumberedTab[] = [];
  let next = components;
  for (const multiPage of components.filter(isMultiPage)) {
    const tabs = multiPageTabs(next, multiPage.id);
    const seen = new Set<number>();
    const clashes: PageComponentMetadata[] = [];
    for (const tab of tabs) {
      const id = multiPageTabId(tab, tabs);
      if (seen.has(id)) clashes.push(tab); else seen.add(id);
    }
    if (!clashes.length) continue;
    next = stampTabIds(next, multiPage.id);
    for (const clash of clashes) {
      const from = Number(next.find(item => item.id === clash.id)?.properties?.pageIndex);
      const to = nextTabId(next, multiPage.id);
      next = next.map(item => item.id === clash.id ? {...item, properties: {...item.properties, pageIndex: to}}
        : item.id === multiPage.id ? {...item, properties: {...item.properties, multiPageNextTab: to + 1}} : item);
      renumbered.push({multiPage: multiPageName(multiPage), tab: clash.label, from, to});
    }
  }
  return {components: next, renumbered};
}

/** "Tab "Reports" of BillingPages had id 7 like another tab: it is now tab 9." */
export function renumberedTabsMessage(renumbered: readonly RenumberedTab[]): string {
  return renumbered.map(item => `Tab "${item.tab}" of ${item.multiPage} had id ${item.from} like another tab: it is now tab ${item.to}.`)
    .join(' ') + ' Check SCREEN formulas that open it.';
}

/** Write down the ids of every MultiPage's tabs (before a delete, cut or new tab changes positions). */
export function stampAllTabIds(components: Components): Components {
  return components.filter(isMultiPage).reduce((list, multiPage) => stampTabIds(list, multiPage.id), components);
}

/** After a delete: the tabs left keep the ids they had before it (not their new positions). */
export function keepTabIds(before: Components, after: Components): Components {
  const stamped = new Map(stampAllTabIds(before).map(item => [item.id, item.properties?.pageIndex]));
  return after.map(item => {
    const id = stamped.get(item.id);
    return id === undefined || item.properties?.pageIndex === id ? item : {...item, properties: {...item.properties, pageIndex: id}};
  });
}

/** Rename a tab. Its key follows its name unless a formula already uses the old key: then the
 * old key is kept as the tab's "Page key" so Visible/Active tab formulas keep working. */
export function renameMultiPageTab(components: Components, tabId: string, name: string):
  {components: Components; error?: string} {
  const tab = components.find(item => item.id === tabId);
  const parentId = tab ? rawLayoutParentId(tab) : null;
  const clean = name.trim();
  if (!tab || !parentId || !isMultiPage(components.find(item => item.id === parentId)))
    return {components, error: 'Select a tab to rename'};
  if (!clean) return {components, error: 'A tab needs a name'};
  const clash = multiPageTabs(components, parentId).some(other => other.id !== tabId
    && [other.label, multiPageKey(other)].some(value => value.trim().toLowerCase() === clean.toLowerCase()));
  if (clash) return {components, error: `Another tab is already called "${clean}"`};
  if (clean === tab.label) return {components};
  const oldKey = multiPageKey(tab);
  const hasOwnKey = typeof tab.properties?.pageKey === 'string' && tab.properties.pageKey.trim() !== '';
  const keyUsed = !hasOwnKey && components.some(item => Object.values(item.properties ?? {})
    .some(value => typeof value === 'string' && value.startsWith('=') && value.toLowerCase().includes(oldKey.toLowerCase())));
  return {components: components.map(item => item.id !== tabId ? item : {
    ...item, label: clean,
    properties: keyUsed ? {...item.properties, pageKey: oldKey} : item.properties
  })};
}

/** True when the component is a tab of a MultiPage. */
export function isMultiPageTab(components: Components, id: string): boolean {
  const item = components.find(component => component.id === id);
  const parentId = item ? rawLayoutParentId(item) : null;
  return Boolean(parentId && isMultiPage(components.find(component => component.id === parentId)));
}

/** Move a tab one place left (-1) or right (+1) among its MultiPage's tabs. */
export function moveMultiPageTab(components: Components, tabId: string, direction: -1 | 1): Components {
  const original = components.find(item => item.id === tabId);
  const parentId = original ? rawLayoutParentId(original) : null;
  if (!original || !parentId) return components;
  const siblings = multiPageTabs(components, parentId);
  if (!siblings[siblings.findIndex(item => item.id === tabId) + direction]) return components;
  // Ids stay with their tabs: write them down before the order changes.
  components = stampTabIds(components, parentId);
  const tab = components.find(item => item.id === tabId)!;
  const tabs = multiPageTabs(components, parentId);
  const other = tabs[tabs.findIndex(item => item.id === tabId) + direction];
  if (!other) return components;
  const from = components.indexOf(tab), to = components.indexOf(other);
  const next = [...components];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** What the component finder lists by default. Selection inside a MultiPage: that MultiPage and
 * everything on its open tab. Page selected (nothing selected, or a component outside any MultiPage):
 * only the page's own top-level components (a MultiPage is listed, not what is inside it).
 * Undefined when the page has no MultiPage. */
export function multiPageNavigatorScope(components: Components, selectedId?: string | null,
  remembered: Readonly<Record<string, string>> = {}): {label: string; ids: Set<string>} | undefined {
  if (!components.some(isMultiPage)) return undefined;
  const multiPage = selectedMultiPage(components, selectedId);
  if (!multiPage) {
    const ids = new Set(components.filter(item => {
      const parent = rawLayoutParentId(item);
      return !parent || !components.some(other => other.id === parent);
    }).map(item => item.id));
    return {label: 'Page', ids};
  }
  const tab = openMultiPageTab(components, multiPage.id, selectedId, remembered[multiPage.id]);
  const kids = new Map<string, string[]>();
  for (const item of components) {
    const parent = rawLayoutParentId(item);
    if (parent) kids.set(parent, [...(kids.get(parent) ?? []), item.id]);
  }
  const ids = new Set<string>([multiPage.id]);
  const queue = tab ? [tab.id] : [];
  while (queue.length) {
    const id = queue.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    queue.push(...(kids.get(id) ?? []));
  }
  return {label: tab ? 'Tab "' + tab.label + '"' : multiPageName(multiPage), ids};
}

/** Hidden components no formula or setting names (e.g. leftovers). Hidden value holders that a
 * formula reads (like @ThisPage.uP.Value) are NOT listed. Uses each component's page name. */
export function unusedHiddenComponents(components: Components, names: ReadonlyMap<string, string>): Set<string> {
  // Every setting and formula on the page, without the names themselves.
  const text = components.map(item => JSON.stringify({...(item.properties ?? {}), navigatorName: undefined, libraryComponentId: undefined})).join('\n');
  const out = new Set<string>();
  for (const item of components) {
    if (item.visible !== false) continue;
    if (childrenOf(components, item.id).length) continue;
    const name = names.get(item.id) ?? '';
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (name && new RegExp('(^|[^A-Za-z0-9_])' + escaped + '([^A-Za-z0-9_]|$)').test(text)) continue;
    out.add(item.id);
  }
  return out;
}

/** Components still on an old page layer (layers were replaced by MultiPage tabs). */
export function layeredComponents(components: Components): Components {
  return components.filter(item => typeof item.properties?.pageLayer === 'number');
}

/** Old SCREEN(thisPage, n) (n = layer 0-9) → SCREEN(thisPage, Screens, n). Other SCREEN calls are kept. */
export function rewriteLayerScreens(text: string, pageApi: string, multiPage: string): string {
  if (!/SCREEN\s*\(/i.test(text)) return text;
  const page = pageApi.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp('(SCREEN\\s*\\(\\s*["\']?' + page + '["\']?\\s*)((?:,[^,()]*){0,4})\\)', 'gi'), (whole, head: string, rest: string) => {
    const args = rest.split(',').slice(1);
    const at = args.findIndex(arg => /^\s*["']?\d["']?\s*$/.test(arg));
    if (at < 0 || args.some(arg => arg.trim() === multiPage)) return whole;
    args[at] = ' ' + multiPage + ', ' + args[at].trim().replace(/["']/g, '');
    return head + ',' + args.join(',') + ')';
  });
}

/** Turn a page built with old layers into one MultiPage ("Screens", tab bar hidden) with one tab per
 * layer, same numbers (layer 2 → tab 2), positions kept. Hidden value holders stay on the page.
 * The page's own SCREEN(page, n) formulas become SCREEN(page, Screens, n). */
export function convertLayersToMultiPage(components: Components, page: {apiName: string; canvasWidth: number; canvasHeight: number},
  names: {multiPage: string; tab: (layer: number) => string}): Components {
  const layered = layeredComponents(components);
  if (!layered.length) return components;
  const layers = [...new Set(layered.map(item => Number(item.properties.pageLayer)))].sort((a, b) => a - b);
  const size = {x: 0, y: 0, width: page.canvasWidth, height: page.canvasHeight};
  const multiPageId = 'custom-smart-multipage-' + crypto.randomUUID();
  const tabIds = new Map(layers.map(layer => [layer, 'custom-smart-container-' + crypto.randomUUID()]));
  const multiPage: PageComponentMetadata = {id: multiPageId, type: MULTIPAGE_TYPE, label: names.multiPage, visible: true, region: 'main',
    position: {...size}, properties: {navigatorName: names.multiPage, libraryComponentId: 'smart_multipage', multiPageTabBar: false,
      backgroundColor: 'transparent', radius: 0, multiPageNextTab: Math.max(...layers) + 1}};
  const tabs: Components = layers.map(layer => ({id: tabIds.get(layer)!, type: 'Custom:smart_container', label: 'Screen ' + layer,
    visible: true, region: 'main', position: {...size}, properties: {navigatorName: names.tab(layer), libraryComponentId: 'smart_container',
      layoutContainer: true, layoutParentId: multiPageId, pageIndex: layer, backgroundColor: 'transparent', radius: 0, shadow: 'none'}}));
  const rewrite = (value: unknown): unknown => typeof value === 'string' ? rewriteLayerScreens(value, page.apiName, names.multiPage)
    : Array.isArray(value) ? value.map(rewrite)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)])) : value;
  const hasChildren = new Set(components.map(rawLayoutParentId).filter(Boolean));
  const moved = components.map(item => {
    const {pageLayer, ...rest} = item.properties ?? {};
    const properties = rewrite(rest) as Record<string, unknown>;
    const topLevel = !rawLayoutParentId(item);
    // A hidden value holder (no children) stays on the page; everything else goes onto its layer's tab.
    const stays = item.visible === false && !hasChildren.has(item.id);
    if (typeof pageLayer === 'number' && topLevel && !stays) properties.layoutParentId = tabIds.get(pageLayer)!;
    return {...item, properties};
  });
  return [multiPage, ...tabs, ...moved];
}

/** Components put straight into a MultiPage that are not containers (older inserts into a MultiPage
 * with no tab): each became a "tab" stretched over the MultiPage, not movable or resizable. */
export function looseMultiPageTabs(components: Components): Components {
  const multiPages = new Set(components.filter(isMultiPage).map(item => item.id));
  return components.filter(item => multiPages.has(rawLayoutParentId(item) ?? '') && !isLayoutContainer(item));
}

/** Give each loose one its own proper tab (same tab id and name); it sits inside at the top-left. */
export function repairLooseMultiPageTabs(components: Components, tabName: (index: number) => string): Components {
  const loose = looseMultiPageTabs(components);
  if (!loose.length) return components;
  let next = stampAllTabIds(components);
  loose.forEach((item, index) => {
    const multiPage = next.find(entry => entry.id === rawLayoutParentId(item))!;
    const current = next.find(entry => entry.id === item.id)!;
    const size = {width: multiPage.position?.width ?? 320, height: multiPage.position?.height ?? 180};
    const tab: PageComponentMetadata = {id: 'custom-smart-container-' + crypto.randomUUID(), type: 'Custom:smart_container',
      label: current.label, visible: current.visible, region: current.region ?? 'main', position: {x: 0, y: 0, ...size},
      properties: {navigatorName: tabName(index), libraryComponentId: 'smart_container', layoutContainer: true,
        layoutParentId: multiPage.id, pageIndex: current.properties.pageIndex,
        ...(typeof current.properties.pageKey === 'string' ? {pageKey: current.properties.pageKey} : {}),
        backgroundColor: 'transparent', radius: 0, shadow: 'none'}};
    const {pageIndex: _index, pageKey: _key, ...rest} = current.properties;
    const inner: PageComponentMetadata = {...current, visible: true, properties: {...rest, layoutParentId: tab.id},
      position: {x: 0, y: 0, width: Math.min(current.position?.width ?? 320, size.width), height: Math.min(current.position?.height ?? 180, size.height)}};
    // The tab takes the component's place (tab order kept); the component goes inside it.
    next = next.flatMap(entry => entry.id === item.id ? [tab, inner] : [entry]);
  });
  return next;
}

/** Ctrl+A, VB6 style: the components of the area you are in, never the area itself.
 * Page (nothing selected): the page's own components. MultiPage selected: its open tab's components.
 * A tab or container selected: what is inside it. Anything else: it and its siblings.
 * MultiPage tabs are never selected (they are removed only from the MultiPage bar). */
export function selectAllInArea(components: Components, selectedId?: string | null,
  remembered: Readonly<Record<string, string>> = {}): string[] {
  const byId = new Map(components.map(item => [item.id, item]));
  const selected = selectedId ? byId.get(selectedId) : undefined;
  let area: string | null = null;
  if (selected && isMultiPage(selected))
    area = openMultiPageTab(components, selected.id, null, remembered[selected.id])?.id ?? null;
  else if (selected && (isLayoutContainer(selected) || isMultiPageTab(components, selected.id))) area = selected.id;
  else if (selected) {
    const parent = rawLayoutParentId(selected);
    area = parent && byId.has(parent) ? parent : null;
  }
  return components.filter(item => {
    const parent = rawLayoutParentId(item);
    const inArea = area ? parent === area : !parent || !byId.has(parent);
    return inArea && !isMultiPageTab(components, item.id);
  }).map(item => item.id);
}
