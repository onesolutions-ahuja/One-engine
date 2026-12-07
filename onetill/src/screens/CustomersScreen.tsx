/** Customers: search, add, edit. The balance is the customer's account (credit or owed). */
import { useState } from 'react';
import { customerBalance, emptyCustomer, findCustomers, formOf, saveCustomer, type CustomerForm } from '../domain/customers';
import { Modal, Money, useAction } from '../ui/kit';
import { CatalogueSections, TopBar } from '../ui/TopBar';
import { useTill } from '../ui/hooks';

const TEXT_FIELDS: Array<[keyof CustomerForm, string]> = [
  ['Name', 'Name'], ['Title', 'Title'], ['FirstName', 'First name'], ['LastName', 'Last name'], ['Phone', 'Phone'],
  ['Phone2', 'Second phone'], ['Email', 'Email'], ['BillingAddress', 'Address'], ['DateOfBirth', 'Date of birth (DD/MM/YYYY)'], ['Notes', 'Notes'],
];

export default function CustomersScreen() {
  const ctx = useTill();
  const [run, busy] = useAction();
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; form: CustomerForm }>();
  const rows = findCustomers(ctx, text).slice(0, 200);

  return (
    <div className="screen">
      <TopBar title="Customers"><CatalogueSections /></TopBar>
      <div className="page">
        <div className="search-row">
          <input className="input" value={text} onChange={event => setText(event.target.value)} placeholder="Search name, phone or email" />
          <button className="btn primary" onClick={() => setEditing({ id: null, form: emptyCustomer() })}>Add customer</button>
        </div>
        <ul className="list">
          {rows.map(row => (
            <li key={row.Id}>
              <button className="btn left block" onClick={() => setEditing({ id: row.Id, form: formOf(row) })}>
                <b>{String(row.Name)}</b> {row.Phone ? '· ' + String(row.Phone) : ''} {row.Email ? '· ' + String(row.Email) : ''}
                {customerBalance(row) !== 0 && <span className="badge warn" style={{ marginLeft: 8 }}>Balance <Money value={customerBalance(row)} /></span>}
              </button>
            </li>
          ))}
          {!rows.length && <li className="muted">No customers found.</li>}
        </ul>
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit customer' : 'New customer'} onClose={() => setEditing(undefined)}>
          {TEXT_FIELDS.map(([key, label]) => (
            <label className="field" key={key}>{label}
              <input className="input" value={String(editing.form[key])} onChange={event => setEditing({ ...editing, form: { ...editing.form, [key]: event.target.value } })} />
            </label>
          ))}
          <label><input type="checkbox" checked={editing.form.EmailOptIn} onChange={event => setEditing({ ...editing, form: { ...editing.form, EmailOptIn: event.target.checked } })} /> Happy to get emails</label>
          {editing.id && <p>Balance: <b><Money value={customerBalance(ctx.store.byId('Customer', editing.id) ?? { Id: '' })} /></b></p>}
          <div className="row-buttons">
            <button className="btn" onClick={() => setEditing(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={() => void run(async () => { await saveCustomer(ctx, editing.id, editing.form); setEditing(undefined); })}>Save</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
