/** On or off, with the label of the design beside it. */
export function SmartToggle({ className, visible = true, checked = false, label, onChange }: {
  className?: string; visible?: boolean; checked?: unknown; label?: unknown;
  onChange?: (checked: boolean, event: unknown) => void;
}) {
  if (!visible) return null;
  const on = checked === true || checked === 'true' || checked === 1 || checked === '1';
  return (
    <button type="button" className={(className ?? '') + ' go-component go-toggle' + (on ? ' is-on' : '')}
      aria-pressed={on} onClick={() => onChange?.(!on, !on)}>
      <span className="go-toggle-track"><span className="go-toggle-knob" /></span>
      {label ? <span>{String(label)}</span> : null}
    </button>
  );
}
