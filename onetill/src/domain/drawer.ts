/**
 * The cash drawer of this till: a shift starts with an opening count (cash_count__c "Opening",
 * Name "Open") and ends with a closing count. Cash taken and paid out is in CashLedger.
 */
import { now, num, round2 } from '../lib/money';
import type { Row } from '../lib/store';
import { TillMessage, tillName, type TillContext } from './context';

export const DENOMINATIONS: Array<{ label: string; value: number }> = [
  { label: '£50', value: 50 }, { label: '£20', value: 20 }, { label: '£10', value: 10 }, { label: '£5', value: 5 },
  { label: '£2', value: 2 }, { label: '£1', value: 1 }, { label: '50p', value: 0.5 }, { label: '20p', value: 0.2 },
  { label: '10p', value: 0.1 }, { label: '5p', value: 0.05 }, { label: '2p', value: 0.02 }, { label: '1p', value: 0.01 },
];

/** The drawer open on this till now (any cashier). */
export function openDrawer(ctx: TillContext): Row | undefined {
  return ctx.store.get('cash_count__c', { count_type__c: 'Opening', Name: 'Open', till__c: tillName(ctx) });
}

/** Cash that should be in the drawer: the opening count + cash in − cash out. */
export function expectedCash(ctx: TillContext, drawer: Row): number {
  const moved = (direction: string) => ctx.store.sum('CashLedger', 'Amount', { TillSession: drawer.Id, Method: 'Cash', Direction: direction });
  return round2(num(drawer.counted_amount__c) + moved('IN') - moved('OUT'));
}

/** A sale can be paid only into this cashier's own open drawer. */
export function checkCanTakePayment(ctx: TillContext): Row {
  const drawer = openDrawer(ctx);
  if (!drawer) throw new TillMessage('Count the cash in the drawer to start your shift.');
  if (String(drawer.cashier__c) !== ctx.session.userId())
    throw new TillMessage("Another cashier's drawer is open. End their shift (handover) first.");
  return drawer;
}

export const countTotal = (counts: Record<string, number>): number =>
  round2(DENOMINATIONS.reduce((sum, { label, value }) => sum + num(counts[label]) * value, 0));

/** Start a shift: the counted float, with a line per denomination. */
export async function openShift(ctx: TillContext, counts: Record<string, number>, notes = ''): Promise<void> {
  if (openDrawer(ctx)) throw new TillMessage('A drawer is already open on this till');
  const total = countTotal(counts);
  await ctx.store.transaction('Open drawer', tx => {
    const count = tx.create('cash_count__c', {
      Name: 'Open', count_type__c: 'Opening', till__c: tillName(ctx), cashier__c: ctx.session.userId(),
      counted_amount__c: total, expected_amount__c: total, difference__c: 0, counted_at__c: now(),
      close_notes__c: 'Opening count by ' + (ctx.session.state.staff?.name ?? '') + (notes ? '. ' + notes : ''),
    });
    writeCountLines(tx, count.Id, counts);
  });
}

export function writeCountLines(tx: { create(object: string, values: Record<string, unknown>): Row }, countId: string, counts: Record<string, number>): void {
  for (const { label, value } of DENOMINATIONS) {
    const quantity = num(counts[label]);
    if (!quantity) continue;
    tx.create('cash_count_line__c', {
      Name: label, cash_count__c: countId, denomination__c: label, denomination_value__c: value,
      quantity__c: quantity, line_total__c: round2(quantity * value),
    });
  }
}
