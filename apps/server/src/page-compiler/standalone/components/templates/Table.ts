import {cssImport, defineComponent} from '../define.js';

/**
 * Une `smart_table` -> a table of typed rows.
 *
 * The saved table can carry up to four row buttons, select a row, wrap its
 * cells, bold its header and take the header, row and footer looks. Page logic
 * prepares the columns and rows; the template draws them.
 */
export const table = defineComponent({
  type: 'table',
  name: 'Table',
  props: {
    columns: 'options',
    rows: 'options',
    caption: 'text',
    empty: 'text',
    rowButtons: 'options',
    selectedKey: 'text',
    captionAlignment: 'text',
    sort: 'text',
    footerVisible: 'boolean',
    onRowSelect: 'handler',
    onRowAction: 'handler',
    className: 'text',
  },
  alias: {label: 'caption', tableColumns: 'columns'},
  empty: true,
  tsx: cssImport('Table') + `

export type TableColumn<Row> = {
  key: keyof Row & string;
  label: string;
  align?: 'left' | 'center' | 'right';
  /** The row value that holds this column's colour, when the column is coloured by a formula. */
  colorKey?: string;
};

export type TableRowButton = {
  label: string;
  icon?: string;
  display?: 'text' | 'icon' | 'icon+text';
  /** Where the saved button sits in the row: start, center or end. */
  placement?: 'start' | 'center' | 'end' | string;
};

export type TableProps<Row extends object> = {
  columns?: readonly TableColumn<Row>[];
  rows?: readonly Row[];
  caption?: string;
  empty?: string;
  /** The saved Custom Buttons 1-4, drawn on every row. */
  rowButtons?: readonly TableRowButton[];
  selectedKey?: string;
  /** Where the caption sits; the cells carry their column's alignment as a class. */
  captionAlignment?: 'left' | 'center' | 'right';
  /** The saved sort, e.g. "Name ASC"; the page logic has already ordered the rows. */
  sort?: string;
  /** Whether the saved footer strip draws under the rows. */
  footerVisible?: boolean;
  onRowSelect?: (row: Row) => void;
  onRowAction?: (key: 'customButton1' | 'customButton2' | 'customButton3' | 'customButton4', row: Row) => void;
  className?: string;
};

const ACTION_KEYS = ['customButton1', 'customButton2', 'customButton3', 'customButton4'] as const;

const text = (row: object, key: string): string => {
  const value = (row as Record<string, unknown>)[key];
  return value === undefined || value === null ? '' : String(value);
};

/** What a cell shows: a yes/no field is a tick or a dash, never the words true / false.
 * A lookup cell shows the linked record's Name (<field>__name beside the row,
 * or a related record the row carries), never its Id. */
const cellText = (row: object, key: string): string => {
  const record = row as Record<string, unknown>;
  const named = record[key + '__name'];
  if (named !== undefined && named !== null) return String(named);
  const value = record[key];
  if (value === true) return '\u2713';
  if (value === false) return '\u2014';
  const related = record[key + '__r'] ?? (value && typeof value === 'object' ? value : undefined);
  if (related && typeof related === 'object')
    return text(related as object, 'Name');
  return text(row, key);
};

const keyOf = (row: object, index: number): string => {
  const id = (row as {Id?: unknown}).Id ?? (row as {id?: unknown}).id;
  return id === undefined || id === null ? String(index) : String(id);
};

const cellColor = (row: object, column: {colorKey?: string} | undefined): {color: string} | undefined => {
  const color = column?.colorKey ? text(row, column.colorKey) : '';
  return color ? {color} : undefined;
};

const buttonText = (button: TableRowButton): string => {
  if (button.display === 'icon') return button.icon || button.label;
  if (button.display === 'icon+text') return (button.icon ? button.icon + ' ' : '') + button.label;
  return button.label;
};

export default function Table<Row extends object>({
  columns = [],
  rows = [],
  caption,
  empty = 'No rows',
  rowButtons = [],
  selectedKey,
  captionAlignment,
  sort,
  footerVisible = false,
  onRowSelect,
  onRowAction,
  className,
}: TableProps<Row>) {
  return (
    <figure className={['table', className].filter(Boolean).join(' ')} data-sort={sort || undefined}>
      <div className="table__scroll">
        {caption ? (
          <div className={'table__caption table__caption--' + (captionAlignment ?? 'left')}>{caption}</div>
        ) : null}
        <table>
          {columns.length > 0 ? (
            <thead className="table__header">
              <tr>
                {columns.map(column => (
                  <th key={column.key} scope="col" className={'table__head table__cell--' + (column.align ?? 'left')}>
                    {column.label}
                  </th>
                ))}
                {rowButtons.length > 0 ? <th scope="col" aria-label="Actions" /> : null}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className="table__empty" colSpan={Math.max(1, columns.length + (rowButtons.length > 0 ? 1 : 0))}>
                  {empty}
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const key = keyOf(row, index);
                const selected = selectedKey === key;
                return (
                  <tr
                    key={key}
                    className={'table__row' + (onRowSelect ? ' table__row--action' : '') + (selected ? ' is-selected' : '')}
                    
                    onClick={onRowSelect ? () => onRowSelect(row) : undefined}
                  >
                    {(columns.length > 0 ? columns.map(column => column.key) : Object.keys(row)).map(cell => (
                      <td
                        key={cell}
                        className={'table__cell table__cell--' + (columns.find(column => column.key === cell)?.align ?? 'left')}
                        style={cellColor(row, columns.find(column => column.key === cell))}
                      >
                        {cellText(row, cell)}
                      </td>
                    ))}
                    {rowButtons.length > 0 ? (
                      <td className={'table__actions' + (rowButtons[0]?.placement ? ' table__actions--' + rowButtons[0].placement : '')}>
                        {rowButtons.map((button, at) => (
                          <button
                            key={at}
                            type="button"
                            className="table__action"
                            
                            onClick={event => {
                              event.stopPropagation();
                              onRowAction?.(ACTION_KEYS[at]!, row);
                            }}
                          >
                            {buttonText(button)}
                          </button>
                        ))}
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        {footerVisible ? <div className="table__footer" role="presentation" /> : null}
      </div>
    </figure>
  );
}
`,
  css: `.table {
  margin: 0;
  min-width: 0;
}

.table__scroll {
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.table__caption {
  padding: var(--space-2) var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

table {
  width: 100%;
  border-collapse: collapse;
}

th,
td {
  padding: var(--space-2) var(--space-3);
  overflow: hidden;
  text-overflow: ellipsis;
}

.table__caption--left {
  text-align: left;
}

.table__caption--center {
  text-align: center;
}

.table__caption--right {
  text-align: right;
}

.table__cell--left {
  text-align: left;
}

.table__cell--center {
  text-align: center;
}

.table__cell--right {
  text-align: right;
}

.table__head {
  font-weight: var(--font-weight-bold);
}

thead th {
  position: sticky;
  top: 0;
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  text-transform: uppercase;
}


tbody tr {
  border-top: 1px solid var(--color-border);
}

.table__row--action {
  cursor: pointer;
}

.table__row--action:hover {
  background: var(--color-surface-muted);
}

.table__actions {
  display: flex;
  gap: var(--space-1);
  justify-content: flex-end;
}

.table__actions--start {
  justify-content: flex-start;
}

.table__actions--center {
  justify-content: center;
}

.table__action {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: 2px var(--space-2);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.table__empty {
  padding: var(--space-5);
  color: var(--color-text-muted);
  text-align: center;
}

.table__footer {
  min-height: 8px;
}
`,
});
