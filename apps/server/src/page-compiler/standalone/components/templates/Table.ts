import {defineComponent} from '../define.js';

/** Une `smart_table` -> a table of typed rows, with an optional row tap. */
export const table = defineComponent({
  type: 'table',
  name: 'Table',
  props: {
    columns: 'options',
    rows: 'options',
    caption: 'text',
    empty: 'text',
    onRowSelect: 'handler',
  },
  alias: {label: 'caption', tableColumns: 'columns'},
  empty: true,
  tsx: `import './Table.css';

export type TableColumn<Row> = {
  key: keyof Row & string;
  label: string;
  align?: 'left' | 'center' | 'right';
};

export type TableProps<Row extends object> = {
  columns?: readonly TableColumn<Row>[];
  rows?: readonly Row[];
  caption?: string;
  empty?: string;
  onRowSelect?: (row: Row) => void;
  className?: string;
};

const text = (row: object, key: string): string => {
  const value = (row as Record<string, unknown>)[key];
  return value === undefined || value === null ? '' : String(value);
};

const keyOf = (row: object, index: number): string => {
  const id = (row as {id?: unknown}).id;
  return id === undefined || id === null ? String(index) : String(id);
};

export default function Table<Row extends object>({
  columns = [],
  rows = [],
  caption,
  empty = 'No rows',
  onRowSelect,
  className,
}: TableProps<Row>) {
  return (
    <figure className={['table', className].filter(Boolean).join(' ')}>
      <div className="table__scroll">
        <table>
          {caption ? <caption className="table__caption">{caption}</caption> : null}
          {columns.length > 0 ? (
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column.key} scope="col" style={{textAlign: column.align ?? 'left'}}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className="table__empty" colSpan={Math.max(1, columns.length)}>
                  {empty}
                </td>
              </tr>
            ) : (
              rows.map((row, index) => (
                <tr
                  key={keyOf(row, index)}
                  className={onRowSelect ? 'table__row table__row--action' : 'table__row'}
                  onClick={onRowSelect ? () => onRowSelect(row) : undefined}
                >
                  {(columns.length > 0 ? columns.map((column) => column.key) : Object.keys(row)).map((key) => (
                    <td key={key} style={{textAlign: columns.find((column) => column.key === key)?.align ?? 'left'}}>
                      {text(row, key)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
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
  overflow-x: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.table table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-family);
  font-size: var(--font-size-sm);
}

.table__caption {
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  text-align: left;
}

.table th {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  white-space: nowrap;
}

.table td {
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text);
}

.table tbody tr:last-child td {
  border-bottom: 0;
}

.table__row--action {
  cursor: pointer;
}

.table__row--action:hover td {
  background: var(--color-brand-soft);
}

.table__empty {
  padding: var(--space-5);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
