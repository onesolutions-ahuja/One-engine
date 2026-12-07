/**
 * Tables and takeaway tabs. Tabs: Tables (floor map), Takeaway, Order (pick items), Preparing
 * (sent to the kitchen, tap to serve), Served, Checkout. A table's order is the till's open sale,
 * so "Pay" goes to the normal Pay screen.
 */
import { useEffect, useMemo, useState } from 'react';
import { addProduct, changeQuantity, needsPrice, removeLine } from '../domain/cart';
import {
  cartOf, ensureTableCart, isTakeaway, lockedByOther, markBill, mergeTables, moveTable, newTakeaway, openTable, prepareCheckout,
  releasePaidTables, sendTableToKitchen, serveAll, serveLine, setCovers, setLineNote, STATUS_COLOURS, takeaways, tables, unsentLines,
} from '../domain/tables';
import { num } from '../lib/money';
import type { Row } from '../lib/store';
import { printBill } from '../print/kitchenTicket';
import { AmountPrompt, Modal, Money, useAction, useNav } from '../ui/kit';
import { TopBar } from '../ui/TopBar';
import { productImage } from '../domain/catalogue';
import { useTill } from '../ui/hooks';
import './TablesScreen.css';

type Tab = 'Tables' | 'Takeaway' | 'Order' | 'Preparing' | 'Served' | 'Checkout';
const TABS: Tab[] = ['Tables', 'Takeaway', 'Order', 'Preparing', 'Served', 'Checkout'];
/** Merge: "pick" = choose the table to move from, then choose the table to merge into. Move: choose the new table. */
type Pick = { kind: 'merge'; from?: string } | { kind: 'move' } | null;

