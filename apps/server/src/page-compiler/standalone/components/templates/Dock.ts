import {cssImport, defineComponent, siblingImport} from '../define.js';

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
    iconSize: 'number',
  },
  alias: {dockActiveItem: 'active'},
  empty: true,
  tsx: cssImport('Dock') + siblingImport('Icon') + `

export type DockItem = {
  key: string;
  /** Its place in the saved dock (1 = first). */
  slot?: number;
  label: string;
  /** The icon saved for this item (its id, e.g. \`house\`). */
  icon?: string;
  /** A badge on the icon, e.g. a count of open orders. */
  badge?: string;
  /** Whether the saved item shows; a page may leave it out. */
  visible?: boolean;
};

export type DockProps = {
  items?: readonly DockItem[];
  /** The active item: its place in the saved dock (1 = first), or its key. */
  active?: string;
  title?: string;
  /** How many items the saved dock shows; the rest are dropped. */
  itemCount?: number;
  /** The size of each icon in pixels. */
  iconSize?: number;
  onSelect?: (key: string) => void;
  /** Per item key: whether it shows (its Visible formula); missing means shown. */
  itemsVisible?: Readonly<Record<string, unknown>>;
  className?: string;
};

export default function Dock({items = [], active, title, itemCount, iconSize = 28, onSelect, itemsVisible, className,
}: DockProps) {
  const counted = itemCount && itemCount > 0 ? items.slice(0, itemCount) : items;
  const shown = counted.filter(item => itemsVisible?.[item.key] === undefined || Boolean(itemsVisible[item.key]));
  return (
    <nav className={['dock', className].filter(Boolean).join(' ')} aria-label={title ?? 'Dock'} >
      {title ? <span className="dock__title" >{title}</span> : null}
      <div className="dock__grid">
      {shown.map(item => {
        const current = active !== undefined && active !== ''
          && (String(item.slot) === String(active) || item.key === active);
        return (
        <button
          key={item.key}
          type="button"
          className={'dock__key dock__item' + (current ? ' dock__item--active is-selected' : '')}
          aria-current={current ? 'page' : undefined}
          aria-label={item.label || item.key}
          title={item.label || undefined}
          onClick={onSelect ? () => onSelect(item.key) : undefined}
        >
          <span className="dock__icon-wrap">
            {item.icon
              ? <span className="dock__icon" aria-hidden="true"><Icon name={item.icon} size={iconSize} /></span>
              : <span className="dock__icon-empty" aria-hidden="true">{(item.label || item.key).slice(0, 1)}</span>}
            {item.badge ? <span className="dock__badge">{item.badge}</span> : null}
          </span>
          {item.label ? <span className="dock__label">{item.label}</span> : null}
        </button>
        );
      })}
      </div>
    </nav>
  );
}
`,
  css: `.dock {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-md);
}

.dock__title {
  padding: 0 var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.dock__grid {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: inherit;
}

.dock__key {
  flex: 1;
}

.dock__item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: var(--control-height);
  padding: var(--space-1) var(--space-3);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.dock__icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.dock__icon-empty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
}

.dock__badge {
  position: absolute;
  top: -6px;
  right: -8px;
  min-width: 16px;
  padding: 0 4px;
  border-radius: var(--radius-pill);
  background: var(--color-danger);
  color: var(--color-on-brand);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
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
