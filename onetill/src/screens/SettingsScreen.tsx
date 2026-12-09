/** Settings: shop and till options, devices, stores, stock transfer, and what is waiting to be sent. */
import { useState } from 'react';
import {
  CONNECTIONS, DEVICE_TYPES, SHOP_FIELDS, TILL_FIELDS, TILL_SWITCHES, addDevice, company, saveCompany, saveStore, setCustomerDisplay, setTillStore,
  transferStock, type SettingField,
} from '../domain/settings';
import { tillOf } from '../domain/context';
import { sync } from '../lib/app';
import { Modal, useAction, useNotice } from '../ui/kit';
import { useSyncStatus, useTill } from '../ui/hooks';
import { TillSetup } from '../ui/TillSetup';
import { TopBar } from '../ui/TopBar';

const TABS = ['Shop', 'Till', 'Devices', 'Sending', 'Stock transfer'] as const;
type Tab = (typeof TABS)[number];

export default function SettingsScreen() {
  const [tab, setTab] = useState<Tab>('Shop');
  return (
    <div className="screen">
      <TopBar title="Settings"><button className="btn" title="Opens the customer display in a new window (drag it to the second screen)"
        onClick={() => window.open(location.pathname + location.search + '#display', 'onetill-display')}>Customer display</button></TopBar>
      <div className="page">
        <div className="tabs">{TABS.map(name => <button key={name} className={'tab' + (name === tab ? ' active' : '')} onClick={() => setTab(name)}>{name}</button>)}</div>
        {tab === 'Shop' && <CompanyForm fields={SHOP_FIELDS} />}
        {tab === 'Till' && <><CompanyForm fields={TILL_FIELDS} switches={TILL_SWITCHES} /></>}
        {tab === 'Devices' && <Devices />}
        {tab === 'Sending' && <Sending />}
        {tab === 'Stock transfer' && <Transfer />}
      </div>
    </div>
  );
}

/** Edits are kept in the form until Save, then saved as one change. */
function CompanyForm({ fields, switches = [] }: { fields: SettingField[]; switches?: SettingField[] }) {
  const ctx = useTill();
  const notify = useNotice();
  const [run, busy] = useAction();
  const row = company(ctx);
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const value = (key: string) => (key in edits ? edits[key] : row?.[key]);
  const save = () => run(async () => { await saveCompany(ctx, edits); setEdits({}); notify({ kind: 'info', text: 'Settings saved' }); });
  if (!row) return <p className="muted">The company details have not reached this till yet.</p>;
  return (
    <section className="panel">
      {fields.map(field => (
        <label key={field.key} className="field">{field.label}
          <input className="input" type={field.kind === 'number' ? 'number' : 'text'} value={String(value(field.key) ?? '')}
            onChange={event => setEdits({ ...edits, [field.key]: event.target.value })} />
        </label>
      ))}
      {switches.map(field => (
        <label key={field.key} className="field" style={{ gridAutoFlow: 'column', justifyContent: 'start', alignItems: 'center' }}>
          <input type="checkbox" checked={value(field.key) === true || value(field.key) === 'true'} onChange={event => setEdits({ ...edits, [field.key]: event.target.checked })} />
          {field.label}
        </label>
      ))}
      <div className="row-buttons"><button className="btn primary" disabled={busy || !Object.keys(edits).length} onClick={save}>Save</button></div>
    </section>
  );
}

function Devices() {
  const ctx = useTill();
  const notify = useNotice();
  const [run, busy] = useAction();
  const [form, setForm] = useState({ name: '', type: '', connection: '', address: '' });
  const [storeForm, setStoreForm] = useState(false);
  const [tillForm, setTillForm] = useState(false);
  const till = tillOf(ctx);
  const devices = ctx.store.list('NamedDevice');
  const locations = ctx.store.list('Location');
  const say = (work: () => Promise<string>) => run(async () => notify({ kind: 'info', text: await work() }));
  return (
    <>
      <section className="panel">
        <h3>This till: {String(till?.Name ?? 'not set up')}</h3>
        <button className="btn small" onClick={() => setTillForm(true)}>{till ? 'Change which till this is' : 'Name this till'}</button>
        <label className="field">Customer display
          <select className="input" value={String(devices.find(d => d.DeviceId === till?.CustomerDisplayKey)?.Id ?? '')} disabled={busy}
            onChange={event => say(() => setCustomerDisplay(ctx, event.target.value))}>
            <option value="">None</option>
            {devices.filter(d => d.DeviceType === 'Customer Display' || d.DeviceType === 'Display').map(d => <option key={d.Id} value={d.Id}>{String(d.Name)}</option>)}
          </select>
        </label>
        <label className="field">Store
          <select className="input" value={String(till?.Location ?? '')} disabled={busy} onChange={event => say(() => setTillStore(ctx, event.target.value))}>
            <option value="">None</option>
            {locations.map(l => <option key={l.Id} value={l.Id}>{String(l.Name)}</option>)}
          </select>
        </label>
        <button className="btn small" onClick={() => setStoreForm(true)}>Add a store</button>
      </section>
      <table className="grid">
        <thead><tr><th>Device</th><th>Type</th><th>Connection</th><th>Address</th></tr></thead>
        <tbody>
          {devices.map(d => <tr key={d.Id}><td>{String(d.Name)}</td><td>{String(d.DeviceType ?? '')}</td><td>{String(d.Connection ?? '')}</td><td>{String(d.Address ?? '')}</td></tr>)}
        </tbody>
      </table>
      <section className="panel">
        <h3>Add a device</h3>
        <label className="field">Name<input className="input" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label className="field">Type
          <select className="input" value={form.type} onChange={event => setForm({ ...form, type: event.target.value })}><option value="" />{DEVICE_TYPES.map(t => <option key={t}>{t}</option>)}</select>
        </label>
        <label className="field">Connection
          <select className="input" value={form.connection} onChange={event => setForm({ ...form, connection: event.target.value })}><option value="" />{CONNECTIONS.map(t => <option key={t}>{t}</option>)}</select>
        </label>
        <label className="field">Address<input className="input" value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} /></label>
        <button className="btn primary" disabled={busy} onClick={() => say(async () => { const text = await addDevice(ctx, form); setForm({ name: '', type: '', connection: '', address: '' }); return text; })}>Add device</button>
      </section>
      {storeForm && <StoreEditor onClose={() => setStoreForm(false)} />}
      {tillForm && <TillSetup onClose={() => setTillForm(false)} />}
    </>
  );
}

