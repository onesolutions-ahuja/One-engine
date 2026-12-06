/**
 * The main till screen: products on the left, the sale on the right.
 */
import { useMemo, useState } from 'react';
import * as api from '../lib/api';
import { num } from '../lib/money';
import type { Row } from '../lib/store';
import {
  addMiscItem, addProduct, applyDiscount, cartLines, changeQuantity, checkDiscountAllowed, clearDiscount,
  heldSales, holdSale, needsPrice, openCart, removeLine, resumeSale, scan, setCustomer, voidSale,
} from '../domain/cart';
import { tillOf } from '../domain/context';
import { lastInvoiceId } from '../domain/payment';
import { printReceipt } from '../print/receipt';
import { AmountPrompt, Modal, Money, useAction, useNav, type ScreenName } from '../ui/kit';
import { TopBar } from '../ui/TopBar';
import { useTill } from '../ui/hooks';

type Popup = { kind: 'price'; product: Row } | { kind: 'misc' } | { kind: 'held' } | { kind: 'customer' }
  | { kind: 'discount'; lineId?: string } | { kind: 'confirmClear' } | { kind: 'menu' } | null;

export default function SaleScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const [run, busy] = useAction();
  const [category, setCategory] = useState<string>('');
  const [search, setSearch] = useState('');
  const [popup, setPopup] = useState<Popup>(null);

  const categories = ctx.store.list('ProductCategory').filter(row => row.Active !== false)
    .sort((a, b) => num(a.SortOrder) - num(b.SortOrder) || String(a.Name).localeCompare(String(b.Name)));
  const products = useMemo(() => {
    const words = search.trim().toLowerCase();
    return ctx.store.list('Product')
      .filter(row => row.Active !== false && row.AvailableOnPOS !== false)
      .filter(row => !category || row.Category === category)
      .filter(row => !words || String(row.Name ?? '').toLowerCase().includes(words) || String(row.Barcode ?? '') === words)
      .sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
  }, [ctx.store.snapshot(), category, search]); // eslint-disable-line react-hooks/exhaustive-deps

  const cart = openCart(ctx);
  const lines = cartLines(ctx, cart);
  const customer = cart?.Customer ? ctx.store.byId('Customer', cart.Customer) : undefined;
  const empty = !lines.length;

  const tapProduct = (product: Row) => needsPrice(product) ? setPopup({ kind: 'price', product }) : void run(() => addProduct(ctx, product));
  const onScan = () => run(async () => {
    const code = search.trim();
    if (!code) return;
    const product = ctx.store.get('Product', { Barcode: code });
    if (!product) return; // not a barcode: the text filters the grid instead
    setSearch('');
    const needs = await scan(ctx, code);
    if (needs) setPopup({ kind: 'price', product: needs });
  });

  const openDrawer = () => run(async () => {
    const drawer = ctx.store.get('NamedDevice', { DeviceType: 'Cash Drawer', Active: true, AttachedToTill: tillOf(ctx)?.Id })
      ?? ctx.store.get('NamedDevice', { DeviceType: 'Cash Drawer', Active: true });
    if (!drawer) throw new Error('No cash drawer set up');
    await api.deviceCommand(String(drawer.DeviceId ?? drawer.Id), 'OPEN_DRAWER');
  });

  return (
    <div className="screen sale">
      <TopBar onMenu={() => setPopup({ kind: 'menu' })} />
      <section className="products">
        <div className="search-row">
          <input className="input" placeholder="Search or scan a barcode" value={search}
            onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void onScan(); }} />
          <button className="btn" onClick={() => setPopup({ kind: 'misc' })}>＋ Misc item</button>
        </div>
        <nav className="tabs">
          <button className={!category ? 'tab active' : 'tab'} onClick={() => setCategory('')}>All</button>
          {categories.map(row => (
            <button key={row.Id} className={category === row.Id ? 'tab active' : 'tab'} onClick={() => setCategory(row.Id)}
              style={row.Colour ? { borderBottomColor: String(row.Colour) } : undefined}>{String(row.Name)}</button>
          ))}
        </nav>
        <div className="product-grid">
          {products.map(product => (
            <button key={product.Id} className="product-card" disabled={busy} onClick={() => tapProduct(product)}>
              {product.Image ? <img src={String(product.Image)} alt="" loading="lazy" /> : <span className="product-initial">{String(product.Name ?? '?').slice(0, 2)}</span>}
              <strong>{String(product.Name ?? '')}</strong>
              <span className="price">{needsPrice(product) ? 'Enter price' : <Money value={product.Price} />}</span>
              {product.AgeRestricted ? <span className="tag">18+</span> : null}
            </button>
          ))}
          {!products.length && <p className="muted">No products here.</p>}
        </div>
      </section>

      <aside className="cart">
        <header className="cart-head">
          <h2>{customer ? String(customer.Name) : 'Sale'}</h2>
          <button className="btn small" onClick={() => setPopup({ kind: 'customer' })}>{customer ? 'Change' : 'Customer'}</button>
        </header>
        <ul className="cart-lines">
          {lines.map(line => (
            <li key={line.Id} className="cart-line">
              <div className="line-main">
                <strong>{String(line.Name ?? '')}</strong>
                <small><Money value={line.UnitPrice} /> each{line.DiscountReason ? ' · ' + String(line.DiscountReason) : ''}</small>
              </div>
              <div className="qty">
                <button className="btn round" onClick={() => void run(() => changeQuantity(ctx, line.Id, -1))}>−</button>
                <span>{num(line.Quantity)}</span>
                <button className="btn round" onClick={() => void run(() => changeQuantity(ctx, line.Id, 1))}>+</button>
              </div>
              <span className="line-total"><Money value={line.LineTotal} /></span>
              <div className="line-actions">
                <button className="btn small" onClick={() => void run(() => { checkDiscountAllowed(ctx); setPopup({ kind: 'discount', lineId: line.Id }); })}>Discount</button>
                <button className="btn small danger" onClick={() => void run(() => removeLine(ctx, line.Id))}>Remove</button>
              </div>
            </li>
          ))}
          {empty && <li className="muted empty">Tap a product to start a sale</li>}
        </ul>
        <dl className="totals">
          <div><dt>Subtotal</dt><dd><Money value={cart?.Subtotal} /></dd></div>
          {num(cart?.discount__c) > 0 && <div><dt>Discount{cart?.DiscountReason ? ' (' + String(cart.DiscountReason) + ')' : ''}</dt><dd>−<Money value={cart?.discount__c} /></dd></div>}
          <div><dt>VAT included</dt><dd><Money value={cart?.Tax} /></dd></div>
          <div className="grand"><dt>Total to pay</dt><dd><Money value={cart?.Total} /></dd></div>
        </dl>
        <div className="cart-buttons">
          <button className="btn" disabled={empty} onClick={() => void run(() => { checkDiscountAllowed(ctx); setPopup({ kind: 'discount' }); })}>Discount</button>
          <button className="btn" disabled={empty} onClick={() => void run(() => holdSale(ctx))}>Hold</button>
          <button className="btn" onClick={() => setPopup({ kind: 'held' })}>Held ({heldSales(ctx).length})</button>
          <button className="btn danger" disabled={empty} onClick={() => setPopup({ kind: 'confirmClear' })}>Clear</button>
          <button className="btn" onClick={() => void run(() => {
            const invoice = lastInvoiceId(ctx);
            if (!invoice) throw new Error('No sale on this till yet');
            return printReceipt(ctx, invoice);
          })}>Receipt</button>
          <button className="btn" onClick={() => void openDrawer()}>Open drawer</button>
        </div>
        <button className="btn pay" disabled={empty || busy} onClick={() => go('pay')}>Pay <Money value={cart?.Total} /></button>
      </aside>

      {popup?.kind === 'price' && (
        <AmountPrompt title={String(popup.product.Name)} label={popup.product.SellByWeight || popup.product.SoldByWeight ? 'Price for this weight' : 'Price'}
          onClose={() => setPopup(null)} onDone={price => { setPopup(null); void run(() => addProduct(ctx, popup.product, price)); }} />
      )}
      {popup?.kind === 'misc' && (
        <AmountPrompt title="Misc item" onClose={() => setPopup(null)}
          onDone={price => { setPopup(null); void run(() => addMiscItem(ctx, 'Misc item', price)); }} />
      )}
      {popup?.kind === 'discount' && <DiscountPopup lineId={popup.lineId} onClose={() => setPopup(null)} />}
      {popup?.kind === 'held' && (
        <Modal title="Held sales" onClose={() => setPopup(null)}>
          <ul className="list">
            {heldSales(ctx).map(held => (
              <li key={held.Id}><button className="btn block" onClick={() => { setPopup(null); void run(() => resumeSale(ctx, held.Id)); }}>
                {String(held.HoldLabel ?? 'Held')} · <Money value={held.Total} />
              </button></li>
            ))}
            {!heldSales(ctx).length && <li className="muted">No held sales</li>}
          </ul>
        </Modal>
      )}
      {popup?.kind === 'customer' && <CustomerPicker onClose={() => setPopup(null)} />}
      {popup?.kind === 'confirmClear' && (
        <Modal title="Clear this sale?" onClose={() => setPopup(null)}>
          <p>All items are removed. This can't be undone.</p>
          <div className="row-buttons">
            <button className="btn" onClick={() => setPopup(null)}>No</button>
            <button className="btn danger" onClick={() => { setPopup(null); void run(() => voidSale(ctx)); }}>Yes, clear</button>
          </div>
        </Modal>
      )}
      {popup?.kind === 'menu' && <MainMenu onClose={() => setPopup(null)} onGo={screen => { setPopup(null); go(screen); }} />}
    </div>
  );
}

