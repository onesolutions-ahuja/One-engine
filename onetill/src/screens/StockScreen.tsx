/**
 * Stock (shelf-wise inventory), in tabs:
 * Put away   – scan a shelf rack's QR, then scan items (Main stock filled in), Add, Submit: Main -> rack.
 * Move back  – scan items on a rack and send them back to Main (an over-full shelf).
 * Shelf map  – the store map: add shelves, set racks, drag them into place; the setting is here too.
 * QR codes   – a sticker per rack, to print and stick on the shelves.
 */
import { useState } from 'react';
import type { Row } from '../lib/store';
import { num } from '../lib/money';
import {
  currentStore, mainStock, moveStock, moveShelf, rackByCode, rackStock, racks, removeShelf, saveShelf, setShelfInventory, shelves, shelvesOn,
  type MoveLine, type ShelfForm,
} from '../domain/inventory';
import { Modal, useAction, useNotice } from '../ui/kit';
import { Scanner } from '../ui/Scanner';
import { MAP_HEIGHT, MAP_WIDTH, StoreMap } from '../ui/StoreMap';
import { TopBar } from '../ui/TopBar';
import { useTill } from '../ui/hooks';

const TABS = ['Put away', 'Move back', 'Shelf map', 'QR codes'] as const;
type Tab = (typeof TABS)[number];

export default function StockScreen() {
  const ctx = useTill();
  const [tab, setTab] = useState<Tab>('Put away');
  const [storeId, setStoreId] = useState(() => currentStore(ctx)?.Id ?? '');
  const stores = ctx.store.list('Location').filter(row => row.Active !== false);
  const store = storeId ? ctx.store.byId('Location', storeId) : undefined;
  return (
    <div className="screen">
      <TopBar title="Stock">
        <select className="input" value={storeId} onChange={event => setStoreId(event.target.value)} style={{ width: 220 }}>
          {!storeId && <option value="">Pick a store</option>}
          {stores.map(row => <option key={row.Id} value={row.Id}>{String(row.Name)}</option>)}
        </select>
      </TopBar>
      <div className="tabs" style={{ padding: 'var(--gap)' }}>
        {TABS.map(name => <button key={name} className={tab === name ? 'tab active' : 'tab'} onClick={() => setTab(name)}>{name}</button>)}
      </div>
      <div className="page">
        {!store && <p className="muted">Add a store in Settings › Stores first.</p>}
        {store && tab !== 'Shelf map' && !shelvesOn(store) && <p className="muted">Shelf-wise inventory is off for this store. Turn it on in the Shelf map tab.</p>}
        {store && tab === 'Put away' && shelvesOn(store) && <Move storeId={store.Id} direction="put" />}
        {store && tab === 'Move back' && shelvesOn(store) && <Move storeId={store.Id} direction="back" />}
        {store && tab === 'Shelf map' && <ShelfMap store={store} />}
        {store && tab === 'QR codes' && shelvesOn(store) && <QrCodes storeId={store.Id} />}
      </div>
    </div>
  );
}

/** Find a product by barcode, else the first whose name matches. */
function findProducts(ctx: ReturnType<typeof useTill>, text: string): Row[] {
  const barcode = ctx.store.get('Product', { Barcode: text });
  if (barcode) return [barcode];
  const needle = text.toLowerCase();
  return ctx.store.list('Product').filter(row => row.Active !== false && row.TrackStock === true && String(row.Name ?? '').toLowerCase().includes(needle)).slice(0, 20);
}

