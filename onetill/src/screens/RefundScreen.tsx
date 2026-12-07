/**
 * Refund: take back items from a sale (invoice number, barcode or tapping products), give the money back as
 * customer credit or a new gift card, and optionally take new items in exchange. The "Past sales" tab refunds
 * lines of today's sales with a manager PIN.
 */
import { useState } from 'react';
import { num } from '../lib/money';
import { productPhoto } from '../domain/catalogue';
import { findCustomers } from '../domain/customers';
import {
  REFUND_REASONS, addInvoiceToRefund, addNewGoods, addReturnedByBarcode, addReturnedProduct, applyReasonToAll, changeRefundQty,
  clearRefund, completeRefund, isReturned, refundCart, refundFromSale, refundLines, refundTotals, removeRefundLine, saleLines,
  setLineReason, setRefundCustomer, setReturnToStock, startRefund, todaysSales, type RefundDone,
} from '../domain/refund';
import { printReceipt } from '../print/receipt';
import { Modal, Money, Numpad, useAction, useNav } from '../ui/kit';
import { Thumb } from '../ui/Thumb';
import { TopBar } from '../ui/TopBar';
import { useTill } from '../ui/hooks';
import './RefundScreen.css';

export default function RefundScreen() {
  const ctx = useTill();
  const [tab, setTab] = useState<'refund' | 'past'>('refund');
  if (!ctx.session.can('Till.Refund')) {
    return <div className="screen"><TopBar title="Refund" /><p className="center muted">You can't give refunds. Ask a manager.</p></div>;
  }
  return (
    <div className="screen">
      <TopBar title="Refund" />
      <div className="tabs" style={{ padding: 'var(--gap)' }}>
        <button className={tab === 'refund' ? 'tab active' : 'tab'} onClick={() => setTab('refund')}>Refund</button>
        <button className={tab === 'past' ? 'tab active' : 'tab'} onClick={() => setTab('past')}>Past sales</button>
      </div>
      {tab === 'refund' ? <RefundTab /> : <PastSalesTab />}
    </div>
  );
}

