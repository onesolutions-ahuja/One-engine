import {cssImport, defineComponent} from '../define.js';

/** Une `smart_calendar` -> a month grid with marked days. */
export const calendar = defineComponent({
  type: 'calendar',
  name: 'Calendar',
  props: {
    month: 'text',
    selected: 'text',
    marked: 'list',
    title: 'text',
    onSelect: 'handler',
  },
  alias: {label: 'title', calendarMonth: 'month'},
  empty: true,
  tsx: cssImport('Calendar') + `

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type CalendarProps = {
  /** The month to draw, as YYYY-MM. */
  month?: string;
  /** The day chosen, as YYYY-MM-DD. */
  selected?: string;
  /** The days to mark, as YYYY-MM-DD. */
  marked?: readonly string[];
  title?: string;
  onSelect?: (date: string) => void;
  className?: string;
};

export default function Calendar({month, selected, marked = [], title, onSelect, className,}: CalendarProps) {
  const today = new Date();
  const base = month && /^\\d{4}-\\d{2}$/.test(month)
    ? month
    : String(today.getFullYear()) + '-' + String(today.getMonth() + 1).padStart(2, '0');
  const parts = base.split('-');
  const year = Number(parts[0]);
  const monthNumber = Number(parts[1]);
  const first = new Date(year, monthNumber - 1, 1);
  const total = new Date(year, monthNumber, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const cells: Array<string | null> = [];
  for (let index = 0; index < offset; index++) cells.push(null);
  for (let day = 1; day <= total; day++) {
    cells.push(base + '-' + String(day).padStart(2, '0'));
  }
  return (
    <section className={['calendar', className].filter(Boolean).join(' ')} >
      <header className="calendar__header" >
        <h3 className="calendar__title">{title ?? first.toLocaleString('en', {month: 'long', year: 'numeric'})}</h3>
      </header>
      <div className="calendar__grid" role="grid">
        {WEEKDAYS.map((day) => (
          <span key={day} className="calendar__weekday" role="columnheader">
            {day}
          </span>
        ))}
        {cells.map((date, index) =>
          date ? (
            <button
              key={date}
              type="button"
              role="gridcell"
              className={[
                'calendar__day',
                date === selected ? 'calendar__day--selected' : '',
                marked.includes(date) ? 'calendar__day--marked' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-pressed={date === selected}
              
              onClick={onSelect ? () => onSelect(date) : undefined}
            >
              {Number(date.slice(8))}
            </button>
          ) : (
            <span key={'empty-' + index} className="calendar__blank" aria-hidden="true" />
          )
        )}
      </div>
    </section>
  );
}
`,
  css: `.calendar {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.calendar__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.calendar__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
}

.calendar__grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: var(--space-1);
}

.calendar__weekday {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  text-align: center;
}

.calendar__day {
  aspect-ratio: 1;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.calendar__day:hover {
  border-color: var(--color-brand);
}

.calendar__day--marked {
  background: var(--color-surface-muted);
  font-weight: var(--font-weight-bold);
}

.calendar__day--selected {
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.calendar__blank {
  aspect-ratio: 1;
}
`,
});
