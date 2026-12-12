import * as React from 'react';
import {
  AppWindow, ChevronDown, ChevronRight, Copy, FileText, Pencil, Plus, RotateCcw, Search, Square, Trash2,
} from 'lucide-react';
import type { LightningAppMetadata, LightningPageMetadata, LibraryComponentMetadata, PageComponentMetadata, PageLayoutVariant } from '../../../../metadata/Definitions/metadata';
import { childrenOf, multiPageName, multiPageTabId } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import { componentInstanceNames } from '../../../../../../../server/src/system-support/page-component-names';
import { libraryComponentLabel } from '../../../../components/Registry/componentLibraryDiscovery';
import { MULTIPAGE_TYPE, multiPageTabs, openMultiPageTab } from '../../multiPageBuilder';
import { isLayerPopup, layerPopupsOf } from '../../layerPopups';
import { appPagesOf } from '../canvas/AppPageBar';
import { generateMetadataApiName, suggestMetadataApiName } from '../../../../metadata/Definitions/metadataApiNames';
import '../canvas/AppPageBar.css';
import '../canvas/MultiPageBar.css';
import './PageStructurePanel.css';

type Components = PageComponentMetadata[];
type AddType = 'App Page' | 'In-Screen Page';

/** Left "Page structure" panel: the app's pages (the old bottom page bar), each page's components as a
 *  tree, and a MultiPage's tabs with their fixed ids (the old MultiPage bar). It only calls the same
 *  actions the bars and the component picker used: open page, select, rename, add, delete. */
