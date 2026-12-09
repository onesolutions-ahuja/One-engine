/**
 * Absolute positions -> a real layout.
 *
 * A screen is designed by dragging boxes. Two boxes next to each other are a row, two
 * boxes above each other are a column, and the empty space between them is the flex
 * `gap`. A page with several rows is a column of rows; boxes grouped inside a container
 * are arranged the same way, one level deeper. Only boxes that really sit on top of
 * each other (a popup, a badge over a picture) stay absolutely positioned.
 *
 * The result is a tree a page can render as nested flex boxes:
 *
 *   row      display:flex; flex-direction:row; gap:<gap>px
 *   column   display:flex; flex-direction:column; gap:<gap>px
 *   overlay  position:relative; its children position:absolute at their own place
 *   component  <Component …>{children}</Component>
 */
import type {PageComponentLike} from '../source/generatePageSource.js';
import {componentId, propsOf} from '../source/generatePageCss.js';
import {baseType, isOverlayType} from './tags.js';

export type Bounds = {x: number; y: number; width: number; height: number};

export type LayoutLeaf = {
  kind: 'component';
  component: PageComponentLike;
  bounds: Bounds;
  /** Drawn on top of its siblings at its own place (inside an overlay). */
  absolute: boolean;
  /** The boxes this component holds (a container, a tab panel). */
  children: LayoutNode[];
};

export type LayoutBox = {
  kind: 'row' | 'column';
  bounds: Bounds;
  /** The empty space between the boxes, in pixels. */
  gap: number;
  children: LayoutNode[];
};

export type LayoutOverlay = {
  kind: 'overlay';
  bounds: Bounds;
  children: LayoutNode[];
};

/**
 * The panels of one MultiPage: the tabs sit on top of each other in the design, and the
 * MultiPage draws one of them, so they are kept in tab order and never stacked.
 */
export type LayoutPanels = {
  kind: 'panels';
  bounds: Bounds;
  children: LayoutNode[];
};

/**
 * A designed page: every box at the top level sits at the place it was drawn. It is drawn as a
 * fragment (the page itself is the canvas), never as a wrapper: an overlay is a popup or a dock.
 */
export type LayoutCanvas = {kind: 'canvas'; bounds: Bounds; children: LayoutNode[]};

export type LayoutNode = LayoutLeaf | LayoutBox | LayoutOverlay | LayoutPanels | LayoutCanvas;

/** One box as it is arranged: its component and where it sits. */
type Item = {component: PageComponentLike; bounds: Bounds};

/** Two boxes covering this much of the smaller one sit on top of each other. */
export const OVERLAP_RATIO = 0.6;
/** A gap wider than this is a real split between groups of boxes. */
const SPLIT_GAP = 1;
/** The largest gap a layout will ask for (a very wide space is written as a spacer). */
const MAX_GAP = 240;

const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export function boundsOf(component: PageComponentLike): Bounds {
  const position = component.position && typeof component.position === 'object'
    ? component.position as Record<string, unknown> : {};
  return {
    x: number(position.x),
    y: number(position.y),
    width: Math.max(0, number(position.width)),
    height: Math.max(0, number(position.height)),
  };
}

const right = (b: Bounds): number => b.x + b.width;
const bottom = (b: Bounds): number => b.y + b.height;

/** How much of the smaller box the two share (0 … 1). */
export function overlapRatio(a: Bounds, b: Bounds): number {
  const width = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const height = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const smaller = Math.min(a.width * a.height, b.width * b.height);
  return smaller > 0 ? (width * height) / smaller : 0;
}

const union = (bounds: readonly Bounds[]): Bounds => {
  const x = Math.min(...bounds.map(b => b.x));
  const y = Math.min(...bounds.map(b => b.y));
  const end = Math.max(...bounds.map(right));
  const stop = Math.max(...bounds.map(bottom));
  return {x, y, width: Math.max(0, end - x), height: Math.max(0, stop - y)};
};

