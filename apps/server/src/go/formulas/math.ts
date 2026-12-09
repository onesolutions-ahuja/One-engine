/** Numeric formulas. SUM/MIN/MAX take a list (one argument that is an array) or loose values. */
export type MathFunction = { min: number; max: number; emit: (args: string[]) => string };

export const mathFunctions: Record<string, MathFunction> = {
  SUM: { min: 1, max: 30, emit: a => `sum([${a.join(', ')}])` },
  ROUND: { min: 1, max: 2, emit: a => `round(${a[0]}, ${a[1] ?? '0'})` },
  ROUNDUP: { min: 1, max: 2, emit: a => `roundUp(${a[0]}, ${a[1] ?? '0'})` },
  ROUNDDOWN: { min: 1, max: 2, emit: a => `roundDown(${a[0]}, ${a[1] ?? '0'})` },
  MIN: { min: 1, max: 20, emit: a => `minOf([${a.join(', ')}])` },
  MAX: { min: 1, max: 20, emit: a => `maxOf([${a.join(', ')}])` },
  ABS: { min: 1, max: 1, emit: a => `absOf(${a[0]})` },
  INT: { min: 1, max: 1, emit: a => `truncate(${a[0]})` },
  FLOOR: { min: 1, max: 1, emit: a => `floorOf(${a[0]})` },
  CEILING: { min: 1, max: 1, emit: a => `ceilOf(${a[0]})` },
  MOD: { min: 2, max: 2, emit: a => `modOf(${a[0]}, ${a[1]})` },
  RANDBETWEEN: { min: 2, max: 2, emit: a => `randBetween(${a[0]}, ${a[1]})` },
};
