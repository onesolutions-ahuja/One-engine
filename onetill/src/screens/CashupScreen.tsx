/** Cash count: open the drawer, end the shift, hand over, cash in/out, X report, close the day. */
import { useState } from 'react';

import type { TillContext } from '../domain/context';
import { DENOMINATIONS, countTotal, expectedCash, openDrawer } from '../domain/drawer';
import {
  acceptHandover, cancelHandover, closeDay, takeOverDrawer, closingChecklist, drawerState, moveCash, myStaff, saveCount, startHandover,
  xReport, xReportText, type CountResult,
} from '../domain/shift';
import { money, num, round2 } from '../lib/money';
import { printEod } from '../print/eod';
import { Modal, Money, Numpad, useAction, useNav, useNotice } from '../ui/kit';
import { useTill } from '../ui/hooks';
import { TopBar } from '../ui/TopBar';
import './CashupScreen.css';

type Pending = { ask: string; again: () => Promise<CountResult | undefined> };

export default function CashupScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const notify = useNotice();
  const [run, busy] = useAction();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [card, setCard] = useState('');
  const [ask, setAsk] = useState<Pending | null>(null);
  const [cash, setCash] = useState<'IN' | 'OUT' | null>(null);
  const [handover, setHandover] = useState<string | null>(null);

  const counts = Object.fromEntries(DENOMINATIONS.map(({ label }) => [label, num(typed[label])]));
  const total = countTotal(counts);
  const drawer = openDrawer(ctx);
  const state = drawerState(ctx);
  const expected = drawer ? expectedCash(ctx, drawer) : null;
  const difference = expected === null ? 0 : round2(total - expected);
  const options = { notes, cardAmount: num(card) };

  const tools: Tools = { ctx, run, busy, notify };
  const reset = () => { setTyped({}); setNotes(''); setCard(''); };

  /** Run a count action; a short/over question is asked once, and "Yes" runs it again as confirmed. */
  const count = (work: (confirmed: boolean) => Promise<CountResult>, after?: (result: { message: string; countId?: string }) => void) => {
    const attempt = async (confirmed: boolean): Promise<CountResult | undefined> => {
      const result = await run(() => work(confirmed));
      if (!result) return undefined;
      if ('ask' in result) { setAsk({ ask: result.ask, again: () => attempt(true) }); return result; }
      setAsk(null);
      reset();
      notify({ kind: 'info', text: result.message || 'Done' });
      after?.(result);
      return result;
    };
    return attempt(false);
  };

  const mine = !!drawer && String(drawer.cashier__c) === ctx.session.userId();
  // Opening the drawer at sign-in goes straight on to selling.
  const saveShift = () => count(confirmed => saveCount(ctx, counts, { ...options, confirmed }), () => go(drawer ? 'login' : 'sale'));
  const takeOver = () => count(confirmed => takeOverDrawer(ctx, counts, { ...options, confirmed }), () => go('sale'));
  const endDay = () => count(confirmed => closeDay(ctx, counts, { ...options, confirmed }),
    result => { if (result.countId) void run(() => printEod(ctx, result.countId!)); go('login'); });
  const printLast = () => run(async () => {
    const result = await closeDay(ctx, counts);
    if ('countId' in result && result.countId) await printEod(ctx, result.countId);
  });
  const xRead = () => run(() => notify({ kind: 'info', text: xReportText(xReport(ctx)) }));
  const hand = () => run(async () => setHandover(await startHandover(ctx, counts, num(card))));

  return (
    <div className="screen cashup">
      <TopBar title="Cash count" />
      <div className="page">
        <section className="panel">
          <p className="state">{state.text}</p>
          {drawer && <p className="muted">{closingChecklist(ctx)}</p>}
        </section>

        <section className="panel">
          <div className="count-grid">
            {DENOMINATIONS.map(({ label, value }) => (
              <label key={label} className="count-cell">
                <strong>{label}</strong>
                <input className="input" type="number" inputMode="numeric" min="0" step="1" value={typed[label] ?? ''}
                  onChange={event => setTyped({ ...typed, [label]: event.target.value })} />
                {num(typed[label]) > 0 && <span className="sub"><Money value={num(typed[label]) * value} /></span>}
              </label>
            ))}
          </div>
          <div className="totals">
            <span>Counted <strong><Money value={total} /></strong></span>
            {expected !== null && <span>Expected <strong><Money value={expected} /></strong></span>}
            {expected !== null && total > 0 && (
              <span className={difference < 0 ? 'short' : difference > 0 ? 'over' : ''}>
                {difference === 0 ? 'Matches the books' : (difference < 0 ? 'Short ' : 'Over ') + money(Math.abs(difference))}
              </span>
            )}
          </div>
          <label className="field">Card total counted (optional)
            <input className="input" type="number" inputMode="decimal" min="0" step="0.01" value={card} onChange={event => setCard(event.target.value)} />
          </label>
          <label className="field">Notes
            <input className="input" value={notes} onChange={event => setNotes(event.target.value)} />
          </label>
        </section>

        <section className="panel row-buttons" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          {!drawer && <button className="btn primary" disabled={busy} onClick={saveShift}>Open my drawer</button>}
          {drawer && !mine && <button className="btn primary" disabled={busy} onClick={takeOver}>Take over</button>}
          {mine && <button className="btn primary" disabled={busy} onClick={saveShift}>End my shift</button>}
          {mine && <button className="btn" disabled={busy} onClick={hand}>Hand over</button>}
          <button className="btn" disabled={busy} onClick={drawer ? endDay : printLast}>{drawer ? 'Close the day + print End of Day' : 'Print last End of Day'}</button>
          <button className="btn" disabled={busy} onClick={xRead}>X report</button>
          <button className="btn" disabled={busy} onClick={() => setCash('IN')}>Cash in</button>
          <button className="btn" disabled={busy} onClick={() => setCash('OUT')}>Cash out</button>
        </section>
      </div>

      {ask && (
        <Modal title="Check the count" onClose={() => setAsk(null)}>
          <p>{ask.ask}</p>
          <div className="row-buttons">
            <button className="btn" onClick={() => setAsk(null)}>No, count again</button>
            <button className="btn primary" disabled={busy} onClick={() => ask.again()}>Yes, continue</button>
          </div>
        </Modal>
      )}
      {cash && <CashMove direction={cash} tools={tools} onClose={() => setCash(null)} />}
      {handover && <Handover pendingId={handover} tools={tools} onClose={() => setHandover(null)} onDone={() => { setHandover(null); reset(); go('sale'); }} />}
    </div>
  );
}

