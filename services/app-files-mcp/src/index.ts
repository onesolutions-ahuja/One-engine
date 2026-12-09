import {createHash} from 'node:crypto';
import {AuthService} from './auth.js';
import {loadConfig} from './config.js';
import {createHttpApp} from './http.js';
import {createStores} from './storage.js';
import {AppWorkspace} from './workspace.js';

/**
 * Starts the remote MCP server.
 *
 * Configuration is validated first (a bad deployment stops here, not on the first tool call),
 * then storage, then the HTTP surface. SIGTERM/SIGINT close the listener and the database pool.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const stores = await createStores({databaseUrl: config.databaseUrl, memory: config.memory});
  const signingSecret =
    config.signingSecret ||
    createHash('sha256').update(`app-mcp-signing:${config.adminToken ?? 'unset'}`).digest('hex');
  const auth = new AuthService(stores.auth, {
    origin: config.origin,
    adminToken: config.adminToken,
    signingSecret
  });
  const workspace = new AppWorkspace(stores.apps, {maxFileBytes: config.maxFileBytes});
  const app = createHttpApp({config, stores, auth, workspace});

  const server = app.listen(config.port, config.host, () => {
    const storage = config.memory || !config.databaseUrl ? 'memory (development only)' : 'sql';
    console.log(`app-files MCP listening on http://${config.host}:${config.port} (origin ${config.origin}, storage ${storage})`);
    console.log(`MCP endpoint: ${config.origin}/mcp`);
  });

  const shutdown = (signal: string) => {
    console.log(`received ${signal}, shutting down`);
    server.close(() => {
      void stores.close().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch(error => {
  console.error('app-files MCP failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
