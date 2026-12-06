import {defineComponent} from '../define.js';

/** Une `smart_chart` -> a bar or line chart drawn with CSS and one SVG line. */
export const chart = defineComponent({
  type: 'chart',
  name: 'Chart',
  props: {
    data: 'options',
    type: 'text',
    title: 'text',
  },
  alias: {label: 'title', chartTitle: 'title'},
  empty: true,
  tsx: `import './Chart.css';

export type ChartPoint = {label: string; value: number};

export type ChartProps = {
  data?: readonly ChartPoint[];
  type?: 'bar' | 'line';
  title?: string;
  className?: string;
};

export default function Chart({data = [], type = 'bar', title, className}: ChartProps) {
  const max = Math.max(1, ...data.map((point) => Math.abs(point.value)));
  const line = data
    .map((point, index) => {
      const x = data.length < 2 ? 0 : (index / (data.length - 1)) * 100;
      const y = 100 - (Math.abs(point.value) / max) * 100;
      return x.toFixed(2) + ',' + y.toFixed(2);
    })
    .join(' ');
  return (
    <figure className={['chart', className].filter(Boolean).join(' ')}>
      {title ? <figcaption className="chart__title">{title}</figcaption> : null}
      {type === 'line' ? (
        <svg
          className="chart__plot"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={title ?? 'Chart'}
        >
          <polyline className="chart__line" points={line} fill="none" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <div className="chart__bars" role="img" aria-label={title ?? 'Chart'}>
          {data.map((point, index) => (
            <div key={index} className="chart__column">
              <span className="chart__bar" style={{height: (Math.abs(point.value) / max) * 100 + '%'}} />
              <span className="chart__label">{point.label}</span>
            </div>
          ))}
        </div>
      )}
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
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
}

.chart__bars {
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
  height: 200px;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.chart__column {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1);
  height: 100%;
  min-width: 0;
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

.chart__plot {
  width: 100%;
  height: 200px;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.chart__line {
  stroke: var(--color-brand);
  stroke-width: 2;
}
`,
});