type Tools = { ctx: TillContext; run: ReturnType<typeof useAction>[0]; busy: boolean; notify: ReturnType<typeof useNotice> };

function CashMove({ direction, onClose, tools }: { direction: 'IN' | 'OUT'; onClose: () => void; tools: Tools }) {
  const { ctx, run, busy, notify } = tools;
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const save = () => run(async () => {
    const text = await moveCash(ctx, direction, num(amount), reason);
    onClose();
    notify({ kind: 'info', text });
  });
  return (
    <Modal title={direction === 'IN' ? 'Cash in' : 'Cash out'} onClose={onClose}>
      <div className="modal-amount">{amount ? '£' + amount : <span className="muted">Amount</span>}</div>
      <Numpad value={amount} onChange={setAmount} decimal />
      <label className="field">Reason<input className="input" value={reason} onChange={event => setReason(event.target.value)} /></label>
      <button className="btn primary block" disabled={busy} onClick={save}>Save</button>
    </Modal>
  );
}

function Handover({ pendingId, onClose, onDone, tools }: { pendingId: string; onClose: () => void; onDone: () => void; tools: Tools }) {
  const { ctx, run, busy } = tools;
  const [who, setWho] = useState('');
  const [pin, setPin] = useState('');
  const me = myStaff(ctx);
  const others = ctx.store.list('StaffMember').filter(staff => staff.Active !== false && staff.Id !== me?.Id);
  const cancel = () => run(async () => { await cancelHandover(ctx, pendingId); onClose(); });
  const accept = () => run(async () => {
    try { await acceptHandover(ctx, pendingId, who, pin); } catch (error) { setPin(''); throw error; }
    onDone();
  });
  return (
    <Modal title="Hand over the drawer" onClose={cancel}>
      <p className="muted">Counted <Money value={ctx.store.byId('cash_count__c', pendingId)?.counted_amount__c} />. Who takes over?</p>
      <div className="chips">
        {others.map(staff => (
          <button key={staff.Id} className={'chip' + (who === staff.Id ? ' active' : '')} onClick={() => setWho(staff.Id)}>{String(staff.Name)}</button>
        ))}
      </div>
      <div className="modal-amount">{pin ? '•'.repeat(pin.length) : <span className="muted">Next cashier PIN</span>}</div>
      <Numpad value={pin} onChange={setPin} max={8} />
      <div className="row-buttons">
        <button className="btn" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="btn primary" disabled={busy || !who || pin.length < 4} onClick={accept}>Hand over</button>
      </div>
    </Modal>
  );
}
