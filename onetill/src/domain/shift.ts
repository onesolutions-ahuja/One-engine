/**
 * Cash count and shift: end of shift, hand over, cash in/out, X report, close the day,
 * forced logout. Starting a shift (the opening count) is `openShift` in drawer.ts; here it is
 * written again only when the old till compared the float with the last close.
 */
import * as api from '../lib/api';
import { money, now, num, round2 } from '../lib/money';
import type { Row, Tx } from '../lib/store';
import { TillMessage, tillName, type TillContext } from './context';
import { countTotal, expectedCash, openDrawer, writeCountLines } from './drawer';

/** Short or over by this much (£) or more must be confirmed by the cashier. */
export const WARN_DIFFERENCE = 1;

export type DrawerState = { kind: 'none' | 'mine' | 'other'; text: string };
export type CountOptions = { notes?: string; cardAmount?: number; confirmed?: boolean };
/** Either a question for the cashier ("Continue anyway?") or the finished result. */
export type CountResult = { ask: string } | { message: string; countId?: string };

/** The StaffMember of the signed-in user. */
export function myStaff(ctx: TillContext): Row | undefined {
  return ctx.store.get('StaffMember', { User: ctx.session.userId() }) ?? ctx.store.byId('StaffMember', ctx.session.state.staff?.id);
}
const isManager = (ctx: TillContext) => myStaff(ctx)?.Role === 'Manager';

/** Only the drawer's own cashier, or a manager, may count it. */
function ownsDrawer(ctx: TillContext, drawer: Row): boolean {
  return !drawer.cashier__c || String(drawer.cashier__c) === ctx.session.userId() || isManager(ctx);
}

/** The line shown at the top of the cash count (the old CcState_label). */
export function drawerState(ctx: TillContext): DrawerState {
  const drawer = openDrawer(ctx);
  const till = tillName(ctx) + ' · ';
  if (!drawer) return { kind: 'none', text: till + 'No drawer open. Count your float, then tap Open my drawer.' };
  if (String(drawer.cashier__c) === ctx.session.userId())
    return { kind: 'mine', text: till + 'Your drawer is open. End my shift = hand over. Close the day = End of Day.' };
  const who = staffName(ctx, drawer.cashier__c) || 'Another cashier';
  return { kind: 'other', text: till + who + "'s drawer is open. Count the cash and tap Take over: any difference goes on " + who + '.' };
}

/** The newest real closing count of this till (a handover that is waiting does not count). */
export function lastClose(ctx: TillContext): Row | undefined {
  return ctx.store.list('cash_count__c', { count_type__c: 'Closing', till__c: tillName(ctx) })
    .filter(count => count.Name !== 'Pending')
    .sort((a, b) => String(a.counted_at__c ?? '').localeCompare(String(b.counted_at__c ?? '')))
    .pop();
}

const differenceText = (difference: number) => (difference < 0 ? 'Short ' : 'Over ') + money(Math.abs(difference));
const matchesBooks = (difference: number) => Math.abs(difference) < WARN_DIFFERENCE;

/** Clock the person out when their shift ends (every shift end does this). */
function clockOut(tx: Tx, staff: Row | undefined): void {
  const entry = staff && tx.get('TimeEntry', { StaffMember: staff.Id, Status: 'In' });
  if (!entry) return;
  const hours = (Date.now() - new Date(String(entry.ClockIn)).getTime()) / 3_600_000;
  tx.update('TimeEntry', entry.Id, { ClockOut: now(), Status: 'Out', Hours: round2(Number.isFinite(hours) ? hours : 0) });
}

async function openDrawerDevice(ctx: TillContext): Promise<void> {
  const device = ctx.store.get('NamedDevice', { DeviceType: 'Cash Drawer', Active: true });
  if (!device) return;
  try { await api.deviceCommand(String(device.DeviceId ?? device.Id), 'OPEN_DRAWER'); } catch { /* the drawer can be opened by hand */ }
}

// ---- opening and closing counts --------------------------------------------------------------

/** The cash count button: opens the drawer when none is open, else ends the shift. */
export function saveCount(ctx: TillContext, counts: Record<string, number>, options: CountOptions = {}): Promise<CountResult> {
  return openDrawer(ctx) ? closeCount(ctx, counts, options, 'shift') : openCount(ctx, counts, options);
}

