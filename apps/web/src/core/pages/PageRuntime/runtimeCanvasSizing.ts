import type { CSSProperties } from 'react';
import type { LightningPageMetadata, PageComponentMetadata } from '../../metadata/Definitions/metadata';

/**
 * The published layout fits WIDTH, never height. A long free canvas scrolls
 * instead of shrinking until its cart and labels become unreadable.
 */
export function runtimeCanvasWidthScale(canvasWidth: number, availableWidth: number): number {
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0 || !Number.isFinite(availableWidth) || availableWidth <= 0) return 1;
  return Math.min(1, Math.max(0.01, availableWidth / canvasWidth));
}

export function runtimeCanvasExtraWidth(canvasWidth: number, availableWidth: number): number {
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0 || !Number.isFinite(availableWidth)) return 0;
  return Math.max(0, availableWidth - canvasWidth);
}

/** Widest change treated as a scrollbar appearing or disappearing. */
const SCROLLBAR_STEP = 24;
/**
 * Next measured canvas width, without the scrollbar feedback loop. When a small
 * step is immediately undone (width A -> B -> A within a second), the scaled
 * height is toggling a scrollbar; settle on the narrower width, where the
 * shorter canvas fits and the scrollbar stays away. Real resizes pass through.
 */
export function settleCanvasWidth(
  previous: number, next: number, lastStep: { from: number; at: number } | null, now: number,
  remember: (step: { from: number; at: number } | null) => void,
): number {
  if (Math.abs(previous - next) < .5) return previous;
  const small = Math.abs(previous - next) <= SCROLLBAR_STEP;
  if (small && lastStep && now - lastStep.at < 1000 && Math.abs(lastStep.from - next) < .5) {
    remember({ from: lastStep.from, at: now });
    return Math.min(previous, next);
  }
  remember(small ? { from: previous, at: now } : null);
  return next;
}

type CanvasPage = Pick<LightningPageMetadata, 'canvasWidth' | 'canvasHeight' | 'components'>;

/**
 * Detect a genuine large right column (cart, inspector, panel) rather than
 * making assumptions about a particular app or component API name.
 * Purely visual: stored positions and builder editing remain unchanged.
 */
export function runtimeRightColumnStart(page: CanvasPage): number | null {
  const w = page.canvasWidth, h = page.canvasHeight;
  const column = page.components
    .filter(component => {
      const p = component.position;
      if (!component.visible || component.parentId || !p) return false;
      const gap = w - (p.x + p.width);
      return p.x >= w * .43 && p.width >= w * .16 && p.width <= w * .49
        && p.height >= h * .38 && gap >= -w * .04 && gap <= w * .12;
    })
    .sort((a, b) => (b.position?.height ?? 0) - (a.position?.height ?? 0))[0];
  return column?.position?.x ?? null;
}

/**
 * On a larger monitor, keep right-side controls at the right and let large
 * left-hand surfaces (including dockbars) occupy the added width. Small
 * controls keep their authored pixel sizes: icons and type never stretch.
 *
 * --md-runtime-canvas-extra is zero for equal/smaller screens; the formula
 * therefore reproduces the original saved geometry without a second layout.
 */
export function runtimeResponsiveComponentStyle(
  page: CanvasPage, component: PageComponentMetadata, rightColumnStart: number | null,
): CSSProperties {
  const p = component.position, w = page.canvasWidth;
  if (!p || component.parentId || !Number.isFinite(w) || w <= 0) return {};
  const rightGap = w - (p.x + p.width);
  const coversPage = p.x <= w * .08 && p.width >= w * .8 && rightGap <= w * .12;
  // A component that starts a little left of the right column but mostly lies in
  // it (e.g. a cart overlapping the panel edge) moves with the column: left
  // behind, it ended up over the product grid on wider screens.
  const rightSide = rightColumnStart !== null
    ? (p.x >= rightColumnStart - 12 || p.x + p.width / 2 >= rightColumnStart) && !coversPage
    : p.x >= w * .55 && p.width <= w * .45
      && rightGap >= -w * .03 && rightGap <= w * .09;
  const fillsLeft = rightColumnStart !== null
    && p.x < rightColumnStart - 12
    && p.x <= w * .26 && p.width >= w * .28
    && p.x + p.width >= rightColumnStart - Math.max(64, w * .06);
  const extra = 'var(--md-runtime-canvas-extra, 0px)';
  if (rightSide) return { left: `calc(${p.x}px + ${extra})` };
  // --md-grow-x tells the component how much wider it got, so content with fixed-size items
  // (card grid cards) can share the extra room instead of leaving an empty band.
  if (coversPage || fillsLeft) return { width: `calc(${p.width}px + ${extra})`, '--md-grow-x': extra } as CSSProperties;
  return {};
}

