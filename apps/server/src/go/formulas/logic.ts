/** Logic formulas. IF is handled by the parser (it may hold assignments); the rest emit calls. */
export type LogicFunction = { min: number; max: number; emit: (args: string[]) => string };

export const logicFunctions: Record<string, LogicFunction> = {
  IFERROR: { min: 2, max: 2, emit: a => `ifError(${a[0]}, ${a[1]})` },
  AND: { min: 1, max: 20, emit: a => `and([${a.join(', ')}])` },
  OR: { min: 1, max: 20, emit: a => `or([${a.join(', ')}])` },
  NOT: { min: 1, max: 1, emit: a => `not(${a[0]})` },
  ISBLANK: { min: 1, max: 1, emit: a => `isBlank(${a[0]})` },
  ISNULL: { min: 1, max: 1, emit: a => `isBlank(${a[0]})` },
  ISNUMBER: { min: 1, max: 1, emit: a => `isNumber(${a[0]})` },
  BLANKVALUE: { min: 2, max: 2, emit: a => `blankValue(${a[0]}, ${a[1]})` },
  NULLVALUE: { min: 2, max: 2, emit: a => `blankValue(${a[0]}, ${a[1]})` },
};

/** Comparison operators map to helpers so text, numbers and blanks compare as the platform does. */
export const comparisonHelpers: Record<string, string> = {
  '=': 'eq',
  '==': 'eq',
  '<>': 'ne',
  '!=': 'ne',
  '<': 'lt',
  '>': 'gt',
  '<=': 'lte',
  '>=': 'gte',
};
