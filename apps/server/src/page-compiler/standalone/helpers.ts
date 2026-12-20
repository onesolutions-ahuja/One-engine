/**
 * The exported app has no Une runtime: no `$`, no F.* / O.* helpers, no '@une' import.
 * A formula therefore becomes plain TypeScript, and the few functions it needs are
 * written into that page's own page.logic.ts (only the ones it uses). They are plain
 * functions, so the app has no library to install beyond React.
 */
type Helper={needs?:string[];source:string};

const HELPERS:Record<string,Helper>={
 text:{source:
  "const text = (value: unknown): string => value === null || value === undefined ? '' :\n"+
  "  typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);"},
 number:{needs:['text'],source:
  "const number = (value: unknown): number => {\n"+
  "  const raw = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : 0;\n"+
  "  if (!Number.isFinite(raw)) throw new Error('Expected a finite number, got ' + text(value));\n"+
  "  return raw;\n};"},
 isBlank:{source:"const isBlank = (value: unknown): boolean => value === null || value === undefined || value === '';"},
 isNull:{source:"const isNull = (value: unknown): boolean => value === null || value === undefined;"},
 isNumber:{source:
  "const isNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)\n"+
  "  || typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value));"},
 truth:{needs:['text'],source:
  "export const truth = (value: unknown): boolean => {\n"+
  "  if (typeof value === 'boolean') return value;\n"+
  "  if (typeof value === 'number') return value !== 0;\n"+
  "  const raw = text(value).trim().toUpperCase();\n"+
  "  return raw !== '' && raw !== 'FALSE' && raw !== '0';\n};"},
 field:{source:
  // A row's field is whatever the record holds: a sum of two numbers stays arithmetic.
  "const field = (source: unknown, name: string): any => {\n"+
  "  if (!source || typeof source !== 'object') return undefined;\n"+
  "  const row = source as Row;\n"+
  "  if (Object.getOwnPropertyDescriptor(row, name)) return row[name];\n"+
  // A field name is read whatever its case, as Une reads it (@ThisTenant.Company.Logo -> logo).
  "  const lower = name.toLowerCase();\n"+
  "  for (const [key, value] of Object.entries(row)) if (key.toLowerCase() === lower) return value;\n"+
  "  const dot = name.indexOf('.');\n"+
  "  if (dot < 0) return undefined;\n"+
  "  const related = field(row, name.slice(0, dot) + '__r') ?? field(row, name.slice(0, dot));\n"+
  "  if (!related || typeof related !== 'object') return undefined;\n"+
  "  return field(related as Row, name.slice(dot + 1));\n};"},
 lookup:{needs:['field'],source:
  // A lookup holds the related record's Id: the record itself is read from the rows the page
  // holds by Id (`{ Product: productById }`); a row that carries the record reads it directly.
  "const lookup = (row: Row | undefined, path: string,\n"+
  "  linked: Readonly<Record<string, ReadonlyMap<string, object>>> = {}): unknown => {\n"+
  "  const dot = path.indexOf('.');\n"+
  "  if (dot < 0) return field(row, path);\n"+
  "  const head = path.slice(0, dot);\n"+
  "  const held = field(row, head);\n"+
  "  const related = held && typeof held === 'object' ? held : linked[head]?.get(String(held ?? ''));\n"+
  "  if (!related || typeof related !== 'object') return undefined;\n"+
  "  return lookup(related as Row, path.slice(dot + 1), linked);\n};"},
 // A page value is whatever the person typed or a formula saved, so formulas may add and compare it.
 value:{source:"const value = (page: PageState, key: string): any => page.values[key];"},
 compare:{needs:['isBlank','isNumber','number','text'],source:
  "const compare = (operator: string, left: unknown, right: unknown): boolean => {\n"+
  "  const blank = isBlank(left) || isBlank(right);\n"+
  "  const numeric = !blank && isNumber(left) && isNumber(right);\n"+
  "  const a = numeric ? number(left) : blank ? '' : text(left).toLowerCase();\n"+
  "  const b = numeric ? number(right) : blank ? '' : text(right).toLowerCase();\n"+
  "  switch (operator) {\n"+
  "    case '=': case '==': return blank ? isBlank(left) && isBlank(right) : a === b;\n"+
  "    case '<>': case '!=': return blank ? !(isBlank(left) && isBlank(right)) : a !== b;\n"+
  "    case '<': return !blank && a < b;\n"+
  "    case '<=': return !blank && a <= b;\n"+
  "    case '>': return !blank && a > b;\n"+
  "    default: return !blank && a >= b;\n"+
  "  }\n};"},
 join:{needs:['text'],source:"const join = (...values: unknown[]): string => values.map(text).join('');"},
 divide:{needs:['number'],source:
  "const divide = (left: unknown, right: unknown): number => {\n"+
  "  const by = number(right);\n"+
  "  if (by === 0) throw new Error('#DIV/0! (divided by zero)');\n"+
  "  return number(left) / by;\n};"},
 collectionItems:{source:
  // Exported: the page's screen draws one <option> per item.
  "export const collectionItems = (value: unknown): unknown[] =>\n"+
  "  Array.isArray(value) ? value : Array.isArray((value as {items?: unknown[]} | null)?.items) ? (value as {items: unknown[]}).items : [];"},
 minutesSince:{source:
  "const minutesSince = (value: unknown): number | undefined => {\n"+
  "  const at = new Date(String(value ?? '')).getTime();\n"+
  "  return Number.isNaN(at) ? undefined : Math.max(0, Math.round((Date.now() - at) / 60000));\n};"},
 upper:{needs:['text'],source:"const upper = (value: unknown): string => text(value).toUpperCase();"},
 lower:{needs:['text'],source:"const lower = (value: unknown): string => text(value).toLowerCase();"},
 proper:{needs:['text'],source:
  "const proper = (value: unknown): string => text(value).toLowerCase()\n"+
  "  .replace(/(^|[^\\p{L}\\p{N}])(\\p{L})/gu, (_match: string, before: string, letter: string) => before + letter.toUpperCase());"},
 len:{needs:['text'],source:"const len = (value: unknown): number => Array.from(text(value)).length;"},
 chr:{needs:['number'],source:
  "const chr = (code: unknown): string => {\n"+
  "  const point = Math.trunc(number(code));\n"+
  "  if (point < 1 || point > 1114111) throw new Error('CHAR needs a character code from 1 to 1114111');\n"+
  "  return String.fromCodePoint(point);\n};"},
 left:{needs:['number','text'],source:
  "const left = (value: unknown, count: unknown = 1): string => Array.from(text(value)).slice(0, Math.max(0, Math.trunc(number(count)))).join('');"},
 right:{needs:['number','text'],source:
  "const right = (value: unknown, count: unknown = 1): string => {\n"+
  "  const size = Math.max(0, Math.trunc(number(count)));\n"+
  "  return size === 0 ? '' : Array.from(text(value)).slice(-size).join('');\n};"},
 mid:{needs:['number','text'],source:
  "const mid = (value: unknown, start: unknown, count: unknown): string => {\n"+
  "  const from = Math.max(1, Math.trunc(number(start))) - 1;\n"+
  "  return Array.from(text(value)).slice(from, from + Math.max(0, Math.trunc(number(count)))).join('');\n};"},
 find:{needs:['number','text'],source:
  "const find = (needle: unknown, haystack: unknown, start: unknown = 1): number => {\n"+
  "  const hay = Array.from(text(haystack)), want = Array.from(text(needle));\n"+
  "  for (let at = Math.max(0, Math.trunc(number(start)) - 1); at <= hay.length - want.length; at++)\n"+
  "    if (want.every((letter, offset) => hay.at(at + offset) === letter)) return at + 1;\n"+
  "  return 0;\n};"},
 substitute:{needs:['text'],source:
  "const substitute = (value: unknown, from: unknown, to: unknown): string =>\n"+
  "  text(from) === '' ? text(value) : text(value).split(text(from)).join(text(to));"},
 trim:{needs:['text'],source:"const trim = (value: unknown): string => text(value).trim().replace(/\\s+/g, ' ');"},
 lpad:{needs:['number','text'],source:
  "const lpad = (value: unknown, length: unknown, pad: unknown = ' '): string => {\n"+
  "  const size = Math.max(0, Math.min(1000, Math.trunc(number(length))));\n"+
  "  const fill = Array.from(text(pad)).length ? Array.from(text(pad)) : [' '];\n"+
  "  const letters = Array.from(text(value));\n"+
  "  if (letters.length >= size) return letters.slice(0, size).join('');\n"+
  "  const out: string[] = [];\n"+
  "  while (out.length < size - letters.length) out.push(fill[out.length % fill.length]);\n"+
  "  return out.join('') + letters.join('');\n};"},
 rpad:{needs:['number','text'],source:
  "const rpad = (value: unknown, length: unknown, pad: unknown = ' '): string => {\n"+
  "  const size = Math.max(0, Math.min(1000, Math.trunc(number(length))));\n"+
  "  const fill = Array.from(text(pad)).length ? Array.from(text(pad)) : [' '];\n"+
  "  const letters = Array.from(text(value));\n"+
  "  if (letters.length >= size) return letters.slice(0, size).join('');\n"+
  "  const out: string[] = [];\n"+
  "  while (out.length < size - letters.length) out.push(fill[out.length % fill.length]);\n"+
  "  return letters.join('') + out.join('');\n};"},
 contains:{needs:['text'],source:"const contains = (value: unknown, part: unknown): boolean => text(value).includes(text(part));"},
 begins:{needs:['text'],source:"const begins = (value: unknown, part: unknown): boolean => text(value).startsWith(text(part));"},
 concat:{needs:['text'],source:"const concat = (...values: unknown[]): string => values.map(text).join('');"},
 pickval:{needs:['text'],source:"const pickval = (value: unknown, option: unknown): boolean => text(value) === text(option);"},
 includes:{needs:['text'],source:
  "const includes = (value: unknown, option: unknown): boolean => text(value).split(';').filter(Boolean).includes(text(option));"},
 blankValue:{needs:[],source:"const blankValue = (value: any, fallback: any): any =>\n value === null || value === undefined || value === '' ? fallback : value;"},
 nullValue:{needs:[],source:"const nullValue = <T>(value: T, fallback: T): T =>\n value === null || value === undefined ? fallback : value;"},
 roundValue:{needs:['number'],source:
  "const roundValue = (value: unknown, digits: unknown = 0): number => {\n"+
  "  const places = Math.trunc(number(digits));\n"+
  "  const factor = 10 ** places;\n"+
  "  return Math.round(number(value) * factor) / factor;\n};"},
 roundUp:{needs:['number'],source:
  "const roundUp = (value: unknown, digits: unknown = 0): number => {\n"+
  "  const places = Math.trunc(number(digits));\n"+
  "  const factor = 10 ** places;\n"+
  "  return (number(value) < 0 ? -1 : 1) * Math.ceil(Math.abs(number(value)) * factor) / factor;\n};"},
 roundDown:{needs:['number'],source:
  "const roundDown = (value: unknown, digits: unknown = 0): number => {\n"+
  "  const places = Math.trunc(number(digits));\n"+
  "  const factor = 10 ** places;\n"+
  "  return (number(value) < 0 ? -1 : 1) * Math.floor(Math.abs(number(value)) * factor) / factor;\n};"},
 absolute:{needs:['number'],source:"const absolute = (value: unknown): number => Math.abs(number(value));"},
 intValue:{needs:['number'],source:"const intValue = (value: unknown): number => Math.floor(number(value));"},
 floorValue:{needs:['number'],source:"const floorValue = (value: unknown): number => Math.floor(number(value));"},
 ceilValue:{needs:['number'],source:"const ceilValue = (value: unknown): number => Math.ceil(number(value));"},
 modValue:{needs:['number'],source:
  "const modValue = (value: unknown, divisor: unknown): number => {\n"+
  "  const by = number(divisor);\n"+
  "  if (by === 0) throw new Error('Formula modulo by zero');\n"+
  "  const of = number(value);\n"+
  "  return of - by * Math.floor(of / by);\n};"},
 randomBetween:{needs:['number'],source:
  "const randomBetween = (low: unknown, high: unknown): number => {\n"+
  "  const from = Math.ceil(number(low)), to = Math.floor(number(high));\n"+
  "  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) throw new Error('RANDBETWEEN needs low <= high');\n"+
  "  const span = to - from + 1;\n"+
  "  if (span > 4294967296) throw new Error('RANDBETWEEN range is too large');\n"+
  "  const limit = Math.floor(4294967296 / span) * span;\n"+
  "  const buffer = new Uint32Array(1);\n"+
  "  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {\n"+
  "    do crypto.getRandomValues(buffer); while (buffer[0] >= limit);\n"+
  "  } else {\n"+
  "    do buffer[0] = Math.floor(Math.random() * 4294967296); while (buffer[0] >= limit);\n"+
  "  }\n"+
  "  return from + buffer[0] % span;\n};"},
 minValue:{needs:['number'],source:"const minValue = (...values: unknown[]): number => Math.min(...values.map(number));"},
 maxValue:{needs:['number'],source:"const maxValue = (...values: unknown[]): number => Math.max(...values.map(number));"},
 formatValue:{needs:['money','text'],source:
  "const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',\n"+
  "  'September', 'October', 'November', 'December'];\n"+
  "const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];\n"+
  "const pad2 = (value: number): string => String(value).padStart(2, '0');\n"+
  // A list read by an index it worked out (MONTHS[date.getMonth()]): the index is a plain
  // number here, so no built name is ever used as a key.
  "const at = <T,>(list: readonly T[], index: number): T => list[index] as T;\n"+
  "/** A date/time pattern: YYYY MO\u2026 HH:mm, D MMMM YYYY HH:mm, dddd D MMM. */\n"+
  "const formatDateValue = (date: Date, shape: string): string =>\n"+
  "  shape.replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a/g, (token: string) => {\n"+
  "    const hour = date.getHours();\n"+
  "    switch (token) {\n"+
  "      case 'YYYY': return String(date.getFullYear());\n"+
  "      case 'YY': return String(date.getFullYear()).slice(2);\n"+
  "      case 'MMMM': return at(MONTHS, date.getMonth());\n"+
  "      case 'MMM': return String(at(MONTHS, date.getMonth())).slice(0, 3);\n"+
  "      case 'MM': return pad2(date.getMonth() + 1);\n"+
  "      case 'M': return String(date.getMonth() + 1);\n"+
  "      case 'DD': return pad2(date.getDate());\n"+
  "      case 'D': return String(date.getDate());\n"+
  "      case 'dddd': return at(WEEKDAYS, date.getDay());\n"+
  "      case 'ddd': return String(at(WEEKDAYS, date.getDay())).slice(0, 3);\n"+
  "      case 'HH': return pad2(hour);\n"+
  "      case 'H': return String(hour);\n"+
  "      case 'hh': return pad2(hour % 12 === 0 ? 12 : hour % 12);\n"+
  "      case 'h': return String(hour % 12 === 0 ? 12 : hour % 12);\n"+
  "      case 'mm': return pad2(date.getMinutes());\n"+
  "      case 'm': return String(date.getMinutes());\n"+
  "      case 'ss': return pad2(date.getSeconds());\n"+
  "      case 's': return String(date.getSeconds());\n"+
  "      case 'A': return hour < 12 ? 'AM' : 'PM';\n"+
  "      default: return hour < 12 ? 'am' : 'pm';\n"+
  "    }\n"+
  "  });\n"+
  "/** FORMAT(value, pattern): a number pattern, a date/time pattern, or the value as text. */\n"+
  "const formatValue = (value: unknown, pattern: unknown): string => {\n"+
  "  const shape = text(pattern);\n"+
  "  if (typeof value === 'number') {\n"+
  "    // FORMAT(price, \"£0.00\"): the pattern has a currency sign, so the tenant's money format.\n"+
  "    if (/[£$€¥]/.test(shape)) return money(value);\n"+
  "    if (/^0\\.0+$/.test(shape)) return value.toFixed(shape.length - 2);\n"+
  "    const digits = /^#,##0(?:\\.(0+))?$/.exec(shape);\n"+
  "    if (digits) return value.toLocaleString('en-GB', {minimumFractionDigits: (digits[1] ?? '').length});\n"+
  "    return text(value);\n"+
  "  }\n"+
  "  // A date or an hour: an ISO text such as 2026-12-05T17:10Z, or a Date.\n"+
  "  const date = value instanceof Date ? value\n"+
  "    : typeof value === 'string' && /^\\d{4}-\\d{2}-\\d{2}/.test(value) ? new Date(value) : null;\n"+
  "  if (!date || Number.isNaN(date.getTime()) || !/[YMDHhms]/.test(shape)) return text(value);\n"+
  "  return formatDateValue(date, shape);\n};"},
 dateOf:{needs:['number'],source:
  "const dateOf = (year: unknown, month: unknown, day: unknown): string => {\n"+
  "  const y = Math.trunc(number(year)), m = Math.trunc(number(month)), d = Math.trunc(number(day));\n"+
  "  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) throw new Error('Invalid DATE arguments');\n"+
  "  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);\n};"},
 dayValue:{needs:['number'],source:
  "const dayValue = (value: unknown): string => {\n"+
  "  const raw = String(value ?? '').slice(0, 10);\n"+
  "  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(raw)) return raw;\n"+
  "  const date = new Date(String(value));\n"+
  "  if (Number.isNaN(date.getTime())) throw new Error('Not a date: ' + String(value));\n"+
  "  return date.toISOString().slice(0, 10);\n};"},
 today:{needs:['dayValue'],source:"const today = (): string => dayValue(new Date());"},
 nowValue:{source:
  "const nowValue = (): any => { const date = new Date(); date.setSeconds(0, 0); return date.toISOString().slice(0, 16) + 'Z'; };"},
 timeNow:{source:"const timeNow = (): string => new Date().toISOString().slice(11, 19);"},
 day:{needs:['dayValue'],source:
  "const day = (value: unknown): number => { const raw = dayValue(value); return Number(raw.slice(8, 10)); };"},
 month:{needs:['dayValue'],source:
  "const month = (value: unknown): number => { const raw = dayValue(value); return Number(raw.slice(5, 7)); };"},
 year:{needs:['dayValue'],source:
  "const year = (value: unknown): number => { const raw = dayValue(value); return Number(raw.slice(0, 4)); };"},
 hour:{needs:['timePart'],source:"const hour = (value: unknown): number => Number(timePart(value).slice(0, 2));"},
 minute:{needs:['timePart'],source:"const minute = (value: unknown): number => Number(timePart(value).slice(3, 5));"},
 second:{needs:['timePart'],source:"const second = (value: unknown): number => Number(timePart(value).slice(6, 8));"},
 // A time may be written without seconds (TIMEVALUE("09:05")), as the Page Builder engine takes
 // it: the missing seconds are 00, and HOUR/MINUTE/SECOND still slice a full clock out of it.
 timePart:{source:
  "const timePart = (value: unknown): string => {\n"+
  "  const raw = String(value ?? '');\n"+
  "  const clock = /([01]\\d|2[0-3]):([0-5]\\d)(?::([0-5]\\d))?/.exec(raw);\n"+
  "  return clock ? clock[1] + ':' + clock[2] + ':' + (clock[3] ?? '00') : '00:00:00';\n};"},
 weekday:{needs:['dayValue'],source:
  "const weekday = (value: unknown): number => new Date(dayValue(value) + 'T00:00:00Z').getUTCDay() + 1;"},
 timeValue:{needs:['timePart'],source:
  "const timeValue = (value: unknown): string => {\n"+
  "  const fraction = /\\.(\\d{1,3})/.exec(String(value ?? ''))?.[1] ?? '';\n"+
  "  return timePart(value) + '.' + fraction.padEnd(3, '0');\n};"},
 dateValue:{needs:['dayValue'],source:"const dateValue = (value: unknown): string => dayValue(value);"},
 addDays:{needs:['dayValue','number'],source:
  "const addDays = (value: unknown, days: unknown): string => {\n"+
  "  const date = new Date(dayValue(value) + 'T00:00:00Z');\n"+
  "  date.setUTCDate(date.getUTCDate() + Math.trunc(number(days)));\n"+
  "  return date.toISOString().slice(0, 10);\n};"},
 addMonths:{needs:['dayValue','number'],source:
  "const addMonths = (value: unknown, months: unknown): string => {\n"+
  "  const from = dayValue(value);\n"+
  "  const year = Number(from.slice(0, 4)), month = Number(from.slice(5, 7)), day = Number(from.slice(8, 10));\n"+
  "  const shift = new Date(Date.UTC(year, month - 1 + Math.trunc(number(months)), 1));\n"+
  "  const last = new Date(Date.UTC(shift.getUTCFullYear(), shift.getUTCMonth() + 1, 0)).getUTCDate();\n"+
  "  shift.setUTCDate(Math.min(day, last));\n"+
  "  return shift.toISOString().slice(0, 10);\n};"},
 geo:{needs:['number'],source:
  "const geo = (latitude: unknown, longitude: unknown): {latitude: number; longitude: number} => {\n"+
  "  const lat = number(latitude), lon = number(longitude);\n"+
  "  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new Error('Invalid geolocation');\n"+
  "  return {latitude: lat, longitude: lon};\n};"},
 distance:{needs:['text'],source:
  "const distance = (from: unknown, to: unknown, unit: unknown): number => {\n"+
  "  const point = (value: unknown) => {\n"+
  "    const item = value as {latitude?: number; longitude?: number} | null;\n"+
  "    if (!item || typeof item !== 'object') throw new Error('Invalid geolocation');\n"+
  "    return {latitude: Number(item.latitude), longitude: Number(item.longitude)};\n"+
  "  };\n"+
  "  const a = point(from), b = point(to), rad = (deg: number) => deg * Math.PI / 180;\n"+
  "  const lat = rad(b.latitude - a.latitude), lon = rad(b.longitude - a.longitude);\n"+
  "  const h = Math.sin(lat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(lon / 2) ** 2;\n"+
  "  const km = 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));\n"+
  "  if (text(unit).toLowerCase() === 'km') return km;\n"+
  "  if (text(unit).toLowerCase() === 'mi') return km / 1.609344;\n"+
  "  throw new Error('DISTANCE unit must be km or mi');\n};"},
 money:{needs:['text'],source:
  "const money = (value: unknown): string => {\n"+
  "  const amount = typeof value === 'number' ? value\n"+
  "    : value === null || value === undefined || value === '' ? NaN : Number(value);\n"+
  "  if (!Number.isFinite(amount)) return text(value);\n"+
  "  // The tenant's currency (Company.Currency, or the company profile's), pounds if unset.\n"+
  "  const code = text(tenantValue('Currency')).trim().toUpperCase();\n"+
  "  try {\n"+
  "    return new Intl.NumberFormat('en-GB', {style: 'currency',\n"+
  "      currency: /^[A-Z]{3}$/.test(code) ? code : 'GBP'}).format(amount);\n"+
  "  } catch {\n"+
  "    return text(amount);\n"+
  "  }\n};"},
 collection:{needs:['isBlank'],source:
  "const collection = (name: unknown, ...values: unknown[]): {name: string; items: unknown[]} => ({\n"+
  "  name: String(name ?? ''), items: values.filter((value) => !isBlank(value)),\n});"},
 sumOf:{needs:['number'],source:
  "const sumOf = (...values: unknown[]): number => values.reduce((total: number, value: unknown) => {\n"+
  "  if (value && typeof value === 'object' && Array.isArray((value as {items?: unknown[]}).items))\n"+
  "    return total + ((value as {items: unknown[]}).items).reduce((inner: number, item) => inner + number(item), 0);\n"+
  "  return total + number(value);\n}, 0);"},
 match:{needs:['compare','field'],source:
  "const match = (row: Row, criteria: Record<string, unknown>): boolean =>\n"+
  "  Object.entries(criteria).every(([name, wanted]) => compare('=', field(row, name), wanted));"},
 countRows:{needs:['match'],source:"const countRows = (rows: Row[], criteria: Record<string, unknown>): number => rows.filter((row) => match(row, criteria)).length;"},
 sumRows:{needs:['field','match','number'],source:
  "const sumRows = (rows: Row[], name: string, criteria: Record<string, unknown>): number =>\n"+
  "  rows.filter((row) => match(row, criteria)).reduce((total, row) => total + number(field(row, name) ?? 0), 0);"},
 averageRows:{needs:['field','match','number'],source:
  "const averageRows = (rows: Row[], name: string, criteria: Record<string, unknown>): number => {\n"+
  "  const values = rows.filter((row) => match(row, criteria)).map((row) => number(field(row, name) ?? 0));\n"+
  "  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;\n};"},
 minRows:{needs:['field','match','number'],source:
  "const minRows = (rows: Row[], name: string, criteria: Record<string, unknown>): number => {\n"+
  "  const values = rows.filter((row) => match(row, criteria)).map((row) => number(field(row, name) ?? 0));\n"+
  "  return values.length ? Math.min(...values) : 0;\n};"},
 maxRows:{needs:['field','match','number'],source:
  "const maxRows = (rows: Row[], name: string, criteria: Record<string, unknown>): number => {\n"+
  "  const values = rows.filter((row) => match(row, criteria)).map((row) => number(field(row, name) ?? 0));\n"+
  "  return values.length ? Math.max(...values) : 0;\n};"},
 // = and <> as the Page Builder reads them: text ignores case, a typed "5" is 5, blank is 0, and
 // a * in either text is a wildcard ("*cola*" contains, "cola*" starts with, "*cola" ends with).
 sameValue:{needs:['text'],source:
  "const sameValue = (left: unknown, right: unknown): boolean => {\n"+
  "  if (left === right) return true;\n"+
  "  const blank = (value: unknown): boolean => value === null || value === undefined || value === '';\n"+
  "  if (blank(left) || blank(right)) {\n"+
  "    const other = blank(left) ? right : left;\n"+
  "    return blank(other) || other === 0 || other === false;\n"+
  "  }\n"+
  "  if (typeof left === 'boolean' || typeof right === 'boolean') {\n"+
  "    const shown = (value: unknown): string =>\n"+
  "      typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : text(value).trim().toUpperCase();\n"+
  "    return shown(left) === shown(right);\n"+
  "  }\n"+
  "  const numeric = (value: unknown): number | null => {\n"+
  "    const raw = typeof value === 'number' ? value : typeof value === 'string' ? value.trim() : '';\n"+
  "    return raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;\n"+
  "  };\n"+
  "  if (typeof left === 'number' || typeof right === 'number') {\n"+
  "    const a = numeric(left);\n"+
  "    const b = numeric(right);\n"+
  "    return a !== null && b !== null && a === b;\n"+
  "  }\n"+
  "  if (typeof left === 'string' && typeof right === 'string')\n"+
  "    return left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0;\n"+
  "  return false;\n"+
  "};"},
 equalValue:{needs:['text','sameValue'],source:
  "const equalValue = (left: unknown, right: unknown): boolean => {\n"+
  "  // A text with a wildcard is a pattern: * matches any run, anchored at both ends.\n"+
  "  const pattern = typeof right === 'string' ? right : typeof left === 'string' ? left : '';\n"+
  "  const value = typeof right === 'string' ? left : right;\n"+
  "  if (pattern && /[*?]/.test(pattern) && (value === null || value === undefined || typeof value !== 'object')) {\n"+
  "    const wildcard = pattern\n"+
  "      .replace(/[.+^${}()|[\\]\\\\]/g, '\\\\$&')\n"+
  "      .replace(/\\*/g, '.*')\n"+
  "      .replace(/\\?/g, '.');\n"+
  "    return new RegExp('^' + wildcard + '$', 'i').test(text(value));\n"+
  "  }\n"+
  "  return sameValue(left, right);\n"+
  "};"},
 totalAt:{source:
  "const totalAt = (totals: unknown[], index: number): unknown =>\n"+
  "  Array.isArray(totals) ? totals[index] : undefined;"},
 // The value and the fallback may be different types (IFERROR(1/0, "unknown")), as the Page
 // Builder engine allows: the result is the union of the two, never a type error in the app.
 tryOr:{source:
  "const tryOr = <T, U>(value: () => T, fallback: () => U): T | U => {\n"+
  "  try { return value(); } catch { return fallback(); }\n};"}
};

