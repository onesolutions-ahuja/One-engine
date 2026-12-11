import {cssImport, defineComponent} from '../define.js';

/** Une `smart_selector` and `smart_lookup` -> a labelled list of choices. */
export const selectField = defineComponent({
  type: 'selector',
  also: ['lookup'],
  name: 'SelectField',
  props: {
    label: 'text',
    value: 'text',
    defaultValue: 'text',
    options: 'options',
    placeholder: 'text',
    disabled: 'boolean',
    multiSelect: 'boolean',
    onChange: 'handler',
  },
  alias: {caption: 'label', selectorOptions: 'options'},
  empty: true,
  tsx: cssImport('SelectField') + `import {useId, useState} from 'react';

export type SelectOption = string | {value: string; label?: string};

export type SelectFieldProps = {
  label?: string;
  value?: string;
  /** What shows until the person first chooses. */
  defaultValue?: string;
  options?: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  /** The saved Multi-select setting: more than one choice can be picked. */
  multiSelect?: boolean;
  /** One value, or the picked values joined by a comma when Multi-select is on. */
  onChange?: (value: string) => void;
  className?: string;
};

const optionValue = (option: SelectOption): string => (typeof option === 'string' ? option : option.value);
const optionLabel = (option: SelectOption): string =>
  typeof option === 'string' ? option : option.label ?? option.value;

export default function SelectField({
  label,
  value,
  defaultValue,
  options = [],
  placeholder,
  disabled = false,
  multiSelect = false,
  onChange,
  className,
}: SelectFieldProps) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const shown = touched || defaultValue === undefined ? value : defaultValue;
  return (
    <label className={['select-field', className].filter(Boolean).join(' ')} htmlFor={id} >
      {label ? <span className="select-field__label">{label}</span> : null}
      <select
        id={id}
        className='select-field__input'
        multiple={multiSelect}
        value={multiSelect ? undefined : shown ?? ''}
        disabled={disabled}
        onChange={(event) => {
          setTouched(true);
          if (!multiSelect) { onChange?.(event.target.value); return; }
          // More than one choice: hand the picked values over as one comma list.
          const picked = Array.from(event.target.selectedOptions).map(option => option.value);
          onChange?.(picked.join(','));
        }}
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

.select-field__input[multiple] {
  min-height: calc(var(--control-height) * 3);
  padding: var(--space-1) var(--space-2);
}

.select-field__input:disabled {
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  cursor: not-allowed;
}
`,
});
