/** A simple bar chart of the values the page computed. */
export function SmartChart({ className, visible = true, series = [], type = 'bar', prefix = '', decimals = 0 }: {
  className?: string; visible?: boolean;
  series?: Array<{ label: string; value: number }>;
  /** The chart the design asked for: bar, line or pie — all drawn as bars here. */
  type?: string;
  prefix?: string; decimals?: number;
}) {
  if (!visible) return null;
  const highest = series.reduce((top, item) => Math.max(top, Math.abs(Number(item.value) || 0)), 0) || 1;
  return (
    <div className={(className ?? '') + ' go-component go-chart go-chart-' + type}>
      {series.map((item, index) => (
        <div key={item.label + index} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%' }}>
          <div style={{ fontSize: 11, textAlign: 'center', color: '#475467' }}>
            {prefix + (Number(item.value) || 0).toFixed(decimals)}
          </div>
          <div className="go-chart-bar" style={{ height: Math.max(2, (Math.abs(Number(item.value) || 0) / highest) * 80) + '%' }} />
          <div className="go-chart-label">{item.label}</div>
        </div>
      ))}
      {!series.length ? <p className="go-table-empty">No data</p> : null}
    </div>
  );
}
