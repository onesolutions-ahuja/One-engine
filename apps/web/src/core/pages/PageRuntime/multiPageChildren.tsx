import React from 'react';
import type {PageComponentMetadata} from '../../metadata/Definitions/metadata';
import {childrenOf, isSelfOrDescendant, multiPageKey, multiPageName, multiPageTabId} from '../TemplatePageRuntime/pageComponentLayout';
import {OPENED_AGAIN, type ScreenTabRequests} from './multiPageScreens';
import {standsStill, TabPage} from './keptTabs';

/** Smart MultiPage reads which child is which page from these wrappers (display: contents,
 * so layout is unchanged). Other containers get their children untouched.
 * `live` (an open page, not the designer): is this component drawn by the page's compiled runtime?
 * Then its tab can stay as it is while another is open (keptTabs.tsx).
 * `popup`: opened for one tab, so its other tabs are built when they open.
 * `screenTabs`: tabs SCREEN(page, MultiPage, n) asked for, keyed by MultiPage name (lower case). */
export function multiPageChildren(parent: PageComponentMetadata, children: PageComponentMetadata[],
  nodes: React.ReactNode[], all: PageComponentMetadata[], selectedId?: string | null, openId?: string,
  screenTabs?: ScreenTabRequests, live?: (component: PageComponentMetadata) => boolean, popup = false): React.ReactNode[] {
  if (parent.type !== 'Custom:smart_multipage') return nodes;
  // Designer: one tab is marked open (the one holding the selection, else openId).
  const open = children.find(child => isSelfOrDescendant(all, child.id, selectedId))?.id ?? openId;
  const tabs = childrenOf(all, parent.id);
  const asked = screenTabs?.[multiPageName(parent).toLowerCase()];
  const keeps = (component: PageComponentMetadata): boolean => standsStill(component.type) && live!(component)
    && childrenOf(all, component.id).every(keeps);
  return children.map((child, index) => {
    const names = {
      'data-page-key': multiPageKey(child), 'data-page-label': child.label,
      'data-page-icon': typeof child.properties?.pageIcon === 'string' && child.properties.pageIcon ? child.properties.pageIcon : undefined,
      'data-page-requested': asked && asked.tab === multiPageTabId(child, tabs) ? String(asked.n) : undefined,
      'data-page-again': screenTabs?.[OPENED_AGAIN] ? String(screenTabs[OPENED_AGAIN].n) : undefined,
      'data-page-alone': popup && asked ? 'true' : undefined,
      'data-page-selected': child.id === open ? 'true' : undefined};
    return live && keeps(child) ? <TabPage key={child.id} {...names}>{nodes[index]}</TabPage>
      : <div key={child.id} style={{display: 'contents'}} {...names}>{nodes[index]}</div>;
  });
}
