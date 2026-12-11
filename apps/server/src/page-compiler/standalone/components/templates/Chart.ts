import {cssImport, defineComponent} from '../define.js';

/**
 * Une `smart_chart` -> a chart of labelled values.
 *
 * The saved chart is a bar, horizontal bar, line or donut; it can sort its
 * items, keep the first N, round its numbers, show the values, the grid and the
 * legend, and colour its series from a six-colour palette. The plot takes its
 * look comes from this instance's CSS.
 */
export const chart = defineComponent({
  type: 'chart',
  name: 'Chart',
  props: {
    data: 'options',
    type: 'text',
    title: 'text',
    colors: 'options',
    maxItems: 'number',
    days: 'number',
    decimals: 'number',
    showValues: 'boolean',
    showGrid: 'boolean',
    showLegend: 'boolean',
    sort: 'text',
    valuePrefix: 'text',
    className: 'text',
  },
  alias: {label: 'title', chartTitle: 'title'},
  empty: true,
  tsx: cssImport('Chart') + `

export type ChartPoint = {label: string; value: number};

export type ChartType = 'bar' | 'horizontal' | 'line' | 'donut';

export type ChartProps = {
  data?: readonly ChartPoint[];
  type?: ChartType;
  title?: string;
  /** The six colours the design lets a series take. */
  colors?: readonly string[];
  maxItems?: number;
  /**
   * The last N days (0 = off): one point per day ending today, labelled "13 Nov", with 0 on a
   * day that has no rows. The points' labels must be in that form.
   */
  days?: number;
  decimals?: number;
  showValues?: boolean;
  showGrid?: boolean;
  showLegend?: boolean;
  sort?: 'none' | 'asc' | 'desc';
  valuePrefix?: string;
  className?: string;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** One point per day of the last \`count\` days, ending today; a day's points are added up. */
function lastDays(points: readonly ChartPoint[], count: number): ChartPoint[] {
  const byDay = new Map<string, number>();
  for (const point of points) {
    const key = point.label.trim().toLowerCase();
    byDay.set(key, (byDay.get(key) ?? 0) + (Number.isFinite(point.value) ? point.value : 0));
  }
  const today = new Date();
  return Array.from({length: count}, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - index));
    const label = String(day.getDate()).padStart(2, '0') + ' ' + MONTHS[day.getMonth()];
    return {label, value: byDay.get(label.toLowerCase()) ?? 0};
  });
}

const PALETTE = ['#007aff', '#34c759', '#ff9500', '#af52de', '#ff3b30', '#5ac8fa'];

export default function Chart({
  data = [],
  type = 'bar',
  title,
  colors = PALETTE,
  maxItems,
  days = 0,
  decimals = 0,
  showValues = true,
  showGrid = true,
  showLegend = true,
  sort = 'none',
  valuePrefix = '',
  className,
}: ChartProps) {
  const palette = colors.length > 0 ? colors : PALETTE;
  let points = [...data];
  if (days > 0) points = lastDays(points, Math.min(60, Math.trunc(days)));
  else if (sort === 'asc') points = points.sort((left, right) => left.value - right.value);
  else if (sort === 'desc') points = points.sort((left, right) => right.value - left.value);
  if (days <= 0 && maxItems && maxItems > 0) points = points.slice(0, maxItems);
  const max = Math.max(1, ...points.map(point => Math.abs(point.value)));
  const shown = (value: number): string => valuePrefix + value.toFixed(Math.max(0, decimals));
  const colour = (index: number): string => palette[index % palette.length]!;
  const line = points
    .map((point, index) => {
      const x = points.length < 2 ? 0 : (index / (points.length - 1)) * 100;
      const y = 100 - (Math.abs(point.value) / max) * 100;
      return x.toFixed(2) + ',' + y.toFixed(2);
    })
    .join(' ');
  const total = points.reduce((sum, point) => sum + Math.abs(point.value), 0) || 1;
  let start = 0;
  const donut = points.map((point, index) => {
    const slice = (Math.abs(point.value) / total) * 360;
    const stop = start + slice;
    const step = colour(index) + ' ' + start.toFixed(1) + 'deg ' + stop.toFixed(1) + 'deg';
    start = stop;
    return step;
  });
  return (
    <figure className={['chart', className].filter(Boolean).join(' ')} >
      {title ? <figcaption className="chart__title" >{title}</figcaption> : null}
      {points.length === 0 ? (
        <div className="chart__empty">No data</div>
      ) : type === 'donut' ? (
        <div className="chart__donut" role="img" aria-label={title ?? 'Chart'}>
          <div className="chart__ring" style={{background: 'conic-gradient(' + donut.join(', ') + ')'}} />
          {showLegend ? (
            <ul className="chart__legend">
              {points.map((point, index) => (
                <li key={index}>
                  <span className="chart__swatch" style={{background: colour(index)}} />
                  <span className="chart__legend-label">{point.label}</span>
                  {showValues ? <span className="chart__legend-value">{shown(point.value)}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : type === 'line' ? (
        <svg
          className="chart__plot"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={title ?? 'Chart'}
          
        >
          {showGrid ? <line className="chart__grid" x1="0" y1="50" x2="100" y2="50" vectorEffect="non-scaling-stroke" /> : null}
          <polyline className="chart__line" points={line} fill="none" stroke={colour(0)} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : type === 'horizontal' ? (
        <div className="chart__rows chart__plot" role="img" aria-label={title ?? 'Chart'}>
          {points.map((point, index) => (
            <div key={index} className="chart__row">
              <span className="chart__label">{point.label}</span>
              <span className="chart__track">
                <span className="chart__fill" style={{width: (Math.abs(point.value) / max) * 100 + '%', background: colour(index)}} />
              </span>
              {showValues ? <span className="chart__value">{shown(point.value)}</span> : null}
            </div>
          ))}
        </div>
      ) : (
        <div className="chart__bars chart__plot" role="img" aria-label={title ?? 'Chart'}>
          {points.map((point, index) => (
            <div key={index} className="chart__column">
              {showValues ? <span className="chart__value">{shown(point.value)}</span> : null}
              <span className="chart__bar" style={{height: (Math.abs(point.value) / max) * 100 + '%', background: colour(index)}} />
              <span className="chart__label">{point.label}</span>
            </div>
          ))}
        </div>
      )}
      {type !== 'donut' && showLegend ? (
        <ul className="chart__legend chart__legend--inline">
          {points.map((point, index) => (
            <li key={index}>
              <span className="chart__swatch" style={{background: colour(index)}} />
              <span className="chart__legend-label">{point.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
`,
  css: `.chart {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  min-width: 0;
}

.chart__title {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
}

.chart__bars {
  display: flex;
  align-items: flex-end;
  height: 200px;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  overflow-x: auto;
}

.chart__column {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1);
  height: 100%;
  min-width: 36px;
}

.chart__bar {
  width: 100%;
  max-width: 48px;
  min-height: 2px;
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
  background: var(--color-brand);
}

.chart__label {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.chart__value {
  color: var(--color-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.chart__plot {
  width: 100%;
  height: 200px;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.chart__grid {
  stroke: var(--color-border);
  stroke-width: 1;
}

.chart__line {
  stroke-width: 2;
}

.chart__rows {
  display: flex;
  flex-direction: column;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.chart__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
  align-items: center;
  gap: var(--space-2);
}

.chart__track {
  height: 12px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--color-surface-muted);
}

.chart__fill {
  display: block;
  height: 100%;
  border-radius: var(--radius-pill);
}

.chart__donut {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.chart__ring {
  width: 160px;
  height: 160px;
  flex: 0 0 auto;
  border-radius: 50%;
  -webkit-mask: radial-gradient(circle, transparent 52%, #000 53%);
  mask: radial-gradient(circle, transparent 52%, #000 53%);
}

.chart__legend {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
}

.chart__legend--inline {
  flex-direction: row;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.chart__legend li {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.chart__swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.chart__legend-value {
  margin-left: auto;
  color: var(--color-text);
}

.chart__empty {
  padding: var(--space-6);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  text-align: center;
}
`,
});
