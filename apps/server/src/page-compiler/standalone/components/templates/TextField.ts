import {defineComponent} from '../define.js';

/** Une `smart_textbox` -> a labelled input, controlled when the page handles changes. */
export const textField = defineComponent({
  type: 'textbox',
  name: 'TextField',
  props: {
    label: 'text',
    value: 'text',
    placeholder: 'text',
    type: 'text',
    name: 'text',
    disabled: 'boolean',
    required: 'boolean',
    onChange: 'handler',
    onEnter: 'handler',
  },
  alias: {caption: 'label', defaultValue: 'value', textSource: 'value'},
  empty: true,
  tsx: `import {useId} from 'react';
import './TextField.css';

export type TextFieldProps = {
  label?: string;
  value?: string | number;
  placeholder?: string;
  type?: 'text' | 'number' | 'tel' | 'email' | 'password' | 'date';
  name?: string;
  disabled?: boolean;
  required?: boolean;
  /** Called with the typed value; without it the field is read-only. */
  onChange?: (value: string) => void;
  onEnter?: () => void;
  className?: string;
};

export default function TextField({
  label,
  value,
  placeholder,
  type = 'text',
  name,
  disabled = false,
  required = false,
  onChange,
  onEnter,
  className,
}: TextFieldProps) {
  const id = useId();
  const editable = Boolean(onChange) && !disabled;
  return (
    <label className={['text-field', className].filter(Boolean).join(' ')} htmlFor={id}>
      {label ? (
        <span className="text-field__label">
          {label}
          {required ? (
            <span className="text-field__required" aria-hidden="true">
              *
            </span>
          ) : null}
        </span>
      ) : null}
      <input
        id={id}
        className="text-field__input"
        name={name}
        type={type}
        value={value === undefined ? '' : String(value)}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        readOnly={!editable}
        onChange={editable ? (event) => onChange?.(event.target.value) : undefined}
        onKeyDown={onEnter ? (event) => { if (event.key === 'Enter') onEnter(); } : undefined}
      />
    </label>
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

.text-field__input {
  width: 100%;
  min-height: var(--control-height);
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-md);
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.text-field__input::placeholder {
  color: var(--color-text-subtle);
}

.text-field__input:focus {
  outline: none;
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px var(--color-brand-soft);
}

.text-field__input:disabled {
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  cursor: not-allowed;
}
`,
});
