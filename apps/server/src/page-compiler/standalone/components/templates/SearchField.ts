import {cssImport, defineComponent} from '../define.js';

/** Une `smart_search` -> a search box with a submit button. */
export const searchField = defineComponent({
  type: 'search',
  // A Smart Scanner becomes a search box: USB/Bluetooth scanners type into it and press Enter.
  also: ['scanner'],
  name: 'SearchField',
  props: {
    value: 'text',
    placeholder: 'text',
    label: 'text',
    minChars: 'number',
    autoStart: 'boolean',
    continuous: 'boolean',
    onChange: 'handler',
    onSubmit: 'handler',
  },
  alias: {defaultValue: 'value', caption: 'label'},
  empty: true,
  tsx: cssImport('SearchField') + `import {useId} from 'react';

export type SearchFieldProps = {
  value?: string;
  placeholder?: string;
  /** Said by a screen reader; the box shows only the placeholder. */
  label?: string;
  /** The search waits until this many characters are typed. */
  minChars?: number;
  /** Run the search as soon as the page opens. */
  autoStart?: boolean;
  /** Search again on every keystroke once the minimum is reached. */
  continuous?: boolean;
  onChange?: (value: string) => void;
  onSubmit?: () => void;
  className?: string;
};

export default function SearchField({
  value,
  placeholder = 'Search',
  label = 'Search',
  minChars,
  autoStart,
  continuous,
  onChange,
  onSubmit,
  className,
}: SearchFieldProps) {
  const id = useId();
  return (
    <form
      className={['search-field', className].filter(Boolean).join(' ')}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        // A search starts only when enough characters are typed.
        if (!minChars || (value ?? '').trim().length >= minChars) onSubmit?.();
      }}
     >
      <label className="search-field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="search-field__input"
        type="search"
        value={value ?? ''}
        placeholder={placeholder}
        readOnly={!onChange}
        autoFocus={autoStart === true}
        onChange={onChange ? (event) => {
          const next = event.target.value;
          if (!continuous || !minChars || next.trim().length >= minChars) onChange(next);
        } : undefined}
      />
      <button className="search-field__submit" type="submit" aria-label={label}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </svg>
      </button>
    </form>
  );
}
`,
  css: `.search-field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-height);
  padding: 0 var(--space-2) 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.search-field:focus-within {
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px var(--color-brand-soft);
}

.search-field__label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.search-field__input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-md);
}

.search-field__input:focus {
  outline: none;
}

.search-field__input::-webkit-search-cancel-button {
  display: none;
}

.search-field__submit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}

.search-field__submit:hover {
  background: var(--color-brand-soft);
  color: var(--color-brand);
}
`,
});
