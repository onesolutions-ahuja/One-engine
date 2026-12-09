/**
 * The local database: every record OneTill uses, kept on the device.
 *
 * Screens and actions only read and write here, so the till keeps working with no internet.
 * Each action is one `transaction()`: its writes change the local tables at once and are kept,
 * together, in the outbox. sync.ts sends each outbox batch to the server as ONE
 * /records-transaction (all of it is saved, or none of it).
 */
import type { KeyValueStorage } from './storage';

export type Row = Record<string, unknown> & { Id: string };
export type Values = Record<string, unknown>;
export type Where = Record<string, unknown>;

export type Write = { op: 'create' | 'update' | 'remove'; object: string; id: string; values?: Values };
export type Batch = { id: string; at: string; label: string; writes: Write[] };

/** What an action can do with records. */
export interface Tx {
  get(object: string, where: Where): Row | undefined;
  list(object: string, where?: Where): Row[];
  count(object: string, where?: Where): number;
  sum(object: string, field: string, where?: Where): number;
  create(object: string, values: Values): Row;
  update(object: string, id: string, values: Values): Row | undefined;
  remove(object: string, id: string): void;
}

export const LOCAL_ID = 'local-';
export const isLocalId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(LOCAL_ID);

export const newId = (): string =>
  LOCAL_ID + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2));

/** Loose equality, as the server compares a filter: 1 = "1", true = "true", blank = null. */
export function same(left: unknown, right: unknown): boolean {
  const blank = (value: unknown) => value === null || value === undefined || value === '';
  if (blank(left) || blank(right)) return blank(left) && blank(right);
  return String(left).toLowerCase() === String(right).toLowerCase();
}

export const matches = (row: Row, where: Where = {}): boolean =>
  Object.entries(where).every(([field, value]) => same(row[field], value));

export class Store {
  private tables = new Map<string, Map<string, Row>>();
  private outbox: Batch[] = [];
  /** Batches the server refused: kept (never lost), shown in Settings, not sent again by themselves. */
  private refused: Array<Batch & { error: string }> = [];
  private listeners = new Set<() => void>();
  private dirty = new Set<string>();
  private saving?: ReturnType<typeof setTimeout>;
  /** Called after an action adds a batch (sync.ts sends it). */
  onBatch?: () => void;
  /** Called after records are saved on the device (a display window on this device re-reads them). */
  onSaved?: () => void;

  constructor(private readonly storage: KeyValueStorage) {}

  /** Read everything kept on the device (call once at start-up). */
  async load(objects: string[]): Promise<void> {
    for (const object of objects) {
      const rows = (await this.storage.get<Row[]>('table:' + object)) ?? [];
      this.tables.set(object, new Map(rows.map(row => [row.Id, row])));
    }
    this.outbox = (await this.storage.get<Batch[]>('outbox')) ?? [];
    this.refused = (await this.storage.get<Array<Batch & { error: string }>>('refused')) ?? [];
    this.changed();
  }

  // ---- reading -------------------------------------------------------------------------------
  private table(object: string): Map<string, Row> {
    let table = this.tables.get(object);
    if (!table) this.tables.set(object, (table = new Map()));
    return table;
  }
  byId(object: string, id: unknown): Row | undefined {
    return typeof id === 'string' ? this.table(object).get(id) : undefined;
  }
  list(object: string, where?: Where): Row[] {
    return [...this.table(object).values()].filter(row => matches(row, where));
  }
  get(object: string, where: Where): Row | undefined {
    if (typeof where.Id === 'string' && Object.keys(where).length === 1) return this.byId(object, where.Id);
    return this.list(object, where)[0];
  }
  count(object: string, where?: Where): number { return this.list(object, where).length; }
  sum(object: string, field: string, where?: Where): number {
    return this.list(object, where).reduce((total, row) => total + (Number(row[field]) || 0), 0);
  }

  // ---- writing -------------------------------------------------------------------------------
  /**
   * One action: its writes apply locally now and are queued as one batch. If `work` throws,
   * nothing it wrote is kept.
   */
  async transaction<T>(label: string, work: (tx: Tx) => T | Promise<T>): Promise<T> {
    const writes: Write[] = [];
    const undo: Array<() => void> = [];
    const put = (object: string, row: Row) => {
      const table = this.table(object);
      const before = table.get(row.Id);
      table.set(row.Id, row);
      undo.push(() => (before ? table.set(row.Id, before) : table.delete(row.Id)));
    };
    const tx: Tx = {
      get: (object, where) => this.get(object, where),
      list: (object, where) => this.list(object, where),
      count: (object, where) => this.count(object, where),
      sum: (object, field, where) => this.sum(object, field, where),
      create: (object, values) => {
        const row: Row = { ...values, Id: newId() };
        put(object, row);
        writes.push({ op: 'create', object, id: row.Id, values: { ...values } });
        return row;
      },
      update: (object, id, values) => {
        const before = this.byId(object, id);
        if (!before) return undefined;
        const row: Row = { ...before, ...values, Id: id };
        put(object, row);
        writes.push({ op: 'update', object, id, values: { ...values } });
        return row;
      },
      remove: (object, id) => {
        const table = this.table(object);
        const before = table.get(id);
        if (!before) return;
        table.delete(id);
        undo.push(() => table.set(id, before));
        writes.push({ op: 'remove', object, id });
      },
    };
    let result: T;
    try {
      result = await work(tx);
    } catch (error) {
      undo.reverse().forEach(step => step());
      throw error;
    }
    if (writes.length) {
      writes.forEach(write => this.dirty.add(write.object));
      this.outbox.push({ id: newId(), at: new Date().toISOString(), label, writes });
      // The outbox is saved before the action returns: a sale is never only in memory.
      await this.storage.set('outbox', this.outbox);
      this.saveSoon();
      this.changed();
      this.onBatch?.();
    }
    return result;
  }

