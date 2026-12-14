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
  css: `/* The box itself shows nothing: the switch keeps the iOS shape (51 x 31) at the
   largest size that fits the box, in its middle. The on colour is the switch's own
   saved colour (green unless the page saves another). */
.switch {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  width: 100%;
  height: 100%;
  container-type: size;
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
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex: none;
  width: min(100cqw, 100cqh * 51 / 31);
  height: min(100cqh, 100cqw * 31 / 51);
  padding: 2px;
  box-sizing: border-box;
  border-radius: 999px;
  background: #e5e5ea;
  transition: background var(--transition-fast);
}

.switch__thumb {
  height: 100%;
  aspect-ratio: 1;
  flex: none;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.switch__input:checked + .switch__track {
  justify-content: flex-end;
  background: #34c759;
}

.switch__input:focus-visible + .switch__track {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}

.switch__input:disabled + .switch__track {
  opacity: 0.5;
  cursor: not-allowed;
}
`,
});
