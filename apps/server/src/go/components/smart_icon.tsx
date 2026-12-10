import { findIcon } from './icons.js';

/**
 * The icon of the design, drawn from the icons copied into this app (src/lib/icons.ts) and
 * coloured and sized by the page's own CSS. An Icon component whose icon is unknown draws a house, as the
 * builder does; an icon inside a button or the dock that is unknown draws nothing, as the builder does.
 */
export function SmartIcon({ className, visible = true, icon, fill, bare = false }: {
  className?: string; visible?: boolean; icon?: unknown; fill?: string; bare?: boolean;
}) {
  if (!visible) return null;
  const shape = findIcon(icon) ?? (bare ? undefined : findIcon('house'));
  if (!shape) return null;
  const cls = bare ? 'go-icon-bare' : (className ?? '') + ' go-component go-icon';
  return (
    <span className={cls}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none"
        stroke={fill && fill.trim() ? fill : 'currentColor'}
        strokeWidth={shape.strokeWidth ?? 2} strokeLinecap="round" strokeLinejoin="round"
        dangerouslySetInnerHTML={{ __html: shape.body }} />
    </span>
  );
}
