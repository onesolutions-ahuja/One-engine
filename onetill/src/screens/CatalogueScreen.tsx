/** Catalogue set-up: products, categories, options, kitchen sections and gift cards, in tabs. */
import { useState } from 'react';
import {
  addKitchenSection, addOption, addOptionGroup, cardBalance, categoryForm, createGiftCardBatch, emptyCategory, emptyProduct, expired,
  moveGiftCard, productForm, removeKitchenSection, removeOption, removeOptionGroup, saveCategory, saveProduct, sellGiftCard,
  setGiftCardBlocked, toggleProductActive, type CategoryForm, type ProductForm,
} from '../domain/catalogue';
import { currentStore } from '../domain/inventory';
import type { Row } from '../lib/store';
import { Modal, Money, useAction, useNotice } from '../ui/kit';
import { StockPopup } from '../ui/StoreMap';
import { CatalogueSections, TopBar } from '../ui/TopBar';
import { useTill } from '../ui/hooks';

const TABS = ['Products', 'Categories', 'Options', 'Kitchen', 'Gift cards'] as const;
type Tab = (typeof TABS)[number];

export default function CatalogueScreen() {
  const [tab, setTab] = useState<Tab>('Products');
  return (
    <div className="screen">
      <TopBar title="Catalogue"><CatalogueSections /></TopBar>
      <div className="tabs" style={{ padding: 'var(--gap)' }}>
        {TABS.map(name => <button key={name} className={tab === name ? 'tab active' : 'tab'} onClick={() => setTab(name)}>{name}</button>)}
      </div>
      <div className="page">
        {tab === 'Products' && <Products />}
        {tab === 'Categories' && <Categories />}
        {tab === 'Options' && <Options />}
        {tab === 'Kitchen' && <KitchenSections />}
        {tab === 'Gift cards' && <GiftCards />}
      </div>
    </div>
  );
}

const Text = ({ label, value, onChange, type }: { label: string; value: string; onChange: (value: string) => void; type?: string }) => (
  <label className="field">{label}<input className="input" type={type} value={value} onChange={event => onChange(event.target.value)} /></label>
);

