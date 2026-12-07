/**
 * Sign in (Smart Till's "Who's working?" page) and the lock screen.
 * Sign in: pick your name, type your PIN (on the pad or the keyboard). Clock in / out and Forgot PIN sit under Sign in.
 * Locked: a wallpaper with the clock; only the signed-in person's PIN opens it. Force logout is in the corner.
 */
import { useEffect, useState } from 'react';
import * as api from '../lib/api';
import { now } from '../lib/money';
import type { Row } from '../lib/store';
import { tillOf } from '../domain/context';
import { openDrawer } from '../domain/drawer';
import { forceLogout, unlockToEndShift } from '../domain/shift';
import { toggleClock } from '../domain/staff';
import { Fit } from '../ui/Fit';
import { Modal, useAction, useDigitKeys, useNav, useNotice } from '../ui/kit';
import { useSyncStatus, useTill } from '../ui/hooks';
import './LoginScreen.css';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Del'];

function PinPad({ pin, setPin, className }: { pin: string; setPin: (pin: string) => void; className: string }) {
  const press = (key: string) => (key === 'Clear' ? setPin('') : key === 'Del' ? setPin(pin.slice(0, -1)) : pin.length < 8 && setPin(pin + key));
  return (
    <div className={className}>
      {KEYS.map(key => <button key={key} type="button" className={key.length > 1 ? 'word' : ''} onClick={() => press(key)}>{key}</button>)}
    </div>
  );
}

function useClock(every = 15_000) {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setClock(new Date()), every); return () => clearInterval(timer); }, [every]);
  return clock;
}

const Avatar = ({ person, className }: { person: Row; className: string }) => (
  person.Photo ? <img className={className} src={String(person.Photo)} alt="" /> : <span className={className + ' initial'}>{String(person.Name ?? '?').slice(0, 1)}</span>
);

export default function LoginScreen() {
  const ctx = useTill();
  const current = ctx.session.state.staff;
  return ctx.session.state.locked && current ? <LockScreen /> : <SignIn />;
}

