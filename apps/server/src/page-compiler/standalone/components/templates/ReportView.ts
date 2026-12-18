import {cssImport, defineComponent} from '../define.js';

/** Une `smart_report_builder` -> a report panel: a title and the report's table. Building and
 * exporting reports happen in Une; the converted app shows the rows it is given. */
export const reportView = defineComponent({
  type: 'report_builder',
  name: 'ReportView',
  props: {
    title: 'text',
    columns: 'options',
    rows: 'options',
  },
  alias: {label: 'title'},
  tsx: cssImport('ReportView') + `export type ReportColumn = {key: string; label: string; type?: string};

export type ReportViewProps = {
  title?: string;
  columns?: ReportColumn[];
  rows?: Array<Record<string, unknown>>;
  className?: string;
};

export default function ReportView({title, columns = [], rows = [], className}: ReportViewProps) {
  return (
    <section className={['report-view', className].filter(Boolean).join(' ')}>
      {title ? <h2 className="report-view__title">{title}</h2> : null}
      {columns.length ? (
        <table className="report-view__table">
          <thead><tr>{columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead>
          <tbody>{rows.map((row, index) => (
            <tr key={index}>{columns.map(column => (
              <td key={column.key} className={column.type === 'number' ? 'report-view__number' : undefined}>
                {row[column.key] === null || row[column.key] === undefined ? '' : String(row[column.key])}
              </td>
            ))}</tr>
          ))}</tbody>
        </table>
      ) : <p className="report-view__empty">No report rows yet.</p>}
    </section>
  );
}
`,
  css: `.report-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  overflow: auto;
}

.report-view__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.report-view__table {
  width: 100%;
  border-collapse: collapse;
}

.report-view__table th,
.report-view__table td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
  text-align: left;
}

.report-view__number {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.report-view__empty {
  margin: 0;
  color: var(--color-text-muted);
}
`,
});
