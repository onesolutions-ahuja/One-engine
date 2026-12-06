/**
 * Where OneTill keeps its data on the device.
 *
 * Installed app (Android / Windows): the shell sets `window.__oneTillStorage` to its own
 * storage (SQLite, a file…), so data lives inside the app, not in a browser profile.
 * Otherwise IndexedDB is used. Tests use MemoryStorage.
 */
export interface KeyValueStorage {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

/** What an installed app's shell provides (strings in, strings out). */
type NativeStorage = {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
};

class NativeKeyValueStorage implements KeyValueStorage {
  constructor(private readonly native: NativeStorage) {}
  async get<T>(key: string): Promise<T | undefined> {
    const text = await this.native.getItem(key);
    return text == null ? undefined : (JSON.parse(text) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    await this.native.setItem(key, JSON.stringify(value));
  }
  async remove(key: string): Promise<void> {
    await this.native.removeItem(key);
  }
}

class IndexedDbStorage implements KeyValueStorage {
  private db?: Promise<IDBDatabase>;
  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('onetill', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  }
  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const request = work(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(request.result as T);
      tx.onerror = () => reject(tx.error);
    });
  }
  get<T>(key: string) { return this.run<T | undefined>('readonly', store => store.get(key)); }
  async set(key: string, value: unknown) { await this.run('readwrite', store => store.put(value, key)); }
  async remove(key: string) { await this.run('readwrite', store => store.delete(key)); }
}

export class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>();
  async get<T>(key: string) {
    const text = this.data.get(key);
    return text === undefined ? undefined : (JSON.parse(text) as T);
  }
  async set(key: string, value: unknown) { this.data.set(key, JSON.stringify(value)); }
  async remove(key: string) { this.data.delete(key); }
}

export function deviceStorage(): KeyValueStorage {
  const native = (globalThis as { __oneTillStorage?: NativeStorage }).__oneTillStorage;
  if (native) return new NativeKeyValueStorage(native);
  if (typeof indexedDB !== 'undefined') return new IndexedDbStorage();
  return new MemoryStorage();
}
