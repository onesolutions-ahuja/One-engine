import {cssImport, defineComponent} from '../define.js';

/**
 * Une `smart_textbox` -> a labelled input.
 *
 * The saved text box can be a single line or several, can mask what is
 * typed, and can open a number keypad while the field has focus. The label and
 * saved looks are CSS for this instance.
 */
export const textField = defineComponent({
  type: 'textbox',
  name: 'TextField',
  props: {
    label: 'text',
    value: 'text',
    defaultValue: 'text',
    placeholder: 'text',
    type: 'text',
    name: 'text',
    disabled: 'boolean',
    required: 'boolean',
    inputRows: 'number',
    maskInput: 'boolean',
    keypad: 'text',
    error: 'text',
    onChange: 'handler',
    onEnter: 'handler',
    className: 'text',
  },
  alias: {caption: 'label', textSource: 'value'},
  empty: true,
  tsx: cssImport('TextField') + `import {useId, useState} from 'react';

export type TextFieldProps = {
  label?: string;
  value?: string | number;
  /** What shows until the person first types. */
  defaultValue?: string | number;
  placeholder?: string;
  type?: 'text' | 'number' | 'tel' | 'email' | 'password' | 'date';
  name?: string;
  disabled?: boolean;
  required?: boolean;
  /** More than one draws a text area with this many rows. */
  inputRows?: number;
  /** Hides what is typed. */
  maskInput?: boolean;
  /** 'number' opens the saved keypad while the field has focus. */
  keypad?: 'none' | 'number' | 'decimal' | 'date';
  error?: string;
  /** Called with the typed value; without it the box keeps what is typed itself. */
  onChange?: (value: string) => void;
  onEnter?: () => void;
  className?: string;
};

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

export default function TextField({
  label,
  value,
  defaultValue,
  placeholder,
  type = 'text',
  name,
  disabled = false,
  required = false,
  inputRows,
  maskInput = false,
  keypad = 'none',
  error,
  onChange,
  onEnter,
  className,
}: TextFieldProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Always typeable unless disabled: a read-only box never opens a touch keyboard.
  const editable = !disabled;
  const [touched, setTouched] = useState(false);
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const shown = !onChange && typed !== undefined ? typed
    : touched || defaultValue === undefined ? value : defaultValue;
  const current = shown === undefined ? '' : String(shown);
  const change = (next: string): void => {
    setTouched(true);
    if (!onChange) setTyped(next);
    onChange?.(next);
  };
  const press = (key: string): void => {
    if (!editable) return;
    change(key === '⌫' ? current.slice(0, -1) : current + key);
  };
  return (
    <div className={['text-field', className].filter(Boolean).join(' ')} >
      {label ? (
        <label className="text-field__label" htmlFor={id} >
          {label}
          {required ? <span className="text-field__required" aria-hidden="true">*</span> : null}
        </label>
      ) : null}
      <div className="text-field__control">
        {inputRows && inputRows > 1 ? (
          <textarea
            id={id}
            className="text-field__input text-field__input--area"
            name={name}
            value={current}
            placeholder={placeholder}
            rows={inputRows}
            disabled={disabled}
            required={required}
            onChange={event => change(event.target.value)}
            
          />
        ) : (
          <input
            id={id}
            className="text-field__input"
            name={name}
            type={maskInput ? 'password' : type}
            value={current}
            placeholder={placeholder}
            disabled={disabled}
            required={required}
            onChange={event => change(event.target.value)}
            onFocus={keypad === 'number' ? () => setOpen(true) : undefined}
            onKeyDown={onEnter ? event => { if (event.key === 'Enter') onEnter(); } : undefined}
          />
        )}
        {keypad === 'number' && editable ? (
          <button
            type="button"
            className="text-field__keypad-toggle"
            aria-label="Keypad"
            aria-expanded={open}
            
            onClick={() => setOpen(value => !value)}
          >
            123
          </button>
        ) : null}
        {open && keypad === 'number' && editable ? (
          <div className="text-field__keypad" role="dialog" aria-label="Number keypad" >
            {KEYPAD_KEYS.map(key => (
              <button
                key={key}
                type="button"
                className="text-field__key"
                
                onClick={() => press(key)}
              >
                {key}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {error ? <span className="text-field__error" role="alert">{error}</span> : null}
    </div>
  );
}
`,
  css: `.text-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.text-field__label {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.text-field__required {
  margin-left: 2px;
  color: var(--color-danger);
}

.text-field__control {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.text-field__input {
  flex: 1;
  min-width: 0;
  min-height: var(--control-height);
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-md);
}

.text-field__input:focus {
  outline: 2px solid var(--color-brand);
  outline-offset: -1px;
}

.text-field__input--area {
  padding: var(--space-2) var(--space-3);
  resize: vertical;
}

.text-field__keypad-toggle {
  flex: 0 0 auto;
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.text-field__keypad {
  position: absolute;
  top: calc(100% + var(--space-1));
  right: 0;
  z-index: 20;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-1);
  width: 220px;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-md);
}

.text-field__key {
  min-height: 40px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-md);
  cursor: pointer;
}

.text-field__key:hover {
  background: var(--color-surface-muted);
}

.text-field__error {
  color: var(--color-danger);
  font-size: var(--font-size-xs);
}
`,
});