function Move({ storeId, direction }: { storeId: string; direction: 'put' | 'back' }) {
  const ctx = useTill();
  const [run, busy] = useAction();
  const notify = useNotice();
  const [rack, setRack] = useState<Row>();
  const [lines, setLines] = useState<MoveLine[]>([]);
  const [item, setItem] = useState<{ product: Row; qty: string; max: number }>();
  const [choices, setChoices] = useState<Row[]>([]);
  const planned = (productId: string) => lines.filter(line => line.product === productId && (direction === 'put' || line.rack === rack?.Id)).reduce((total, line) => total + line.qty, 0);
  const available = (product: Row) => (direction === 'put' ? mainStock(ctx, storeId, product.Id) : rack ? rackStock(ctx, product.Id, rack.Id) : 0) - planned(product.Id);
  const pick = (product: Row) => { setChoices([]); const max = available(product); setItem({ product, max, qty: String(Math.max(0, max)) }); };
  const scanRack = (code: string) => {
    const found = rackByCode(ctx, storeId, code);
    if (!found) return notify({ kind: 'error', text: 'No rack ' + code + ' in this store' });
    setRack(found);
  };
  const scanItem = (code: string) => {
    const found = findProducts(ctx, code);
    if (!found.length) return notify({ kind: 'error', text: 'No item found for ' + code });
    if (found.length === 1) pick(found[0]); else setChoices(found);
  };
  const add = () => {
    if (!item || !rack) return;
    const qty = num(item.qty);
    if (!(qty > 0) || qty > item.max) return notify({ kind: 'error', text: 'Quantity: 1 to ' + item.max });
    setLines([...lines, { product: item.product.Id, name: String(item.product.Name ?? ''), qty, rack: rack.Id }]);
    setItem(undefined);
  };
  const submit = () => void run(async () => {
    const message = await moveStock(ctx, storeId, direction, lines, rack?.Id);
    setLines([]); setItem(undefined);
    notify({ kind: 'info', text: message });
  });
  const rackCode = (id?: string) => String(ctx.store.byId('InventoryLocation', id ?? '')?.Code ?? '');
  return (
    <section className="panel">
      <h2>{direction === 'put' ? '1. Scan the shelf rack' : '1. Scan the rack to take from'}</h2>
      {rack ? <p><strong>Rack {String(rack.Code)}</strong> <button className="btn small" onClick={() => setRack(undefined)}>Change</button></p>
        : <Scanner placeholder="Rack code, e.g. S1-A" onCode={scanRack} autoFocus />}
      {rack && <>
        <h2>2. Scan or search items</h2>
        <Scanner placeholder="Barcode or item name" onCode={scanItem} />
        {choices.length > 0 && <ul className="list">{choices.map(row => <li key={row.Id}><button className="btn block left" onClick={() => pick(row)}>{String(row.Name)}</button></li>)}</ul>}
        {item && (
          <div className="search-row">
            <span style={{ flex: 1 }}><strong>{String(item.product.Name)}</strong> · {direction === 'put' ? 'in Main' : 'on this rack'}: {item.max}</span>
            <input className="input" type="number" inputMode="numeric" min="1" max={item.max} value={item.qty} style={{ width: 100 }} onChange={event => setItem({ ...item, qty: event.target.value })} />
            <button className="btn primary" onClick={add}>Add</button>
          </div>
        )}
      </>}
      <h2>To move</h2>
      <ul className="list">
        {lines.map((line, at) => (
          <li key={at} className="row-buttons" style={{ justifyContent: 'space-between', margin: 0 }}>
            <span>{line.name} · {direction === 'put' ? 'Main → ' + rackCode(rack?.Id) : rackCode(line.rack) + ' → Main'}</span>
            <span><strong>{line.qty}</strong> <button className="btn small danger" onClick={() => setLines(lines.filter((_, other) => other !== at))}>✕</button></span>
          </li>
        ))}
        {!lines.length && <li className="muted">Nothing yet.</li>}
      </ul>
      <button className="btn primary block" disabled={busy || !lines.length} onClick={submit}>Submit move</button>
    </section>
  );
}

const emptyShelf = (): ShelfForm => ({ name: '', racks: 4, x: 20, y: 20, width: 180, height: 70 });