const REASONS = ['Staff', 'Damaged', 'Loyalty', 'Price match', 'Manager', 'Other'];

function DiscountPopup({ lineId, onClose }: { lineId?: string; onClose: () => void }) {
  const ctx = useTill();
  const [run] = useAction();
  const [reason, setReason] = useState('');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  return (
    <Modal title={lineId ? 'Discount this item' : 'Discount the sale'} onClose={onClose}>
      <div className="chips">{REASONS.map(name => <button key={name} className={'chip' + (reason === name ? ' active' : '')} onClick={() => setReason(name)}>{name}</button>)}</div>
      <label className="field">Percent<input className="input" inputMode="decimal" value={percent} onChange={event => { setPercent(event.target.value); setAmount(''); }} /></label>
      <label className="field">or amount (£)<input className="input" inputMode="decimal" value={amount} onChange={event => { setAmount(event.target.value); setPercent(''); }} /></label>
      <div className="row-buttons">
        <button className="btn" onClick={() => void run(async () => { await clearDiscount(ctx, lineId); onClose(); })}>Remove discount</button>
        <button className="btn primary" onClick={() => void run(async () => {
          await applyDiscount(ctx, { reason, percent: Number(percent) || 0, amount: Number(amount) || 0 }, lineId);
          onClose();
        })}>Apply</button>
      </div>
    </Modal>
  );
}

