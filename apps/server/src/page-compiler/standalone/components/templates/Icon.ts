import {cssImport, defineComponent} from '../define.js';
import {ICON_JSX} from '../icons.js';

/** Une `smart_icon` -> an inline SVG from the Builder's own icon set. */
export const icon = defineComponent({
  type: 'icon',
  name: 'Icon',
  props: {
    name: 'text',
    size: 'number',
    label: 'text',
  },
  alias: {iconName: 'name'},
  empty: true,
  tsx: cssImport('Icon') + `import type {ReactNode} from 'react';

/** Every glyph the page can save, by its id. */
const ICONS: Record<string, ReactNode> = ` + ICON_JSX + `;

export type IconProps = {
  name?: string;
  /** The square size in pixels. */
  size?: number;
  /** What the icon means, for a reader. Absent: the icon is decoration. */
  label?: string;
  className?: string;
};

export default function Icon({name = 'star', size = 20, label, className}: IconProps) {
  // An id the icon set does not have draws nothing: never a stand-in.
  const glyph = ICONS[name];
  if (!glyph) return null;
  return (
    <svg
      className={['icon', className].filter(Boolean).join(' ')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {glyph}
    </svg>
  );
}
`,
  css: `.icon {
  display: inline-block;
  flex: none;
  color: var(--icon-color, currentColor);
  vertical-align: middle;
  transition: color var(--transition-fast);
}
`,
});
