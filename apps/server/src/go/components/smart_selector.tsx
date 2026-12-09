/** A drop-down of picklist values or records. */
export function SmartSelector({ className, visible = true, options = [], value, placeholder = 'Choose', onChange }: {
  className?: string; visible?: boolean;
  options?: Array<{ value: string; label: string }>;
  value?: unknown; placeholder?: string;
  onChange?: (value: string) => void;
}) {
  if (!visible) return null;
  return (
    <div className={(className ?? '') + ' go-component go-selector'}>
      <select value={value === null || value === undefined ? '' : String(value)}
        onChange={event => onChange?.(event.target.value)}>
        <option value="">{placeholder}</option>
        {options.map(option => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </div>
  );
}
