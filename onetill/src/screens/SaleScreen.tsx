/**
 * The main till screen, laid out as Smart Till's Sale tab: products on the left, the sale on the right,
 * the dock along the bottom.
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
import { AmountPrompt, Modal, Money, useAction, useNav } from '../ui/kit';
import { Docked, TILL_DOCK } from '../ui/Dock';
import { Icon } from '../ui/icons';
import { TillSetup } from '../ui/TillSetup';
import { Thumb } from '../ui/Thumb';
import { comesFromMain } from '../domain/inventory';
import { useSyncStatus, useTill } from '../ui/hooks';
import { sync } from '../lib/app';
import { productImage } from '../domain/catalogue';
import './SaleScreen.css';

type Popup = { kind: 'price'; product: Row } | { kind: 'fromMain'; name: string } | { kind: 'misc' } | { kind: 'held' } | { kind: 'customer' }
  | { kind: 'discount'; lineId?: string } | { kind: 'confirmClear' } | { kind: 'till' } | null;

let askedTillName = false;

export default function SaleScreen() {
  const ctx = useTill();
  const { go } = useNav();
  const [run, busy] = useAction();
  const [category, setCategory] = useState<string>('');
  const [search, setSearch] = useState('');
  // A device that is not a till yet is asked its name (once per start) when the shop's devices have been read.
  const [popup, setPopup] = useState<Popup>(() => {
    if (askedTillName || tillOf(ctx) || !sync.status.lastPull) return null;
    askedTillName = true;
    return { kind: 'till' };
  });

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

  /** Shelf-wise stores: say so when the item is not on a shelf (it comes from Main, the back store). */
  const checkShelf = (productId: string) => {
    const inCart = cartLines(ctx, openCart(ctx)).filter(line => line.Product === productId).reduce((total, line) => total + num(line.Quantity), 0);
    const product = ctx.store.byId('Product', productId);
    if (product && comesFromMain(ctx, productId, inCart)) setPopup({ kind: 'fromMain', name: String(product.Name ?? '') });
  };
  const tapProduct = (product: Row) => needsPrice(product) ? setPopup({ kind: 'price', product })
    : void run(async () => { await addProduct(ctx, product); checkShelf(product.Id); });
  const onScan = () => run(async () => {
    const code = search.trim();
    if (!code) return;
    const product = ctx.store.get('Product', { Barcode: code });
    if (!product) return; // not a barcode: the text filters the grid instead
    setSearch('');
    const needs = await scan(ctx, code);
    if (needs) setPopup({ kind: 'price', product: needs });
    else checkShelf(product.Id);
  });

  const openDrawer = () => run(async () => {
    const drawer = ctx.store.get('NamedDevice', { DeviceType: 'Cash Drawer', Active: true, AttachedToTill: tillOf(ctx)?.Id })
      ?? ctx.store.get('NamedDevice', { DeviceType: 'Cash Drawer', Active: true });
    if (!drawer) throw new Error('No cash drawer set up');
    await api.deviceCommand(String(drawer.DeviceId ?? drawer.Id), 'OPEN_DRAWER');
  });

  const till = tillOf(ctx);
  const syncState = useSyncStatus();
  const itemCount = lines.reduce((sum, line) => sum + num(line.Quantity), 0);

  return (
    <Docked dock={TILL_DOCK}>
      <div className="sale-screen">
        <button className="st-lock" aria-label="Lock" title="Lock" onClick={() => { ctx.session.lock(); go('login'); }}><Icon name="lock" /></button>
        <div className="st-till">
          <strong>{till ? String(till.Name) : 'Unnamed till'}</strong>
          <span>{ctx.session.state.staff?.name}{' · '}
            <span className={syncState.online && !syncState.error ? 'st-online' : 'st-offline'} title={syncState.error || undefined}>
              {!syncState.online ? 'Offline' : syncState.error ? 'Sync problem' : 'Online'}{syncState.pending ? ' · ' + syncState.pending + ' to send' : ''}
            </span>
          </span>
          {!till && <button className="st-link" onClick={() => setPopup({ kind: 'till' })}>Name this till</button>}
        </div>
        <input className="st-search" placeholder="Search or scan a barcode" value={search}
          onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void onScan(); }} />
        <button className="st-drawer" onClick={() => void openDrawer()}>Open Drawer</button>

        <button className={'st-all' + (!category ? ' active' : '')} onClick={() => setCategory('')}>All</button>
        <nav className="st-cats">
          {categories.map(row => (
            <button key={row.Id} className={category === row.Id ? 'active' : ''} onClick={() => setCategory(row.Id)}
              style={row.Colour ? { borderBottomColor: String(row.Colour) } : undefined}>{String(row.Name)}</button>
          ))}
        </nav>
        <div className="st-grid">
          {products.map(product => {
            const image = productImage(product);
            const badge = product.AgeRestricted ? '18+' : product.TrackStock && num(product.StockLevel) <= 0 ? 'Out' : '';
            return (
              <button key={product.Id} className="st-card" disabled={busy} onClick={() => tapProduct(product)}>
                <span className="st-card-image">
                  {image ? <img src={image} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} /> : null}
                  <span className="st-card-initial">{String(product.Name ?? '?').slice(0, 2)}</span>
                  {badge && <span className="st-badge">{badge}</span>}
                </span>
                <strong>{String(product.Name ?? '')}</strong>
                <span className="st-price">{needsPrice(product) ? 'Enter price' : <Money value={product.Price} />}</span>
              </button>
            );
          })}
          {!products.length && <p className="muted">No products here.</p>}
        </div>

        <div className="st-sale-panel" />
        <h1 className="st-sale-title">{customer ? String(customer.Name) : 'Current sale'}</h1>
        <button className="st-customer" onClick={() => setPopup({ kind: 'customer' })}>{customer ? 'Change' : 'Customer'}</button>
        <section className="st-cart" aria-label="Items">
          <header className="st-cart-head"><strong>Items</strong><span>{itemCount ? itemCount + (itemCount === 1 ? ' item' : ' items') : ''}</span></header>
          <div className="st-cart-cols"><span>Item</span><span>Each</span><span>Qty</span><span>Total</span><span /></div>
          <ul className="st-cart-rows">
            {lines.map(line => {
              const product = line.Product ? ctx.store.byId('Product', line.Product) : undefined;
              return (
                <li key={line.Id}>
                  <div className="st-row-main">
                    <span className="row-item"><Thumb src={product ? productImage(product) : ''} /><strong>{String(line.Name ?? '')}</strong></span>
                    <span><Money value={line.OriginalUnitPrice ?? line.UnitPrice} /></span>
                    <span className="st-qty">
                      <button aria-label="Less" onClick={() => void run(() => changeQuantity(ctx, line.Id, -1))}>−</button>
                      {num(line.Quantity)}
                      <button aria-label="More" onClick={() => void run(() => changeQuantity(ctx, line.Id, 1))}>+</button>
                    </span>
                    <span className="st-total"><Money value={line.LineTotal} /></span>
                    <span className="st-disc">{num(line.DiscountAmount) > 0 ? <>-<Money value={line.DiscountAmount} /></> : ''}</span>
                  </div>
                  <div className="st-row-foot">
                    <small>{product?.AgeRestricted ? 'Age restricted 18+' : line.DiscountReason ? String(line.DiscountReason) : ''}</small>
                    <button className="st-remove" onClick={() => void run(() => removeLine(ctx, line.Id))}>Remove</button>
                    <button className="st-discount" onClick={() => void run(() => { checkDiscountAllowed(ctx); setPopup({ kind: 'discount', lineId: line.Id }); })}>Discount</button>
                  </div>
                </li>
              );
            })}
            {empty && <li className="st-empty muted">Tap a product to start a sale</li>}
          </ul>
          <dl className="st-summary">
            <div><dt>Subtotal</dt><dd><Money value={cart?.Subtotal} /></dd></div>
            <div><dt>Discount{cart?.DiscountReason ? ' (' + String(cart.DiscountReason) + ')' : ''}</dt><dd>{num(cart?.discount__c) > 0 ? <>−<Money value={cart?.discount__c} /></> : <Money value={0} />}</dd></div>
            <div><dt>VAT included</dt><dd><Money value={cart?.Tax} /></dd></div>
            <div className="st-grand"><dt>Total</dt><dd><Money value={cart?.Total} /></dd></div>
          </dl>
        </section>
        <button className="st-misc" onClick={() => setPopup({ kind: 'misc' })}>Misc item</button>

        <button className="st-btn st-discount-all" disabled={empty} onClick={() => void run(() => { checkDiscountAllowed(ctx); setPopup({ kind: 'discount' }); })}>Discount</button>
        <button className="st-btn st-hold" disabled={empty} onClick={() => void run(() => holdSale(ctx))}>Hold</button>
        <button className="st-btn st-receipt" onClick={() => void run(() => {
          const invoice = lastInvoiceId(ctx);
          if (!invoice) throw new Error('No sale on this till yet');
          return printReceipt(ctx, invoice);
        })}>Receipt</button>
        <button className="st-btn st-clear" disabled={empty} onClick={() => setPopup({ kind: 'confirmClear' })}>Clear sale</button>
        <button className="st-held" onClick={() => setPopup({ kind: 'held' })}>Held sales{heldSales(ctx).length ? ' (' + heldSales(ctx).length + ')' : ''}</button>
        <button className="st-pay" disabled={empty || busy} onClick={() => go('pay')}>Pay<small><Money value={cart?.Total} /></small></button>
        <button className="st-refund" onClick={() => go('refund')}>Refund</button>
      </div>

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
      {popup?.kind === 'fromMain' && (
        <Modal title="Taken from Main" onClose={() => setPopup(null)}>
          <p><strong>{popup.name}</strong> is not on a shelf, so it comes from Main (the back store). Move it to a shelf in Stock › Put away.</p>
          <div className="row-buttons"><button className="btn primary" onClick={() => setPopup(null)}>OK</button></div>
        </Modal>
      )}
      {popup?.kind === 'till' && <TillSetup onClose={() => setPopup(null)} />}
    </Docked>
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
