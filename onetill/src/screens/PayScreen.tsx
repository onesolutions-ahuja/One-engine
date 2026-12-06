/**
 * Take payment: one method, or split into two. Then "Complete sale".
 */
import { useState } from 'react';
import { money, num, round2 } from '../lib/money';
import { cartLines, confirmAge, needsAgeCheck, openCart } from '../domain/cart';
import { checkCanTakePayment, openDrawer } from '../domain/drawer';
import { cashChips, checkGiftCard, completeSale, takeCardPayment, type Method, type Payment } from '../domain/payment';
import { printReceipt } from '../print/receipt';
import { Modal, Money, Numpad, useAction, useNav } from '../ui/kit';
import { TopBar } from '../ui/TopBar';
import { useSyncStatus, useTill } from '../ui/hooks';

const METHODS: Method[] = ['Cash', 'Card', 'Card (separate machine)', 'Gift card'];

export default function PayScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const [run, busy] = useAction();
  const sync = useSyncStatus();
  const cart = openCart(ctx);
  const total = num(cart?.Total);
  const [split, setSplit] = useState(false);
  const [payments, setPayments] = useState<Payment[]>([{ method: 'Cash', amount: total }]);
  const [cashText, setCashText] = useState('');
  const [giftCode, setGiftCode] = useState('');
  const [done, setDone] = useState<{ invoiceId: string; change: number } | null>(null);

  if (done) return <Done {...done} onNext={() => go('sale')} onPrint={() => void run(() => printReceipt(ctx, done.invoiceId))} />;
  if (!cart || !cartLines(ctx, cart).length) {
    return <div className="screen"><TopBar /><p className="center muted">No items in the cart</p><button className="btn" onClick={() => go('sale')}>Back to the till</button></div>;
  }
  if (needsAgeCheck(ctx, cart)) {
    return (
      <div className="screen"><TopBar title="Age check" />
        <Modal title="Check the customer's age" onClose={() => go('sale')}>
          <p>This sale has age-restricted items. Is the customer old enough (ID checked if needed)?</p>
          <div className="row-buttons">
            <button className="btn danger" onClick={() => go('sale')}>No</button>
            <button className="btn primary" onClick={() => void run(() => confirmAge(ctx, cart.Id))}>Yes, old enough</button>
          </div>
        </Modal>
      </div>
    );
  }

  const setPart = (index: number, change: Partial<Payment>) => setPayments(parts => {
    const next = parts.map((part, at) => (at === index ? { ...part, ...change, reference: change.method ? undefined : part.reference } : part));
    // In a split, the second part is always what is left.
    if (next.length === 2 && index === 0) next[1] = { ...next[1], amount: Math.max(0, round2(total - next[0].amount)) };
    return next;
  });
  const toggleSplit = () => {
    setSplit(!split);
    setPayments(split ? [{ method: 'Cash', amount: total }] : [{ method: 'Cash', amount: 0 }, { method: 'Card', amount: total }]);
  };
  const cashDue = payments.filter(part => part.method === 'Cash').reduce((sum, part) => sum + part.amount, 0);
  // Nothing typed = the exact amount was given.
  const cashGiven = cashText ? Number(cashText) || 0 : cashDue;

  const approve = (index: number) => run(async () => {
    const part = payments[index];
    if (part.amount <= 0) throw new Error('Enter the amount first');
    if (part.method === 'Card') setPart(index, { reference: await takeCardPayment(ctx, cart, part.amount) });
    if (part.method === 'Gift card') {
      const card = checkGiftCard(ctx, giftCode, part.amount);
      setPart(index, { reference: 'Gift card ' + String(card.Code || card.OfflineCode) });
    }
  });

  const complete = () => run(async () => {
    checkCanTakePayment(ctx);
    const parts = payments.map(part => (part.method === 'Card (separate machine)' ? { ...part, reference: 'Separate machine' } : part));
    const invoiceId = await completeSale(ctx, cart, parts, cashDue > 0 ? cashGiven : 0);
    ctx.session.newSale();
    setDone({ invoiceId, change: cashDue > 0 ? round2(cashGiven - cashDue) : 0 });
  });

  return (
    <div className="screen pay">
      <TopBar title="Payment" />
      <section className="pay-main">
        <div className="pay-total">Total <strong><Money value={total} /></strong></div>
        <button className="btn small" onClick={toggleSplit}>{split ? 'One payment' : 'Split payment'}</button>
        {payments.map((part, index) => (
          <div key={index} className="pay-part">
            <div className="chips">
              {METHODS.map(method => (
                <button key={method} className={'chip' + (part.method === method ? ' active' : '')}
                  disabled={!sync.online && (method === 'Card' || method === 'Gift card')}
                  onClick={() => setPart(index, { method })}>{method}</button>
              ))}
            </div>
            {split && index === 0 && (
              <label className="field">Amount<input className="input" inputMode="decimal" value={part.amount || ''}
                onChange={event => setPart(0, { amount: Math.min(total, Number(event.target.value) || 0) })} /></label>
            )}
            {split && index === 1 && <p>Rest: <Money value={part.amount} /></p>}
            {part.method === 'Gift card' && !part.reference && (
              <input className="input" placeholder="Gift card code" value={giftCode} onChange={event => setGiftCode(event.target.value)} />
            )}
            {(part.method === 'Card' || part.method === 'Gift card') && (
              part.reference ? <p className="ok">✓ {part.method} {money(part.amount)} paid</p>
                : <button className="btn primary" disabled={busy} onClick={() => void approve(index)}>Take {part.method} payment</button>
            )}
          </div>
        ))}
        {!sync.online && <p className="badge warn">Offline: cash and card on a separate machine only</p>}
        {!openDrawer(ctx) && <button className="btn" onClick={() => go('cashup')}>No drawer open: count the cash to start your shift</button>}
      </section>

      <aside className="pay-side">
        {cashDue > 0 ? (
          <>
            <h3>Cash given</h3>
            <div className="amount-display">{cashText ? '£' + cashText : <span className="muted">{money(cashDue)}</span>}</div>
            <div className="chips">{cashChips(cashDue).map(value => <button key={value} className="chip" onClick={() => setCashText(String(value))}>{money(value)}</button>)}</div>
            <Numpad value={cashText} onChange={setCashText} decimal />
            {cashGiven >= cashDue && <p className="change">Change <Money value={cashGiven - cashDue} /></p>}
          </>
        ) : <p className="muted">No cash in this payment.</p>}
        <button className="btn pay" disabled={busy} onClick={() => void complete()}>Complete sale</button>
        <button className="btn ghost block" onClick={() => go('sale')}>Back</button>
      </aside>
    </div>
  );
}

function Done({ change, onNext, onPrint }: { invoiceId: string; change: number; onNext: () => void; onPrint: () => void }) {
  return (
    <div className="screen done">
      <h1>Sale complete</h1>
      {change > 0 && <p className="change big">Change <Money value={change} /></p>}
      <div className="row-buttons">
        <button className="btn" onClick={onPrint}>Print receipt</button>
        <button className="btn primary" autoFocus onClick={onNext}>Next sale</button>
      </div>
    </div>
  );
}
