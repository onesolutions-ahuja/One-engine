/**
 * Who is using the till, on which till, for which company. Kept on the device so the till
 * starts (and staff can sign in with their PIN) with no internet.
 */
import * as api from './api';
import type { KeyValueStorage } from './storage';
import type { Row } from './store';

export type Staff = { id: string; name: string; userId: string; role: string; discountLimit: number | null };

export type SessionState = {
  deviceKey: string;
  /** The open sale of this till (Cart.SessionKey). Stays the same across restarts. */
  saleKey: string;
  /** The signed-in user record from /auth/me (Cashier fields use user.id). */
  user: Row;
  permissions: string[];
  company: Row;
  staff: Staff | null;
  locked: boolean;
  /** The till this device last worked as: when it moves to another device, this one signs out. */
  tillId?: string;
  /** That till's name (cash counts point at the till by name, so a rename must move them). */
  tillName?: string;
  /** Set when the till moved away; the sign-in screen says so. */
  tillMoved?: string;
};

const randomKey = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

export class Session {
  state: SessionState = { deviceKey: '', saleKey: '', user: {} as Row, permissions: [], company: {} as Row, staff: null, locked: false };
  private listeners = new Set<() => void>();

  constructor(private readonly storage: KeyValueStorage) {}

  async load(): Promise<void> {
    const saved = await this.storage.get<SessionState>('session');
    const shellKey = (globalThis as { __uneDeviceKey?: string }).__uneDeviceKey;
    const browserKey = typeof localStorage === 'undefined' ? '' : localStorage.getItem('une.till.device') ?? '';
    this.state = {
      ...this.state,
      ...saved,
      deviceKey: shellKey || browserKey || saved?.deviceKey || 'till-' + randomKey(),
      saleKey: saved?.saleKey || 'sale-' + randomKey(),
      locked: saved?.staff ? true : false,
    };
    await this.save();
  }

  /** Fresh user, rights and company from the server (skipped quietly when offline). */
  async refresh(): Promise<void> {
    try {
      const answer = await api.me();
      const user = (answer.user ?? {}) as Row;
      const profile = await api.companyProfile().catch(() => ({ profile: {} as Row }));
      this.update({
        user,
        permissions: Array.isArray(user.permissions) ? user.permissions.map(String) : [],
        company: { ...(profile.profile ?? {}), ...this.state.company } as Row,
      });
    } catch (error) {
      if (!(error instanceof api.OfflineError)) throw error;
    }
  }

  setCompany(company: Row | undefined): void {
    if (company) this.update({ company: { ...this.state.company, ...company } });
  }

  /**
   * Sign in with a PIN. Online: the server checks it, and a salted hash is kept on the device.
   * Offline: the kept hash is checked (only staff who signed in here before can use it).
   */
  async signIn(staffRow: Row, pin: string): Promise<boolean> {
    const staff = toStaff(staffRow);
    let ok: boolean;
    try {
      ok = await api.verifyPin(pin, staff.id);
      if (ok) {
        await api.signIn(staff.id, pin).catch(() => undefined);
        await this.keepPin(staff.id, pin);
        await this.refresh();
      }
    } catch (error) {
      if (!(error instanceof api.OfflineError)) throw error;
      ok = await this.checkKeptPin(staff.id, pin);
    }
    if (ok) this.update({ staff, locked: false });
    return ok;
  }

  /** Check a PIN without signing in (clock in/out): the server when online, the kept hash offline. */
  async checkPin(staffId: string, pin: string): Promise<boolean> {
    try {
      const ok = await api.verifyPin(pin, staffId);
      if (ok) await this.keepPin(staffId, pin);
      return ok;
    } catch (error) {
      if (!(error instanceof api.OfflineError)) throw error;
      return this.checkKeptPin(staffId, pin);
    }
  }

  /** First sign-in of someone with no PIN yet: the PIN they chose is kept here and saved to their record. */
  async startWithNewPin(staffRow: Row, pin: string): Promise<void> {
    await this.keepPin(staffRow.Id, pin);
    this.update({ staff: toStaff(staffRow), locked: false });
  }

  lock(): void { this.update({ locked: true }); }
  signOut(): void { this.update({ staff: null, locked: false }); }
  /** Remember this device's till and its name; if it was taken by another device, sign out. */
  noteTill(till: Row | undefined, synced: boolean): void {
    const id = till?.Id ?? '';
    const name = String(till?.Name ?? '');
    if (id && id !== this.state.tillId) this.update({ tillId: id, tillName: name, tillMoved: '' });
    else if (id && this.state.tillName === undefined) this.update({ tillName: name });
    else if (!id && this.state.tillId && synced) this.update({ tillId: '', tillMoved: 'This till was moved to another device', staff: null, locked: false });
  }
  /** The till now has this name (kept once its cash counts have followed it). */
  setTillName(name: string): void { this.update({ tillName: name }); }
  newSale(): void { this.update({ saleKey: 'sale-' + randomKey() }); }

  can(permission: string): boolean { return this.state.permissions.includes(permission); }
  /** The user id saved on invoices and drawer counts. */
  userId(): string { return String(this.state.user.id ?? this.state.staff?.userId ?? ''); }
  userName(): string { return String(this.state.user.displayName ?? this.state.user.name ?? this.state.staff?.name ?? ''); }

  private async keepPin(staffId: string, pin: string): Promise<void> {
    const salt = randomKey();
    const pins = (await this.storage.get<Record<string, { salt: string; hash: string }>>('pins')) ?? {};
    pins[staffId] = { salt, hash: await hashPin(pin, salt) };
    await this.storage.set('pins', pins);
  }
  private async checkKeptPin(staffId: string, pin: string): Promise<boolean> {
    const kept = (await this.storage.get<Record<string, { salt: string; hash: string }>>('pins'))?.[staffId];
    return !!kept && (await hashPin(pin, kept.salt)) === kept.hash;
  }

  private update(change: Partial<SessionState>): void {
    this.state = { ...this.state, ...change };
    void this.save();
    this.listeners.forEach(listener => listener());
  }
  private save() { return this.storage.set('session', this.state); }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export function toStaff(row: Row): Staff {
  const limit = row.DiscountLimit ?? (row as Record<string, unknown>)['User.DiscountLimit'];
  return {
    id: row.Id,
    name: String(row.Name ?? ''),
    userId: String(row.User ?? ''),
    role: String(row.Role ?? ''),
    discountLimit: limit === null || limit === undefined || limit === '' ? null : Number(limit),
  };
}

/** PBKDF2 of the PIN: the PIN itself is never kept. */
async function hashPin(pin: string, salt: string): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100_000, hash: 'SHA-256' }, key, 256);
  return [...new Uint8Array(bits)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
