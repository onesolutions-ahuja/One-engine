import type { CSSProperties, ReactNode } from 'react';

/** One column of the table: the design's heading, the field of the record, or its own formula. */
export type TableColumn = {
  field: string;
  header?: string;
  align?: string;
  color?: string;
  source?: (row: Record<string, any>) => unknown;
};

/** One of the table's own buttons: the action name and the label the design wrote on it. */
export type TableButton = { name: string; label: string };

/** A value of a cell as text; a formula may give a number, a date or nothing at all. */
function asText(value: unknown): ReactNode {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return value as ReactNode;
}

/**
 * Records in rows: devices, products, orders. A row can be tapped or use its own buttons.
 * The look of the table box (fill, border, radius, header height, footer line) and the order
 * of the rows come from the design.
 */
export function SmartTable({ className, visible = true, records = [], columns = [], filter,
  selectedId, onSelect, onCustomButton, customButtons = [], buttons = [], rowHeight = 44,
  headerHeight, tableFill, tableBorder, tableRadius, footerVisible = true, sort, emptyText = 'No records found' }: {
  className?: string; visible?: boolean;
  records?: Array<Record<string, any>>;
  columns?: TableColumn[];
  filter?: (row: Record<string, any>) => boolean;
  selectedId?: unknown;
  onSelect?: (row: Record<string, any>) => void;
  onCustomButton?: (name: string, row: Record<string, any>) => void;
  customButtons?: string[];
  buttons?: TableButton[];
  rowHeight?: number;
  headerHeight?: number;
  tableFill?: string;
  tableBorder?: string;
  tableRadius?: number;
  footerVisible?: boolean;
  sort?: { field: string; desc?: boolean };
  /** What the table says when it has no row. */
  emptyText?: string;
}) {
  if (!visible) return null;
  let rows = filter ? records.filter(row => filter(row)) : [...records];
  if (sort && sort.field) {
    const field = sort.field;
    rows = rows.sort((left, right) => {
      const a = left[field];
      const b = right[field];
      const bothNumbers = typeof a === 'number' && typeof b === 'number';
      const order = bothNumbers ? a - b : String(a ?? '').localeCompare(String(b ?? ''));
      return sort.desc ? -order : order;
    });
  }
  // The design's own buttons replace the plain action names when it wrote labels for them.
  const actions: TableButton[] = buttons.length
    ? buttons
    : customButtons.map(name => ({ name, label: name.replace('customButton', 'Action ') }));
  const cell = (row: Record<string, any>, column: TableColumn): ReactNode => {
    if (column.source) return asText(column.source(row));
    // A lookup cell shows the linked record's Name, never its Id.
    const named = row[column.field + '__name'];
    if (named !== undefined && named !== null) return asText(named);
    const related = row[column.field + '__r']
      ?? (row[column.field] && typeof row[column.field] === 'object' ? row[column.field] : undefined);
    if (related && typeof related === 'object') return asText(related.Name ?? '');
    return asText(row[column.field]);
  };
  const cellStyle = (column: TableColumn): CSSProperties => ({
    textAlign: (column.align as CSSProperties['textAlign']) ?? 'left',
    color: column.color || undefined
  });
  const box: CSSProperties = {
    background: tableFill || undefined,
    border: tableBorder ? '1px solid ' + tableBorder : undefined,
    borderRadius: tableRadius ? tableRadius : undefined,
    overflow: 'hidden'
  };
  return (
    <div className={(className ?? '') + ' go-component go-table'} style={box}>
      {columns.length ? (
        <div className="go-table-head" style={{ height: headerHeight || rowHeight }}>
          {columns.map((column, index) => (
            <span className="go-table-cell" key={column.field || index} style={cellStyle(column)}>
              {column.header ?? column.field}
            </span>
          ))}
          {actions.length ? <span className="go-table-cell" /> : null}
        </div>
      ) : null}
      {rows.map((row, index) => {
        const selected = selectedId !== undefined && selectedId !== null && selectedId !== ''
          && String(row.Id) === String(selectedId);
        return (
          <div key={String(row.Id ?? index)}
            className={'go-table-row' + (selected ? ' is-selected' : '')}
            style={{ height: rowHeight }}
            onClick={() => onSelect?.(row)}>
            {columns.map((column, position) => (
              <span className="go-table-cell" key={column.field || position} style={cellStyle(column)}>
                {cell(row, column)}
              </span>
            ))}
            {actions.length ? (
              <span className="go-table-cell" style={{ flex: '0 0 auto' }}>
                {actions.map(action => (
                  <button type="button" key={action.name}
                    className={'go-table-action' + (/[2-4]$/.test(action.name) ? ' go-table-action-' + action.name.slice(-1) : '')}
                    style={{ padding: '0 10px', cursor: 'pointer' }}
                    onClick={event => { event.stopPropagation(); onCustomButton?.(action.name, row); }}>
                    {action.label}
                  </button>
                ))}
              </span>
            ) : null}
          </div>
        );
      })}
      {!rows.length ? <p className="go-table-empty">{emptyText}</p> : null}
      {footerVisible ? <div style={{ height: 10 }} /> : null}
    </div>
  );
}