function SignIn() {
  const ctx = useTill();
  const { go } = useNav();
  const [run, busy] = useAction();
  const sync = useSyncStatus();
  const notice = useNotice();
  const staff = ctx.store.list('StaffMember').filter(row => row.Active !== false).sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
  const [picked, setPicked] = useState<Row | undefined>();
  const [pin, setPinText] = useState('');
  const [error, setError] = useState('');
  const [forgot, setForgot] = useState(false);
  // Someone with no PIN yet types a new one twice; the first is kept here.
  const [firstPin, setFirstPin] = useState('');
  const shop = String(ctx.session.state.company.Name ?? ctx.session.state.company.CompanyName ?? '');
  const needsNewPin = !!picked && picked.PinSet === false;
  const setPin = (value: string) => { setPinText(value); setError(''); };

  const clockIn = (person: Row) => ctx.store.transaction('Clock in', tx => {
    if (tx.get('TimeEntry', { StaffMember: person.Id, Status: 'In' })) return;
    const till = tillOf(ctx);
    tx.create('TimeEntry', { Name: person.Name, StaffMember: person.Id, ClockIn: now(), Status: 'In', Till: till?.Id ?? null, Location: till?.Location ?? null });
  });

  const signIn = () => run(async () => {
    if (!picked) return setError('Pick your name first');
    if (pin.length < 4) return setError('Enter your PIN (4 to 8 digits)');
    if (needsNewPin) {
      if (!firstPin) { setFirstPin(pin); setPinText(''); return setError('Type the same PIN again'); }
      if (firstPin !== pin) { setFirstPin(''); setPinText(''); return setError("The PINs didn't match. Start again"); }
      // The server hashes the PIN when this change is saved.
      await ctx.store.transaction('Set PIN', tx => { tx.update('StaffMember', picked.Id, { Pin: pin, PinSet: true }); });
      await ctx.session.startWithNewPin(picked, pin);
      setFirstPin(''); setPinText(''); setError('');
      await clockIn(picked);
      startShift();
      return;
    }
    const ok = await ctx.session.signIn(picked, pin);
    setPinText('');
    if (!ok) return setError(sync.online ? 'Wrong PIN' : 'Wrong PIN, or this person has not signed in on this till before');
    setError('');
    await clockIn(picked);
    startShift();
  });
  /** The shift starts at sign-in: count the float (or take over another cashier's drawer) once, then sell. */
  const startShift = () => {
    const drawer = tillOf(ctx) ? openDrawer(ctx) : undefined;
    if (tillOf(ctx) && (!drawer || String(drawer.cashier__c) !== ctx.session.userId())) go('cashup', { start: '1' });
    else go('sale');
  };
  useDigitKeys(pin, setPin, { max: 8, onEnter: () => void signIn(), active: !forgot });

  return (
    <Fit className="signin">
      <h1 className="lo-shop">{shop}</h1>
      {ctx.session.state.tillMoved && <p className="lo-offline" role="alert">{ctx.session.state.tillMoved}. Pick a till after signing in.</p>}
      <p className="lo-who">Who's working?{!sync.online && <span className="lo-offline"> · Offline: staff who signed in here before can still sign in</span>}</p>
      <div className="lo-staff">
        {staff.map(person => (
          <button key={person.Id} className={'lo-card' + (picked?.Id === person.Id ? ' selected' : '')}
            onClick={() => { setPicked(person); setError(''); setFirstPin(''); setPinText(''); }}>
            <Avatar person={person} className="lo-photo" />
            <strong>{String(person.Name ?? '')}</strong>
            <small>{String(person.Role ?? '')}</small>
          </button>
        ))}
        {!staff.length && <p className="muted">{sync.error ? 'Could not read staff: ' + sync.error
          : !sync.online ? "Can't reach the server. Check the internet, then wait a moment."
          : sync.lastPull ? 'No active staff found. Add staff in Une (Staff Members).' : 'Reading staff from the server…'}</p>}
      </div>

      <div className="lo-panel" />
      <h2 className="lo-title">{picked ? String(picked.Name) : 'Pick your name'}</h2>
      <div className="lo-dots" aria-label="PIN">{needsNewPin && !pin ? (firstPin ? 'Type your new PIN again' : 'Choose a PIN (4 to 8 digits)') : '●'.repeat(pin.length) || 'PIN'}</div>
      <p className="lo-error" role="alert">{error}</p>
      <PinPad pin={pin} setPin={setPin} className="lo-keys" />
      <button className="lo-signin" disabled={busy} onClick={() => void signIn()}>Sign in</button>
      <button className="lo-clock" disabled={busy || needsNewPin} onClick={() => void run(async () => {
        if (!picked) throw new Error('Pick your name first');
        const message = await toggleClock(ctx, picked.Id, pin);
        setPinText('');
        notice({ kind: 'info', text: message });
      })}>Clock in / out</button>
      <button className="lo-forgot" disabled={busy} onClick={() => (picked ? setForgot(true) : setError('Pick your name first'))}>Forgot PIN?</button>
      {forgot && picked && <ForgotPin person={picked} onClose={() => setForgot(false)} />}
    </Fit>
  );
}

/**
 * Forgot PIN: a one-time code is sent to the email or phone of the user account this staff member
 * belongs to (through the shop's Named Credential). The right code opens "Reset PIN".
 */
