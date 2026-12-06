import {cssImport, defineComponent} from '../define.js';

/** Une `smart_selector` and `smart_lookup` -> a labelled list of choices. */
export const selectField = defineComponent({
  type: 'selector',
  also: ['lookup'],
  name: 'SelectField',
  props: {
    label: 'text',
    value: 'text',
    options: 'options',
    placeholder: 'text',
    disabled: 'boolean',
    onChange: 'handler',
  },
  alias: {caption: 'label', defaultValue: 'value', selectorOptions: 'options'},
  empty: true,
  tsx: cssImport('SelectField') + `import {useId} from 'react';

export type SelectOption = string | {value: string; label?: string};

export type SelectFieldProps = {
  label?: string;
  value?: string;
  options?: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  onChange?: (value: string) => void;
  className?: string;
};

const optionValue = (option: SelectOption): string => (typeof option === 'string' ? option : option.value);
const optionLabel = (option: SelectOption): string =>
  typeof option === 'string' ? option : option.label ?? option.value;

export default function SelectField({
  label,
  value,
  options = [],
  placeholder,
  disabled = false,
  onChange,
  className,
}: SelectFieldProps) {
  const id = useId();
  return (
    <label className={['select-field', className].filter(Boolean).join(' ')} htmlFor={id} >
      {label ? <span className="select-field__label">{label}</span> : null}
      <select
        id={id}
        className="select-field__input"
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.value)}
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={optionValue(option)} value={optionValue(option)}>
            {optionLabel(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
`,
  css: `.select-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.select-field__label {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.select-field__input {
  width: 100%;
  min-height: var(--control-height);
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-md);
  cursor: pointer;
}

.select-field__input:focus {
  outline: none;
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px var(--color-brand-soft);
}

.select-field__input:disabled {
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  cursor: not-allowed;
}
`,
});