/**
 * Taller screen than the (width-fitted) page: the page fills the extra height too, so no grey
 * band is left under it. Same idea as the extra width: bottom bars (dock, totals) keep to the
 * bottom edge and tall surfaces (product grid, cart panel, background) grow; small controls keep
 * their saved size and place. --md-runtime-canvas-extra-y is 0 when the page already fills the
 * screen, so saved geometry is reproduced exactly.
 */
export function runtimeVerticalComponentStyle(
  page: CanvasPage, component: PageComponentMetadata,
): CSSProperties {
  const p = component.position, h = page.canvasHeight;
  if (!p || component.parentId || !Number.isFinite(h) || h <= 0) return {};
  const bottomGap = h - (p.y + p.height);
  const extra = 'var(--md-runtime-canvas-extra-y, 0px)';
  const tall = p.y <= h * .2 && p.height >= h * .5 && bottomGap <= h * .15;
  if (tall) return { height: `calc(${p.height}px + ${extra})`, '--md-grow-y': extra } as CSSProperties;
  const bottomBar = p.y >= h * .55 && p.height <= h * .45 && bottomGap <= h * .12;
  if (bottomBar) return { top: `calc(${p.y}px + ${extra})` };
  return {};
}

/**
 * Scale for an app screen, like a PowerPoint slide: the whole page fits the screen (width and
 * height), larger or smaller, and is never stretched, so it looks the same on every screen.
 * Spare space is a plain margin. A page much taller than the screen (long forms) fits the width
 * (never enlarged) and scrolls.
 */
/** Most spare height (share of the page height) given to tall surfaces on a taller screen. */
export const MAX_EXTRA_HEIGHT = .25;
export const LONG_PAGE_LIMIT = .45;
export function runtimeAppScreenScale(canvasWidth: number, canvasHeight: number,
  availableWidth: number, availableHeight: number): number {
  const byWidthCapped = runtimeCanvasWidthScale(canvasWidth, availableWidth);
  if (!Number.isFinite(availableHeight) || availableHeight <= 0 || !Number.isFinite(canvasHeight) || canvasHeight <= 0) return byWidthCapped;
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0 || !Number.isFinite(availableWidth) || availableWidth <= 0) return 1;
  const byWidth = availableWidth / canvasWidth, byHeight = availableHeight / canvasHeight;
  if (byHeight < byWidth * LONG_PAGE_LIMIT) return byWidthCapped;
  return Math.max(.01, Math.min(byWidth, byHeight));
}

/** Canvas pixels left over on each side once the page is scaled to the screen (never negative). */
export function runtimeCanvasExtra(canvasWidth: number, canvasHeight: number, scale: number,
  availableWidth: number, availableHeight: number): { x: number; y: number } {
  if (!(scale > 0)) return { x: 0, y: 0 };
  const x = Number.isFinite(availableWidth) ? Math.floor(availableWidth / scale - canvasWidth) : 0;
  const y = Number.isFinite(availableHeight) && availableHeight > 0 ? Math.floor(availableHeight / scale - canvasHeight) : 0;
  // A much taller screen (tablet in portrait) gave all its spare height to the product grid,
  // which became several screens long. Grow at most a quarter of the page; the rest stays below.
  return { x: Math.max(0, x), y: Math.min(Math.max(0, y), Math.floor(canvasHeight * MAX_EXTRA_HEIGHT)) };
}

/**
 * A page built as one Smart MultiPage that covers the page: the MultiPage grows with the spare
 * width/height, so its tab's components follow the same rules as top-level ones, counted inside
 * the MultiPage (right panels move right, the product grid widens). Without this the tab kept
 * its saved pixels and a white band showed beside it on a screen of another shape.
 */
export function runtimeMultiPageChildStyle(page: CanvasPage, child: PageComponentMetadata,
  parentOf: (component: PageComponentMetadata) => string | null): CSSProperties {
  const tabId = parentOf(child);
  const tab = tabId ? page.components.find(item => item.id === tabId) : undefined;
  const multiId = tab ? parentOf(tab) : null;
  const multi = multiId ? page.components.find(item => item.id === multiId) : undefined;
  const p = multi?.position;
  if (!tab || !multi || multi.type !== 'Custom:smart_multipage' || parentOf(multi) || !p) return {};
  if (!('width' in runtimeResponsiveComponentStyle(page, multi, null))) return {};
  const inner: CanvasPage = {
    ...page, canvasWidth: p.width, canvasHeight: p.height,
    components: page.components.filter(item => parentOf(item) === tab.id).map(item => ({ ...item, parentId: undefined })),
  };
  const own = { ...child, parentId: undefined };
  return { ...runtimeResponsiveComponentStyle(inner, own, runtimeRightColumnStart(inner)), ...runtimeVerticalComponentStyle(inner, own) };
}
