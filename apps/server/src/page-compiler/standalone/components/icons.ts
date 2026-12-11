/**
 * The Builder's own icon set, as the parts of each 24x24 drawing.
 *
 * Built from `go/icon-library.ts` (generated from `web/public/smart-icons`), so there is one
 * copy of the icons: a converted app draws the same glyph a Builder page draws, with no icon
 * package and no web request. An icon drawn with a thinner line keeps it.
 */
import {GO_ICON_LIBRARY} from '../../../go/icon-library.js';

export const ICON_JSX = '{\n' + Object.entries(GO_ICON_LIBRARY).map(([name, icon]) => {
  const body = icon.body.replace(/\s*\/>/g, ' />');
  const glyph = icon.strokeWidth
    ? '<g strokeWidth={' + String(icon.strokeWidth) + '}>' + body + '</g>'
    : '<>' + body + '</>';
  return '  ' + JSON.stringify(name) + ': (' + glyph + '),';
}).join('\n') + '\n}';