function RefundTab() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [invoiceNo, setInvoiceNo] = useState('');
  const [barcode, setBarcode] = useState('');
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'return' | 'exchange'>('return');
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<string>();
  const [pickCustomer, setPickCustomer] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [done, setDone] = useState<RefundDone>();

  const cart = refundCart(ctx);
  const lines = refundLines(ctx, cart);
  const totals = refundTotals(lines);
  const customer = cart?.Customer ? ctx.store.byId('Customer', cart.Customer) : undefined;
  const needle = search.trim().toLowerCase();
  const products = ctx.store.list('Product')
    .filter(row => row.Active !== false && (!needle || String(row.Name ?? '').toLowerCase().includes(needle) || String(row.Barcode ?? '') === needle))
    .slice(0, 60);

  if (done) return <Done done={done} onClose={() => setDone(undefined)} />;

  return (
    <div className="page refund">
      <section className="panel">
        <label className="field">Sale number
          <input className="input" value={invoiceNo} onChange={event => setInvoiceNo(event.target.value)} placeholder="Type the number from the receipt, press Enter"
            onKeyDown={event => { if (event.key === 'Enter' && invoiceNo.trim()) void run(async () => { await addInvoiceToRefund(ctx, invoiceNo); setInvoiceNo(''); }); }} />
        </label>
        <label className="field">Scan the returned item
          <input className="input" value={barcode} onChange={event => setBarcode(event.target.value)} placeholder="Barcode, press Enter"
            onKeyDown={event => { if (event.key === 'Enter' && barcode.trim()) void run(async () => { await addReturnedByBarcode(ctx, barcode); setBarcode(''); }); }} />
        </label>
        <div className="chips">
          <button className={mode === 'return' ? 'chip active' : 'chip'} onClick={() => setMode('return')}>Tap = item returned</button>
          <button className={mode === 'exchange' ? 'chip active' : 'chip'} onClick={() => setMode('exchange')}>Tap = new item (exchange)</button>
        </div>
        <input className="input" value={search} onChange={event => setSearch(event.target.value)} placeholder="Find a product" />
        <ul className="list scroll products">
          {products.map(product => (
            <li key={product.Id}>
              <button className="btn left block" disabled={busy}
                onClick={() => void run(() => (mode === 'return' ? addReturnedProduct(ctx, product) : addNewGoods(ctx, product)))}>
                {String(product.Name)} · <Money value={product.Price} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2>Refund</h2>
        {!lines.length && <p className="muted">Nothing yet. Add a sale number, scan or tap items.</p>}
        <ul className="list">
          {lines.map(line => (
            <li key={line.Id} className={'line' + (selected === line.Id ? ' picked' : '')} onClick={() => setSelected(line.Id)}>
              <span className="row-item"><Thumb src={productPhoto(ctx, line.Product)} /><span>{String(line.Name)}{isReturned(line) ? '' : ' (new)'}</span></span>
              <span><Money value={line.LineTotal} /></span>
              <span className="row-buttons" style={{ margin: 0 }}>
                <button className="btn small" aria-label="One less" onClick={event => { event.stopPropagation(); void run(() => changeRefundQty(ctx, line.Id, isReturned(line) ? 1 : -1)); }}>−</button>
                <b>{Math.abs(num(line.Quantity))}</b>
                <button className="btn small" aria-label="One more" onClick={event => { event.stopPropagation(); void run(() => changeRefundQty(ctx, line.Id, isReturned(line) ? -1 : 1)); }}>+</button>
                <button className="btn small danger" aria-label="Remove" onClick={event => { event.stopPropagation(); void run(() => removeRefundLine(ctx, line.Id)); }}>✕</button>
              </span>
              {isReturned(line) && (
                <span className="sub">
                  <label><input type="checkbox" checked={!!line.ReturnToStock} onClick={event => event.stopPropagation()}
                    onChange={event => void run(() => setReturnToStock(ctx, line.Id, event.target.checked))} /> Back to stock</label>
                  <span className={line.RefundReason ? 'badge ok' : 'badge warn'}>{String(line.RefundReason || 'No reason')}</span>
                </span>
              )}
            </li>
          ))}
        </ul>

        <div className="chips">
          {REFUND_REASONS.map(item => (
            <button key={item} className={reason === item ? 'chip active' : 'chip'}
              onClick={() => { setReason(item); if (selected) void run(() => setLineReason(ctx, selected, item)); }}>{item}</button>
          ))}
        </div>
        <button className="btn small" disabled={!reason} onClick={() => void run(() => applyReasonToAll(ctx, reason))}>Use "{reason || '…'}" for all returned items</button>
        <p className="muted">Tap a line, then a reason. Every returned item needs one.</p>

        <div className="totals">
          <div><span>Returned</span><b><Money value={totals.returned} /></b></div>
          {totals.newGoods > 0 && <div><span>New items</span><b><Money value={totals.newGoods} /></b></div>}
          <div><span>To give back</span><b><Money value={totals.credit} /></b></div>
        </div>
        <button className="btn block" onClick={() => setPickCustomer(true)}>{customer ? 'Customer: ' + String(customer.Name) : 'Pick the customer'}</button>
        <div className="row-buttons">
          <button className="btn danger" disabled={!cart || busy} onClick={() => void run(() => clearRefund(ctx))}>Clear</button>
          <button className="btn" disabled={busy} onClick={() => void run(async () => { await startRefund(ctx, 'Gift card'); setConfirm('Gift card'); })}>Refund to gift card</button>
          <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await startRefund(ctx, 'Customer credit'); setConfirm('Customer credit'); })}>Refund to customer credit</button>
        </div>
      </section>

      {pickCustomer && <CustomerPicker onClose={() => setPickCustomer(false)} onPick={id => void run(async () => { await setRefundCustomer(ctx, id); setPickCustomer(false); })} />}
      {confirm && cart && (
        <Modal title="Confirm the refund" onClose={() => setConfirm(undefined)}>
          <div className="totals">
            <div><span>Returned</span><b><Money value={totals.returned} /></b></div>
            {totals.newGoods > 0 && <div><span>New items</span><b><Money value={totals.newGoods} /></b></div>}
            <div><span>{confirm}</span><b><Money value={totals.credit} /></b></div>
          </div>
          <div className="row-buttons">
            <button className="btn" onClick={() => setConfirm(undefined)}>Back</button>
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => { setDone(await completeRefund(ctx, cart.Id)); setConfirm(undefined); })}>Confirm refund</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CustomerPicker({ onPick, onClose }: { onPick: (id: string | null) => void; onClose: () => void }) {
  const ctx = useTill();
  const [text, setText] = useState('');
  return (
    <Modal title="Pick the customer" onClose={onClose}>
      <input className="input" autoFocus value={text} onChange={event => setText(event.target.value)} placeholder="Name, phone or email" />
      <ul className="list scroll">
        {findCustomers(ctx, text).slice(0, 50).map(row => <li key={row.Id}><button className="btn left block" onClick={() => onPick(row.Id)}>{String(row.Name)}{row.Phone ? ' · ' + String(row.Phone) : ''}</button></li>)}
      </ul>
      <button className="btn" onClick={() => onPick(null)}>No customer</button>
    </Modal>
  );
}

function Done({ done, onClose }: { done: RefundDone; onClose: () => void }) {
  const ctx = useTill();
  const { go } = useNav();
  const [run] = useAction();
  return (
    <div className="page">
      <section className="panel center">
        <h2>Refund done</h2>
        {done.giftCard && <p>Refund put on new gift card <b>{done.giftCard.code}</b> · PIN <b>{done.giftCard.pin}</b></p>}
        <div className="row-buttons">
          <button className="btn" onClick={() => void run(() => printReceipt(ctx, done.invoiceId))}>Print receipt</button>
          <button className="btn" onClick={onClose}>Another refund</button>
          <button className="btn primary" onClick={() => go('sale')}>Back to the till</button>
        </div>
      </section>
    </div>
  );
}

/** Refund lines of one of today's sales: tap items (or Select all), pick a reason, manager PIN. */
function PastSalesTab() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [sale, setSale] = useState<string>();
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('Other');
  const [pin, setPin] = useState('');
  const [asking, setAsking] = useState(false);
  const [doneId, setDoneId] = useState<string>();
  const invoice = sale ? ctx.store.byId('Invoice', sale) : undefined;

  if (doneId) {
    return (
      <div className="page"><section className="panel center"><h2>Refund done</h2>
        <div className="row-buttons">
          <button className="btn" onClick={() => void run(() => printReceipt(ctx, doneId))}>Print receipt</button>
          <button className="btn primary" onClick={() => { setDoneId(undefined); setSale(undefined); }}>OK</button>
        </div></section></div>
    );
  }
  if (!invoice) {
    return (
      <div className="page"><section className="panel">
        <h2>Today's sales</h2>
        <ul className="list">
          {todaysSales(ctx).map(row => (
            <li key={row.Id}>
              <button className="btn left block" onClick={() => { setSale(row.Id); setPicked({}); }}>
                {String(row.InvoiceNumber ?? row.DocumentNumber ?? row.Id.slice(-6))} · <Money value={row.Total} /> · {String(row.Status ?? '')}
              </button>
            </li>
          ))}
          {!todaysSales(ctx).length && <li className="muted">No sales today.</li>}
        </ul></section></div>
    );
  }
  const rows = saleLines(ctx, invoice);
  const total = rows.reduce((sum, row) => sum + (picked[row.line.Id] ?? 0) * row.unit, 0);
  return (
    <div className="page"><section className="panel refund-sale">
      <h2>{String(invoice.Name ?? 'Sale')} · <Money value={invoice.Total} /></h2>
      <ul className="list">
        {rows.map(({ line, left, unit }) => (
          <li key={line.Id}>
            <button className={'btn left block' + (picked[line.Id] ? ' primary' : '')} disabled={left <= 0}
              onClick={() => setPicked(current => ({ ...current, [line.Id]: Math.min(left, (current[line.Id] ?? 0) + 1) }))}>
              {String(line.Name)} · <Money value={unit} /> each · {left} left{picked[line.Id] ? ' · refunding ' + picked[line.Id] : ''}
            </button>
          </li>
        ))}
      </ul>
      <div className="chips">
        {REFUND_REASONS.map(item => <button key={item} className={reason === item ? 'chip active' : 'chip'} onClick={() => setReason(item)}>{item}</button>)}
      </div>
      <p>To refund: <b><Money value={total} /></b></p>
      <div className="row-buttons">
        <button className="btn" onClick={() => setSale(undefined)}>Back</button>
        <button className="btn" onClick={() => setPicked(Object.fromEntries(rows.filter(row => row.left > 0).map(row => [row.line.Id, row.left])))}>Select all</button>
        <button className="btn" onClick={() => setPicked({})}>Clear</button>
        <button className="btn primary" disabled={!total} onClick={() => setAsking(true)}>Refund</button>
      </div>
      {asking && (
        <Modal title="Manager PIN" onClose={() => { setAsking(false); setPin(''); }}>
          <div className="amount-display">{pin ? '•'.repeat(pin.length) : <span className="muted">PIN</span>}</div>
          <Numpad value={pin} onChange={setPin} max={8} />
          <button className="btn primary block" disabled={busy || pin.length < 4}
            onClick={() => void run(async () => {
              setDoneId(await refundFromSale(ctx, invoice.Id, picked, reason, pin));
              setAsking(false); setPin('');
            }).then(() => setPin(''))}>OK</button>
        </Modal>
      )}
    </section></div>
  );
}
