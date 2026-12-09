/** Date and time formulas. Dates travel as JS Date objects, formatted only when shown. */
export type DateFunction = { min: number; max: number; emit: (args: string[]) => string };

export const dateFunctions: Record<string, DateFunction> = {
  NOW: { min: 0, max: 0, emit: () => 'now()' },
  TODAY: { min: 0, max: 0, emit: () => 'today()' },
  TIMENOW: { min: 0, max: 0, emit: () => 'timeNow()' },
  DATE: { min: 3, max: 3, emit: a => `dateOf(${a[0]}, ${a[1]}, ${a[2]})` },
  DATEVALUE: { min: 1, max: 1, emit: a => `dateValue(${a[0]})` },
  TIMEVALUE: { min: 1, max: 1, emit: a => `timeValue(${a[0]})` },
  DAY: { min: 1, max: 1, emit: a => `dayOf(${a[0]})` },
  MONTH: { min: 1, max: 1, emit: a => `monthOf(${a[0]})` },
  YEAR: { min: 1, max: 1, emit: a => `yearOf(${a[0]})` },
  HOUR: { min: 1, max: 1, emit: a => `hourOf(${a[0]})` },
  MINUTE: { min: 1, max: 1, emit: a => `minuteOf(${a[0]})` },
  SECOND: { min: 1, max: 1, emit: a => `secondOf(${a[0]})` },
  WEEKDAY: { min: 1, max: 1, emit: a => `weekdayOf(${a[0]})` },
  ADDDAYS: { min: 2, max: 2, emit: a => `addDays(${a[0]}, ${a[1]})` },
  ADDMONTHS: { min: 2, max: 2, emit: a => `addMonths(${a[0]}, ${a[1]})` },
};