const startOn = (b: Bounds, axis: 'x' | 'y'): number => (axis === 'x' ? b.x : b.y);
const endOn = (b: Bounds, axis: 'x' | 'y'): number => (axis === 'x' ? right(b) : bottom(b));

/** Split boxes into groups separated by a real gap along one axis (1 group = no gap). */
function splitByGap(items: readonly Item[], axis: 'x' | 'y', other: 'x' | 'y'): Item[][] {
  const sorted = [...items].sort((a, b) => startOn(a.bounds, axis) - startOn(b.bounds, axis)
    || startOn(a.bounds, other) - startOn(b.bounds, other));
  const groups: Item[][] = [];
  let group: Item[] = [];
  let reach = Number.NEGATIVE_INFINITY;
  for (const item of sorted) {
    const start = startOn(item.bounds, axis);
    if (group.length && start > reach + SPLIT_GAP) {
      groups.push(group);
      group = [];
      reach = Number.NEGATIVE_INFINITY;
    }
    group.push(item);
    reach = Math.max(reach, endOn(item.bounds, axis));
  }
  if (group.length) groups.push(group);
  return groups;
}

/** The gap a row or column asks for: the middle of the spaces it found. */
function gapOf(nodes: readonly LayoutNode[], axis: 'x' | 'y'): number {
  const ordered = [...nodes].sort((a, b) => startOn(a.bounds, axis) - startOn(b.bounds, axis));
  const gaps: number[] = [];
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1]!.bounds;
    const current = ordered[index]!.bounds;
    gaps.push(Math.round(startOn(current, axis) - endOn(previous, axis)));
  }
  const positive = gaps.filter(gap => gap > 0).sort((a, b) => a - b);
  const middle = positive.length ? positive[Math.floor(positive.length / 2)]! : 0;
  return Math.max(0, Math.min(MAX_GAP, middle));
}

/** Several boxes side by side (or one under another). */
function line(kind: 'row' | 'column', nodes: LayoutNode[]): LayoutBox {
  const axis = kind === 'row' ? 'x' : 'y';
  const children = [...nodes].sort((a, b) => startOn(a.bounds, axis) - startOn(b.bounds, axis));
  return {kind, bounds: union(children.map(node => node.bounds)), gap: gapOf(children, axis), children};
}

const isPopup = (component: PageComponentLike): boolean => isOverlayType(String(component.type ?? ''))
  || propsOf(component).pageLayer === 'popup'
  || propsOf(component).overlay === true
  || component.region === 'popup';

/** Boxes that sit on top of each other keep their own place. */
function stack(nodes: LayoutNode[]): LayoutOverlay {
  return {
    kind: 'overlay',
    bounds: union(nodes.map(node => node.bounds)),
    children: nodes.map(node => (node.kind === 'component' ? {...node, absolute: true} : node)),
  };
}

const anyOverlap = (items: readonly Item[]): boolean => items.some((item, index) =>
  items.some((other, at) => at > index && overlapRatio(item.bounds, other.bounds) >= OVERLAP_RATIO));

const area = (b: Bounds): number => Math.max(0, b.width) * Math.max(0, b.height);

/** A type's plain name: `Custom:smart_container` -> `container`, `smart_container` -> `container`. */
const plainType = (component: PageComponentLike): string =>
  String(component.type ?? '').replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
/** A container holds other boxes: it is part of the flow, never something drawn over it. */
const isContainer = (component: PageComponentLike): boolean => plainType(component) === 'container';
/** A MultiPage is the screen the tabs are drawn on: the rest of the page may sit over it. */
const isSurface = (component: PageComponentLike): boolean => plainType(component) === 'multipage';
/** A box that holds other boxes: it is part of the flow, never something drawn over it. */
const holdsChildren = (component: PageComponentLike): boolean =>
  ['container', 'multipage', 'popup'].includes(plainType(component));

