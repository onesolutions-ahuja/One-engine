/**
 * Keeps the device and the server in step.
 *  - push: sends each outbox batch, in order, as one server transaction.
 *  - pull: reads the records the till needs, so it can sell with no internet.
 * Runs every 30 s, when the internet comes back, and right after each action.
 */
import { listAll, OfflineError, saveTransaction, ServerError, type ServerWrite } from './api';
import { isLocalId, type Batch, type Row, type Store } from './store';

/** What the till reads from the server, and which rows of it. */
export type PullPlan = Array<{ object: string; where?: () => Record<string, string | string[]> | null }>;

export type SyncStatus = { online: boolean; pending: number; error: string; lastPull: string };

export class Sync {
  status: SyncStatus = { online: typeof navigator === 'undefined' ? true : navigator.onLine, pending: 0, error: '', lastPull: '' };
  private running = false;
  private again = false;
  private listeners = new Set<() => void>();

  constructor(private readonly store: Store, private readonly plan: PullPlan) {
    store.onBatch = () => void this.run();
  }

  start(): void {
    this.status.pending = this.store.pending().length;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => void this.run(true));
      window.addEventListener('offline', () => this.set({ online: false }));
    }
    setInterval(() => void this.run(true), 30_000);
    void this.run(true);
  }

  /** Push what is waiting, then (if asked) pull fresh records. */
  async run(pull = false): Promise<void> {
    if (this.running) { this.again = true; return; }
    this.running = true;
    const problems: string[] = [];
    try {
      // A batch the server refuses must not stop the till reading fresh records.
      try { await this.push(); } catch (error) {
        if (error instanceof OfflineError) throw error;
        problems.push('Sending: ' + message(error)); // server hiccup: the batch stays and is sent next time
      }
      if (pull) problems.push(...(await this.pull()));
      const refused = this.store.refusedBatches().length;
      if (refused) problems.unshift(refused + ' change(s) refused by the server: see Settings');
      this.set({ online: true, error: problems.join(' · ') });
      if (problems.length) console.warn('OneTill sync:', problems);
    } catch (error) {
      if (error instanceof OfflineError) this.set({ online: false });
      else this.set({ error: message(error) });
    } finally {
      this.running = false;
      this.set({ pending: this.store.pending().length });
      if (this.again) { this.again = false; void this.run(); }
    }
  }

  private async push(): Promise<void> {
    for (let batch = this.store.pending()[0]; batch; batch = this.store.pending()[0]) {
      let writes: ServerWrite[], created: Array<string | null>, ids: Array<string | null>;
      try {
        ({ writes, created } = toServerWrites(batch));
        ids = await saveTransaction(writes, batch.id);
      } catch (error) {
        // Refused (bad data, or it needs a record from a refused batch): set aside, go on.
        // Offline or a server hiccup (5xx): stop and try the same batch again later.
        const refused = (error instanceof ServerError && error.refused) || (!(error instanceof ServerError) && !(error instanceof OfflineError));
        if (!refused) throw error;
        await this.store.refuse(batch.id, message(error));
        continue;
      }
      const idMap = new Map<string, string>();
      created.forEach((localId, index) => { const id = ids[index]; if (localId && id) idMap.set(localId, id); });
      await this.store.sent(batch.id, idMap);
    }
  }

  /** Read each object on its own: one the user may not read (or that does not exist) skips only itself. */
  private async pull(): Promise<string[]> {
    const problems: string[] = [];
    for (const { object, where } of this.plan) {
      const filter = where ? where() : {};
      if (filter === null) continue;
      try {
        const rows = await listAll(object, filter);
        // Rows of other tills (a filtered read) are kept: only the rows this read covers are replaced.
        this.store.replaceFromServer(object, rows, where ? row => !coveredBy(row, filter) : undefined);
      } catch (error) {
        if (error instanceof OfflineError) throw error;
        // Not allowed to read it, or not on this server: those screens just have no data. Not a sync problem.
        if (error instanceof ServerError && (error.status === 403 || error.status === 404)) continue;
        problems.push(object + ': ' + message(error).slice(0, 120));
      }
    }
    this.set({ lastPull: new Date().toISOString() });
    return problems;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private set(change: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...change };
    this.listeners.forEach(listener => listener());
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const coveredBy = (row: Row, filter: Record<string, string | string[]>) =>
  Object.entries(filter).every(([field, value]) =>
    Array.isArray(value) ? value.includes(String(row[field])) : String(row[field]) === value);

/**
 * A batch as the server takes it: a record this batch creates is named {"$ref": n} by the
 * writes after it. `created[n]` is the local Id write n made (so its server Id can replace it).
 */
export function toServerWrites(batch: Batch): { writes: ServerWrite[]; created: Array<string | null> } {
  const refOf = new Map<string, number>();
  const created: Array<string | null> = [];
  const swap = (value: unknown): unknown => (isLocalId(value) && refOf.has(value) ? { $ref: refOf.get(value)! } : value);
  const writes = batch.writes.map((write, index): ServerWrite => {
    for (const value of [write.id, ...Object.values(write.values ?? {})])
      if (isLocalId(value) && !refOf.has(value) && !(write.op === 'create' && value === write.id))
        throw new Error('A record this sale needs was not saved yet (' + write.object + ')');
    const values = write.values
      ? Object.fromEntries(Object.entries(write.values).map(([field, value]) => [field, swap(value)]))
      : undefined;
    if (write.op === 'create') {
      refOf.set(write.id, index);
      created.push(write.id);
      return { op: 'create', object: write.object, values };
    }
    created.push(null);
    return { op: write.op, object: write.object, id: swap(write.id) as ServerWrite['id'], ...(values ? { values } : {}) };
  });
  return { writes, created };
}
