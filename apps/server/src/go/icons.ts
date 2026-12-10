/**
 * The icons an app draws. The builder's icon library (icon-library.ts, built from
 * apps/web/public/smart-icons) is far bigger than any one app needs, so the converter finds the icon names
 * the design uses and copies exactly those into the app (src/components/icons.ts): the app needs no icon package
 * and no network, and a new icon the design uses later is simply one more entry the next time it is converted.
 */
import type { GoInput } from './types.js';
import { GO_ICON_LIBRARY } from './icon-library.js';

/** The icon of the library a name means ("Calculator" and "calculator" are one), or undefined. */
export function libraryIcon(name: unknown): string | undefined {
  const text = String(name ?? '').trim();
  if (!text || text.toLowerCase().startsWith('shape:')) return undefined;
  if (GO_ICON_LIBRARY[text]) return text;
  const lower = text.toLowerCase();
  return GO_ICON_LIBRARY[lower] ? lower : undefined;
}

/** The icon an Icon component shows when its iconId is not in the library: the builder draws a house. */
export const FALLBACK_ICON = 'house';

/** Every icon of the library the design draws, sorted: a button's shapeId, an Icon's iconId, a dock's items. */
export function usedIcons(input: GoInput): string[] {
  const names = new Set<string>();
  const add = (name: unknown): void => { const found = libraryIcon(name); if (found) names.add(found); };
  for (const page of input.pages) {
    for (const component of page.components) {
      const p = component.properties;
      if (component.library === 'smart_button') add(p.shapeId);
      else if (component.library === 'smart_icon') {
        // An Icon whose id is not in the library draws the fallback, so the fallback is copied too.
        if (libraryIcon(p.iconId)) add(p.iconId); else names.add(FALLBACK_ICON);
      } else if (component.library === 'smart_dock') {
        for (let index = 1; index <= 12; index++) add(p['dockItem' + index + 'Icon']);
      }
    }
  }
  return [...names].sort();
}

/** The line of the component file icons.ts that Go fills in. */
const EMPTY_LIST = 'export const ICONS: Record<string, IconShape> = {};';

/** src/components/icons.ts: the component file, with the shapes of the icons the app uses and nothing else. */
export function iconsTs(source: string, names: readonly string[]): string {
  if (!source.includes(EMPTY_LIST)) throw new Error('components/icons.ts has lost its empty ICONS list');
  const rows = names.map(name => {
    const icon = GO_ICON_LIBRARY[name]!;
    return '  ' + JSON.stringify(name) + ': { body: ' + JSON.stringify(icon.body)
      + (icon.strokeWidth ? ', strokeWidth: ' + icon.strokeWidth : '') + ' }';
  });
  return source.replace(EMPTY_LIST, 'export const ICONS: Record<string, IconShape> = {\n' + rows.join(',\n') + (rows.length ? '\n' : '') + '};');
}
