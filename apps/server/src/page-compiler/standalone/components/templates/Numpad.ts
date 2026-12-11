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
    iconSize: 'number',
    decimalPlaces: 'number',
    inputMode: 'text',
    keyboardAlways: 'boolean',
    mask: 'boolean',
    maxDigits: 'number',
    placeholder: 'text',
    prefix: 'text',
    suffix: 'text',
    submitLabel: 'text',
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
  /** The saved size of a dock item's icon, in pixels. */
  iconSize?: number;
  /** How many decimals the value line shows. */
  decimalPlaces?: number;
  /** The saved keypad kind: number, decimal or date. */
  inputMode?: string;
  /** The device keyboard stays open under the saved keys. */
  keyboardAlways?: boolean;
  /** Show the digits as dots (a PIN). */
  mask?: boolean;
  /** The most digits the field takes. */
  maxDigits?: number;
  /** The words shown until the first digit. */
  placeholder?: string;
  /** The saved words on either side of the value. */
  prefix?: string;
  suffix?: string;
  /** The saved word on the submit key. */
  submitLabel?: string;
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
  iconSize = 24,
  decimalPlaces,
  inputMode,
  keyboardAlways,
  mask,
  maxDigits,
  placeholder,
  prefix,
  suffix,
  submitLabel,
  onKey,
  onItem,
  className,
}: NumpadProps) {
  // A date or a whole number needs no decimal point on the keys.
  const shownKeys = inputMode === 'number' || inputMode === 'date'
    ? keys.filter(key => key !== '.') : keys;
  const typed = maxDigits && maxDigits > 0 ? value.slice(0, maxDigits) : value;
  const amount = decimalPlaces !== undefined && !mask && typed !== ''
    ? (() => {
      const number = Number(typed);
      return Number.isFinite(number) ? number.toFixed(Math.max(0, decimalPlaces)) : typed;
    })()
    : typed;
  const written = mask ? '•'.repeat(typed.length) : amount || placeholder || '0';
  return (
    <div className={['numpad', keyboardAlways ? 'numpad--keyboard' : '', className].filter(Boolean).join(' ')} >
      {label ? <span className="numpad__label" >{label}</span> : null}
      <output className="numpad__value" aria-live="polite" >
        {prefix ? <span className="numpad__prefix">{prefix}</span> : null}
        <span className={typed || placeholder ? undefined : 'numpad__placeholder'}>{written}</span>
        {suffix ? <span className="numpad__suffix">{suffix}</span> : null}
      </output>
      {submitLabel ? (
        <button type="button" className="numpad__submit" onClick={() => onKey?.('submit')}>{submitLabel}</button>
      ) : null}
      <div className="numpad__keys">
        {shownKeys.map(key => (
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
                style={{fontSize: (iconSize ?? 24) + 'px'}}
                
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

.numpad__prefix,
.numpad__suffix {
  color: var(--color-text-muted);
}

.numpad__placeholder {
  color: var(--color-text-subtle);
}

.numpad__submit {
  min-height: var(--control-height-sm);
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-brand);
  color: var(--color-on-brand);
  font-family: inherit;
  font-weight: var(--font-weight-medium);
  cursor: pointer;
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
