/** Text formulas. Each entry turns already-emitted argument code into one plain TS call. */
export type TextFunction = { min: number; max: number; emit: (args: string[]) => string };

export const textFunctions: Record<string, TextFunction> = {
  TEXT: { min: 1, max: 2, emit: a => a.length > 1 ? `formatValue(${a[0]}, ${a[1]})` : `text(${a[0]})` },
  FORMAT: { min: 2, max: 3, emit: a => a.length > 2 ? `formatValue(${a[0]}, ${a[1]}, ${a[2]})` : `formatValue(${a[0]}, ${a[1]})` },
  VALUE: { min: 1, max: 1, emit: a => `value(${a[0]})` },
  LEN: { min: 1, max: 1, emit: a => `len(${a[0]})` },
  LOWER: { min: 1, max: 1, emit: a => `lower(${a[0]})` },
  UPPER: { min: 1, max: 1, emit: a => `upper(${a[0]})` },
  PROPER: { min: 1, max: 1, emit: a => `proper(${a[0]})` },
  LEFT: { min: 1, max: 2, emit: a => `left(${a[0]}, ${a[1] ?? '1'})` },
  RIGHT: { min: 1, max: 2, emit: a => `right(${a[0]}, ${a[1] ?? '1'})` },
  MID: { min: 3, max: 3, emit: a => `mid(${a[0]}, ${a[1]}, ${a[2]})` },
  TRIM: { min: 1, max: 1, emit: a => `trimText(${a[0]})` },
  FIND: { min: 2, max: 3, emit: a => `findText(${a[0]}, ${a[1]}${a[2] ? ', ' + a[2] : ''})` },
  LPAD: { min: 2, max: 3, emit: a => `lpad(${a[0]}, ${a[1]}, ${a[2] ?? '"0"'})` },
  RPAD: { min: 2, max: 3, emit: a => `rpad(${a[0]}, ${a[1]}, ${a[2] ?? '" "'})` },
  CHAR: { min: 1, max: 1, emit: a => `charOf(${a[0]})` },
  SUBSTITUTE: { min: 3, max: 3, emit: a => `substitute(${a[0]}, ${a[1]}, ${a[2]})` },
  CONCAT: { min: 1, max: 20, emit: a => `joinText([${a.join(', ')}])` },
  CONCATENATE: { min: 1, max: 20, emit: a => `joinText([${a.join(', ')}])` },
  CONTAINS: { min: 2, max: 2, emit: a => `contains(${a[0]}, ${a[1]})` },
  BEGINS: { min: 2, max: 2, emit: a => `begins(${a[0]}, ${a[1]})` },
  ISPICKVAL: { min: 2, max: 2, emit: a => `isPickVal(${a[0]}, ${a[1]})` },
  INCLUDES: { min: 2, max: 2, emit: a => `includes(${a[0]}, ${a[1]})` },
};