/** Every helper of the app, as one shared module: lib/formulas.ts. */
export const ALL_HELPERS:ReadonlyArray<string>=Object.keys(HELPERS).sort();

/**
 * lib/formulas.ts: every helper a converted app needs, written ONCE for the whole app, so a
 * page's logic imports the one function its formula became instead of carrying its own copy.
 *
 * `money` reads the tenant's currency (data.ts tenantValue), so the module imports it. The
 * caller names the helpers the app uses; with none named, every helper is written.
 */
export function formulasLibrarySource(names:Iterable<string>=ALL_HELPERS):string{
 const seen=new Set<string>(),wanted=[...new Set(names)].sort();
 const blocks=wanted.map(name=>helperSource(name,new Set(),seen)).filter(Boolean);
 const body=blocks.join('\n').split('\n')
  .map(line=>/^(const|function)\s/.test(line)?'export '+line:line)
  .join('\n');
 const standard="/** The standard types a helper reads. */\nexport type Row = Record<string, unknown>;\n"+
  "export type PageState = {values: Record<string, unknown>;\n"+
  "  set?: (component: string, property: string, value: unknown) => void};\n";
 return ['/**',
  ' * The formula helpers of this app: one plain function per formula, no library to',
  ' * install. A page imports the ones its formulas became.',
  ' */',
  // The helper reads the tenant's currency, so the module it lands in imports data.ts's.
  ...(body.includes('tenantValue(')?['import { tenantValue } from '+JSON.stringify('../data')+';','']:[]),
  standard,'',body,'' ].join('\n');
}

/** The helper's code, and the code of every helper it needs, in dependency order. */
export function helperSource(name:string,used:Set<string>,seen=new Set<string>()):string{
 if(seen.has(name))return '';
 const helper=HELPERS[name];
 if(!helper)return '';
 seen.add(name);
 const before=(helper.needs??[]).map(need=>helperSource(need,used,seen)).filter(Boolean);
 used.add(name);
 return [...before,helper.source].join('\n');
}

export const hasHelper=(name:string):boolean=>Object.prototype.hasOwnProperty.call(HELPERS,name);