function CustomerPicker({ onClose }: { onClose: () => void }) {
  const ctx = useTill();
  const [run] = useAction();
  const [words, setWords] = useState('');
  const found = ctx.store.list('Customer')
    .filter(row => !words || [row.Name, row.Phone, row.Email].some(value => String(value ?? '').toLowerCase().includes(words.toLowerCase())))
    .slice(0, 50);
  const pick = (id: string | null) => void run(async () => { await setCustomer(ctx, id); onClose(); });
  return (
    <Modal title="Customer" onClose={onClose}>
      <input className="input" autoFocus placeholder="Name, phone or email" value={words} onChange={event => setWords(event.target.value)} />
      <ul className="list scroll">
        {found.map(row => (
          <li key={row.Id}><button className="btn block left" onClick={() => pick(row.Id)}>
            <strong>{String(row.Name ?? '')}</strong> <small className="muted">{String(row.Phone ?? row.Email ?? '')}</small>
          </button></li>
        ))}
      </ul>
      <button className="btn block" onClick={() => pick(null)}>No customer</button>
    </Modal>
  );
}

const MENU: Array<{ screen: ScreenName; label: string }> = [
  { screen: 'refund', label: 'Refund' }, { screen: 'tables', label: 'Tables' }, { screen: 'kitchen', label: 'Kitchen' },
  { screen: 'cashup', label: 'Cash up / shift' }, { screen: 'reports', label: 'Reports' }, { screen: 'catalogue', label: 'Products' },
  { screen: 'customers', label: 'Customers' }, { screen: 'staff', label: 'Staff' }, { screen: 'settings', label: 'Settings' },
  { screen: 'display', label: 'Customer display' },
];

function MainMenu({ onClose, onGo }: { onClose: () => void; onGo: (screen: ScreenName) => void }) {
  return (
    <Modal title="Menu" onClose={onClose}>
      <div className="menu-grid">{MENU.map(item => <button key={item.screen} className="btn tile" onClick={() => onGo(item.screen)}>{item.label}</button>)}</div>
    </Modal>
  );
}
