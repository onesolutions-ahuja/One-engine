/**
 * The icons this app draws. When an app is generated, Go replaces the empty list below with exactly the icons
 * the design uses, copied from the Page Builder's icon library (lucide, ISC licence), so the app has no icon
 * package and works offline.
 */
export type IconShape = { body: string; strokeWidth?: number };

export const ICONS: Record<string, IconShape> = {};

/** The icon of a name ("Calculator" or "calculator"), or undefined when the app does not have it. */
export function findIcon(name: unknown): IconShape | undefined {
  const text = String(name ?? '').trim();
  return ICONS[text] ?? ICONS[text.toLowerCase()];
}
