import {cssImport, defineComponent} from '../define.js';

/**
 * Une `smart_numpad` -> a number pad.
 *
 * The saved numpad is a value line, a key grid and — on the iOS style — a
 * bottom dock of up to twelve items with labels, icons and badges. The focused
 * saved looks are CSS for this instance.
 */
export const numpad = defineComponent({
  type: 'numpad',
  name: 'Numpad',
  props: {
    value: 'text',
    label: 'text',
    keys: 'list',
    items: 'options',
    itemCount: 'number',
    activeItem: 'text',
    showLabels: 'boolean',
    onKey: 'handler',
    onItem: 'handler',
    className: 'text',
  },
  alias: {defaultValue: 'value', caption: 'label'},
  empty: true,
  tsx: cssImport('Numpad') + `

const DEFAULT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

export type NumpadDockItem = {
  label?: string;
  icon?: string;
  badge?: string;
  visible?: boolean;
};

export type NumpadProps = {
  /** The number typed so far, shown above the keys. */
  value?: string;
  label?: string;
  keys?: readonly string[];
  /** The dock bar's items, as the design saved them. */
  items?: readonly NumpadDockItem[];
  /** How many dock items the design shows. */
  itemCount?: number;
  activeItem?: string;
  showLabels?: boolean;
  onKey?: (key: string) => void;
  onItem?: (label: string, index: number) => void;
  className?: string;
};

export default function Numpad({
  value = '',
  label,
  keys = DEFAULT_KEYS,
  items = [],
  itemCount,
  activeItem,
  showLabels = true,
  onKey,
  onItem,
  className,
}: NumpadProps) {
  return (
    <div className={['numpad', className].filter(Boolean).join(' ')} >
      {label ? <span className="numpad__label" >{label}</span> : null}
      <output className="numpad__value" aria-live="polite" >
        {value || '0'}
      </output>
      <div className="numpad__keys">
        {keys.map(key => (
          <button
            key={key}
            type="button"
            className={'numpad__key' + (key === '⌫' ? ' numpad__key--action' : '')}
            
            onClick={onKey ? () => onKey(key) : undefined}
          >
            {key}
          </button>
        ))}
      </div>
      {(itemCount && itemCount > 0 ? items.slice(0, itemCount) : items).some(item => item.visible !== false) ? (
        <div className="numpad__dock" role="toolbar" aria-label="Dock">
          {(itemCount && itemCount > 0 ? items.slice(0, itemCount) : items).map((item, index) => {
            if (item.visible === false) return null;
            const active = activeItem !== undefined && activeItem === (item.label ?? String(index));
            return (
              <button
                key={index}
                type="button"
                className={'numpad__dock-item' + (active ? ' is-active' : '')}
                
                onClick={onItem ? () => onItem(item.label ?? String(index), index) : undefined}
              >
                {item.icon ? <span className="numpad__dock-icon" aria-hidden="true">{item.icon}</span> : null}
                {showLabels && item.label ? <span className="numpad__dock-label">{item.label}</span> : null}
                {item.badge ? <span className="numpad__dock-badge">{item.badge}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
`,
  css: `.numpad {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-width: 360px;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.numpad__label {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.numpad__value {
  min-height: var(--control-height);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-surface-muted);
  color: var(--color-text);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  text-align: right;
}

.numpad__keys {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
}

.numpad__key {
  min-height: 48px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-lg);
  cursor: pointer;
}

.numpad__key:hover {
  background: var(--color-surface-muted);
}

.numpad__key--action {
  color: var(--color-danger);
}

.numpad__dock {
  display: flex;
  gap: var(--space-1);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-border);
  overflow-x: auto;
}

.numpad__dock-item {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 44px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  padding: var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.numpad__dock-item.is-active {
  color: var(--color-brand);
}

.numpad__dock-badge {
  position: absolute;
  top: 0;
  right: 4px;
  min-width: 14px;
  padding: 0 3px;
  border-radius: var(--radius-pill);
  background: var(--color-danger);
  color: var(--color-surface);
  font-size: 10px;
  text-align: center;
}
`,
});