export default function PageStructurePanel({
  app, pages, page, components, libraryComponents, renderIcon, selectedId, selectionIds, openTabs, request,
  onPickPage, onAddPage, onRenamePage, onDeletePage, deletingPages, onRestorePage,
  onSelect, onRenameComponent, onDeleteSelected, deleteDisabled,
  onOpenTab, onAddTab, onRenameTab, onDeleteTab, onOpenCode, onAddPopup,
}: {
  app?: LightningAppMetadata;
  pages: readonly LightningPageMetadata[];
  page: LightningPageMetadata;
  components: Components;
  libraryComponents: LibraryComponentMetadata[];
  /** Same request helper the editor uses (GET /metadata/pages/:apiName/layouts/:variant/editor).
   *  Without it the search can only use the components already loaded for each page. */
  request?: <T>(path: string, init?: RequestInit) => Promise<T>;
  /** Same icon as the component's Insert tile (Button, Card Grid…). */
  renderIcon?: (component: { type: string; label: string }) => React.ReactNode;
  selectedId: string;
  selectionIds: string[];
  openTabs: Readonly<Record<string, string>>;
  onPickPage?: (apiName: string) => void;
  onAddPage?: (type: AddType, label: string) => void;
  onRenamePage?: (apiName: string, label: string) => void;
  onDeletePage?: (apiName: string, next?: string) => void;
  deletingPages?: ReadonlySet<string>;
  onRestorePage?: (apiName: string) => void;
  onSelect: (id: string, mode: 'replace' | 'toggle') => void;
  /** Double-click a component: open its code (rename stays on the pencil). */
  onOpenCode?: (id: string) => void;
  onRenameComponent: (id: string, name: string) => void;
  onDeleteSelected: () => void;
  deleteDisabled: boolean;
  onOpenTab: (multiPageId: string, tabId: string) => void;
  onAddTab: (multiPageId: string) => void;
  onRenameTab: (tabId: string, name: string) => boolean;
  onDeleteTab: (tabId: string) => void;
  /** "+ Add popup" under a MultiPage tab: a popup box of that tab (layerPopups.ts). */
  onAddPopup?: (tabId: string) => void;
}) {
  const [query, setQuery] = React.useState('');
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({});
  const [expandedPages, setExpandedPages] = React.useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = React.useState<{ kind: 'page' | 'tab' | 'component'; id: string } | null>(null);
  const [deletingTab, setDeletingTab] = React.useState('');
  const [adding, setAdding] = React.useState(false);
  const [newType, setNewType] = React.useState<AddType>('App Page');
  const [newName, setNewName] = React.useState('');
  // A component of another page: open that page first, then select it once it is loaded.
  const pendingSelect = React.useRef<{ page: string; id: string } | null>(null);
  React.useEffect(() => {
    const pending = pendingSelect.current;
    if (pending && pending.page === page.apiName && components.some(item => item.id === pending.id)) {
      pendingSelect.current = null;
      onSelect(pending.id, 'replace');
    }
  }, [page.apiName, components, onSelect]);

  // App-wide search: the `pages` list only carries full components for the open
  // page, so the other pages' components are fetched on demand the first time
  // the user searches, then cached for the rest of this editor session. The
  // open page always uses its live `components` (which may hold unsaved edits).
  const [fetchedComponents, setFetchedComponents] = React.useState<Record<string, Components>>({});
  const fetchedRef = React.useRef(new Map<string, Components>());
  const fetchingRef = React.useRef(new Set<string>());
  const [searchLoading, setSearchLoading] = React.useState(false);
  // A cached copy of a page goes stale once that page is opened and edited, so
  // drop it when it becomes the open page; the next search refetches it.
  React.useEffect(() => {
    if (!fetchedRef.current.has(page.apiName)) return;
    fetchedRef.current.delete(page.apiName);
    setFetchedComponents(prev => {
      if (!(page.apiName in prev)) return prev;
      const next = { ...prev };
      delete next[page.apiName];
      return next;
    });
  }, [page.apiName]);

  const labels = React.useMemo(() => Object.fromEntries(libraryComponents.map(item => [item.apiName, libraryComponentLabel(item)])), [libraryComponents]);
  const typeLabel = (item: PageComponentMetadata) => item.type.startsWith('Custom:')
    ? labels[item.type.slice(7)] ?? item.type.slice(7).replace(/^smart_/, '').replace(/_/g, ' ')
    : item.type;

  const appPages = app ? appPagesOf(app, pages) : [];
  const listed = appPages.length ? appPages : [page];
  const live = listed.filter(item => !deletingPages?.has(item.apiName));
  const removed = listed.filter(item => deletingPages?.has(item.apiName));
  const nextAfter = (apiName: string) => {
    const at = live.findIndex(item => item.apiName === apiName);
    return (live[at + 1] ?? live[at - 1])?.apiName;
  };
  const q = query.trim().toLocaleLowerCase();
  // Which other pages still need their components for this search. A plain
  // string key (not the `live` array itself) keeps this effect from refiring
  // on every render, so one search fetches each page once.
  const searchTargetsKey = live
    .filter(item => item.apiName !== page.apiName && !(item.components?.length))
    .map(item => item.apiName).join(',');
  React.useEffect(() => {
    if (!q || !request || !searchTargetsKey) { if (!q) setSearchLoading(false); return; }
    const targets = live.filter(item => item.apiName !== page.apiName
      && !(item.components?.length)
      && !fetchedRef.current.has(item.apiName)
      && !fetchingRef.current.has(item.apiName));
    if (!targets.length) return;
    // No cancel-on-keystroke here: the fetched components are the same
    // whatever the user has typed by the time they arrive, so a batch
    // started for "p" is still the right data for "pay". Cancelling it
    // would leave the fetch stranded and "Searching…" stuck on.
    setSearchLoading(true);
    for (const item of targets) fetchingRef.current.add(item.apiName);
    const fetchOne = async (item: LightningPageMetadata): Promise<readonly [string, Components]> => {
      // Each page's own layout first (Smart Till pages are Custom), then
      // Desktop, then Custom: the first layout that has any components wins.
      // A layout with no components is not an error, it just is not the design.
      const variants: PageLayoutVariant[] = [];
      for (const variant of [item.layoutVariant, 'Desktop', 'Custom'] as const) {
        if (variant && !variants.includes(variant)) variants.push(variant);
      }
      for (const variant of variants) {
        try {
          const result = await request<{ page: LightningPageMetadata }>(
            `/metadata/pages/${encodeURIComponent(item.apiName)}/layouts/${variant}/editor`);
          const list = result?.page?.components ?? [];
          if (list.length) return [item.apiName, list] as const;
        } catch { /* Try the next layout; a failed page simply stays unsearched. */ }
      }
      return [item.apiName, []] as const;
    };
    void Promise.all(targets.map(fetchOne)).then(entries => {
      for (const [apiName, list] of entries) {
        fetchedRef.current.set(apiName, list);
        fetchingRef.current.delete(apiName);
      }
      setFetchedComponents(prev => {
        const next = { ...prev };
        for (const [apiName, list] of entries) next[apiName] = list;
        return next;
      });
    }).finally(() => { if (!fetchingRef.current.size) setSearchLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, request, searchTargetsKey, page.apiName]);
  // The API name follows the name while typing (taken → _2, _3…); fixed once the screen is added.
  const newApiName = suggestMetadataApiName(generateMetadataApiName(newName), pages.map(item => item.apiName));

  const renderTree = (pageApi: string, list: Components, current: boolean) => {
    const names = componentInstanceNames(list);
    const nameOf = (item: PageComponentMetadata) => names.get(item.id) ?? item.label ?? item.id;
    const byId = new Map(list.map(item => [item.id, item]));
    // Search: keep matches and the parents leading to them.
    let keep: Set<string> | null = null;
    if (q) {
      keep = new Set();
      for (const item of list) {
        const text = (nameOf(item) + ' ' + (item.label ?? '') + ' ' + typeLabel(item)).toLocaleLowerCase();
        if (!text.includes(q)) continue;
        for (let up: PageComponentMetadata | undefined = item, guard = 0; up && guard < 50; guard++) {
          keep.add(up.id);
          const parent: string = typeof up.properties?.layoutParentId === 'string' ? up.properties.layoutParentId : '';
          up = parent ? byId.get(parent) : undefined;
        }
      }
    }
    const visible = (item: PageComponentMetadata) => !keep || keep.has(item.id);
    const rows: React.ReactNode[] = [];
    // A tab lists its screen components first; its popups go in their own "Popups" section.
    const walk = (parentId: string | null, depth: number, skipPopups = false) => {
      for (const item of childrenOf(list, parentId)) {
        if (!visible(item) || (skipPopups && isLayerPopup(item))) continue;
        itemRows(item, depth);
      }
    };
    const popupSection = (tab: PageComponentMetadata, depth: number) => {
      const popups = layerPopupsOf(list, tab.id).filter(visible);
      const canAdd = current && !q && Boolean(onAddPopup);
      if (!popups.length && !canAdd) return;
      const key = pageApi + ':' + tab.id + ':popups';
      const open = q ? true : collapsed[key] !== true;
      rows.push(<div key={key} role="treeitem" aria-expanded={open} tabIndex={-1} className="ps-row ps-popups"
        style={{ paddingLeft: 8 + depth * 16 }} title="Popups of this tab: each has its own W and H"
        onClick={() => toggle(key, open)}>
        <span className="ps-chevron">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
        <span className="ps-icon"><AppWindow size={14} /></span>
        <span className="ps-name">Popups ({popups.length})</span></div>);
      if (!open) return;
      for (const popup of popups) itemRows(popup, depth + 1);
      if (canAdd) rows.push(<button key={key + ':add'} type="button" className="ps-row ps-add"
        style={{ paddingLeft: 8 + (depth + 1) * 16 }} onClick={() => onAddPopup?.(tab.id)}>
        <span className="ps-chevron" /><Plus size={14} aria-hidden="true" />Add popup</button>);
    };
    const itemRows = (item: PageComponentMetadata, depth: number) => {
        const isMulti = item.type === MULTIPAGE_TYPE;
        const kids = childrenOf(list, item.id).filter(visible);
        const open = q ? true : !collapsed[pageApi + ':' + item.id];
        const size = isLayerPopup(item) && item.position ? item.position.width + '×' + item.position.height : '';
        rows.push(componentRow(pageApi, item, depth, kids.length > 0, open, current, isMulti ? 'MultiPage' : size, nameOf(item)));
        if (!kids.length || !open) return;
        if (isMulti) {
          const tabs = multiPageTabs(list, item.id);
          const shownTab = current ? openMultiPageTab(list, item.id, selectedId, openTabs[item.id])?.id : undefined;
          for (const tab of tabs) {
            if (!visible(tab)) continue;
            const tabKids = childrenOf(list, tab.id).filter(visible);
            const tabOpen = q ? true : collapsed[pageApi + ':' + tab.id] === false || (collapsed[pageApi + ':' + tab.id] === undefined && tab.id === shownTab);
            rows.push(tabRow(pageApi, item, tab, tabs, depth + 1, tabKids.length > 0, tabOpen, current, tab.id === shownTab));
            if (tabOpen) { walk(tab.id, depth + 2, true); popupSection(tab, depth + 2); }
          }
          if (current && !q) rows.push(<button key={item.id + ':add'} type="button" className="ps-row ps-add"
            style={{ paddingLeft: 8 + (depth + 1) * 16 }} onClick={() => onAddTab(item.id)}>
            <span className="ps-chevron" /><Plus size={14} aria-hidden="true" />Add tab</button>);
        } else walk(item.id, depth + 1);
    };
    walk(null, 1);
    return rows;
  };

  const toggle = (key: string, open: boolean) => setCollapsed(old => ({ ...old, [key]: open }));
  const chevron = (key: string, hasKids: boolean, open: boolean) => <span className="ps-chevron"
    onClick={event => { if (!hasKids) return; event.stopPropagation(); toggle(key, open); }}>
    {hasKids ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}</span>;

  const renameInput = (value: string, done: (next: string | null) => void) => <input className="ps-rename" autoFocus
    defaultValue={value} aria-label="New name" onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); done(event.currentTarget.value); }
      else if (event.key === 'Escape') { event.preventDefault(); done(null); }
    }}
    onBlur={event => done(event.currentTarget.value)} />;

  const componentRow = (pageApi: string, item: PageComponentMetadata, depth: number, hasKids: boolean, open: boolean,
    current: boolean, tag: string, name: string) => {
    const selected = current && selectionIds.includes(item.id);
    const isRenaming = renaming?.kind === 'component' && renaming.id === item.id && current;
    return <div key={pageApi + ':' + item.id} role="treeitem" aria-selected={selected} tabIndex={-1}
      className={'ps-row' + (selected ? ' is-selected' : '') + (item.visible === false ? ' is-hidden' : '')}
      style={{ paddingLeft: 8 + depth * 16 }} title={name + ' · ' + typeLabel(item)}
      onClick={event => {
        if (current) onSelect(item.id, event.ctrlKey || event.metaKey || event.shiftKey ? 'toggle' : 'replace');
        else { pendingSelect.current = { page: pageApi, id: item.id }; onPickPage?.(pageApi); }
      }}
      onDoubleClick={() => { if (!current) return; if (onOpenCode) onOpenCode(item.id); else setRenaming({ kind: 'component', id: item.id }); }}>
      {chevron(pageApi + ':' + item.id, hasKids, open)}
      <span className="ps-icon">{renderIcon ? renderIcon({ type: item.type, label: typeLabel(item) }) : tag ? <Copy size={14} /> : <Square size={13} />}</span>
      {isRenaming ? renameInput(name, next => { setRenaming(null); if (next?.trim() && next.trim() !== name) onRenameComponent(item.id, next.trim()); })
        : <span className="ps-name">{name}</span>}
      {tag && <span className="ps-tag">{tag}</span>}
      {selected && !isRenaming && <span className="ps-actions">
        <button type="button" aria-label={'Rename ' + name} title="Rename" onClick={event => { event.stopPropagation(); setRenaming({ kind: 'component', id: item.id }); }}><Pencil size={13} /></button>
        <button type="button" className="ps-delete" aria-label={'Delete ' + name} title="Delete (Undo brings it back)" disabled={deleteDisabled}
          onClick={event => { event.stopPropagation(); onDeleteSelected(); }}><Trash2 size={13} /></button>
      </span>}
    </div>;
  };

  const tabRow = (pageApi: string, multi: PageComponentMetadata, tab: PageComponentMetadata, tabs: Components,
    depth: number, hasKids: boolean, open: boolean, current: boolean, shown: boolean) => {
    const selected = current && selectedId === tab.id;
    const isRenaming = renaming?.kind === 'tab' && renaming.id === tab.id && current;
    const id = multiPageTabId(tab, tabs);
    return <div key={pageApi + ':' + tab.id} role="treeitem" aria-selected={selected} tabIndex={-1}
      className={'ps-row ps-tab' + (shown ? ' is-open-tab' : '') + (selected ? ' is-selected' : '')}
      style={{ paddingLeft: 8 + depth * 16 }}
      title={tab.label + ' · SCREEN(page, ' + multiPageName(multi) + ', ' + id + ')'}
      onClick={() => {
        if (current) { onOpenTab(multi.id, tab.id); toggle(pageApi + ':' + tab.id, false); }
        else { pendingSelect.current = { page: pageApi, id: tab.id }; onPickPage?.(pageApi); }
      }}
      onDoubleClick={() => { if (current) setRenaming({ kind: 'tab', id: tab.id }); }}>
      {chevron(pageApi + ':' + tab.id, hasKids, open)}
      <span className="ps-tab-id">{id}</span>
      {isRenaming ? renameInput(tab.label ?? '', next => {
        const name = next?.trim();
        if (name && name !== tab.label && !onRenameTab(tab.id, name)) return;
        setRenaming(null);
      }) : <span className="ps-name">{tab.label}</span>}
      {selected && !isRenaming && <span className="ps-actions">
        <button type="button" aria-label={'Rename tab ' + tab.label} title="Rename" onClick={event => { event.stopPropagation(); setRenaming({ kind: 'tab', id: tab.id }); }}><Pencil size={13} /></button>
        {tabs.length > 1 && <button type="button" className="ps-delete" aria-label={'Delete tab ' + tab.label} title="Delete tab"
          onClick={event => { event.stopPropagation(); setDeletingTab(tab.id); }}><Trash2 size={13} /></button>}
      </span>}
    </div>;
  };

  const pageRow = (item: LightningPageMetadata) => {
    const current = item.apiName === page.apiName;
    // Other pages: the components fetched for this search, if any, else the
    // components the page list already carried (usually none).
    const list = current ? components : fetchedComponents[item.apiName] ?? item.components ?? [];
    const open = q ? true : current ? expandedPages[item.apiName] !== false : expandedPages[item.apiName] === true;
    const isRenaming = renaming?.kind === 'page' && renaming.id === item.apiName;
    const popup = item.pageType === 'In-Screen Page';
    const tree = open ? renderTree(item.apiName, list, current) : [];
    if (q && !tree.length && !item.label.toLocaleLowerCase().includes(q)) return null;
    return <React.Fragment key={item.apiName}>
      <div role="treeitem" aria-expanded={open} aria-selected={current} tabIndex={-1}
        className={'ps-row ps-page' + (current ? ' is-current' : '')} style={{ paddingLeft: 8 }}
        title={item.label + (popup ? ' (Popup)' : '') + (current ? '' : ' · click to open')}
        onClick={() => { if (!current) onPickPage?.(item.apiName); else setExpandedPages(old => ({ ...old, [item.apiName]: !open })); }}
        onDoubleClick={() => { if (onRenamePage) setRenaming({ kind: 'page', id: item.apiName }); }}>
        <span className="ps-chevron" onClick={event => { event.stopPropagation(); setExpandedPages(old => ({ ...old, [item.apiName]: !open })); }}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
        <span className="ps-icon">{popup ? <AppWindow size={14} /> : <FileText size={14} />}</span>
        {isRenaming ? renameInput(item.label, next => {
          setRenaming(null);
          if (next?.trim() && next.trim() !== item.label) onRenamePage?.(item.apiName, next.trim());
        }) : <span className="ps-name">{item.label} <small className="ps-api" title="Page API name (fixed)">({item.apiName})</small></span>}
        {popup && <span className="ps-tag">Popup</span>}
        {current && !isRenaming && <span className="ps-actions">
          {onRenamePage && <button type="button" aria-label={'Rename ' + item.label} title="Rename page"
            onClick={event => { event.stopPropagation(); setRenaming({ kind: 'page', id: item.apiName }); }}><Pencil size={13} /></button>}
          {onDeletePage && live.length > 1 && <button type="button" className="ps-delete" aria-label={'Delete ' + item.label}
            title="Delete this page (for good when you Save)"
            onClick={event => { event.stopPropagation(); onDeletePage(item.apiName, nextAfter(item.apiName)); }}><Trash2 size={13} /></button>}
        </span>}
      </div>
      {tree}
      {open && !q && !list.length && <div className="ps-row ps-empty" style={{ paddingLeft: 40 }}>
        {current ? 'No components yet' : 'Open the page to see its components'}</div>}
    </React.Fragment>;
  };

  const multiOfDeleting = deletingTab ? components.find(item => item.id === (components.find(tab => tab.id === deletingTab)?.properties?.layoutParentId)) : undefined;
  const deletingTabItem = components.find(item => item.id === deletingTab);
  const onTabCount = (tabId: string) => {
    let count = 0; const queue = childrenOf(components, tabId).map(item => item.id); const seen = new Set<string>();
    while (queue.length) { const id = queue.pop()!; if (seen.has(id)) continue; seen.add(id); count++; queue.push(...childrenOf(components, id).map(item => item.id)); }
    return count;
  };

  return <aside className="page-structure-panel" aria-label="Page structure">
    <div className="ps-head">
      <span>Page structure</span>
      {onAddPage && <button type="button" className="ps-head-add" aria-label="Add a page or popup" title="Add a page or popup"
        onClick={() => { setNewType('App Page'); setNewName(''); setAdding(true); }}><Plus size={15} /></button>}
    </div>
    <label className="ps-search"><Search size={14} aria-hidden="true" />
      <input type="search" placeholder="Search components…" aria-label="Search components" value={query}
        onChange={event => setQuery(event.target.value)} /></label>
    <div className="ps-tree" role="tree" aria-label="Pages and components">
      {live.map(pageRow)}
      {q && searchLoading && <div className="ps-row ps-empty" style={{ paddingLeft: 8 }} role="status">Searching other pages…</div>}
      {!q && removed.map(item => <div key={item.apiName} className="ps-row ps-page is-deleted" style={{ paddingLeft: 8 }}
        title={item.label + ' will be deleted when you Save'}>
        <span className="ps-chevron" /><span className="ps-icon"><FileText size={14} /></span>
        <s className="ps-name">{item.label}</s>
        {onRestorePage && <span className="ps-actions is-always"><button type="button" aria-label={'Restore ' + item.label}
          title="Restore (keep this page)" onClick={() => onRestorePage(item.apiName)}><RotateCcw size={13} /></button></span>}
      </div>)}
      {onAddPage && !q && <button type="button" className="ps-row ps-add" style={{ paddingLeft: 8 }}
        onClick={() => { setNewType('App Page'); setNewName(''); setAdding(true); }}>
        <span className="ps-chevron" /><Plus size={14} aria-hidden="true" />Add page or popup</button>}
    </div>
    {deletingTabItem && multiOfDeleting && <div className="modal-backdrop" role="presentation"
      onMouseDown={event => { if (event.target === event.currentTarget) setDeletingTab(''); }}>
      <section className="modal multi-page-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ps-delete-title">
        <h2 id="ps-delete-title">Delete tab "{deletingTabItem.label}"?</h2>
        <p>The tab{onTabCount(deletingTabItem.id) ? ' and the ' + onTabCount(deletingTabItem.id) + ' component' + (onTabCount(deletingTabItem.id) === 1 ? '' : 's') + ' on it' : ''} will be deleted.
          Once you Save, it <strong>cannot be recovered</strong>. Until then, Undo (Ctrl+Z) brings it back.</p>
        <p className="multi-page-delete-note">Formulas that open it, like SCREEN(page, {multiPageName(multiOfDeleting)}, {multiPageTabId(deletingTabItem, multiPageTabs(components, multiOfDeleting.id))}), will stop working. Its number is never reused.</p>
        <div className="multi-page-delete-actions">
          <button type="button" className="btn" autoFocus onClick={() => setDeletingTab('')}>Cancel</button>
          <button type="button" className="btn btn-destructive" onClick={() => { const id = deletingTab; setDeletingTab(''); onDeleteTab(id); }}>Delete tab</button>
        </div>
      </section>
    </div>}
    {adding && onAddPage && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setAdding(false); }}>
      <form className="modal app-page-add-dialog" role="dialog" aria-modal="true" aria-labelledby="ps-add-title"
        onSubmit={event => { event.preventDefault(); if (!newName.trim()) return; setAdding(false); onAddPage(newType, newName.trim()); }}>
        <h2 id="ps-add-title">Add a screen</h2>
        <p>Choose how this screen should open in your app.</p>
        <div className="app-page-add-choices" role="radiogroup" aria-label="Screen type">
          <button type="button" role="radio" aria-checked={newType === 'App Page'} className={newType === 'App Page' ? 'is-chosen' : ''}
            onClick={() => setNewType('App Page')}><strong>App page</strong><small>A full screen in your app</small></button>
          <button type="button" role="radio" aria-checked={newType === 'In-Screen Page'} className={newType === 'In-Screen Page' ? 'is-chosen' : ''}
            onClick={() => setNewType('In-Screen Page')}><strong>Popup</strong><small>An overlay opened from another screen</small></button>
        </div>
        <label className="app-page-add-field"><span>Name</span>
          <input autoFocus required maxLength={80} value={newName} placeholder="e.g. Sales" onChange={event => setNewName(event.target.value)} /></label>
        <label className="app-page-add-field"><span>API name</span>
          <input readOnly tabIndex={-1} value={newApiName} aria-readonly="true" /></label>
        <small className="app-page-add-hint">Made from the name. It never changes after Add, even if you rename the screen; SCREEN formulas use it.</small>
        <div className="app-page-add-actions">
          <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
          <button type="submit" className="btn btn-brand" disabled={!newName.trim() || !newApiName}>Add</button>
        </div>
      </form>
    </div>}
  </aside>;
}