/** How much of a box lies inside another one (0 … 1). */
export function containedRatio(inner: Bounds, outer: Bounds): number {
  const width = Math.min(right(inner), right(outer)) - Math.max(inner.x, outer.x);
  const height = Math.min(bottom(inner), bottom(outer)) - Math.max(inner.y, outer.y);
  if (width <= 0 || height <= 0) return 0;
  const own = area(inner);
  return own > 0 ? (width * height) / own : 0;
}

/** A box drawn inside a container's area belongs to it, whatever its saved parent says. */
const sitsInside = (inner: Bounds, outer: Bounds): boolean =>
  area(outer) > area(inner) * 1.0001 && containedRatio(inner, outer) >= 0.8;

/** A small box pinned over a much bigger one: a badge, a picture's caption, a status chip. */
function hasBadge(items: readonly Item[]): boolean {
  return items.some((item, index) => items.some((other, at) => {
    if (at <= index || overlapRatio(item.bounds, other.bounds) < OVERLAP_RATIO) return false;
    const big = Math.max(area(item.bounds), area(other.bounds));
    const small = Math.min(area(item.bounds), area(other.bounds));
    return big > 0 && small / big < 0.4;
  }));
}

/** A MultiPage's tab panel: the design puts every tab at the same place on purpose. */
const panelIndex = (item: Item): number | null => {
  const value = propsOf(item.component).pageIndex;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
};
const allPanels = (items: readonly Item[]): boolean => items.length > 0
  && items.every(item => panelIndex(item) !== null);

/**
 * Arrange one group of sibling boxes.
 *
 * Order matters: rows first when a page is a grid (a shop's tiles are rows of tiles), and
 * columns first when a page is a sidebar next to content. The axis that splits the group
 * into fewer lines wins, which is what a person reading the screen sees.
 */
function arrange(items: Item[], leafOf: (item: Item, absolute: boolean) => LayoutLeaf): LayoutNode {
  if (items.length === 1) return leafOf(items[0]!, false);
  // The tabs of one MultiPage: one child per tab, in tab order, drawn one at a time.
  if (allPanels(items)) {
    const panels = [...items].sort((a, b) => panelIndex(a)! - panelIndex(b)!)
      .map(item => leafOf(item, false));
    return {kind: 'panels', bounds: union(panels.map(node => node.bounds)), children: panels};
  }
  // Boxes that cover each other are drawn on top of each other only when one of them floats:
  // a popup or a dock, or a small box pinned over a bigger one (a badge over a picture).
  // Two blocks of the same size are a container over a container: they are laid out.
  if (anyOverlap(items) && !items.some(item => holdsChildren(item.component))
   && (items.some(item => isPopup(item.component)) || hasBadge(items)))
    return stack(items.map(item => leafOf(item, true)));
  const rows = splitByGap(items, 'y', 'x');
  const columns = splitByGap(items, 'x', 'y');
  if (rows.length > 1 && columns.length > 1) {
    return rows.length <= columns.length
      ? line('column', rows.map(row => arrange(row, leafOf)))
      : line('row', columns.map(column => arrange(column, leafOf)));
  }
  if (rows.length > 1) return line('column', rows.map(row => arrange(row, leafOf)));
  if (columns.length > 1) return line('row', columns.map(column => arrange(column, leafOf)));
  // Boxes that touch: one line when they share a height, otherwise one under another.
  const first = items[0]!.bounds;
  const sameLine = items.every(item => overlapRatio({...first, x: 0, width: 1}, {...item.bounds, x: 0, width: 1}) > 0);
  return sameLine ? line('row', items.map(item => leafOf(item, false)))
    : line('column', items.map(item => leafOf(item, false)));
}

