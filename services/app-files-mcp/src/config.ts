/** Environment configuration, validated at start-up so a bad deployment fails loudly. */

export type Config = {
  origin: string;
  adminToken: string | null;
  signingSecret: string;
  databaseUrl: string | undefined;
  memory: boolean;
  host: string;
  port: number;
  ratePerMinute: number;
  rateBurst: number;
  maxFileBytes: number;
};

const integer = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`Expected a positive whole number, got "${value}"`);
  return parsed;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const origin = (env.APP_MCP_ORIGIN ?? '').trim().replace(/\/+$/, '');
  if (!origin) throw new Error('APP_MCP_ORIGIN is required (the public HTTPS origin of this server)');
  const url = new URL(origin);
  if (url.protocol !== 'https:' && env.NODE_ENV === 'production') {
    throw new Error('APP_MCP_ORIGIN must be https in production (claude.ai connects over HTTPS)');
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('APP_MCP_ORIGIN must be a bare origin such as https://mcp.example.com');
  }
  const adminToken = (env.APP_MCP_ADMIN_TOKEN ?? '').trim() || null;
  if (!adminToken) {
    throw new Error('APP_MCP_ADMIN_TOKEN is required: it is the administrator credential for the API and for the OAuth consent step');
  }
  if (adminToken.length < 32) throw new Error('APP_MCP_ADMIN_TOKEN must be at least 32 characters');
  const signingSecret = (env.APP_MCP_SIGNING_SECRET ?? '').trim();
  return {
    origin: url.origin,
    adminToken,
    signingSecret,
    databaseUrl: (env.DATABASE_URL ?? '').trim() || undefined,
    memory: env.APP_MCP_MEMORY === '1' || env.APP_MCP_MEMORY === 'true',
    host: (env.APP_MCP_HOST ?? '127.0.0.1').trim(),
    port: integer(env.APP_MCP_PORT, 8787),
    ratePerMinute: integer(env.APP_MCP_RATE_PER_MINUTE, 120),
    rateBurst: integer(env.APP_MCP_RATE_BURST, 40),
    maxFileBytes: integer(env.APP_MCP_MAX_FILE_BYTES, 2 * 1024 * 1024)
  };
}