/** Opening count, compared with what the last close left in the drawer. */
async function openCount(ctx: TillContext, counts: Record<string, number>, options: CountOptions): Promise<CountResult> {
  const total = countTotal(counts);
  const last = lastClose(ctx);
  // After a forced logout nobody counted: the books figure is what should be there, and the short goes on the leaver.
  const forced = String(last?.close_notes__c ?? '').startsWith('Forced');
  const expected = forced ? num(last?.expected_amount__c) : num(last?.counted_amount__c);
  const difference = round2(total - expected);
  // A brand new till has no last close to compare with.
  if (last && !matchesBooks(difference) && !options.confirmed) {
    const tail = forced ? ' against the books. Goes on the cashier who left. Continue?'
      : ` against last close (${money(last?.counted_amount__c)} by ${staffName(ctx, last?.cashier__c) || 'nobody'}). Continue?`;
    return { ask: differenceText(difference) + tail };
  }
  const notes = `Opening count by ${ctx.session.state.staff?.name ?? ''}. Last close ${money(last?.counted_amount__c)} by ${staffName(ctx, last?.cashier__c) || 'nobody'}`
    + (options.notes ? '. ' + options.notes : '');
  await ctx.store.transaction('Open drawer', tx => {
    const count = tx.create('cash_count__c', {
      Name: 'Open', count_type__c: 'Opening', till__c: tillName(ctx), cashier__c: ctx.session.userId(),
      counted_amount__c: total, expected_amount__c: forced ? total : expected, difference__c: forced ? 0 : difference,
      card_counted_amount__c: num(options.cardAmount), counted_at__c: now(), close_notes__c: notes,
    });
    writeCountLines(tx, count.Id, counts);
    // The forced close is now counted: it keeps the short against the cashier who left.
    if (forced && last) tx.update('cash_count__c', last.Id, {
      counted_amount__c: total, difference__c: round2(total - num(last.expected_amount__c)),
      close_notes__c: 'Counted later (forced logout) by ' + (myStaff(ctx)?.Name ?? ''),
    });
  });
  await openDrawerDevice(ctx);
  return { message: 'Drawer opened. Float ' + money(total) };
}

function staffName(ctx: TillContext, userId: unknown): string {
  return userId ? String(ctx.store.get('StaffMember', { User: userId })?.Name ?? '') : '';
}

/** End shift ("shift") or close the day ("day"): the closing count, then the drawer is closed. */
async function closeCount(ctx: TillContext, counts: Record<string, number>, options: CountOptions, kind: 'shift' | 'day'): Promise<CountResult> {
  const drawer = openDrawer(ctx);
  if (!drawer) throw new TillMessage('No drawer is open.');
  if (!ownsDrawer(ctx, drawer)) throw new TillMessage(kind === 'day'
    ? 'This drawer belongs to another cashier. They must sign in and end their shift, or ask a manager.' : 'Not your drawer.');
  const total = countTotal(counts);
  const expected = expectedCash(ctx, drawer);
  const difference = round2(total - expected);
  if (!matchesBooks(difference) && !options.confirmed) return { ask: differenceText(difference) + ' against the books. Continue anyway?' };
  const label = kind === 'day' ? 'End of day' : 'End shift';
  const closing = await ctx.store.transaction(label, tx => {
    const count = tx.create('cash_count__c', {
      Name: 'Closed', count_type__c: 'Closing', till__c: tillName(ctx), cashier__c: drawer.cashier__c || ctx.session.userId(),
      counted_amount__c: total, expected_amount__c: expected, difference__c: difference,
      card_counted_amount__c: num(options.cardAmount), counted_at__c: now(),
      close_notes__c: label + (options.notes ? ': ' + options.notes : ''),
    });
    writeCountLines(tx, count.Id, counts);
    tx.update('cash_count__c', drawer.Id, { Name: 'Closed' });
    clockOut(tx, myStaff(ctx));
    return count;
  });
  const result = matchesBooks(difference) ? 'Cash matches the books.' : differenceText(difference) + ' saved.';
  return kind === 'day'
    ? { message: 'Day closed. ' + result + " Bank the cash and leave tomorrow's float.", countId: closing.Id }
    : { message: 'Shift ended. ' + result, countId: closing.Id };
}

/** Close the day. With no drawer open it only finds the last End of Day, to print again. */
export async function closeDay(ctx: TillContext, counts: Record<string, number>, options: CountOptions = {}): Promise<CountResult> {
  if (!openDrawer(ctx)) {
    const last = lastClose(ctx);
    if (!last) throw new TillMessage('Close the day first');
    return { message: '', countId: last.Id };
  }
  return closeCount(ctx, counts, options, 'day');
}

/**
 * Take over another cashier's open drawer (they left without ending their shift): the count
 * closes their drawer, any difference goes on them, and the same cash opens this person's drawer.
 */
