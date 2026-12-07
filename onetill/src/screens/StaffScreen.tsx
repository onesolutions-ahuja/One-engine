/** Staff: list, add/edit, clock in/out with PIN, reset PIN. */
import { useState } from 'react';
import { ROLES, canSetPermissions, clockedIn, emptyStaffForm, formOf, resetPin, saveStaff, staffList, toggleClock, type StaffForm } from '../domain/staff';
import type { Row } from '../lib/store';
import { Modal, Numpad, useAction, useNotice } from '../ui/kit';
import { useTill } from '../ui/hooks';
import { CatalogueSections, TopBar } from '../ui/TopBar';

type Popup = { kind: 'edit'; staff: Row | null } | { kind: 'clock'; staff: Row };

export default function StaffScreen() {
  const ctx = useTill();
  const notify = useNotice();
  const [run, busy] = useAction();
  const [popup, setPopup] = useState<Popup | null>(null);

  const reset = (staff: Row) => run(async () => {
    if (!window.confirm(`Clear the PIN of ${String(staff.Name)}?`)) return;
    notify({ kind: 'info', text: await resetPin(ctx, staff.Id) });
  });

  return (
    <div className="screen">
      <TopBar title="Employees"><CatalogueSections /></TopBar>
      <div className="page">
        <div className="row-buttons" style={{ justifyContent: 'flex-start' }}>
          <button className="btn primary" onClick={() => setPopup({ kind: 'edit', staff: null })}>Add employee</button>
        </div>
        <table className="grid">
          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>
            {staffList(ctx).map(staff => (
              <tr key={staff.Id}>
                <td>{String(staff.Name)}</td>
                <td>{String(staff.Role ?? '')}</td>
                <td>
                  {staff.Active === false ? <span className="badge">Not active</span>
                    : clockedIn(ctx, staff.Id) ? <span className="badge ok">Clocked in</span> : <span className="muted">Out</span>}
                </td>
                <td>
                  <div className="row-buttons" style={{ margin: 0 }}>
                    <button className="btn small" onClick={() => setPopup({ kind: 'clock', staff })}>{clockedIn(ctx, staff.Id) ? 'Clock out' : 'Clock in'}</button>
                    <button className="btn small" onClick={() => setPopup({ kind: 'edit', staff })}>Edit</button>
                    <button className="btn small" disabled={busy} onClick={() => reset(staff)}>Reset PIN</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {popup?.kind === 'edit' && <EditStaff staff={popup.staff} onClose={() => setPopup(null)} />}
      {popup?.kind === 'clock' && <Clock staff={popup.staff} onClose={() => setPopup(null)} />}
    </div>
  );
}

function EditStaff({ staff, onClose }: { staff: Row | null; onClose: () => void }) {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [form, setForm] = useState<StaffForm>(staff ? formOf(staff) : emptyStaffForm());
  const set = (change: Partial<StaffForm>) => setForm({ ...form, ...change });
  const stores = ctx.store.list('Location');
  const save = () => run(async () => { await saveStaff(ctx, staff?.Id ?? null, form); onClose(); });
  return (
    <Modal title={staff ? 'Edit staff' : 'Add staff'} onClose={onClose}>
      <label className="field">Name<input className="input" value={form.name} onChange={event => set({ name: event.target.value })} /></label>
      <label className="field">Phone<input className="input" type="tel" value={form.phone} onChange={event => set({ phone: event.target.value })} /></label>
      <label className="field">Email<input className="input" type="email" value={form.email} onChange={event => set({ email: event.target.value })} /></label>
      <div className="chips">
        {ROLES.map(role => <button key={role} className={'chip' + (form.role === role ? ' active' : '')} onClick={() => set({ role })}>{role}</button>)}
      </div>
      {stores.length > 0 && (
        <label className="field">Store
          <select className="input" value={form.store} onChange={event => set({ store: event.target.value })}>
            <option value="">None</option>
            {stores.map(store => <option key={store.Id} value={store.Id}>{String(store.Name)}</option>)}
          </select>
        </label>
      )}
      <label><input type="checkbox" checked={form.active} onChange={event => set({ active: event.target.checked })} /> Active</label>
      {!canSetPermissions(ctx) && <p className="muted">The till permissions of this person are set on the server.</p>}
      <div className="row-buttons">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}

function Clock({ staff, onClose }: { staff: Row; onClose: () => void }) {
  const ctx = useTill();
  const notify = useNotice();
  const [run, busy] = useAction();
  const [pin, setPin] = useState('');
  const out = !!clockedIn(ctx, staff.Id);
  const go = () => run(async () => {
    try { notify({ kind: 'info', text: await toggleClock(ctx, staff.Id, pin) }); onClose(); } catch (error) { setPin(''); throw error; }
  });
  return (
    <Modal title={`${out ? 'Clock out' : 'Clock in'}: ${String(staff.Name)}`} onClose={onClose}>
      <div className="amount-display">{pin ? '•'.repeat(pin.length) : <span className="muted">PIN</span>}</div>
      <Numpad value={pin} onChange={setPin} max={8} />
      <button className="btn primary block" disabled={busy || pin.length < 4} onClick={go}>{out ? 'Clock out' : 'Clock in'}</button>
    </Modal>
  );
}
