/**
 * What every till action is given: the local records, who is signed in, and this till.
 * Actions are plain functions: (ctx, …inputs) => result. They never call the server
 * themselves (except card/QR payments, which cannot work offline anyway).
 */
import type { Session } from '../lib/session';
import type { Row, Store } from '../lib/store';

export type TillContext = { store: Store; session: Session };

/** An action that could not be done: the message is shown to the cashier as it is. */
export class TillMessage extends Error {}

/** This device's till (NamedDevice, POS Terminal, DeviceId = this device's key). */
export function tillOf(ctx: TillContext): Row | undefined {
  return ctx.store.get('NamedDevice', { DeviceId: ctx.session.state.deviceKey, DeviceType: 'POS Terminal' });
}
export const tillName = (ctx: TillContext): string => String(tillOf(ctx)?.Name ?? ctx.session.state.deviceKey);
