import {MemoryStore} from './memory-store.js';
import {PgStore} from './pg-store.js';
import type {Stores} from './store.js';

export type StorageConfig = {databaseUrl: string | undefined; memory: boolean};

/**
 * Picks the store: SQL when `DATABASE_URL` is set (and memory was not forced), otherwise an
 * in-memory store for development. A production deployment without a database is refused
 * rather than silently losing drafts on restart.
 */
export async function createStores(config: StorageConfig): Promise<Stores> {
  const useMemory = config.memory || !config.databaseUrl;
  if (useMemory) {
    if (process.env.NODE_ENV === 'production' && !config.memory) {
      throw new Error('DATABASE_URL is required in production: in-memory storage loses every draft on restart');
    }
    const store = new MemoryStore();
    return {
      apps: store,
      auth: store,
      close: () => store.close()
    };
  }
  const store = new PgStore(config.databaseUrl!);
  await store.ensureSchema();
  return {
    apps: store,
    auth: store,
    close: () => store.close()
  };
}
