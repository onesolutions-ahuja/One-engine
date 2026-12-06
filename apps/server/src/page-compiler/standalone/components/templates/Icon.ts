import {cssImport, defineComponent} from '../define.js';

/** Une `smart_icon` -> an inline SVG from a named set (no icon package). */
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
  tsx: cssImport('Icon') + `

const PATHS: Record<string, string> = {
  check: 'M20 6 9 17l-5-5',
  close: 'M18 6 6 18M6 6l12 12',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'm21 21-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z',
  cart: 'M6 6h15l-1.5 9h-12L6 6ZM6 6 4 3H2m4 15a1 1 0 1 0 2 0 1 1 0 0 0-2 0Zm11 0a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z',
  user: 'M20 21a8 8 0 1 0-16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  home: 'm3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1Z',
  trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  print: 'M6 9V3h12v6M6 18H4v-6h16v6h-2M6 14h12v7H6Z',
  lock: 'M6 11V7a6 6 0 0 1 12 0v4M5 11h14v10H5Z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  star: 'm12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10 21a2 2 0 0 0 4 0',
  'arrow-right': 'M5 12h14m-7-7 7 7-7 7',
  'arrow-left': 'M19 12H5m7-7-7 7 7 7',
  'chevron-down': 'm6 9 6 6 6-6',
};

export type IconProps = {
  name?: string;
  /** The square size in pixels. */
  size?: number;
  /** What the icon means, for a reader. Absent: the icon is decoration. */
  label?: string;
  className?: string;
};

export default function Icon({name = 'star', size = 20, label, className,}: IconProps) {
  const path = PATHS[name] ?? PATHS.star;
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
      <path d={path} />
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
