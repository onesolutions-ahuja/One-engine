import type { GoInput, GoIssue, GoPage } from '../types.js';
import { issue } from '../types.js';

/** One layout of one page, with the width range it answers to. */
export type GoLayoutEntry = {
  layout: string;
  canvasWidth: number;
  canvasHeight: number;
  fill: string;
  minWidth: number;
  maxWidth: number;
  /** Components the layout draws: 0 means the layout is empty. */
  components: number;
};

export type GoLayoutPlan = {
  /** page api → its layouts, widest device first. */
  pages: Map<string, GoLayoutEntry[]>;
  issues: GoIssue[];
};

const ORDER = ['Desktop', 'Tablet', 'Mobile', 'Phone', 'Custom'];

/**
 * Step 7: how each page fits a screen.
 *   One layout  → that fixed canvas, scaled to fit any screen (ratio kept, centred).
 *   Two or more → picked by width: Mobile < 768, Tablet < 1200, else Desktop; Custom answers
 *                 inside its own min/max width. Each one is scaled to fit. No device is blocked.
 *   A layout with no components is never picked when another layout has some: the width
 *   rule alone rendered the app blank below 1200px, because most SmartTill pages have
 *   components only in Custom while Tablet is empty.
 */
export function planLayouts(input: GoInput): GoLayoutPlan {
  const pages = new Map<string, GoLayoutEntry[]>();
  const issues: GoIssue[] = [];
  for (const page of input.pages) {
    const list = pages.get(page.pageApi) ?? [];
    list.push({
      layout: page.layout,
      canvasWidth: page.canvasWidth,
      canvasHeight: page.canvasHeight,
      fill: page.canvasFillColor,
      minWidth: page.customTargetMinWidth,
      maxWidth: page.customTargetMaxWidth,
      components: page.components.length
    });
    pages.set(page.pageApi, list);
  }
  for (const [apiName, list] of pages) {
    list.sort((a, b) => ORDER.indexOf(a.layout) - ORDER.indexOf(b.layout));
    if (list.length > 1 && !list.some(entry => entry.layout !== 'Custom'))
      issues.push(issue('layout.only-custom', apiName,
        'This page only has a Custom layout: it is used on every screen width.'));
    // An empty layout next to one with components: the width rule would pick the
    // empty one and the app would render blank, so the picker falls back to a
    // layout that has components instead. Say so here, where the plan is made.
    if (list.some(entry => entry.components === 0) && list.some(entry => entry.components > 0))
      issues.push(issue('layout.empty-fallback', apiName,
        'A layout of this page has no components (' + list.filter(entry => entry.components === 0)
        .map(entry => entry.layout).join(', ') + '); the picker falls back to a layout that has some.'));
    pages.set(apiName, list);
  }
  return { pages, issues };
}

/** Which layout answers a screen width: the one layout, or the closest one that exists.
 * `counts` is the components each layout draws. A layout with no components is never
 * picked while another has some: Custom first, then Desktop, then the fullest layout.
 * Without counts the width rule alone decides, as before. */
export function pickLayout(
  available: readonly string[], width: number, customMin = 320, customMax = 10000,
  counts?: Readonly<Record<string, number>>): string {
  const has = (name: string) => available.includes(name);
  if (available.length <= 1) return available[0] ?? 'Desktop';
  const mobile = width < 768;
  const tablet = width < 1200;
  let picked: string;
  if (mobile && has('Mobile')) picked = 'Mobile';
  else if (mobile && has('Phone')) picked = 'Phone';
  else if (tablet && has('Tablet')) picked = 'Tablet';
  else if (width >= customMin && width <= customMax && has('Custom')) picked = 'Custom';
  else if (has('Desktop')) picked = 'Desktop';
  else if (tablet && has('Phone')) picked = 'Phone';
  else picked = available[0] ?? 'Desktop';
  if (!counts || (counts[picked] ?? 1) > 0) return picked;
  // The width rule picked an empty layout: fall back to one with components.
  const withComponents = available.filter(name => (counts[name] ?? 0) > 0);
  if (!withComponents.length) return picked;
  if (withComponents.includes('Custom')) return 'Custom';
  if (withComponents.includes('Desktop')) return 'Desktop';
  return withComponents.reduce((best, name) =>
    (counts[name] ?? 0) > (counts[best] ?? 0) ? name : best, withComponents[0]!);
}

/** src/layouts/pickLayout.ts: the width rule, and the hook a page uses to pick its own layout. */
export function layoutSource(): string {
  return `import { useEffect, useState } from 'react';

/** Which layout answers a screen width: one layout is always used, more are picked by width.
 * counts is the components each layout draws: a layout with no components is never picked
 * while another has some (Custom first, then Desktop, then the fullest), so the app never
 * renders blank on a width whose layout is empty. */
export function pickLayout(available: readonly string[], width: number, customMin = 320, customMax = 10000, counts?: Readonly<Record<string, number>>): string {
  const has = (name: string) => available.includes(name);
  if (available.length <= 1) return available[0] ?? 'Desktop';
  const mobile = width < 768;
  const tablet = width < 1200;
  let picked: string;
  if (mobile && has('Mobile')) picked = 'Mobile';
  else if (mobile && has('Phone')) picked = 'Phone';
  else if (tablet && has('Tablet')) picked = 'Tablet';
  else if (width >= customMin && width <= customMax && has('Custom')) picked = 'Custom';
  else if (has('Desktop')) picked = 'Desktop';
  else if (tablet && has('Phone')) picked = 'Phone';
  else picked = available[0] ?? 'Desktop';
  if (!counts || (counts[picked] ?? 1) > 0) return picked;
  // The width rule picked an empty layout: fall back to one with components.
  const withComponents = available.filter((name) => (counts[name] ?? 0) > 0);
  if (!withComponents.length) return picked;
  if (withComponents.includes('Custom')) return 'Custom';
  if (withComponents.includes('Desktop')) return 'Desktop';
  return withComponents.reduce((best, name) => (counts[name] ?? 0) > (counts[best] ?? 0) ? name : best, withComponents[0]!);
}

/** The layout to draw right now; a resize only changes it when another width band is reached. */
export function useLayout(available: readonly string[], customMin = 320, customMax = 10000, counts?: Readonly<Record<string, number>>): string {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? customMin : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return pickLayout(available, width, customMin, customMax, counts);
}
`;
}

/** The custom width range of a page, taken from its Custom layout when it has one. */
export function customRange(pages: readonly GoPage[]): { min: number; max: number } {
  const custom = pages.find(page => page.layout === 'Custom');
  return { min: custom?.customTargetMinWidth ?? 320, max: custom?.customTargetMaxWidth ?? 10000 };
}