function ForgotPin({ person, onClose }: { person: Row; onClose: () => void }) {
  const [run, busy] = useAction();
  const notice = useNotice();
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const send = (channel: 'EMAIL' | 'SMS') => run(async () => setSentTo(await api.sendPinResetCode(person.Id, channel)));
  const save = () => run(async () => {
    if (!/^\d{6}$/.test(code)) throw new Error('Type the 6-digit code');
    if (!/^\d{4,8}$/.test(pin)) throw new Error('The new PIN must be 4 to 8 digits');
    if (pin !== again) throw new Error("The new PINs don't match");
    await api.resetPinWithCode(person.Id, code, pin);
    onClose();
    notice({ kind: 'info', text: 'PIN changed. Sign in with your new PIN.' });
  });
  const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);
  return (
    <Modal title={sentTo ? 'Reset PIN' : 'Forgot PIN'} onClose={onClose}>
      {!sentTo ? <>
        <p>We'll send a one-time code for <strong>{String(person.Name)}</strong> to the email or phone of the account they belong to.</p>
        <div className="row-buttons" style={{ justifyContent: 'stretch' }}>
          <button className="btn primary" style={{ flex: 1 }} disabled={busy} onClick={() => void send('EMAIL')}>Send to email</button>
          <button className="btn" style={{ flex: 1 }} disabled={busy} onClick={() => void send('SMS')}>Send to phone</button>
        </div>
      </> : <>
        <p className="muted">Code sent to {sentTo}. It lasts 10 minutes.</p>
        <label className="field">Code<input className="input" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={event => setCode(digits(event.target.value, 6))} /></label>
        <label className="field">New PIN (4 to 8 digits)<input className="input" type="password" inputMode="numeric" value={pin} onChange={event => setPin(digits(event.target.value, 8))} /></label>
        <label className="field">New PIN again<input className="input" type="password" inputMode="numeric" value={again} onChange={event => setAgain(digits(event.target.value, 8))}
          onKeyDown={event => { if (event.key === 'Enter') void save(); }} /></label>
        <div className="row-buttons">
          <button className="btn" disabled={busy} onClick={() => { setSentTo(''); setCode(''); }}>Send a new code</button>
          <button className="btn primary" disabled={busy} onClick={() => void save()}>Save new PIN</button>
        </div>
      </>}
    </Modal>
  );
}

/** The lock screen: a wallpaper with the time, the signed-in person and their PIN. */
function LockScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const [run, busy] = useAction();
  const clock = useClock();
  const current = ctx.session.state.staff!;
  const person = ctx.store.byId('StaffMember', current.id) ?? ({ Id: current.id, Name: current.name } as Row);
  const [pin, setPinText] = useState('');
  const [error, setError] = useState('');
  const [forceAsk, setForceAsk] = useState(false);
  const setPin = (value: string) => { setPinText(value); setError(''); };
  const unlock = () => run(async () => {
    if (pin.length < 4) return setError('Enter your PIN');
    const ok = await ctx.session.signIn(person, pin);
    setPinText('');
    if (!ok) return setError('Wrong PIN');
    go('sale');
  });
  useDigitKeys(pin, setPin, { max: 8, onEnter: () => void unlock() });
  const shop = String(ctx.session.state.company.Name ?? ctx.session.state.company.CompanyName ?? '');
  const logo = String(ctx.session.state.company.Logo ?? '');

  return (
    <Fit className="lockscreen">
      <div className="lk-wallpaper" />
      <div className="lk-shop">{logo ? <img src={logo} alt={shop} /> : shop}</div>
      <div className="lk-time">
        <strong>{clock.toTimeString().slice(0, 5)}</strong>
        <span>{clock.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      <div className="lk-card">
        <Avatar person={person} className="lk-photo" />
        <h1>{String(person.Name ?? '')}</h1>
        <p>Locked · enter your PIN to unlock</p>
        <div className="lk-dots" aria-label="PIN">{'●'.repeat(pin.length) || 'PIN'}</div>
        <p className="lk-error" role="alert">{error}</p>
        <PinPad pin={pin} setPin={setPin} className="lk-keys" />
        <button className="lk-unlock" disabled={busy} onClick={() => void unlock()}>Unlock</button>
        <button className="lk-endshift" disabled={busy} onClick={() => void run(async () => {
          await unlockToEndShift(ctx, pin);
          setPinText('');
          go('cashup');
        })}>End shift &amp; logout</button>
      </div>
      {forceAsk
        ? <button className="lk-force confirm" onClick={() => void run(async () => {
            // The drawer closes at the books figure; any short stays on this cashier.
            await forceLogout(ctx);
            setForceAsk(false);
            ctx.session.signOut();
          })}>Tap again to force logout (drawer closes at the books figure)</button>
        : <button className="lk-force" onClick={() => setForceAsk(true)}>Not coming back? Force logout</button>}
    </Fit>
  );
}
