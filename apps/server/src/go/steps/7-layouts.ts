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
      maxWidth: page.customTargetMaxWidth
    });
    pages.set(page.pageApi, list);
  }
  for (const [apiName, list] of pages) {
    list.sort((a, b) => ORDER.indexOf(a.layout) - ORDER.indexOf(b.layout));
    if (list.length > 1 && !list.some(entry => entry.layout !== 'Custom'))
      issues.push(issue('layout.only-custom', apiName,
        'This page only has a Custom layout: it is used on every screen width.'));
    pages.set(apiName, list);
  }
  return { pages, issues };
}

/** Which layout answers a screen width: the one layout, or the closest one that exists. */
export function pickLayout(
  available: readonly string[], width: number, customMin = 320, customMax = 10000): string {
  const has = (name: string) => available.includes(name);
  if (available.length <= 1) return available[0] ?? 'Desktop';
  const mobile = width < 768;
  const tablet = width < 1200;
  if (mobile && has('Mobile')) return 'Mobile';
  if (mobile && has('Phone')) return 'Phone';
  if (tablet && has('Tablet')) return 'Tablet';
  if (width >= customMin && width <= customMax && has('Custom')) return 'Custom';
  if (has('Desktop')) return 'Desktop';
  if (tablet && has('Phone')) return 'Phone';
  return available[0] ?? 'Desktop';
}

/** src/layouts/pickLayout.ts: the width rule, and the hook a page uses to pick its own layout. */
export function layoutSource(): string {
  return `import { useEffect, useState } from 'react';

/** Which layout answers a screen width: one layout is always used, more are picked by width. */
export function pickLayout(available: readonly string[], width: number, customMin = 320, customMax = 10000): string {
  const has = (name: string) => available.includes(name);
  if (available.length <= 1) return available[0] ?? 'Desktop';
  const mobile = width < 768;
  const tablet = width < 1200;
  if (mobile && has('Mobile')) return 'Mobile';
  if (mobile && has('Phone')) return 'Phone';
  if (tablet && has('Tablet')) return 'Tablet';
  if (width >= customMin && width <= customMax && has('Custom')) return 'Custom';
  if (has('Desktop')) return 'Desktop';
  if (tablet && has('Phone')) return 'Phone';
  return available[0] ?? 'Desktop';
}

/** The layout to draw right now; a resize only changes it when another width band is reached. */
export function useLayout(available: readonly string[], customMin = 320, customMax = 10000): string {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? customMin : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return pickLayout(available, width, customMin, customMax);
}
`;
}

/** The custom width range of a page, taken from its Custom layout when it has one. */
export function customRange(pages: readonly GoPage[]): { min: number; max: number } {
  const custom = pages.find(page => page.layout === 'Custom');
  return { min: custom?.customTargetMinWidth ?? 320, max: custom?.customTargetMaxWidth ?? 10000 };
}
