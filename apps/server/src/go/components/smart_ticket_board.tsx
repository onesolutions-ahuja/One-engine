/**
 * Orders or jobs as cards, grouped in sections (kitchen board, job queue). Each card keeps the
 * lines the design saves for it: the title, a supporting line, the small columns, a badge and
 * the card's own buttons.
 */
export function SmartTicketBoard({ className, visible = true, records = [], titleField = 'Name',
  timeField = '', sectionField = '', onSelect, filter, columns = [], supporting, columnWidth = 300,
  maxHeight = 0, lineVisible = true, badge, description, buttons = [], onButton, emptyText = 'No open tickets' }: {
  className?: string; visible?: boolean; emptyText?: string;
  records?: Array<Record<string, any>>; titleField?: string; timeField?: string;
  sectionField?: string; onSelect?: (row: Record<string, any>) => void;
  filter?: (row: Record<string, any>) => boolean;
  columns?: Array<{ header: string; source: (row: Record<string, any>) => unknown }>;
  supporting?: (row: Record<string, any>) => unknown;
  columnWidth?: number; maxHeight?: number; lineVisible?: boolean;
  badge?: (row: Record<string, any>) => unknown;
  description?: (row: Record<string, any>) => unknown;
  buttons?: Array<{ name: string; label: string }>;
  onButton?: (name: string, row: Record<string, any>) => void;
}) {
  if (!visible) return null;
  const rows = filter ? records.filter(row => filter(row)) : records;
  const sections = new Map<string, Array<Record<string, any>>>();
  for (const row of rows) {
    const key = sectionField ? String(row[sectionField] ?? 'Other') : 'All';
    const list = sections.get(key) ?? [];
    list.push(row);
    sections.set(key, list);
  }
  const board: Record<string, string | number> = {
    gridTemplateColumns: 'repeat(' + Math.max(1, sections.size) + ', minmax(' + Math.max(0, columnWidth)
      + 'px, 1fr))'
  };
  if (maxHeight > 0) board.maxHeight = maxHeight;
  const shown = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    return String(value);
  };
  return (
    <div className={(className ?? '') + ' go-component go-ticket-board'} style={board}>
      {[...sections.entries()].map(([name, sectionRows]) => (
        <div className="go-ticket-section" key={name}>
          <div className="go-ticket-title">{name}</div>
          {sectionRows.map((row, index) => {
            const badgeText = typeof badge === 'function' ? badge(row) : undefined;
            const descriptionText = typeof description === 'function' ? description(row) : undefined;
            const supportingText = typeof supporting === 'function' ? supporting(row) : undefined;
            return (
              <div className="go-ticket" key={String(row.Id ?? index)} onClick={() => onSelect?.(row)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ flex: '1 1 auto', fontWeight: 700 }}>{String(row[titleField] ?? '')}</span>
                  {badgeText === undefined || badgeText === null || badgeText === '' ? null : (
                    <span style={{ padding: '0 8px', height: 20, display: 'flex', alignItems: 'center',
                      borderRadius: 999, fontSize: 11, background: 'var(--go-badge-fill, #b42318)',
                      color: 'var(--go-badge-ink, #fff)' }}>{shown(badgeText)}</span>
                  )}
                </div>
                {descriptionText === undefined || descriptionText === null || descriptionText === '' ? null : (
                  <div style={{ fontSize: 12, color: '#475467' }}>{shown(descriptionText)}</div>
                )}
                {timeField ? <div className="go-ticket-time">{String(row[timeField] ?? '')}</div> : null}
                {columns.length ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                    {columns.map(column => (
                      <span key={column.header} style={{ fontSize: 12, color: '#475467' }}>
                        {column.header ? column.header + ': ' : ''}{shown(column.source(row))}
                      </span>
                    ))}
                  </div>
                ) : null}
                {supportingText === undefined || supportingText === null || supportingText === '' ? null : (
                  <div style={{ fontSize: 12, color: '#667085' }}>{shown(supportingText)}</div>
                )}
                {lineVisible ? <div style={{ height: 1, background: '#EAECF0', margin: '6px 0' }} /> : null}
                {buttons.length ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    {buttons.map(button => (
                      <button key={button.name} type="button" className="go-tab"
                        onClick={event => { event.stopPropagation(); onButton?.(button.name, row); }}>
                        {button.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
      {!rows.length ? <p className="go-table-empty">{emptyText}</p> : null}
    </div>
  );
}
