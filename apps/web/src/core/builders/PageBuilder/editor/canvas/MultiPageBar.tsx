import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PageComponentMetadata } from '../../../../metadata/Definitions/metadata';
import { multiPageName, multiPageTabId } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import { multiPageTabs, openMultiPageTab, selectedMultiPage } from '../../multiPageBuilder';
import './MultiPageBar.css';

/** MultiPage bar under the canvas (always in view, above the page bar). With a MultiPage selected
 * (or something inside one) it lists that MultiPage's tabs: click opens a tab to design it,
 * double-click renames it (Enter saves, Esc cancels), + adds a tab. The number on each tab is its
 * id for SCREEN(page, MultiPage, id). The page's layouts (Desktop / Tablet / Mobile / Custom) sit
 * on the right for every page. */
export default function MultiPageBar({ components, selectedId, remembered, layouts, onOpen, onAdd, onRename, onDelete }: {
  components: PageComponentMetadata[];
  selectedId?: string | null;
  remembered: Readonly<Record<string, string>>;
  layouts: ReactNode;
  onOpen: (multiPageId: string, tabId: string) => void;
  onAdd: (multiPageId: string) => void;
  onRename: (tabId: string, name: string) => boolean;
  /** Red × on the open tab: delete the tab and everything on it (asks first). */
  onDelete?: (tabId: string) => void;
}) {
  const multiPage = selectedMultiPage(components, selectedId);
  const tabs = multiPage ? multiPageTabs(components, multiPage.id) : [];
  const open = multiPage ? openMultiPageTab(components, multiPage.id, selectedId, remembered[multiPage.id]) : undefined;
  const [renaming, setRenaming] = useState('');
  const [deleting, setDeleting] = useState('');
  const deletingTab = tabs.find(tab => tab.id === deleting);
  // How many components sit on the tab (shown in the warning).
  const onTab = (tabId: string) => {
    const kids = new Map<string, string[]>();
    for (const item of components) {
      const parent = typeof item.properties?.layoutParentId === 'string' ? item.properties.layoutParentId : '';
      if (parent) kids.set(parent, [...(kids.get(parent) ?? []), item.id]);
    }
    let count = 0; const queue = [...(kids.get(tabId) ?? [])]; const seen = new Set<string>();
    while (queue.length) { const id = queue.pop()!; if (seen.has(id)) continue; seen.add(id); count++; queue.push(...(kids.get(id) ?? [])); }
    return count;
  };
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => { if (renaming) { finished.current = false; input.current?.focus(); input.current?.select(); } }, [renaming]);
  useEffect(() => { if (renaming && !tabs.some(tab => tab.id === renaming)) setRenaming(''); }, [renaming, tabs]);
  const finishRename = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const tab = tabs.find(item => item.id === renaming);
    const name = value?.trim();
    if (tab && name && name !== tab.label && !onRename(tab.id, name)) { finished.current = false; return; }
    setRenaming('');
  };
  return <nav className="multi-page-bar" aria-label="MultiPage tabs">
    <span className="multi-page-bar-title">{multiPage ? multiPageName(multiPage) : 'MultiPage'}</span>
    {multiPage ? <div className="multi-page-bar-tabs" role="tablist">
      {tabs.map(tab => tab.id === renaming
        ? <input key={tab.id} ref={input} className="multi-page-rename" aria-label="Tab name" defaultValue={tab.label}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.key === 'Enter') { event.preventDefault(); finishRename(event.currentTarget.value); }
              else if (event.key === 'Escape') { event.preventDefault(); finishRename(null); }
            }}
            onBlur={event => finishRename(event.currentTarget.value)} />
        : <button key={tab.id} type="button" role="tab" aria-selected={tab.id === open?.id}
            className={'multi-page-tab' + (tab.id === open?.id ? ' is-current' : '')}
            title={tab.label + ' · SCREEN(page, ' + multiPageName(multiPage) + ', ' + multiPageTabId(tab, tabs) + ') · double-click to rename'}
            onClick={() => { setRenaming(''); onOpen(multiPage.id, tab.id); }}
            onDoubleClick={() => { onOpen(multiPage.id, tab.id); setRenaming(tab.id); }}>
            <b>{multiPageTabId(tab, tabs)}</b><span>{tab.label}</span>
            {onDelete && tab.id === open?.id && tabs.length > 1 && <span role="button" tabIndex={0} className="multi-page-delete"
              aria-label={'Delete tab ' + tab.label} title="Delete this tab"
              onClick={event => { event.stopPropagation(); setDeleting(tab.id); }}
              onDoubleClick={event => event.stopPropagation()}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); setDeleting(tab.id); } }}>
              <X size={11} /></span>}
          </button>)}
      <button type="button" className="multi-page-add" aria-label="Add tab" title="Add tab"
        onClick={() => onAdd(multiPage.id)}><Plus size={15} /></button>
    </div> : <span className="multi-page-bar-hint">Select a MultiPage to see its tabs</span>}
    <div className="multi-page-bar-layouts">{layouts}</div>
    {deletingTab && multiPage && onDelete && <div className="modal-backdrop" role="presentation"
      onMouseDown={event => { if (event.target === event.currentTarget) setDeleting(''); }}>
      <section className="modal multi-page-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="multi-page-delete-title">
        <h2 id="multi-page-delete-title">Delete tab "{deletingTab.label}"?</h2>
        <p>The tab{onTab(deletingTab.id) ? ' and the ' + onTab(deletingTab.id) + ' component' + (onTab(deletingTab.id) === 1 ? '' : 's') + ' on it' : ''} will be deleted.
          Once you Save, it <strong>cannot be recovered</strong>. Until then, Undo (Ctrl+Z) brings it back.</p>
        <p className="multi-page-delete-note">Formulas that open it, like SCREEN(page, {multiPageName(multiPage)}, {multiPageTabId(deletingTab, tabs)}), will stop working. Its number is never reused.</p>
        <div className="multi-page-delete-actions">
          <button type="button" className="btn" autoFocus onClick={() => setDeleting('')}>Cancel</button>
          <button type="button" className="btn btn-destructive" onClick={() => { const id = deletingTab.id; setDeleting(''); onDelete(id); }}>Delete tab</button>
        </div>
      </section>
    </div>}
  </nav>;
}
