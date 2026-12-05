/**
 * One action's writes, saved in one transaction: a write may name the Id an earlier write of
 * the same action creates, so a sale's header and its lines are inserted together.
 *
 *   [{op:"create", object:"Invoice", values:{…}},
 *    {op:"create", object:"InvoiceLine", values:{Invoice:{$ref:0}}}]   // 0 = the Invoice
 *
 * The markers are replaced here, in order, with the Ids the database returned. Kept apart
 * from the route so the rule is tested without a database (/api/records-transaction).
 */
export type RecordWriteRef = { $ref: number };
export type RecordWrite = { op: 'create' | 'update' | 'remove'; object: string;
  id?: string | RecordWriteRef; values?: Record<string, unknown> };
/** A write as the transaction runs it: every reference already replaced by its Id. */
export type ResolvedRecordWrite = Omit<RecordWrite, 'id'> & { id?: string };

/** A marker: {"$ref": n}, and nothing else. */
export function isRecordRef(value: unknown): value is RecordWriteRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === '$ref' && Number.isInteger((value as RecordWriteRef).$ref);
}

/** The Id write `ref` created. Only a create that comes BEFORE this write can be named. */
export function resolveRecordRef(ref: RecordWriteRef, saved: Array<string | null>,
  index: number): string {
  const id = ref.$ref >= 0 && ref.$ref < index ? saved[ref.$ref] : null;
  if (typeof id !== 'string' || !id) {
    throw new Error('A write can only use the Id of an earlier create');
  }
  return id;
}

/** A write's Id: the text it was given, or the Id write n created. */
export function resolveWriteId(write: RecordWrite, saved: Array<string | null>,
  index: number): string | undefined {
  if (typeof write.id === 'string') return write.id;
  return write.id ? resolveRecordRef(write.id, saved, index) : undefined;
}

const DEPTH = 8;

/** A write's values with every {"$ref": n} replaced by the Id write n created. */
export function resolveWriteValues(values: Record<string, unknown>,
  saved: Array<string | null>, index: number): Record<string, unknown> {
  const walk = (value: unknown, depth: number): unknown => {
    if (depth > DEPTH) throw new Error('Invalid record reference');
    if (isRecordRef(value)) return resolveRecordRef(value, saved, index);
    if (Array.isArray(value)) return value.map(item => walk(item, depth + 1));
    if (!value || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = walk(item, depth + 1);
    }
    return out;
  };
  return walk(values, 0) as Record<string, unknown>;
}

/**
 * The writes as the transaction runs them: `save` receives each write with its refs resolved
 * and returns the Id a create made. Every write keeps its place, so a later write can name it.
 */
export async function saveRecordWrites(writes: readonly RecordWrite[],
  save: (write: ResolvedRecordWrite) => Promise<string | null>): Promise<Array<string | null>> {
  const saved: Array<string | null> = [];
  for (const [index, write] of writes.entries()) {
    const id = resolveWriteId(write, saved, index);
    const resolved: ResolvedRecordWrite = {op: write.op, object: write.object,
      ...(id === undefined ? {} : {id}),
      ...(write.values ? {values: resolveWriteValues(write.values, saved, index)} : {})};
    saved.push(await save(resolved));
  }
  return saved;
}
