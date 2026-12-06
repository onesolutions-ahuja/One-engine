/**
 * Sign in and lock screen. Pick your name, type your PIN.
 * Locked: only the signed-in person (or a new sign-in after "Switch user") can open it.
 */
import { useEffect, useState } from 'react';
import { now } from '../lib/money';
import type { Row } from '../lib/store';
import { tillOf } from '../domain/context';
import { forceLogout, unlockToEndShift } from '../domain/shift';
import { toggleClock } from '../domain/staff';
import { Numpad, useAction, useNav, useNotice } from '../ui/kit';
import { useSyncStatus, useTill } from '../ui/hooks';

export default function LoginScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const [run, busy] = useAction();
  const sync = useSyncStatus();
  const current = ctx.session.state.staff;
  const locked = ctx.session.state.locked && !!current;
  const staff = ctx.store.list('StaffMember').filter(row => row.Active !== false).sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
  const [picked, setPicked] = useState<Row | undefined>(locked ? ctx.store.byId('StaffMember', current?.id) : undefined);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [forceAsk, setForceAsk] = useState(false);
  // Someone with no PIN yet types a new one twice; the first is kept here.
  const [firstPin, setFirstPin] = useState('');
  const notice = useNotice();
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setClock(new Date()), 15_000); return () => clearInterval(timer); }, []);
  const shop = String(ctx.session.state.company.Name ?? ctx.session.state.company.CompanyName ?? '');
  const needsNewPin = !!picked && picked.PinSet === false;

  const signIn = () => run(async () => {
    if (!picked) return setError('Pick your name first');
    if (pin.length < 4) return setError('Enter your PIN (4 to 8 digits)');
    if (needsNewPin) {
      if (!firstPin) { setFirstPin(pin); setPin(''); return setError('Type the same PIN again'); }
      if (firstPin !== pin) { setFirstPin(''); setPin(''); return setError("The PINs didn't match. Start again"); }
      // The server hashes the PIN when this change is saved.
      await ctx.store.transaction('Set PIN', tx => { tx.update('StaffMember', picked.Id, { Pin: pin, PinSet: true }); });
      await ctx.session.startWithNewPin(picked, pin);
      setFirstPin(''); setPin(''); setError('');
      await clockIn(picked);
      go('sale');
      return;
    }
    const ok = await ctx.session.signIn(picked, pin);
    setPin('');
    if (!ok) return setError(sync.online ? 'Wrong PIN' : 'Wrong PIN, or this person has not signed in on this till before');
    setError('');
    await clockIn(picked);
    go('sale');
  });

  const clockIn = (person: Row) => ctx.store.transaction('Clock in', tx => {
    if (tx.get('TimeEntry', { StaffMember: person.Id, Status: 'In' })) return;
    const till = tillOf(ctx);
    tx.create('TimeEntry', { Name: person.Name, StaffMember: person.Id, ClockIn: now(), Status: 'In', Till: till?.Id ?? null, Location: till?.Location ?? null });
  });

  return (
    <main className="login">
      <section className="login-staff">
        <header className="login-head">
          <strong>{shop}</strong>
          <span className="clock">{clock.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} {clock.toTimeString().slice(0, 5)}</span>
        </header>
        <h1>{locked ? 'Locked' : "Who's working?"}</h1>
        {!sync.online && <p className="badge warn">Offline: staff who signed in here before can still sign in</p>}
        <div className="staff-grid">
          {staff.map(person => (
            <button key={person.Id} disabled={locked && person.Id !== current?.id}
              className={'staff-card' + (picked?.Id === person.Id ? ' selected' : '')}
              onClick={() => { setPicked(person); setError(''); setFirstPin(''); setPin(''); }}>
              {person.Photo ? <img src={String(person.Photo)} alt="" /> : <span className="avatar">{String(person.Name ?? '?').slice(0, 1)}</span>}
              <strong>{String(person.Name ?? '')}</strong>
              <small>{String(person.Role ?? '')}</small>
            </button>
          ))}
          {!staff.length && <p className="muted">{sync.error ? 'Could not read staff: ' + sync.error
            : !sync.online ? "Can't reach the server. Check the internet, then wait a moment."
            : sync.lastPull ? 'No active staff found. Add staff in Une (Staff Members).' : 'Reading staff from the server…'}</p>}
        </div>
      </section>
      <section className="login-pin">
        <h2>{picked ? String(picked.Name) : 'Pick your name'}</h2>
        {needsNewPin && <p className="muted">{firstPin ? 'Type your new PIN again' : 'Choose a PIN (4 to 8 digits)'}</p>}
        <div className="pin-dots" aria-label="PIN">{'●'.repeat(pin.length) || <span className="muted">PIN</span>}</div>
        <Numpad value={pin} onChange={value => { setPin(value); setError(''); }} max={8} />
        {error && <p className="error">{error}</p>}
        <button className="btn primary block" disabled={busy} onClick={() => void signIn()}>{locked ? 'Unlock' : 'Sign in'}</button>
        {!locked && <button className="btn block" disabled={busy || needsNewPin} onClick={() => void run(async () => {
          if (!picked) throw new Error('Pick your name first');
          const message = await toggleClock(ctx, picked.Id, pin);
          setPin('');
          notice({ kind: 'info', text: message });
        })}>Clock in / out</button>}
        {locked && <button className="btn block" disabled={busy} onClick={() => void run(async () => {
          await unlockToEndShift(ctx, pin);
          setPin('');
          go('cashup');
        })}>End shift</button>}
        {locked && <button className="btn ghost block" onClick={() => { ctx.session.signOut(); setPicked(undefined); }}>Switch user</button>}
        {locked && (forceAsk
          ? <button className="btn danger block" onClick={() => void run(async () => {
              // The drawer closes at the books figure; any short stays on this cashier.
              await forceLogout(ctx);
              setForceAsk(false);
              ctx.session.signOut();
              setPicked(undefined);
            })}>Tap again to force logout (drawer closes at the books figure)</button>
          : <button className="btn ghost block" onClick={() => setForceAsk(true)}>Force logout</button>)}
      </section>
    </main>
  );
}