function ShelfMap({ store }: { store: Row }) {
  const ctx = useTill();
  const [run, busy] = useAction();
  const notify = useNotice();
  const [editing, setEditing] = useState<{ id: string | null; form: ShelfForm }>();
  const on = shelvesOn(store);
  const set = (key: keyof ShelfForm) => (value: string) => setEditing(current => current && { ...current, form: { ...current.form, [key]: key === 'name' ? value : num(value) } });
  return (
    <section className="panel">
      <label className="row-buttons" style={{ justifyContent: 'flex-start', margin: 0 }}>
        <input type="checkbox" checked={on} disabled={busy} onChange={event => void run(() => setShelfInventory(ctx, store.Id, event.target.checked))} />
        <strong>Shelf-wise inventory</strong><span className="muted"> (off: all stock stays in Main)</span>
      </label>
      {on && <>
        <div className="row-buttons" style={{ justifyContent: 'flex-start' }}>
          <button className="btn primary" onClick={() => setEditing({ id: null, form: emptyShelf() })}>Add shelf</button>
          <span className="muted">Drag shelves into place. Tap a shelf to change it.</span>
        </div>
        <StoreMap storeId={store.Id} selected={editing?.id ?? undefined}
          onPick={shelf => setEditing({ id: shelf.Id, form: { name: String(shelf.Name ?? ''), racks: num(shelf.RackCount), x: num(shelf.MapX), y: num(shelf.MapY), width: num(shelf.MapWidth) || 180, height: num(shelf.MapHeight) || 70 } })}
          onMove={(shelf, x, y) => void run(() => moveShelf(ctx, shelf.Id, x, y))} />
      </>}
      {editing && (
        <Modal title={editing.id ? 'Shelf ' + editing.form.name : 'New shelf'} onClose={() => setEditing(undefined)}>
          <label className="field">Shelf number<input className="input" value={editing.form.name} placeholder="S1" onChange={event => set('name')(event.target.value)} /></label>
          <label className="field">Racks (A, B, C…)<input className="input" type="number" min="1" max="26" value={editing.form.racks} onChange={event => set('racks')(event.target.value)} /></label>
          <label className="field">Width on map<input className="input" type="number" min="60" max={MAP_WIDTH} value={editing.form.width} onChange={event => set('width')(event.target.value)} /></label>
          <label className="field">Height on map<input className="input" type="number" min="40" max={MAP_HEIGHT} value={editing.form.height} onChange={event => set('height')(event.target.value)} /></label>
          <div className="row-buttons">
            {editing.id && <button className="btn danger" disabled={busy} onClick={() => void run(async () => { notify({ kind: 'info', text: await removeShelf(ctx, editing.id!) }); setEditing(undefined); })}>Remove</button>}
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => {
              notify({ kind: 'info', text: await saveShelf(ctx, store.Id, editing.id, editing.form) });
              setEditing(undefined);
            })}>Save</button>
          </div>
        </Modal>
      )}
      {on && !shelves(ctx, store.Id).length && <p className="muted">No shelves yet.</p>}
    </section>
  );
}

/** QR stickers: the code inside is the rack code (e.g. S1-A). Drawing the QR needs the internet. */
function QrCodes({ storeId }: { storeId: string }) {
  const ctx = useTill();
  const list = racks(ctx, storeId);
  return (
    <section className="panel">
      <div className="row-buttons" style={{ justifyContent: 'flex-start' }}>
        <button className="btn primary" disabled={!list.length} onClick={() => window.print()}>Print stickers</button>
        <span className="muted">{list.length} racks</span>
      </div>
      <div className="qr-sheet">
        {list.map(rack => (
          <div key={rack.Id} className="qr-sticker">
            <img src={'https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=' + encodeURIComponent(String(rack.Code))} alt={'QR ' + String(rack.Code)} />
            <strong>{String(rack.Code)}</strong>
          </div>
        ))}
      </div>
      {!list.length && <p className="muted">Add shelves in the Shelf map tab first.</p>}
    </section>
  );
}
