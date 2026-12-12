import type {PageComponentMetadata} from '../../metadata/Definitions/metadata';
import {childrenOf, rawLayoutParentId} from '../../pages/TemplatePageRuntime/pageComponentLayout';

/**
 * Popups of a MultiPage tab (layer). A popup is a Smart Container inside the tab with
 * `layerPopup: true`. It has its own W and H, sits in the middle of its tab and on top of it,
 * and is hidden at run time until a button shows it:
 *   open:  @ThisPage.Popup1.Visible = TRUE
 *   close: @ThisPage.Popup1.Visible = FALSE
 * In the designer only the popup being designed is drawn (see layerPopupInDesign).
 */
type Components = PageComponentMetadata[];
export const LAYER_POPUP_SIZE = {width: 480, height: 360};

export const isLayerPopup = (component: PageComponentMetadata | undefined): boolean =>
  component?.properties?.layerPopup === true;

/** The popups of one tab, in order. */
export function layerPopupsOf(components: Components, tabId: string): Components {
  return childrenOf(components, tabId).filter(isLayerPopup);
}

/** The popup being designed: the selected popup, or the popup that holds the selection. */
export function layerPopupInDesign(components: Components, selectedId?: string | null): PageComponentMetadata | undefined {
  if (!selectedId) return undefined;
  const byId = new Map(components.map(item => [item.id, item]));
  const seen = new Set<string>();
  for (let item = byId.get(selectedId); item && !seen.has(item.id); item = byId.get(rawLayoutParentId(item) ?? '')) {
    seen.add(item.id);
    if (isLayerPopup(item)) return item;
  }
  return undefined;
}

/** "Popup1", "Popup2"... not used by any component name on the page. */
export function nextLayerPopupName(components: Components, taken: Iterable<string> = []): string {
  const used = new Set([...taken].map(name => name.toLowerCase()));
  for (const item of components) {
    for (const name of [item.properties?.navigatorName, item.label]) if (typeof name === 'string') used.add(name.trim().toLowerCase());
  }
  for (let n = 1; ; n++) if (!used.has('popup' + n)) return 'Popup' + n;
}

/** Every popup stays in the middle of its tab and above the tab's other components. */
export function arrangeLayerPopups(components: Components): Components {
  if (!components.some(isLayerPopup)) return components;
  const byId = new Map(components.map(item => [item.id, item]));
  let changed = false;
  const centred = components.map(item => {
    if (!isLayerPopup(item) || !item.position) return item;
    const tab = byId.get(rawLayoutParentId(item) ?? '');
    const area = tab?.position;
    if (!area) return item;
    const width = Math.min(item.position.width, area.width), height = Math.min(item.position.height, area.height);
    const x = Math.max(0, Math.round((area.width - width) / 2)), y = Math.max(0, Math.round((area.height - height) / 2));
    const p = item.position;
    if (p.x === x && p.y === y && p.width === width && p.height === height) return item;
    changed = true;
    return {...item, position: {...p, x, y, width, height}};
  });
  // List order is stacking order: a popup comes after every non-popup of its tab.
  const lastScreenItem = new Map<string, number>();
  centred.forEach((item, index) => {
    const parent = rawLayoutParentId(item);
    if (parent && !isLayerPopup(item)) lastScreenItem.set(parent, index);
  });
  const ordered: Components = [];
  const waiting = new Map<number, Components>();
  centred.forEach((item, index) => {
    const last = lastScreenItem.get(rawLayoutParentId(item) ?? '') ?? -1;
    if (isLayerPopup(item) && last > index) {
      waiting.set(last, [...(waiting.get(last) ?? []), item]);
      changed = true;
      return;
    }
    ordered.push(item, ...(waiting.get(index) ?? []));
  });
  return changed ? ordered : components;
}

/** A new popup for a tab: a white box in the middle, hidden at run time until shown. */
export function newLayerPopup(tab: PageComponentMetadata, name: string, id: string,
  defaults: Record<string, unknown> = {}): PageComponentMetadata {
  const area = tab.position ?? {x: 0, y: 0, width: LAYER_POPUP_SIZE.width, height: LAYER_POPUP_SIZE.height};
  const width = Math.min(LAYER_POPUP_SIZE.width, area.width), height = Math.min(LAYER_POPUP_SIZE.height, area.height);
  return {
    id, type: 'Custom:smart_container', label: name, visible: true, region: tab.region,
    properties: {
      ...defaults,
      navigatorName: name, libraryComponentId: 'smart_container',
      layoutContainer: true, layoutParentId: tab.id, layerPopup: true,
      // Hidden at run time until @ThisPage.<name>.Visible = TRUE.
      visibleFormula: '=FALSE',
      backgroundColor: '#ffffff', radius: 12, borderWidth: 1, borderColor: '#000000'
    },
    position: {x: Math.max(0, Math.round((area.width - width) / 2)), y: Math.max(0, Math.round((area.height - height) / 2)), width, height}
  };
}