export async function takeOverDrawer(ctx: TillContext, counts: Record<string, number>, options: CountOptions = {}): Promise<CountResult> {
  const drawer = openDrawer(ctx);
  if (!drawer) throw new TillMessage('No drawer is open.');
  if (String(drawer.cashier__c) === ctx.session.userId()) throw new TillMessage('This is your own drawer.');
  const total = countTotal(counts);
  const expected = expectedCash(ctx, drawer);
  const difference = round2(total - expected);
  const who = staffName(ctx, drawer.cashier__c) || 'the cashier who left';
  if (!matchesBooks(difference) && !options.confirmed) return { ask: differenceText(difference) + ' against the books. Goes on ' + who + '. Continue?' };
  const me = ctx.session.state.staff?.name ?? '';
  await ctx.store.transaction('Take over drawer', tx => {
    const closing = tx.create('cash_count__c', {
      Name: 'Closed', count_type__c: 'Closing', till__c: tillName(ctx), cashier__c: drawer.cashier__c,
      counted_amount__c: total, expected_amount__c: expected, difference__c: difference,
      card_counted_amount__c: num(options.cardAmount), counted_at__c: now(), close_notes__c: 'Taken over by ' + me,
    });
    writeCountLines(tx, closing.Id, counts);
    tx.update('cash_count__c', drawer.Id, { Name: 'Closed' });
    const opening = tx.create('cash_count__c', {
      Name: 'Open', count_type__c: 'Opening', till__c: tillName(ctx), cashier__c: ctx.session.userId(),
      counted_amount__c: total, expected_amount__c: total, difference__c: 0, counted_at__c: now(),
      close_notes__c: 'Taken over from ' + who + (options.notes ? '. ' + options.notes : ''),
    });
    writeCountLines(tx, opening.Id, counts);
  });
  await openDrawerDevice(ctx);
  return { message: (matchesBooks(difference) ? 'Cash matches the books.' : differenceText(difference) + ' saved on ' + who + '.') + ' Your drawer is open.' };
}

// ---- handover --------------------------------------------------------------------------------

/** Count the drawer and leave it waiting for the next cashier. Returns the waiting count's Id. */
export async function startHandover(ctx: TillContext, counts: Record<string, number>, cardAmount = 0): Promise<string> {
  const drawer = openDrawer(ctx);
  if (!drawer) throw new TillMessage('No drawer is open to hand over.');
  if (!ownsDrawer(ctx, drawer)) throw new TillMessage('This drawer belongs to another cashier.');
  const total = countTotal(counts);
  if (total <= 0) throw new TillMessage('Count the cash first, then tap Hand over.');
  const expected = expectedCash(ctx, drawer);
  const pending = await ctx.store.transaction('Hand over', tx => {
    for (const old of tx.list('cash_count__c', { Name: 'Pending', till__c: tillName(ctx) })) tx.remove('cash_count__c', old.Id);
    return tx.create('cash_count__c', {
      Name: 'Pending', count_type__c: 'Closing', till__c: tillName(ctx), cashier__c: drawer.cashier__c || ctx.session.userId(),
      counted_amount__c: total, expected_amount__c: expected, difference__c: round2(total - expected),
      card_counted_amount__c: num(cardAmount), counted_at__c: now(), close_notes__c: 'Handover pending',
    });
  });
  return pending.Id;
}

/** The handover was cancelled: the waiting count is thrown away. */
export function cancelHandover(ctx: TillContext, pendingId: string): Promise<void> {
  return ctx.store.transaction('Cancel handover', tx => tx.remove('cash_count__c', pendingId));
}

/** The next cashier enters their PIN: the old drawer closes and a new one opens in their name. */
export async function acceptHandover(ctx: TillContext, pendingId: string, toStaffId: string, pin: string): Promise<void> {
  const next = ctx.store.byId('StaffMember', toStaffId);
  if (!next) throw new TillMessage('Pick who takes over');
  if (pin.length < 4) throw new TillMessage('Next cashier: enter your PIN');
  const pending = ctx.store.byId('cash_count__c', pendingId);
  if (!pending) throw new TillMessage('This handover is no longer waiting.');
  const leaving = myStaff(ctx);
  if (!(await ctx.session.signIn(next, pin))) throw new TillMessage('Wrong PIN, try again');
  await ctx.store.transaction('Handover accepted', tx => {
    tx.update('cash_count__c', pending.Id, { Name: 'Closed', close_notes__c: 'Handover to ' + String(next.Name ?? '') });
    const open = tx.get('cash_count__c', { count_type__c: 'Opening', Name: 'Open', till__c: pending.till__c });
    if (open) tx.update('cash_count__c', open.Id, { Name: 'Closed' });
    clockOut(tx, leaving);
    tx.create('cash_count__c', {
      Name: 'Open', count_type__c: 'Opening', till__c: pending.till__c, cashier__c: next.User, counted_amount__c: pending.counted_amount__c,
      expected_amount__c: pending.counted_amount__c, difference__c: 0, counted_at__c: now(),
      close_notes__c: 'Handover from ' + String(leaving?.Name ?? 'previous cashier'),
    });
    if (!tx.get('TimeEntry', { StaffMember: next.Id, Status: 'In' }))
      tx.create('TimeEntry', { Name: next.Name, StaffMember: next.Id, ClockIn: now(), Status: 'In', Till: tillOf(ctx, tx)?.Id ?? null, Location: tillOf(ctx, tx)?.Location ?? null });
  });
}
const tillOf = (ctx: TillContext, tx: Tx) => tx.get('NamedDevice', { DeviceId: ctx.session.state.deviceKey, DeviceType: 'POS Terminal' });