function Products() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; form: ProductForm }>();
  const [stockOf, setStockOf] = useState<Row>();
  const store = currentStore(ctx);
  const needle = text.trim().toLowerCase();
  const rows = ctx.store.list('Product')
    .filter(row => !needle || String(row.Name ?? '').toLowerCase().includes(needle) || String(row.Barcode ?? '').includes(needle))
    .sort((a, b) => String(a.Name ?? '').localeCompare(String(b.Name ?? ''))).slice(0, 200);
  const set = (key: keyof ProductForm) => (value: string) => setEditing(current => current && { ...current, form: { ...current.form, [key]: value } });
  const names = (object: string) => ctx.store.list(object).filter(row => row.Active !== false);
  return (
    <>
      <div className="search-row">
        <input className="input" value={text} onChange={event => setText(event.target.value)} placeholder="Search name or barcode" />
        <button className="btn primary" onClick={() => setEditing({ id: null, form: emptyProduct() })}>Add product</button>
      </div>
      <ul className="list">
        {rows.map(row => (
          <li key={row.Id} className="row-buttons" style={{ justifyContent: 'space-between', margin: 0 }}>
            <button className="btn left" style={{ flex: 1 }} onClick={() => setEditing({ id: row.Id, form: productForm(row) })}>
              {String(row.Name)} · <Money value={row.Price} />
            </button>
            <button className="btn small" disabled={!store} onClick={() => setStockOf(row)}>Show stock</button>
            <button className={'btn small' + (row.Active === false ? '' : ' primary')} disabled={busy} onClick={() => void run(() => toggleProductActive(ctx, row))}>
              {row.Active === false ? 'Off' : 'On'}
            </button>
          </li>
        ))}
      </ul>
      {stockOf && store && <StockPopup product={stockOf} storeId={store.Id} onClose={() => setStockOf(undefined)} />}
      {editing && (
        <Modal title={editing.id ? 'Edit product' : 'New product'} onClose={() => setEditing(undefined)}>
          <Text label="Name" value={editing.form.Name} onChange={set('Name')} />
          <Text label="Price" type="number" value={editing.form.Price} onChange={set('Price')} />
          <Text label="Barcode" value={editing.form.Barcode} onChange={set('Barcode')} />
          <Text label="SKU" value={editing.form.SKU} onChange={set('SKU')} />
          <Text label="Cost" type="number" value={editing.form.Cost} onChange={set('Cost')} />
          <Text label="Re-order level" type="number" value={editing.form.ReorderLevel} onChange={set('ReorderLevel')} />
          <Text label="VAT rate %" type="number" value={editing.form.VATRate} onChange={set('VATRate')} />
          <Text label="Deposit" type="number" value={editing.form.DepositAmount} onChange={set('DepositAmount')} />
          <Text label="Description" value={editing.form.Description} onChange={set('Description')} />
          <label className="field">Category
            <select className="input" value={editing.form.Category} onChange={event => set('Category')(event.target.value)}>
              <option value="">None</option>{names('ProductCategory').map(row => <option key={row.Id} value={row.Id}>{String(row.Name)}</option>)}
            </select></label>
          <label className="field">Kitchen section
            <select className="input" value={editing.form.KitchenSection} onChange={event => set('KitchenSection')(event.target.value)}>
              <option value="">None</option>{names('KitchenSection').map(row => <option key={row.Id} value={row.Id}>{String(row.Name)}</option>)}
            </select></label>
          <div className="row-buttons">
            <button className="btn" onClick={() => setEditing(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await saveProduct(ctx, editing.id, editing.form); setEditing(undefined); })}>Save</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Categories() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [editing, setEditing] = useState<{ id: string | null; form: CategoryForm }>();
  const rows = ctx.store.list('ProductCategory').filter(row => row.Active !== false);
  return (
    <>
      <button className="btn primary" onClick={() => setEditing({ id: null, form: emptyCategory() })}>Add category</button>
      <ul className="list">
        {rows.map(row => <li key={row.Id}><button className="btn left block" onClick={() => setEditing({ id: row.Id, form: categoryForm(row) })}>{String(row.Name)}{row.AvailableOnPOS === false ? ' (hidden on till)' : ''}</button></li>)}
      </ul>
      {editing && (
        <Modal title={editing.id ? 'Edit category' : 'New category'} onClose={() => setEditing(undefined)}>
          <Text label="Name" value={editing.form.Name} onChange={value => setEditing({ ...editing, form: { ...editing.form, Name: value } })} />
          <Text label="Sort order" type="number" value={editing.form.SortOrder} onChange={value => setEditing({ ...editing, form: { ...editing.form, SortOrder: value } })} />
          <label className="field">Kitchen section
            <select className="input" value={editing.form.KitchenSection} onChange={event => setEditing({ ...editing, form: { ...editing.form, KitchenSection: event.target.value } })}>
              <option value="">None</option>{ctx.store.list('KitchenSection').map(row => <option key={row.Id} value={row.Id}>{String(row.Name)}</option>)}
            </select></label>
          <label><input type="checkbox" checked={editing.form.AvailableOnPOS} onChange={event => setEditing({ ...editing, form: { ...editing.form, AvailableOnPOS: event.target.checked } })} /> Show on the till</label>
          <div className="row-buttons">
            <button className="btn" onClick={() => setEditing(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await saveCategory(ctx, editing.id, editing.form); setEditing(undefined); })}>Save</button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Option groups on the left; the options of the picked group on the right. */
function Options() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [group, setGroup] = useState<string>();
  const [groupName, setGroupName] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const groups = ctx.store.list('ProductOptionGroup');
  const options = ctx.store.list('ProductOption', group ? { OptionGroup: group } : { Id: '-' });
  return (
    <div className="split" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--gap)' }}>
      <section className="panel">
        <h2>Groups</h2>
        <div className="search-row">
          <input className="input" value={groupName} onChange={event => setGroupName(event.target.value)} placeholder="New group name" />
          <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await addOptionGroup(ctx, groupName); setGroupName(''); })}>Add</button>
        </div>
        <ul className="list">
          {groups.map(row => (
            <li key={row.Id} className="row-buttons" style={{ margin: 0 }}>
              <button className={'btn left' + (group === row.Id ? ' primary' : '')} style={{ flex: 1 }} onClick={() => setGroup(row.Id)}>{String(row.Name)}</button>
              <button className="btn small danger" aria-label="Remove group" onClick={() => void run(() => removeOptionGroup(ctx, row.Id))}>✕</button>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <h2>Options</h2>
        <div className="search-row">
          <input className="input" value={name} onChange={event => setName(event.target.value)} placeholder="Option name" />
          <input className="input" type="number" value={price} onChange={event => setPrice(event.target.value)} placeholder="Extra price" />
          <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await addOption(ctx, group, name, price); setName(''); setPrice(''); })}>Add</button>
        </div>
        {!group && <p className="muted">Pick a group on the left.</p>}
        <ul className="list">
          {options.map(row => (
            <li key={row.Id} className="row-buttons" style={{ justifyContent: 'space-between', margin: 0 }}>
              <span>{String(row.Name)} · <Money value={row.AdditionalPrice} /></span>
              <button className="btn small danger" aria-label="Remove option" onClick={() => void run(() => removeOption(ctx, row.Id))}>✕</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function KitchenSections() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [name, setName] = useState('');
  return (
    <>
      <div className="search-row">
        <input className="input" value={name} onChange={event => setName(event.target.value)} placeholder="New kitchen section" />
        <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await addKitchenSection(ctx, name); setName(''); })}>Add</button>
      </div>
      <ul className="list">
        {ctx.store.list('KitchenSection').map(row => (
          <li key={row.Id} className="row-buttons" style={{ justifyContent: 'space-between', margin: 0 }}>
            <span>{String(row.Name)}</span>
            <button className="btn small danger" aria-label="Remove section" onClick={() => void run(() => removeKitchenSection(ctx, row.Id))}>✕</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function GiftCards() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const notice = useNotice();
  const [batch, setBatch] = useState({ count: '', value: '', name: '', product: '', months: '' });
  const [sell, setSell] = useState<{ product: string; amount: string; code: string; name: string; email: string; message: string }>();
  const [moving, setMoving] = useState<{ id: string; to: string }>();
  const [find, setFind] = useState('');
  const giftProducts = ctx.store.list('Product').filter(row => row.ItemType === 'Gift card' && row.Active !== false);
  const needle = find.trim().toUpperCase();
  const cards = ctx.store.list('GiftCard').filter(row => !needle || String(row.Code ?? '').toUpperCase().includes(needle) || String(row.OfflineCode ?? '').toUpperCase().includes(needle) || String(row.Name ?? '').toUpperCase().includes(needle)).slice(0, 100);
  const setB = (key: keyof typeof batch) => (value: string) => setBatch(current => ({ ...current, [key]: value }));
  return (
    <>
      <section className="panel">
        <h2>New batch of cards</h2>
        <Text label="How many (1-500)" type="number" value={batch.count} onChange={setB('count')} />
        <Text label="Value" type="number" value={batch.value} onChange={setB('value')} />
        <Text label="Batch name" value={batch.name} onChange={setB('name')} />
        <Text label="Valid for (months, optional)" type="number" value={batch.months} onChange={setB('months')} />
        <label className="field">Gift card product (optional)
          <select className="input" value={batch.product} onChange={event => setB('product')(event.target.value)}>
            <option value="">None</option>{giftProducts.map(row => <option key={row.Id} value={row.Id}>{String(row.Name)}</option>)}
          </select></label>
        <button className="btn primary" disabled={busy} onClick={() => void run(async () => {
          const made = await createGiftCardBatch(ctx, batch.count, batch.value, batch.name, batch.product, batch.months);
          notice({ kind: 'info', text: made + ' cards created in batch ' + batch.name });
          setBatch({ count: '', value: '', name: '', product: '', months: '' });
        })}>Create cards</button>
        {giftProducts.length > 0 && <button className="btn" style={{ marginLeft: 8 }} onClick={() => setSell({ product: giftProducts[0].Id, amount: '', code: '', name: '', email: '', message: '' })}>Sell a gift card</button>}
      </section>
      <section className="panel">
        <h2>Cards</h2>
        <input className="input" value={find} onChange={event => setFind(event.target.value)} placeholder="Find by code or batch" />
        <ul className="list">
          {cards.map(row => (
            <li key={row.Id} className="row-buttons" style={{ justifyContent: 'space-between', margin: 0 }}>
              <span>{String(row.Code ?? row.OfflineCode ?? '(no code yet)')} · {String(row.Name ?? '')} · <Money value={row.Balance ?? cardBalance(ctx, row.Id)} />
                {' '}<span className={row.Status === 'Active' && !expired(row) ? 'badge ok' : 'badge warn'}>{expired(row) ? 'Expired' : String(row.Status ?? '')}</span></span>
              <span>
                {row.Status === 'Blocked'
                  ? <button className="btn small" onClick={() => void run(() => setGiftCardBlocked(ctx, row.Id, false))}>Unblock</button>
                  : <button className="btn small" onClick={() => void run(() => setGiftCardBlocked(ctx, row.Id, true))}>Block</button>}
                <button className="btn small" onClick={() => setMoving({ id: row.Id, to: '' })}>Move balance</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      {moving && (
        <Modal title="Move balance to another card" onClose={() => setMoving(undefined)}>
          <Text label="Code of the new card" value={moving.to} onChange={value => setMoving({ ...moving, to: value })} />
          <div className="row-buttons">
            <button className="btn" onClick={() => setMoving(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await moveGiftCard(ctx, moving.id, moving.to); setMoving(undefined); })}>Move</button>
          </div>
        </Modal>
      )}
      {sell && (
        <Modal title="Sell a gift card" onClose={() => setSell(undefined)}>
          <label className="field">Card
            <select className="input" value={sell.product} onChange={event => setSell({ ...sell, product: event.target.value })}>
              {giftProducts.map(row => <option key={row.Id} value={row.Id}>{String(row.Name)}</option>)}
            </select></label>
          <Text label="Amount (blank = product price)" type="number" value={sell.amount} onChange={value => setSell({ ...sell, amount: value })} />
          <Text label="Card code (blank = made for you)" value={sell.code} onChange={value => setSell({ ...sell, code: value })} />
          <Text label="Recipient name" value={sell.name} onChange={value => setSell({ ...sell, name: value })} />
          <Text label="Recipient email" value={sell.email} onChange={value => setSell({ ...sell, email: value })} />
          <Text label="Message" value={sell.message} onChange={value => setSell({ ...sell, message: value })} />
          <div className="row-buttons">
            <button className="btn" onClick={() => setSell(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => {
              const product = ctx.store.byId('Product', sell.product);
              if (product) await sellGiftCard(ctx, product, sell);
              setSell(undefined);
              notice({ kind: 'info', text: 'Gift card added to the sale' });
            })}>Add to sale</button>
          </div>
        </Modal>
      )}
    </>
  );
}
