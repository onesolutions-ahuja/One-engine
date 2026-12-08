/** data/writes.ts of a converted app: the writes of one action, saved together. */
export const WRITES=`/**
 * The writes of one action: kept together and saved in ONE transaction, all of them or none,
 * and the single create / update / remove a page's code calls.
 */
import { send } from './auth';
import { actionFailed } from './dialog';
import type { Row, Where } from './records';

export async function create(object: string, values: Where): Promise<Row | undefined> {
  // A write before a read it may affect: the kept writes are saved first, in order.
  await flushWrites();
  const answer = (await send('POST', '/records/' + encodeURIComponent(object), values)) as
    { id?: string; record?: Row } | undefined;
  return answer?.record ?? (answer?.id ? { Id: answer.id } : undefined);
}

export async function update(object: string, id: unknown, values: Where): Promise<Row | undefined> {
  await flushWrites();
  const answer = (await send('PATCH',
    '/records/' + encodeURIComponent(object) + '/' + encodeURIComponent(String(id)), values)) as
    { record?: Row } | undefined;
  return answer?.record;
}

export async function remove(object: string, id: unknown): Promise<void> {
  await flushWrites();
  await send('DELETE', '/records/' + encodeURIComponent(object) + '/' + encodeURIComponent(String(id)));
}

/** A created record's Id, before the action is saved: {"$ref": n} is the Id write n creates. */
type Ref = { $ref: number };
/** One write an action makes: kept until the action ends, then saved with the rest. */
type Write = { op: 'create' | 'update' | 'remove'; object: string; id?: string | Ref; values?: Where };

let pending: Write[] | null = null;
let turn: Promise<unknown> = Promise.resolve();

/**
 * An action's writes: kept together and saved in ONE transaction, all of them or none.
 * The generated action wraps its body in this (page.logic.ts: actionWrites).
 */
/**
 * One tap: its writes are saved together, and a tap that fails shows its error in the app's
 * dialog instead of failing silently.
 */
export async function writeAction(run: () => Promise<void>): Promise<void> {
  try {
    await actionWrites(run);
  } catch (error) {
    actionFailed(error);
  }
}

export function actionWrites<T>(run: () => Promise<T>): Promise<T> {
  // An action started by another action: the same writes, and nothing is left unsent.
  if (pending) return run().then(async value => { await flushWrites(); return value; });
  // One action at a time in this window, so its writes keep the order it made them in.
  const started = turn.then(async () => {
    pending = [];
    try {
      const value = await run();
      await flushWrites();
      return value;
    } finally {
      pending = null;
    }
  });
  turn = started.catch(() => undefined);
  return started;
}

/** Save the writes kept so far: ONE request, ONE server transaction, all or none. */
export async function flushWrites(): Promise<void> {
  if (!pending || !pending.length) return;
  // The server takes 500 writes in one transaction; a bigger action must be split by hand.
  if (pending.length > 500) throw new Error('An action can save at most 500 records; it has ' + pending.length);
  const writes = pending.splice(0, pending.length);
  try {
    await send('POST', '/records-transaction', { writes });
  } catch (error) {
    pending.unshift(...writes);
    throw error;
  }
}

/** Keep a write for the end of the action; one made outside an action is sent at once.
 * Its place in the kept writes is the number a later write names it by ({"$ref": n}). */
function keep(write: Write): number {
  if (pending) { pending.push(write); return pending.length - 1; }
  pending = [write];
  void flushWrites().catch(() => undefined);
  return 0;
}

/** CREATERECORD / UPDATERECORD / DELETERECORD: always kept for the action's one transaction.
 * A create returns its row with the values it wrote, and an Id marker the server fills in. */
export function queueCreate(object: string, values: Where): Row {
  const at = keep({ op: 'create', object, values });
  return { Id: { $ref: at } as Ref, ...values };
}
export function queueUpdate(object: string, id: unknown, values: Where): Row {
  keep({ op: 'update', object, id: id as string | Ref, values });
  return { Id: id, ...values };
}
export function queueRemove(object: string, id: unknown): void {
  keep({ op: 'remove', object, id: id as string | Ref });
}

`;
