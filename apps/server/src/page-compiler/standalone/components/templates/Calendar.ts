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
    view: 'text',
    showHeader: 'boolean',
    showDays: 'boolean',
    showDateStrip: 'boolean',
    showEvents: 'boolean',
    firstDay: 'number',
    eventColor: 'text',
    shadowColor: 'text',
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
  /** The saved view: month, week or day. */
  view?: string;
  /** Whether the title bar draws. */
  showHeader?: boolean;
  /** Whether the weekday names draw. */
  showDays?: boolean;
  /** Whether the chosen day is written under the title. */
  showDateStrip?: boolean;
  /** Whether marked days show an event dot. */
  showEvents?: boolean;
  /** The first weekday: 0 is Sunday, 1 is Monday. */
  firstDay?: number;
  /** The saved colour of an event dot. */
  eventColor?: string;
  /** The saved shadow colour of the calendar box. */
  shadowColor?: string;
  onSelect?: (date: string) => void;
  className?: string;
};

export default function Calendar({month, selected, marked = [], title, view, showHeader = true,
 showDays = true, showDateStrip = false, showEvents = false, firstDay = 1,
 eventColor, shadowColor, onSelect, className,
}: CalendarProps) {
  const today = new Date();
  const base = month && /^\\d{4}-\\d{2}$/.test(month)
    ? month
    : String(today.getFullYear()) + '-' + String(today.getMonth() + 1).padStart(2, '0');
  const parts = base.split('-');
  const year = Number(parts[0]);
  const monthNumber = Number(parts[1]);
  const first = new Date(year, monthNumber - 1, 1);
  const total = new Date(year, monthNumber, 0).getDate();
  // The saved first weekday: 0 is Sunday, 1 (the default) is Monday.
  const weekdayShift = firstDay === 0 ? 0 : 6;
  const offset = (first.getDay() + weekdayShift) % 7;
  const weekdays = firstDay === 0 ? [WEEKDAYS[6]!, ...WEEKDAYS.slice(0, 6)] : WEEKDAYS;
  const cells: Array<string | null> = [];
  for (let index = 0; index < offset; index++) cells.push(null);
  for (let day = 1; day <= total; day++) {
    cells.push(base + '-' + String(day).padStart(2, '0'));
  }
  return (
    <section className={['calendar', className].filter(Boolean).join(' ')}
      style={shadowColor ? {boxShadow: '0 4px 10px ' + shadowColor} : undefined}>
      {showHeader ? (
        <header className="calendar__header" >
          <h3 className="calendar__title">{title ?? first.toLocaleString('en', {month: 'long', year: 'numeric'})}</h3>
          {view ? <span className="calendar__view">{view}</span> : null}
        </header>
      ) : null}
      {showDateStrip && selected ? <p className="calendar__date-strip">{selected}</p> : null}
      <div className="calendar__grid" role="grid">
        {showDays ? weekdays.map((day) => (
          <span key={day} className="calendar__weekday" role="columnheader">
            {day}
          </span>
        )) : null}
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
              style={marked.includes(date) && eventColor ? {background: eventColor} : undefined}
              onClick={onSelect ? () => onSelect(date) : undefined}
            >
              {Number(date.slice(8))}
              {showEvents && marked.includes(date) ? <span className="calendar__event-dot" aria-hidden="true" /> : null}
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

.calendar__view {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  text-transform: capitalize;
}

.calendar__date-strip {
  margin: 0;
  color: var(--color-brand);
  font-size: var(--font-size-sm);
}

.calendar__day {
  position: relative;
}

.calendar__event-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-brand);
}

.calendar__blank {
  aspect-ratio: 1;
}
`,
});
