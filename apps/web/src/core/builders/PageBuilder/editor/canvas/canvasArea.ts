import type { PageComponentMetadata } from '../../../../metadata/Definitions/metadata';
import { containerCanvasSize } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';

/** The area children of a container really have, in canvas units. A MultiPage tab is shorter than
 * its MultiPage when the tab strip shows (and the strip's height depends on its style), so the
 * drawn container is measured; its saved size is the fallback (not drawn yet, tests). */
export function canvasAreaOf(components: PageComponentMetadata[], parentId: string | null,
  page: { canvasWidth: number; canvasHeight: number }, viewport?: HTMLElement | null): { width: number; height: number } {
  if (!parentId) return { width: page.canvasWidth, height: page.canvasHeight };
  const saved = containerCanvasSize(components, parentId);
  const drawn = (id: string) => viewport ? Array.from(viewport.querySelectorAll<HTMLElement>('.free-canvas-component[data-component-id]'))
    .find(node => node.dataset.componentId === id) : undefined;
  let host = drawn(parentId);
  // A tab not drawn yet (just added, or not the open one): the MultiPage's page area.
  if (!host) {
    const tab = components.find(item => item.id === parentId);
    const multiPageId = typeof tab?.properties?.layoutParentId === 'string' ? tab.properties.layoutParentId : '';
    const multiPage = components.find(item => item.id === multiPageId && item.type === 'Custom:smart_multipage');
    host = multiPage ? drawn(multiPage.id)?.querySelector<HTMLElement>('.smart-multipage-page') ?? undefined : undefined;
  }
  // offsetWidth/Height are layout sizes: not changed by the canvas zoom (a CSS transform).
  if (!host || !host.offsetWidth || !host.offsetHeight) return saved;
  return { width: Math.min(saved.width, host.offsetWidth), height: Math.min(saved.height, host.offsetHeight) };
}
