import {cssImport, defineComponent} from '../define.js';

/** Une `smart_toggle` -> a switch backed by a checkbox. */
export const switchControl = defineComponent({
  type: 'toggle',
  name: 'Switch',
  props: {
    label: 'text',
    checked: 'boolean',
    defaultChecked: 'boolean',
    disabled: 'boolean',
    onChange: 'handler',
  },
  alias: {on: 'checked', caption: 'label'},
  empty: true,
  tsx: cssImport('Switch') + `import {useId, useState} from 'react';

export type SwitchProps = {
  label?: string;
  checked?: boolean;
  /** What shows until the person first changes the switch. */
  defaultChecked?: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  className?: string;
};

export default function Switch({label, checked = false, defaultChecked, disabled = false, onChange, className,}: SwitchProps) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const shown = touched || defaultChecked === undefined ? checked : defaultChecked;
  return (
    <label className={['switch', className].filter(Boolean).join(' ')} htmlFor={id} >
      <input
        id={id}
        className="switch__input"
        type="checkbox"
        role="switch"
        checked={shown}
        disabled={disabled}
        readOnly={!onChange}
        onChange={onChange ? (event) => { setTouched(true); onChange(event.target.checked); } : undefined}
      />
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      {label ? <span className="switch__label">{label}</span> : null}
    </label>
  );
}
`,
  css: `.switch {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
  font-family: var(--font-family);
  font-size: var(--font-size-md);
  color: var(--color-text);
}

.switch__input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  border: 0;
  /* The checkbox is the switch's real on/off value, but it must never be seen:
     only the track and knob draw. Hide it twice (clip + opacity + no native
     look), so a partial stylesheet still shows no blue box. */
  opacity: 0;
  appearance: none;
  -webkit-appearance: none;
}

.switch__track {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 44px;
  height: 26px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--color-border);
  transition: background var(--transition-fast);
}

.switch__thumb {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  transition: transform var(--transition-fast);
}

.switch__input:checked + .switch__track {
  background: var(--color-brand);
}

.switch__input:checked + .switch__track .switch__thumb {
  transform: translateX(18px);
}

.switch__input:focus-visible + .switch__track {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}

.switch__input:disabled + .switch__track {
  opacity: 0.5;
  cursor: not-allowed;
}
`,
});