function StoreEditor({ onClose }: { onClose: () => void }) {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [form, setForm] = useState({ name: '', code: '', address: '', phone: '', active: true });
  return (
    <Modal title="Add a store" onClose={onClose}>
      {(['name', 'code', 'address', 'phone'] as const).map(key => (
        <label key={key} className="field">{key[0].toUpperCase() + key.slice(1)}
          <input className="input" value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} /></label>
      ))}
      <div className="row-buttons">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={() => run(async () => { await saveStore(ctx, null, form); onClose(); })}>Save</button>
      </div>
    </Modal>
  );
}

/** What is waiting to reach the server, and a button to send it now. */
function Sending() {
  const ctx = useTill();
  const status = useSyncStatus();
  const [run, busy] = useAction();
  const waiting = ctx.store.pending();
  return (
    <section className="panel">
      <p>
        <span className={'badge ' + (status.online && !status.error ? 'ok' : 'warn')}>{!status.online ? 'Offline' : status.error ? 'Sync problem' : 'Online'}</span>{' '}
        {waiting.length} waiting{status.lastPull ? ' · last update ' + new Date(status.lastPull).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}
      </p>
      {status.error && <p className="muted">{status.error}</p>}
      <button className="btn primary" disabled={busy} onClick={() => run(() => sync.run(true))}>Send now</button>
      <ul className="list">
        {waiting.map(batch => (
          <li key={batch.id} className="panel">
            <strong>{batch.label}</strong> · {batch.writes.length} change{batch.writes.length === 1 ? '' : 's'} · {new Date(batch.at).toLocaleString('en-GB')}
          </li>
        ))}
        {waiting.length === 0 && <li className="muted">Everything has been sent.</li>}
      </ul>
      {ctx.store.refusedBatches().length > 0 && (
        <>
          <h3>Refused by the server</h3>
          <p className="muted">These changes are kept on this till. Fix the cause in Une, then try again.</p>
          <ul className="list">
            {ctx.store.refusedBatches().map(batch => (
              <li key={batch.id} className="panel"><strong>{batch.label}</strong> · {new Date(batch.at).toLocaleString('en-GB')}<br /><small className="error">{batch.error}</small></li>
            ))}
          </ul>
          <button className="btn" disabled={busy} onClick={() => run(() => ctx.store.retryRefused())}>Try again</button>
        </>
      )}
    </section>
  );
}

function Transfer() {
  const ctx = useTill();
  const notify = useNotice();
  const [run, busy] = useAction();
  const [form, setForm] = useState({ product: '', from: '', to: '', quantity: '', note: '' });
  const locations = ctx.store.list('Location');
  const pick = (key: 'from' | 'to') => (
    <select className="input" value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })}>
      <option value="" />{locations.map(l => <option key={l.Id} value={l.Id}>{String(l.Name)}</option>)}
    </select>
  );
  const go = () => run(async () => {
    const text = await transferStock(ctx, { ...form, quantity: Number(form.quantity) });
    setForm({ product: '', from: '', to: '', quantity: '', note: '' });
    notify({ kind: 'info', text });
  });
  return (
    <section className="panel">
      <label className="field">Product
        <select className="input" value={form.product} onChange={event => setForm({ ...form, product: event.target.value })}>
          <option value="" />{ctx.store.list('Product').map(p => <option key={p.Id} value={p.Id}>{String(p.Name)}</option>)}
        </select>
      </label>
      <label className="field">From store{pick('from')}</label>
      <label className="field">To store{pick('to')}</label>
      <label className="field">Quantity<input className="input" type="number" min="0" value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })} /></label>
      <label className="field">Note<input className="input" value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
      <button className="btn primary" disabled={busy} onClick={go}>Move stock</button>
    </section>
  );
}