export default function TablesScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const [run] = useAction();
  const [tab, setTab] = useState<Tab>('Tables');
  const [selId, setSelId] = useState('');
  const [pick, setPick] = useState<Pick>(null);
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState('');
  const [popup, setPopup] = useState<{ kind: 'price'; product: Row } | { kind: 'note'; line: Row } | { kind: 'covers' } | { kind: 'takeaway' } | null>(null);
  const [pickedLine, setPickedLine] = useState('');

  useEffect(() => { void releasePaidTables(ctx); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const point = ctx.store.byId('ServicePoint', selId);
  const cart = cartOf(ctx, point);
  const cartId = cart?.Id ?? '';
  const lines = (filter: (line: Row) => boolean) => (cartId ? ctx.store.list('CartLine', { Cart: cartId }).filter(filter) : []);
  const newLines = unsentLines(ctx, cartId);
  const sentLines = lines(line => line.KitchenStatus === 'Sent');
  const servedLines = lines(line => line.KitchenStatus === 'Served');

  const say = (text: string) => setMessage(text);
  const open = (id: string, goTo: Tab = 'Order') => run(async () => {
    say('');
    await openTable(ctx, id);
    setSelId(id);
    setTab(goTo);
  });

  const tapTable = (row: Row) => {
    if (pick?.kind === 'merge') {
      if (!pick.from) {
        if (!row.CurrentCart) return say('Pick a table with an order');
        setPick({ kind: 'merge', from: row.Id });
        return say('Now tap the table to merge into');
      }
      return void run(async () => { say(await mergeTables(ctx, pick.from!, row.Id)); setPick(null); setSelId(row.Id); });
    }
    if (pick?.kind === 'move') {
      return void run(async () => { say(await moveTable(ctx, selId, row.Id)); setPick(null); setSelId(row.Id); });
    }
    void open(row.Id);
  };

  const addItem = (product: Row, price?: number) => run(async () => {
    if (!selId) throw new Error('Pick a table or takeaway first');
    await ensureTableCart(ctx, selId, num(point?.Seats) || 1);
    await addProduct(ctx, product, price);
    say('');
  });
  const tapProduct = (product: Row) => (needsPrice(product) ? setPopup({ kind: 'price', product }) : void addItem(product));

  const send = (thenPay = false) => run(async () => {
    if (!cartId) throw new Error('No order yet');
    if (newLines.length) { await sendTableToKitchen(ctx, cartId); say('Sent to kitchen'); setTab(thenPay ? 'Checkout' : 'Preparing'); }
    else if (thenPay) setTab('Checkout');
    else say('Nothing new to send');
  });
  const checkout = (to: 'pay' | 'sale') => run(async () => { await prepareCheckout(ctx, cartId); go(to); });
  const printTheBill = () => run(async () => {
    if (!cartId) throw new Error('No order yet');
    await printBill(ctx, cartId);
    await markBill(ctx, selId);
  });
  const finishServe = (closed: boolean) => { if (closed) { setSelId(''); say('Order closed'); setTab('Tables'); } };

  const categories = ctx.store.list('ProductCategory').filter(row => row.Active !== false && row.AvailableOnPOS !== false)
    .sort((a, b) => num(a.SortOrder) - num(b.SortOrder) || String(a.Name).localeCompare(String(b.Name)));
  const products = useMemo(() => ctx.store.list('Product')
    .filter(row => row.Active !== false && row.AvailableOnPOS !== false && (!category || row.Category === category))
    .sort((a, b) => String(a.Name).localeCompare(String(b.Name))), [ctx.store.snapshot(), category]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = pick?.kind === 'merge' ? (pick.from ? 'Merge: tap the table to merge into' : 'Merge: tap the table to move from')
    : pick?.kind === 'move' ? 'Moving: tap the new table' : point ? String(point.Name) : 'Pick a table';
  const needsPoint = !point && tab !== 'Tables' && tab !== 'Takeaway';

  return (
    <div className="screen">
      <TopBar title="Tables" />
      <div className="tables">
        <div className="tabs" style={{ padding: '0 var(--gap)' }}>
          {TABS.map(name => <button key={name} className={'tab' + (tab === name ? ' active' : '')} onClick={() => { setTab(name); say(''); }}>{name}</button>)}
        </div>
        <div className="tables-bar">
          <strong>{title}</strong>
          {cart && <span className="muted">{num(cart.Covers)} covers · <Money value={cart.Total} /></span>}
          <span className="spacer" />
          {pick ? <button className="btn" onClick={() => { setPick(null); say(''); }}>Cancel</button> : tab === 'Tables' && (
            <button className="btn" onClick={() => { setPick({ kind: 'merge' }); say(''); }}>Merge tables</button>
          )}
          {point && !pick && tab !== 'Tables' && tab !== 'Takeaway' && !isTakeaway(point) && cart && (
            <button className="btn" onClick={() => { setPick({ kind: 'move' }); setTab('Tables'); say('Tap a free table'); }}>Move table</button>
          )}
        </div>
        <div className="tables-body">
          <p className="tables-msg">{message}</p>
          {needsPoint && <p className="center muted">Pick a table or takeaway first</p>}

          {tab === 'Tables' && <FloorMap ctx={ctx} selId={selId} onTap={tapTable} />}

          {tab === 'Takeaway' && (
            <div className="table-grid">
              <button className="btn primary" onClick={() => setPopup({ kind: 'takeaway' })}>+ New takeaway</button>
              {takeaways(ctx).map(row => (
                <button key={row.Id} className="btn" onClick={() => void open(row.Id)}><strong>{String(row.Name)}</strong><small className="muted">{String(row.Status ?? '')}</small></button>
              ))}
            </div>
          )}

          {tab === 'Order' && point && (
            <div className="order">
              <div>
                <div className="chips">
                  <button className={'chip' + (!category ? ' active' : '')} onClick={() => setCategory('')}>All</button>
                  {categories.map(row => <button key={row.Id} className={'chip' + (category === row.Id ? ' active' : '')} onClick={() => setCategory(row.Id)}>{String(row.Name)}</button>)}
                </div>
                <div className="product-grid">
                  {products.map(product => (
                    <button key={product.Id} className="product-card" onClick={() => tapProduct(product)}>
                      {productImage(product) ? <img src={productImage(product)} alt="" loading="lazy" /> : <span className="product-initial">{String(product.Name ?? '?').slice(0, 2)}</span>}
                      <strong>{String(product.Name)}</strong><span className="price"><Money value={product.Price} /></span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="order-side panel">
                {!isTakeaway(point) && <button className="btn" onClick={() => setPopup({ kind: 'covers' })}>Covers: {num(cart?.Covers)}</button>}
                {!newLines.length ? <p className="muted">Tap items to add them</p> : (
                  <ul className="order-lines">
                    {newLines.map(line => (
                      <li key={line.Id} className={'order-line' + (pickedLine === line.Id ? ' picked' : '')} onClick={() => setPickedLine(line.Id)}>
                        <span>{String(line.Name)}{line.Note ? <small>{String(line.Note)}</small> : null}</span>
                        <span className="qty">
                          <button className="btn round" onClick={event => { event.stopPropagation(); void run(() => changeQuantity(ctx, line.Id, -1)); }}>−</button>
                          {num(line.Quantity)}
                          <button className="btn round" onClick={event => { event.stopPropagation(); void run(() => changeQuantity(ctx, line.Id, 1)); }}>+</button>
                        </span>
                        <span className="line-total"><Money value={line.LineTotal} /></span>
                        <span className="line-actions" style={{ gridColumn: '1 / -1', display: pickedLine === line.Id ? 'flex' : 'none', gap: 6 }}>
                          <button className="btn small" onClick={() => setPopup({ kind: 'note', line })}>Note</button>
                          <button className="btn small danger" onClick={() => void run(() => removeLine(ctx, line.Id))}>Remove</button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <button className="btn primary block" disabled={!newLines.length} onClick={() => void send()}>Send to kitchen</button>
                {isTakeaway(point)
                  ? <button className="btn block" disabled={!cartId} onClick={() => void send(true)}>Send & pay</button>
                  : <button className="btn block" disabled={!cartId} onClick={() => setTab('Checkout')}>Checkout</button>}
              </div>
            </div>
          )}

          {tab === 'Preparing' && point && (
            <div>
              <p className="muted">Sent to the kitchen. Tap "Served" when it reaches the table.</p>
              <ul className="order-lines">
                {sentLines.map(line => (
                  <li key={line.Id} className="order-line">
                    <span>{String(line.Name)}</span><span>x{num(line.Quantity)}</span>
                    <button className="btn small primary" onClick={() => void run(async () => finishServe(await serveLine(ctx, line.Id)))}>Served</button>
                  </li>
                ))}
              </ul>
              <button className="btn block" disabled={!sentLines.length} onClick={() => void run(async () => { say('All served'); setTab('Served'); finishServe(await serveAll(ctx, cartId)); })}>All served</button>
            </div>
          )}

          {tab === 'Served' && point && (
            <ul className="order-lines">
              {servedLines.map(line => <li key={line.Id} className="order-line"><span>{String(line.Name)}</span><span>x{num(line.Quantity)}</span><Money value={line.LineTotal} /></li>)}
              {!servedLines.length && <p className="muted">Nothing served yet</p>}
            </ul>
          )}

          {tab === 'Checkout' && point && (
            <div className="order-side panel" style={{ maxWidth: 520 }}>
              <ul className="order-lines">
                {lines(line => line.Status === 'Open').map(line => (
                  <li key={line.Id} className="order-line"><span>{String(line.Name)}</span><span>x{num(line.Quantity)}</span><Money value={line.LineTotal} /></li>
                ))}
              </ul>
              <strong style={{ fontSize: 24 }}>Total <Money value={cart?.Total} /></strong>
              {newLines.length > 0 && <p className="muted">{newLines.length} item(s) not sent to the kitchen yet</p>}
              <button className="btn primary block" disabled={!cartId} onClick={() => void checkout('pay')}>Pay</button>
              <button className="btn block" disabled={!cartId} onClick={() => void checkout('sale')}>Discount / more in the till</button>
              <button className="btn block" disabled={!cartId} onClick={() => void printTheBill()}>Print bill</button>
            </div>
          )}
        </div>
      </div>

      {popup?.kind === 'price' && <AmountPrompt title={String(popup.product.Name)} label="Price" onClose={() => setPopup(null)}
        onDone={price => { const product = popup.product; setPopup(null); void addItem(product, price); }} />}
      {popup?.kind === 'covers' && <CoversPopup start={num(cart?.Covers)} onClose={() => setPopup(null)}
        onDone={covers => { setPopup(null); void run(async () => { const id = await ensureTableCart(ctx, selId); await setCovers(ctx, id, covers); }); }} />}
      {popup?.kind === 'note' && <TextPopup title={'Note: ' + String(popup.line.Name)} start={String(popup.line.Note ?? '')} onClose={() => setPopup(null)}
        onDone={text => { const line = popup.line; setPopup(null); void run(() => setLineNote(ctx, line.Id, text)); }} />}
      {popup?.kind === 'takeaway' && <TextPopup title="New takeaway" label="Customer name (optional)" start="" onClose={() => setPopup(null)}
        onDone={text => { setPopup(null); void run(async () => { setSelId(await newTakeaway(ctx, text)); setTab('Order'); }); }} />}
    </div>
  );
}

/** The floor plan: each table is a box placed with PosX/PosY (pixels), Width, Height, Shape and Rotation. */
function FloorMap({ ctx, selId, onTap }: { ctx: ReturnType<typeof useTill>; selId: string; onTap: (row: Row) => void }) {
  const list = tables(ctx).filter(row => row.Active !== false);
  const at = (row: Row, field: 'X' | 'Y') => num(row['Pos' + field] ?? row[field]);
  const placed = list.some(row => at(row, 'X') || at(row, 'Y'));
  const size = (row: Row, field: 'Width' | 'Height') => num(row[field]) || 90;
  if (!list.length) return <p className="center muted">No tables set up</p>;
  if (!placed) {
    return (
      <div className="table-grid">
        {list.map(row => (
          <button key={row.Id} className="btn" style={{ background: STATUS_COLOURS[String(row.Status)] ?? '#fff' }} onClick={() => onTap(row)}>
            <strong>{String(row.Name)}</strong><small className="muted">{String(row.Status ?? 'Free')}</small>
          </button>
        ))}
      </div>
    );
  }
  const width = Math.max(...list.map(row => at(row, 'X') + size(row, 'Width'))) + 20;
  const height = Math.max(...list.map(row => at(row, 'Y') + size(row, 'Height'))) + 20;
  return (
    <div className="floor" style={{ width, height }}>
      {list.map(row => (
        <button key={row.Id}
          className={'floor-table' + (/circle|round/i.test(String(row.Shape)) ? ' circle' : '') + (selId === row.Id ? ' picked' : '') + (lockedByOther(ctx, row) ? ' locked' : '')}
          style={{ left: at(row, 'X'), top: at(row, 'Y'), width: size(row, 'Width'), height: size(row, 'Height'),
            background: STATUS_COLOURS[String(row.Status)] ?? '#fff', transform: row.Rotation ? `rotate(${num(row.Rotation)}deg)` : undefined }}
          onClick={() => onTap(row)}>
          <strong>{String(row.Name)}</strong>
          <small>{row.Seats ? num(row.Seats) + ' seats' : ''}</small>
          <small>{String(row.Status ?? '')}</small>
        </button>
      ))}
    </div>
  );
}

function CoversPopup({ start, onDone, onClose }: { start: number; onDone: (covers: number) => void; onClose: () => void }) {
  const [covers, setCoversText] = useState(start || 1);
  return (
    <Modal title="Covers" onClose={onClose}>
      <div className="qty" style={{ justifyContent: 'center', fontSize: 32 }}>
        <button className="btn round" onClick={() => setCoversText(Math.max(0, covers - 1))}>−</button>{covers}
        <button className="btn round" onClick={() => setCoversText(covers + 1)}>+</button>
      </div>
      <button className="btn primary block" onClick={() => onDone(covers)}>OK</button>
    </Modal>
  );
}

function TextPopup({ title, label = 'Text', start, onDone, onClose }: { title: string; label?: string; start: string; onDone: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(start);
  return (
    <Modal title={title} onClose={onClose}>
      <label className="field">{label}<input className="input" autoFocus value={text} onChange={event => setText(event.target.value)} /></label>
      <button className="btn primary block" onClick={() => onDone(text)}>OK</button>
    </Modal>
  );
}
