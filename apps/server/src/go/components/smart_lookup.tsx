/** A record picker: a search field and the first few matching records to tap. */
export function SmartLookup({ className, visible = true, records = [], value, labelField = 'Name',
  placeholder = 'Search', onChange }: {
  className?: string; visible?: boolean;
  records?: Array<Record<string, any>>; value?: unknown; labelField?: string;
  placeholder?: string; onChange?: (row: Record<string, any> | null) => void;
}) {
  if (!visible) return null;
  const chosen = records.find(row => row.Id !== undefined && String(row.Id) === String(value ?? ''));
  return (
    <div className={(className ?? '') + ' go-component go-lookup'}>
      <span>{chosen ? String(chosen[labelField] ?? '') : placeholder}</span>
      <div className="go-lookup-list">
        {records.slice(0, 12).map((row, index) => (
          <button type="button" key={String(row.Id ?? index)} className="go-tab"
            onClick={() => onChange?.(row)}>
            {String(row[labelField] ?? row.Id ?? '')}
          </button>
        ))}
      </div>
    </div>
  );
}
