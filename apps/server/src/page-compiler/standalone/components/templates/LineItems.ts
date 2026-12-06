import {cssImport, defineComponent} from '../define.js';

/** Une `smart_line_items` -> the lines of a document, with a total row. */
export const lineItems = defineComponent({
  type: 'line_items',
  name: 'LineItems',
  props: {
    columns: 'options',
    lines: 'options',
    caption: 'text',
    total: 'number',
    empty: 'text',
    font: 'text',
    separator: 'boolean',
    textSize: 'number',
    headerBold: 'boolean',
  },
  alias: {label: 'caption', tableColumns: 'columns'},
  empty: true,
  tsx: cssImport('LineItems') + `

export type LineItemColumn<Line> = {
  key: keyof Line & string;
  label: string;
  align?: 'left' | 'center' | 'right';
};

export type LineItemsProps<Line extends object> = {
  columns?: readonly LineItemColumn<Line>[];
  lines?: readonly Line[];
  caption?: string;
  total?: number;
  empty?: string;
  /** The font family the design picked for the lines. */
  font?: string;
  /** Draws a line between rows. */
  separator?: boolean;
  textSize?: number;
  headerBold?: boolean;
  className?: string;
};

const text = (line: object, key: string): string => {
  const value = (line as Record<string, unknown>)[key];
  return value === undefined || value === null ? '' : String(value);
};

export default function LineItems<Line extends object>({
  columns = [],
  lines = [],
  caption,
  total,
  empty = 'No lines',
  font,
  separator = false,
  textSize,
  headerBold = true,
  className,
}: LineItemsProps<Line>) {
  return (
    <figure className={['line-items', className].filter(Boolean).join(' ')} style={{fontFamily: font}}>
      <table>
        {caption ? <caption className="line-items__caption">{caption}</caption> : null}
        {columns.length > 0 ? (
          <thead >
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" style={{textAlign: column.align ?? 'left', fontWeight: headerBold ? 700 : 400}}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td className="line-items__empty" colSpan={Math.max(1, columns.length)}>
                {empty}
              </td>
            </tr>
          ) : (
            lines.map((line, index) => (
              <tr key={String((line as {id?: unknown}).id ?? index)} >
                {(columns.length > 0 ? columns.map((column) => column.key) : Object.keys(line)).map((key) => (
                  <td key={key} style={{textAlign: columns.find((column) => column.key === key)?.align ?? 'left'}}>
                    {text(line, key)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {total === undefined ? null : (
          <tfoot>
            <tr>
              <th scope="row" colSpan={Math.max(1, columns.length - 1)}>
                Total
              </th>
              <td className="line-items__total">{total.toFixed(2)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </figure>
  );
}
`,
  css: `.line-items {
  margin: 0;
  min-width: 0;
  overflow-x: auto;
}

.line-items table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-family);
  font-size: var(--font-size-sm);
}

.line-items__caption {
  padding: var(--space-2) 0;
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  text-align: left;
}

.line-items th {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  white-space: nowrap;
}

.line-items td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text);
}

.line-items tfoot th,
.line-items tfoot td {
  border-bottom: 0;
  padding-top: var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  text-transform: none;
}

.line-items__total {
  text-align: right;
}

.line-items__empty {
  padding: var(--space-5);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
