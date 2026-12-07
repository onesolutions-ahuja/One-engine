import {cssImport, defineComponent} from '../define.js';

/** Une `smart_dock` -> a row of large buttons at the foot of the screen. */
export const dock = defineComponent({
  type: 'dock',
  name: 'Dock',
  props: {
    items: 'options',
    active: 'text',
    title: 'text',
    itemCount: 'number',
    onSelect: 'handler',
    itemsVisible: 'options',
  },
  alias: {dockActiveItem: 'active'},
  empty: true,
  tsx: cssImport('Dock') + `

export type DockItem = {key: string; label: string};

export type DockProps = {
  items?: readonly DockItem[];
  active?: string;
  title?: string;
  /** How many items the saved dock shows; the rest are dropped. */
  itemCount?: number;
  onSelect?: (key: string) => void;
  /** Per item key: whether it shows (its Visible formula); missing means shown. */
  itemsVisible?: Readonly<Record<string, unknown>>;
  className?: string;
};

export default function Dock({items = [], active, title, itemCount, onSelect, itemsVisible, className,
}: DockProps) {
  const counted = itemCount && itemCount > 0 ? items.slice(0, itemCount) : items;
  const shown = counted.filter(item => itemsVisible?.[item.key] === undefined || Boolean(itemsVisible[item.key]));
  return (
    <nav className={['dock', className].filter(Boolean).join(' ')} aria-label={title ?? 'Dock'} >
      {title ? <span className="dock__title" >{title}</span> : null}
      {shown.map(item => (
        <button
          key={item.key}
          type="button"
          className={'dock__item' + (item.key === active ? ' dock__item--active' : '')}
          aria-current={item.key === active ? 'page' : undefined}
          
          onClick={onSelect ? () => onSelect(item.key) : undefined}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
`,
  css: `.dock {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-md);
}

.dock__item {
  flex: 1;
  min-height: var(--control-height);
  padding: 0 var(--space-4);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.dock__item:hover {
  background: var(--color-brand-soft);
  color: var(--color-brand);
}

.dock__item--active {
  background: var(--color-brand);
  color: var(--color-on-brand);
}
`,
});
