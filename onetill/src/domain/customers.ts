/** Customers: search, add, edit. AccountBalance is what the shop owes (credit) or is owed on the customer's account. */
import { blank, num } from '../lib/money';
import type { Row } from '../lib/store';
import { TillMessage, type TillContext } from './context';

export type CustomerForm = {
  Name: string; Title: string; FirstName: string; LastName: string; Phone: string; Phone2: string; Email: string;
  BillingAddress: string; DateOfBirth: string; Notes: string; EmailOptIn: boolean;
};
export const emptyCustomer = (): CustomerForm => ({
  Name: '', Title: '', FirstName: '', LastName: '', Phone: '', Phone2: '', Email: '', BillingAddress: '', DateOfBirth: '', Notes: '', EmailOptIn: false,
});

/** Active customers matching a name, phone or email. */
export function findCustomers(ctx: TillContext, text: string): Row[] {
  const needle = text.trim().toLowerCase();
  return ctx.store.list('Customer')
    .filter(row => row.Active !== false)
    .filter(row => !needle || [row.Name, row.Phone, row.Phone2, row.Email].some(value => String(value ?? '').toLowerCase().includes(needle)))
    .sort((a, b) => String(a.Name ?? '').localeCompare(String(b.Name ?? '')));
}

export function formOf(row: Row): CustomerForm {
  const text = (value: unknown) => String(value ?? '');
  const dob = text(row.DateOfBirth).slice(0, 10);
  return {
    Name: text(row.Name), Title: text(row.Title), FirstName: text(row.FirstName), LastName: text(row.LastName), Phone: text(row.Phone),
    Phone2: text(row.Phone2), Email: text(row.Email), BillingAddress: text(row.BillingAddress), Notes: text(row.Notes),
    EmailOptIn: !!row.EmailOptIn, DateOfBirth: /^\d{4}-\d\d-\d\d$/.test(dob) ? dob.slice(8) + '/' + dob.slice(5, 7) + '/' + dob.slice(0, 4) : '',
  };
}

/** "DD/MM/YYYY" to "YYYY-MM-DD"; blank stays blank. */
export function parseDob(text: string): string | null {
  if (blank(text.trim())) return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!match) throw new TillMessage('Date of birth: use DD/MM/YYYY');
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCDate() !== Number(day) || date.getUTCMonth() !== Number(month) - 1) throw new TillMessage('Date of birth is not a real date');
  return year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
}

/** Same checks and messages as the old customer popup. */
export function checkCustomer(form: CustomerForm, isNew: boolean): void {
  const phone = form.Phone.trim(), email = form.Email.trim();
  if (phone && (phone.length < 7 || !/^\d+$/.test(phone))) throw new TillMessage('Phone: digits only, 7 or more');
  if (email && (email.indexOf('@') < 1 || !email.includes('.'))) throw new TillMessage('Enter a valid email');
  if (isNew && !form.Name.trim()) throw new TillMessage('Enter a name');
}

/** Add (no `id`) or change a customer. Blank boxes leave an existing value as it was, like the old popup. */
export async function saveCustomer(ctx: TillContext, id: string | null, form: CustomerForm): Promise<void> {
  checkCustomer(form, !id);
  const dob = parseDob(form.DateOfBirth);
  const orNull = (text: string) => (text.trim() ? text.trim() : null);
  await ctx.store.transaction(id ? 'Edit customer' : 'Add customer', tx => {
    if (!id) {
      tx.create('Customer', {
        Name: form.Name.trim(), Phone: orNull(form.Phone), Email: orNull(form.Email), BillingAddress: orNull(form.BillingAddress),
        EmailOptIn: form.EmailOptIn, Title: orNull(form.Title), FirstName: orNull(form.FirstName), LastName: orNull(form.LastName),
        Phone2: orNull(form.Phone2), DateOfBirth: dob, Notes: orNull(form.Notes), Active: true,
      });
      return;
    }
    const current = tx.get('Customer', { Id: id });
    if (!current) throw new TillMessage('Customer not found');
    const keep = (text: string, old: unknown) => (text.trim() ? text.trim() : old ?? null);
    tx.update('Customer', id, {
      Name: keep(form.Name, current.Name), Phone: keep(form.Phone, current.Phone), Email: keep(form.Email, current.Email),
      BillingAddress: keep(form.BillingAddress, current.BillingAddress), EmailOptIn: form.EmailOptIn, Title: keep(form.Title, current.Title),
      FirstName: keep(form.FirstName, current.FirstName), LastName: keep(form.LastName, current.LastName),
      Phone2: keep(form.Phone2, current.Phone2), DateOfBirth: dob ?? current.DateOfBirth ?? null, Notes: keep(form.Notes, current.Notes),
    });
  });
}

/** Account balance: positive = the customer owes us (sale on account), negative = credit held for them. */
export const customerBalance = (row: Row): number => num(row.AccountBalance);
