import {PgStore} from './pg-store.js';

/** Creates the server's tables (`md_mcp_*`) if they are missing. Safe to run repeatedly. */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const store = new PgStore(url);
  try {
    await store.ensureSchema();
    console.log('app-files MCP schema is up to date');
  } finally {
    await store.close();
  }
}

main().catch(error => {
  console.error('migration failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
