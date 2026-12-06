/** Staff: the list, add/edit, clock in/out, reset PIN. */
import { now, round2 } from '../lib/money';
import type { Row } from '../lib/store';
import { TillMessage, tillOf, type TillContext } from './context';

export const ROLES = ['Cashier', 'Supervisor', 'Manager', 'Owner'] as const;
export type StaffForm = { name: string; phone: string; email: string; role: string; active: boolean; store: string };

export const emptyStaffForm = (): StaffForm => ({ name: '', phone: '', email: '', role: 'Cashier', active: true, store: '' });
export const formOf = (staff: Row): StaffForm => ({
  name: String(staff.Name ?? ''), phone: String(staff.Phone ?? ''), email: String(staff.Email ?? ''),
  role: String(staff.Role ?? 'Cashier'), active: staff.Active !== false, store: String(staff.Store ?? ''),
});

export const staffList = (ctx: TillContext): Row[] =>
  ctx.store.list('StaffMember').sort((a, b) => Number(b.Active !== false) - Number(a.Active !== false) || String(a.Name).localeCompare(String(b.Name)));

/** The open clock-in of a person, if they are clocked in. */
export const clockedIn = (ctx: TillContext, staffId: string): Row | undefined => ctx.store.get('TimeEntry', { StaffMember: staffId, Status: 'In' });

/** Till permission sets, by role. The role of a person with a user account is also kept there. */
const PERMISSION_SETS: Record<string, string> = { Cashier: 'TillCashier', Supervisor: 'TillSupervisor', Manager: 'TillManager' };

/** True when the permission objects came down to this device (otherwise the server side must set them). */
export const canSetPermissions = (ctx: TillContext): boolean =>
  ['User', 'PermissionSet', 'UserPermissionSet'].every(object => ctx.store.count(object) > 0);

export async function saveStaff(ctx: TillContext, id: string | null, form: StaffForm): Promise<void> {
  if (!id && !form.name.trim()) throw new TillMessage('Enter a name');
  const values = {
    Name: form.name.trim(), Phone: form.phone || null, Email: form.email || null, Role: form.role || 'Cashier',
    Active: form.active, Store: form.store || null,
  };
  await ctx.store.transaction(id ? 'Edit staff' : 'Add staff', tx => {
    const staff = id ? tx.update('StaffMember', id, values) : tx.create('StaffMember', values);
    if (!staff || !canSetPermissions(ctx)) return;
    // Keep the till permission set in step with the role (one of the three sets, never several).
    const user = tx.get('User', { Email: form.email || staff.Email });
    const sets = Object.values(PERMISSION_SETS).map(name => tx.get('PermissionSet', { Name: name }));
    if (!user || sets.some(set => !set)) return;
    for (const link of tx.list('UserPermissionSet', { User: user.Id }))
      if (sets.some(set => set!.Id === link.PermissionSet)) tx.remove('UserPermissionSet', link.Id);
    const role = String(values.Role);
    const wanted = tx.get('PermissionSet', { Name: PERMISSION_SETS[role] ?? PERMISSION_SETS.Manager });
    tx.create('UserPermissionSet', { User: user.Id, PermissionSet: wanted!.Id });
  });
}

/** Reset PIN: the person sets a new one at the next sign-in. */
export async function resetPin(ctx: TillContext, staffId: string): Promise<string> {
  if (!ctx.store.byId('StaffMember', staffId)) throw new TillMessage('Pick a person first');
  await ctx.store.transaction('Reset PIN', tx => tx.update('StaffMember', staffId, { Pin: null, PinSet: false }));
  return 'PIN cleared. Staff sets a new PIN at next login.';
}

/** Clock in, or out when already clocked in. Works offline for staff who signed in here before. */
export async function toggleClock(ctx: TillContext, staffId: string, pin: string): Promise<string> {
  const staff = ctx.store.byId('StaffMember', staffId);
  if (!staff) throw new TillMessage('Pick your name first');
  if (pin.length < 4) throw new TillMessage('Enter your PIN first');
  if (!(await ctx.session.checkPin(staffId, pin))) throw new TillMessage('Wrong PIN');
  const open = clockedIn(ctx, staffId);
  const at = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  await ctx.store.transaction(open ? 'Clock out' : 'Clock in', tx => {
    if (open) {
      const hours = (Date.now() - new Date(String(open.ClockIn)).getTime()) / 3_600_000;
      tx.update('TimeEntry', open.Id, { ClockOut: now(), Status: 'Out', Hours: round2(Number.isFinite(hours) ? hours : 0) });
    } else {
      tx.create('TimeEntry', { Name: staff.Name, StaffMember: staffId, ClockIn: now(), Status: 'In', Till: tillOf(ctx)?.Id ?? null, Location: tillOf(ctx)?.Location ?? null });
    }
  });
  return `${String(staff.Name)} clocked ${open ? 'out' : 'in'} at ${at}`;
}
