import {defineComponent} from '../define.js';

/** Une `smart_numpad` -> a number pad that reports every key it is given. */
export const numpad = defineComponent({
  type: 'numpad',
  name: 'Numpad',
  props: {
    value: 'text',
    label: 'text',
    keys: 'list',
    onKey: 'handler',
  },
  alias: {defaultValue: 'value', caption: 'label'},
  empty: true,
  tsx: `import './Numpad.css';

const DEFAULT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

export type NumpadProps = {
  /** The number typed so far, shown above the keys. */
  value?: string;
  label?: string;
  keys?: readonly string[];
  onKey?: (key: string) => void;
  className?: string;
};

export default function Numpad({value = '', label, keys = DEFAULT_KEYS, onKey, className}: NumpadProps) {
  return (
    <div className={['numpad', className].filter(Boolean).join(' ')}>
      {label ? <span className="numpad__label">{label}</span> : null}
      <output className="numpad__value" aria-live="polite">
        {value || '0'}
      </output>
      <div className="numpad__keys">
        {keys.map((key) => (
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
    </div>
  );
}
`,
  css: `.numpad {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-width: 320px;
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
  min-height: var(--control-height);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-lg);
  cursor: pointer;
}

.numpad__key:hover {
  border-color: var(--color-brand);
  color: var(--color-brand);
}

.numpad__key--action {
  color: var(--color-danger);
}
`,
});