  // ---- sync support --------------------------------------------------------------------------
  pending(): readonly Batch[] { return this.outbox; }
  refusedBatches(): ReadonlyArray<Batch & { error: string }> { return this.refused; }

  /** The server refused this batch: move it aside so the sales after it still go. */
  async refuse(batchId: string, error: string): Promise<void> {
    const batch = this.outbox.find(item => item.id === batchId);
    if (!batch) return;
    this.outbox = this.outbox.filter(item => item.id !== batchId);
    this.refused.push({ ...batch, error });
    await this.storage.set('outbox', this.outbox);
    await this.storage.set('refused', this.refused);
    this.changed();
  }

  /** Try refused batches again (after the cause is fixed on the server). */
  async retryRefused(): Promise<void> {
    this.outbox = [...this.refused.map(({ error: _error, ...batch }) => batch), ...this.outbox];
    this.refused = [];
    await this.storage.set('outbox', this.outbox);
    await this.storage.set('refused', []);
    this.changed();
    this.onBatch?.();
  }

  /** Ids with a change not yet on the server: a pull must not overwrite them. */
  pendingIds(): Set<string> {
    return new Set(this.outbox.flatMap(batch => batch.writes.map(write => write.id)));
  }

  /** A batch reached the server: drop it, and give its new records their server Ids. */
  async sent(batchId: string, idMap: Map<string, string>): Promise<void> {
    this.outbox = this.outbox.filter(batch => batch.id !== batchId);
    if (idMap.size) this.renameIds(idMap);
    await this.storage.set('outbox', this.outbox);
    this.saveSoon();
    this.changed();
  }

  /** Every place a local Id appears (the row itself, a lookup field, a queued write) gets the server Id. */
  private renameIds(idMap: Map<string, string>): void {
    const swap = (value: unknown) => (typeof value === 'string' && idMap.has(value) ? idMap.get(value)! : value);
    for (const [object, table] of this.tables) {
      for (const [id, row] of [...table]) {
        let changed = false;
        const next: Row = { ...row };
        for (const [field, value] of Object.entries(row)) {
          const swapped = swap(value);
          if (swapped !== value) { next[field] = swapped; changed = true; }
        }
        if (!changed) continue;
        table.delete(id);
        table.set(next.Id, next);
        this.dirty.add(object);
      }
    }
    for (const batch of this.outbox)
      for (const write of batch.writes) {
        write.id = swap(write.id) as string;
        if (write.values) for (const field of Object.keys(write.values)) write.values[field] = swap(write.values[field]);
      }
  }

  /** Rows read from the server: replace ours, except rows we changed and have not sent yet. */
  replaceFromServer(object: string, rows: Row[], keepIfMissing: (row: Row) => boolean = () => false): void {
    const table = this.table(object);
    const pending = this.pendingIds();
    const fresh = new Map<string, Row>();
    for (const row of rows) fresh.set(row.Id, pending.has(row.Id) && table.has(row.Id) ? table.get(row.Id)! : row);
    for (const [id, row] of table)
      if (!fresh.has(id) && (isLocalId(id) || pending.has(id) || keepIfMissing(row))) fresh.set(id, row);
    this.tables.set(object, fresh);
    this.dirty.add(object);
    this.saveSoon();
    this.changed();
  }

  // ---- saving and listening ------------------------------------------------------------------
  private saveSoon(): void {
    clearTimeout(this.saving);
    this.saving = setTimeout(() => void this.flush(), 300);
  }
  async flush(): Promise<void> {
    const objects = [...this.dirty];
    this.dirty.clear();
    for (const object of objects) await this.storage.set('table:' + object, [...this.table(object).values()]);
    if (objects.length) this.onSaved?.();
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private version = 0;
  /** Changes every time any record changes (React re-reads when it does). */
  snapshot = (): number => this.version;
  private changed(): void {
    this.version++;
    this.listeners.forEach(listener => listener());
  }
}