// ---- cash in and out -------------------------------------------------------------------------

/** Cash put in or taken out of the drawer, with the reason (kept in the CashLedger). */
export async function moveCash(ctx: TillContext, direction: 'IN' | 'OUT', amount: number, reason: string): Promise<string> {
  const drawer = openDrawer(ctx);
  const word = direction === 'IN' ? 'in' : 'out';
  if (!drawer) throw new TillMessage('Open the day first (opening count)');
  if (!(amount > 0)) throw new TillMessage('Cash amount must be more than zero');
  if (!reason.trim()) throw new TillMessage(`Enter a reason for the cash ${word}`);
  await ctx.store.transaction('Cash ' + word, tx => tx.create('CashLedger', {
    Name: `Cash ${word}: ${reason.trim().slice(0, 60)}`, TransactionType: direction === 'IN' ? 'Adjustment' : 'Payout', Direction: direction,
    Amount: round2(amount), Method: 'Cash', TillSession: drawer.Id, User: ctx.session.userId(), SourceApp: 'Till',
    TransactionDate: now(), Notes: reason.trim(), Status: 'Posted',
  }));
  await openDrawerDevice(ctx);
  return `Cash ${word} saved`;
}

// ---- X report, lock screen --------------------------------------------------------------------

export type XReport = { float: number; cashIn: number; cashOut: number; card: number; expected: number };

/** The figures so far; the drawer stays open. */
export function xReport(ctx: TillContext): XReport {
  const drawer = openDrawer(ctx);
  if (!drawer) throw new TillMessage('No drawer open on this till');
  const sum = (method: string, direction: string) => ctx.store.sum('CashLedger', 'Amount', { TillSession: drawer.Id, Method: method, Direction: direction });
  return { float: num(drawer.counted_amount__c), cashIn: sum('Cash', 'IN'), cashOut: sum('Cash', 'OUT'), card: sum('Card', 'IN'), expected: expectedCash(ctx, drawer) };
}
export const xReportText = (report: XReport): string =>
  `X report (drawer stays open): Float ${money(report.float)} · Cash in ${money(report.cashIn)} · Cash out ${money(report.cashOut)}`
  + ` · Card ${money(report.card)} · Expected cash ${money(report.expected)}`;

/** Lock screen "End shift": the PIN unlocks; the lock screen then opens the cash count. */
export async function unlockToEndShift(ctx: TillContext, pin: string): Promise<void> {
  const me = myStaff(ctx);
  if (!me) throw new TillMessage('No staff member is linked to this user');
  if (pin.length < 4) throw new TillMessage('Enter your PIN');
  if (!(await ctx.session.signIn(me, pin))) throw new TillMessage('Wrong PIN');
}

/** Lock screen "Force logout": the drawer closes at the books figure; any short stays on this cashier. */
export async function forceLogout(ctx: TillContext): Promise<void> {
  const drawer = openDrawer(ctx);
  if (!drawer) return;
  const books = expectedCash(ctx, drawer);
  await ctx.store.transaction('Forced logout', tx => {
    tx.create('cash_count__c', {
      Name: 'Closed', count_type__c: 'Closing', till__c: tillName(ctx), cashier__c: drawer.cashier__c,
      counted_amount__c: books, expected_amount__c: books, difference__c: 0, counted_at__c: now(), close_notes__c: 'Forced logout, not counted',
    });
    tx.update('cash_count__c', drawer.Id, { Name: 'Closed' });
  });
}

/** What to check before closing: open kitchen orders and held sales. */
export function closingChecklist(ctx: TillContext): string {
  const kitchen = ctx.store.count('Order', { KitchenStatus: 'New' }) + ctx.store.count('Order', { KitchenStatus: 'Preparing' });
  return `Before you close: ${kitchen} open kitchen orders, ${ctx.store.count('Cart', { Status: 'Held' })} held sales`;
}