/** The boxes a component holds, from their `layoutParentId` and from where they are drawn. */
function childrenOf(components: readonly PageComponentLike[]): {roots: PageComponentLike[]; byParent: Map<string, PageComponentLike[]>} {
  const byId = new Map<string, PageComponentLike>();
  for (const component of components) {
    const id = componentId(component);
    if (id && !byId.has(id)) byId.set(id, component);
  }
  const inside = (id: string, parent: string, parentOf: ReadonlyMap<string, string>): boolean => {
    const seen = new Set<string>();
    for (let at = parent; at && !seen.has(at);) {
      if (at === id) return true;
      seen.add(at);
      at = parentOf.get(at) ?? '';
    }
    return false;
  };
  // The saved parent first: a container keeps the children the design gave it.
  const parentOf = new Map<string, string>();
  for (const component of components) {
    const parent = propsOf(component).layoutParentId;
    const id = componentId(component);
    if (typeof parent === 'string' && parent !== id && byId.has(parent)
     && !inside(id, parent, parentOf)) parentOf.set(id, parent);
    else parentOf.set(id, '');
  }
  const panelOf = (component: PageComponentLike): boolean =>
    panelIndex({component, bounds: boundsOf(component)}) !== null;
  /**
   * A box drawn over a container's area is that container's child, even when the design saved
   * no `layoutParentId` for it: the cart sits on the sale panel, the pay/hold/discount buttons
   * sit on the cart's panel. Its own place says which box holds it.
   */
  for (let round = 0; round < 8; round++) {
    let moved = false;
    for (const component of components) {
      const id = componentId(component);
      if (!id || panelOf(component) || isSurface(component) || isPopup(component)) continue;
      const parent = parentOf.get(id) ?? '';
      for (const holder of components) {
        const holderId = componentId(holder);
        if (!holderId || holderId === id || !isContainer(holder) || panelOf(holder)) continue;
        // Only a sibling can adopt: a box is arranged among the boxes it was drawn with.
        if ((parentOf.get(holderId) ?? '') !== parent) continue;
        if (inside(holderId, id, parentOf)) continue;
        if (!sitsInside(boundsOf(component), boundsOf(holder))) continue;
        parentOf.set(id, holderId);
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  const roots: PageComponentLike[] = [];
  const byParent = new Map<string, PageComponentLike[]>();
  for (const component of components) {
    const parent = parentOf.get(componentId(component)) ?? '';
    if (parent && byId.has(parent)
     && !inside(componentId(component), parent, parentOf)) {
      byParent.set(parent, [...(byParent.get(parent) ?? []), component]);
    } else roots.push(component);
  }
  return {roots, byParent};
}

/**
 * On a designed canvas a stack is a fragment too: its boxes keep their own place, and their
 * place is the page's own (an overlay's inset: 0 changed nothing but the wrapper).
 */
const flatten = (node: LayoutNode): LayoutNode => {
  if (node.kind === 'canvas')
    return {kind: 'canvas', bounds: node.bounds, children: node.children.map(flatten)};
  if (node.kind === 'overlay')
    return {kind: 'canvas', bounds: node.bounds, children: node.children.map(flatten)};
  if (node.kind === 'component')
    return {...node, children: node.children.map(flatten)};
  if (node.kind === 'panels')
    return {kind: 'panels', bounds: node.bounds, children: node.children.map(flatten)};
  return {...node, children: node.children.map(flatten)};
};

/**
 * One screen -> its layout tree.
 *
 * A component with children (a container, a tab panel) carries their arrangement in
 * `children`, so the page can render `<Component>{children}</Component>` without any
 * reference to coordinates. Popups are collected in one overlay at the end.
 */
export function layoutTree(components: PageComponentLike[], designWidth = 0): LayoutNode[] {
  const list = (Array.isArray(components) ? components : [])
    .filter((component): component is PageComponentLike => Boolean(component) && typeof component === 'object');
  const {roots, byParent} = childrenOf(list);
  const gathered = new Map<string, LayoutNode[]>();
  const leafOf = (item: Item, absolute: boolean): LayoutLeaf => {
    const id = componentId(item.component);
    let children = id ? gathered.get(id) : undefined;
    if (!children) {
      const inside = id ? byParent.get(id) ?? [] : [];
      children = inside.length ? [arrange(inside.map(component => ({component, bounds: boundsOf(component)})), leafOf)] : [];
      if (id) gathered.set(id, children);
    }
    return {kind: 'component', component: item.component, bounds: item.bounds, absolute, children};
  };
  const flow: Item[] = [];
  const overlays: LayoutNode[] = [];
  const floating: LayoutNode[] = [];
  // A designed page is a canvas: every box at the top level keeps the place it was drawn at, so
  // the clock, the logo, the dock and the navigation sit on the bottom bar instead of flowing
  // into a row beside the whole screen.
  if (designWidth > 0) return designedTree(list);
  // A MultiPage is the screen; a box drawn over it keeps its own place, never a row beside it.
  const surfaces = roots.filter(isSurface).map(component => boundsOf(component));
  for (const component of roots) {
    const item = {component, bounds: boundsOf(component)};
    if (isPopup(component)) floating.push(leafOf(item, true));
    else if (isSurface(component)) flow.push(item);
    else if (surfaces.some(surface => area(surface) > area(item.bounds)
     && overlapRatio(surface, item.bounds) > 0))
      floating.push(leafOf(item, true));
    else flow.push(item);
  }
  if (flow.length) overlays.push(arrange(flow, leafOf));
  if (floating.length) overlays.push(stack(floating));
  return overlays;
}

/** The design canvas a page was drawn on: every size is a share of it. */
export type DesignCanvas = {width?: number; height?: number};

/**
 * Every box keeps the size it was designed with, as a share of the box that holds it: its
 * width is `designed width / the design width it sits in`, and the designed width:height
 * ratio keeps its height in step. The design therefore scales with the screen instead of
 * being dropped, so a 1920-wide design fills a 1920-wide till and shrinks on a smaller one.
 *
 * A box drawn at its own place (a popup, a dock) already has its size in `absoluteRules`.
 */
export function sizeRules(nodes: readonly LayoutNode[],
 classes: ReadonlyMap<PageComponentLike, string>, canvas: DesignCanvas = {}): string[] {
 const rules: string[] = [];
 // The page's canvas is the design width; a page that does not say falls back to its boxes.
 const edges = nodes.map(node => right(node.bounds));
 const designWidth = canvas.width && canvas.width > 0 ? canvas.width : Math.max(0, ...edges);
 const place = (node: LayoutNode, available: number): void => {
  if (node.kind === 'component') {
   const name = classes.get(node.component);
   const b = node.bounds;
   const base = available > 0 ? available : designWidth;
   if (name && !node.absolute && b.width > 0 && base > 0) {
    // A width that is part of its parent, and the designed ratio for the height.
    const share = Math.round((b.width / base) * 10000) / 100;
    const size = ['width: ' + share + '%'];
    if (b.height > 0) size.push('aspect-ratio: ' + Math.round(b.width) + ' / ' + Math.round(b.height));
    rules.push('.' + name + ' { ' + size.join('; ') + '; }');
   }
   // The boxes it holds are sized against its own designed width.
   const inside = b.width > 0 ? b.width : available;
   node.children.forEach(child => place(child, inside));
   return;
  }
  // A row, a column, a panel or an overlay fills the space it is given: the boxes it holds
  // are still sized against the design width of the box around it.
  node.children.forEach(child => place(child, available));
 };
 nodes.forEach(node => place(node, designWidth));
 return rules;
}

/**
 * The CSS rules that place the boxes drawn on top of the page: each floating component sits at
 * its own place, with its own class, so page.css says where it is and a developer can change it.
 */
export function absoluteRules(nodes: readonly LayoutNode[],
 classes: ReadonlyMap<PageComponentLike, string>, designWidth = 0): string[] {
 const rules: string[] = [];
 // Design pixels: the app scales the whole page to the screen at once (zoom).
 const sized = (px: number): string => {
  const n = Math.round(px);
  // Design pixels: the app scales the whole page to the screen at once (zoom).
  void designWidth;
  return n + 'px';
 };
 const place = (node: LayoutLeaf): void => {
  const name = classes.get(node.component);
  if (!node.absolute || !name) return;
  const b = node.bounds;
  rules.push('.' + name + ' { position: absolute; left: ' + sized(b.x) + '; top: '
   + sized(b.y) + '; width: ' + sized(b.width) + '; height: '
   + sized(b.height) + '; }');
 };
 const walk = (node: LayoutNode): void => {
  if (node.kind === 'component') {
   place(node);
   node.children.forEach(walk);
   return;
  }
  // A tab of a MultiPage fills it, whatever place the tab container was saved with: its own
  // boxes are placed from the tab's corner, as Page Builder draws them.
  if (node.kind === 'panels')
   for (const child of node.children) {
    const name = child.kind === 'component' ? classes.get(child.component) : undefined;
    if (name) rules.push('.' + name + ' { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }');
   }
  node.children.forEach(walk);
 };
 nodes.forEach(walk);
 return rules;
}

/**
 * A designed page exactly as Page Builder draws it: each box sits in the parent the design saved
 * for it (`layoutParentId`), at its saved place and size inside that parent. Nothing is guessed
 * from where boxes happen to sit and nothing flows into rows, so nothing moves, wraps or overlaps
 * that did not in the design. A MultiPage's tabs are drawn one at a time and each fills it.
 */
function designedTree(components: readonly PageComponentLike[]): LayoutNode[] {
  const byId = new Map<string, PageComponentLike>();
  for (const component of components) {
    const id = componentId(component);
    if (id && !byId.has(id)) byId.set(id, component);
  }
  const parentOf = (component: PageComponentLike): string => {
    const parent = propsOf(component).layoutParentId;
    const id = componentId(component);
    if (typeof parent !== 'string' || parent === id || !byId.has(parent)) return '';
    // A loop in saved parents puts the box on the page.
    const seen = new Set<string>([id]);
    for (let at: string = parent; at;) {
      if (seen.has(at)) return '';
      seen.add(at);
      const next = propsOf(byId.get(at)!).layoutParentId;
      at = typeof next === 'string' && byId.has(next) ? next : '';
    }
    return parent;
  };
  const kids = new Map<string, PageComponentLike[]>();
  const roots: PageComponentLike[] = [];
  for (const component of components) {
    const parent = parentOf(component);
    if (parent) kids.set(parent, [...(kids.get(parent) ?? []), component]);
    else roots.push(component);
  }
  const leaf = (component: PageComponentLike, absolute: boolean): LayoutLeaf => {
    const inside = kids.get(componentId(component)) ?? [];
    let children: LayoutNode[] = [];
    if (isSurface(component)) {
      const tabs = inside.filter(child => panelIndex({component: child, bounds: boundsOf(child)}) !== null)
        .sort((a, b) => panelIndex({component: a, bounds: boundsOf(a)})! - panelIndex({component: b, bounds: boundsOf(b)})!);
      const others = inside.filter(child => !tabs.includes(child));
      if (tabs.length) {
        const panels = tabs.map(tab => leaf(tab, false));
        children.push({kind: 'panels', bounds: union(panels.map(node => node.bounds)), children: panels});
      }
      children.push(...others.map(child => leaf(child, true)));
    } else children = inside.map(child => leaf(child, true));
    return {kind: 'component', component, bounds: boundsOf(component), absolute, children};
  };
  const placed = roots.map(component => leaf(component, true));
  return [{kind: 'canvas', bounds: union(placed.map(node => node.bounds)), children: placed}];
}

/** Every component of a layout tree, in drawing order. */
export function layoutComponents(nodes: readonly LayoutNode[]): PageComponentLike[] {
  const out: PageComponentLike[] = [];
  const walk = (node: LayoutNode): void => {
    if (node.kind === 'component') {
      out.push(node.component);
      node.children.forEach(walk);
      return;
    }
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}
