/** A search box: the page keeps its value, this only shows and reports it. */
export function SmartSearch({ className, visible = true, value, placeholder = 'Search', onChange }: {
  className?: string; visible?: boolean; value?: unknown; placeholder?: string;
  onChange?: (value: string) => void;
}) {
  if (!visible) return null;
  return (
    <div className={(className ?? '') + ' go-component go-search'}>
      <input type="search" value={value === null || value === undefined ? '' : String(value)}
        placeholder={placeholder} onChange={event => onChange?.(event.target.value)} />
    </div>
  );
}
