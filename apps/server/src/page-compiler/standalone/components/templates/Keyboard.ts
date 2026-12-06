import {cssImport, defineComponent} from '../define.js';

/** Une `smart_keyboard` -> an on-screen keyboard that reports the key tapped. */
export const keyboard = defineComponent({
  type: 'keyboard',
  name: 'Keyboard',
  props: {
    value: 'text',
    label: 'text',
    onKey: 'handler',
    onBackspace: 'handler',
  },
  alias: {defaultValue: 'value'},
  empty: true,
  tsx: cssImport('Keyboard') + `

const ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

export type KeyboardProps = {
  /** The text typed so far, shown above the keys. */
  value?: string;
  label?: string;
  onKey?: (key: string) => void;
  onBackspace?: () => void;
  className?: string;
};

export default function Keyboard({value = '', label, onKey, onBackspace, className,}: KeyboardProps) {
  return (
    <div className={['keyboard', className].filter(Boolean).join(' ')} >
      {label ? <span className="keyboard__label" >{label}</span> : null}
      <output className="keyboard__value" aria-live="polite" >
        {value || ' '}
      </output>
      <div className="keyboard__rows">
        {ROWS.map((row, index) => (
          <div key={row} className="keyboard__row" style={{paddingLeft: index * 12 + 'px'}}>
            {row.split('').map((letter) => (
              <button
                key={letter}
                type="button"
                className="keyboard__key"
                
                onClick={onKey ? () => onKey(letter) : undefined}
              >
                {letter}
              </button>
            ))}
          </div>
        ))}
        <div className="keyboard__row">
          <button
            type="button"
            className="keyboard__key keyboard__key--wide"
            onClick={onKey ? () => onKey(' ') : undefined}
          >
            Space
          </button>
          <button
            type="button"
            className="keyboard__key keyboard__key--wide"
            onClick={onBackspace}
          >
            ⌫
          </button>
        </div>
      </div>
    </div>
  );
}
`,
  css: `.keyboard {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface-muted);
}

.keyboard__value {
  min-height: var(--control-height);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-lg);
}

.keyboard__rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.keyboard__row {
  display: flex;
  justify-content: center;
  gap: var(--space-1);
}

.keyboard__key {
  flex: 1;
  max-width: 52px;
  min-height: var(--control-height-sm);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.keyboard__key:hover {
  border-color: var(--color-brand);
  color: var(--color-brand);
}

.keyboard__key--wide {
  flex: 2;
  max-width: none;
  font-size: var(--font-size-xs);
}
`,
});
