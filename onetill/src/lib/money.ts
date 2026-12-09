/** Numbers and money, the way the till shows and rounds them. */
export const num = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};
export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
export const blank = (value: unknown): boolean => value === null || value === undefined || value === '';
export const money = (value: unknown, currency = 'GBP'): string =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(num(value));
export const today = (): string => new Date().toISOString().slice(0, 10);
export const now = (): string => new Date().toISOString();
