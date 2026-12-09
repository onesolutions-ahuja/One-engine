import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {McpError, forbidden, invalid} from './errors.js';
import type {AuthStore} from './store.js';
import type {Actor, OAuthClient} from './types.js';

/** Every scope this server understands. `mcp:access` is required on every token. */
export const SCOPES = ['mcp:access', 'tenants:read', 'apps:read', 'apps:write', 'apps:publish', 'apps:admin'] as const;
export type Scope = (typeof SCOPES)[number];

const ACCESS_TTL_SECONDS = 3600;
const REFRESH_TTL_SECONDS = 30 * 24 * 3600;
const CODE_TTL_SECONDS = 600;

export type AuthConfig = {origin: string; adminToken: string | null; signingSecret: string; now?: () => number};

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const base64url = (buffer: Buffer): string => buffer.toString('base64url');
const shortHash = (value: string): string => digest(value).slice(0, 16);

function sameSecret(left: string, right: string): boolean {
  const a = createHash('sha256').update(left).digest();
  const b = createHash('sha256').update(right).digest();
  return timingSafeEqual(a, b);
}

/**
 * Two ways in, one identity.
 *
 * - A static admin/service token (`APP_MCP_ADMIN_TOKEN`): a platform administrator's credential
 *   for scripts and testing. Compared against a hash, never logged, never echoed.
 * - OAuth 2.1 (`authorization_code` + PKCE S256, dynamic client registration, rotating refresh
 *   tokens): what claude.ai's custom connector uses. The browser consent step asks for the same
 *   admin token, so the OAuth grant always bootstraps from a real administrator credential and
 *   no password or client secret is stored anywhere.
 *
 * Both produce an `Actor` with `all_tenants: true` and a set of scopes. A credential is never a
 * tenant user: it cannot sign in to the platform UI, and every call it makes is audited.
 */
export class AuthService {
  private readonly origin: string;
  private readonly resource: string;
  private readonly adminToken: string | null;
  private readonly adminTokenHash: string | null;
  private readonly signingSecret: string;
  private readonly now: () => number;

  constructor(private readonly store: AuthStore, config: AuthConfig) {
    this.origin = config.origin;
    this.resource = `${config.origin}/mcp`;
    this.adminToken = config.adminToken;
    this.adminTokenHash = config.adminToken ? digest(config.adminToken) : null;
    this.signingSecret = config.signingSecret;
    this.now = config.now ?? Date.now;
  }

  get mcpResource(): string {
    return this.resource;
  }

  get issuer(): string {
    return this.origin;
  }

  /** True when an admin token can be used to complete the OAuth consent form. */
  get hasAdminToken(): boolean {
    return this.adminToken !== null;
  }

  private actorForAdmin(): Actor {
    return {
      token_id: `admin-token#${shortHash(this.adminToken!)}`,
      label: 'Platform administrator token',
      all_tenants: true,
      scopes: new Set<string>(SCOPES),
      kind: 'admin-token'
    };
  }

  /** Checks a presented admin token (used by the static token path and the consent form). */
  isAdminToken(candidate: string): boolean {
    if (!this.adminToken || !candidate) return false;
    return sameSecret(digest(candidate), this.adminTokenHash!);
  }

  /** Resolves `Authorization: Bearer ...` to an actor, or throws `unauthorized`. */
  async authenticate(authorization: string | undefined): Promise<Actor> {
    const header = authorization ?? '';
    const match = /^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/.exec(header.trim());
    if (!match) throw new McpError('unauthorized', 'Send an OAuth access token or the admin token as "Authorization: Bearer <token>"');
    const token = match[1]!;
    if (this.isAdminToken(token)) return this.actorForAdmin();
    const record = await this.store.getToken(digest(token));
    if (!record || record.kind !== 'access') throw new McpError('unauthorized', 'The access token is unknown; authorize the connector again');
    if (record.revoked_at) throw new McpError('unauthorized', 'The access token was revoked; authorize the connector again');
    if (Date.parse(record.expires_at) <= this.now()) throw new McpError('unauthorized', 'The access token expired; the connector will refresh it');
    if (record.resource !== this.resource) throw new McpError('unauthorized', 'The access token was issued for a different resource');
    return {
      token_id: `oauth#${shortHash(token)}`,
      label: `OAuth client ${record.client_id}`,
      all_tenants: true,
      scopes: new Set(record.scopes),
      kind: 'oauth'
    };
  }

  requireScope(actor: Actor, scope: Scope): void {
    if (actor.scopes.has(scope) || actor.scopes.has('apps:admin')) return;
    throw forbidden(`This token does not have the "${scope}" scope`, {required_scope: scope, granted: [...actor.scopes]});
  }

  /* ------------------------------ OAuth server ------------------------------ */

  /** Dynamic client registration (RFC 7591). Public clients only: PKCE is required. */
  async registerClient(body: unknown): Promise<OAuthClient> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Registration body must be a JSON object');
    const input = body as Record<string, unknown>;
    const method = input.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none') {
      throw invalid('Only public clients are supported (token_endpoint_auth_method "none"); PKCE is required');
    }
    const uris = input.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 5) throw invalid('redirect_uris must list 1 to 5 absolute URLs');
    const redirectUris: string[] = [];
    for (const uri of uris) {
      if (typeof uri !== 'string' || uri.length > 2000) throw invalid('every redirect_uri must be a string');
      let parsed: URL;
      try {
        parsed = new URL(uri);
      } catch {
        throw invalid(`redirect_uri is not a valid URL: ${uri}`);
      }
      const loopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
      if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
        throw invalid('redirect_uris must use https (http is allowed only for localhost)');
      }
      if (parsed.hash) throw invalid('redirect_uris must not contain a fragment');
      redirectUris.push(uri);
    }
    const name = typeof input.client_name === 'string' && input.client_name.trim() ? input.client_name.trim().slice(0, 200) : 'MCP connector';
    const client: OAuthClient = {
      client_id: `mcp_${base64url(randomBytes(18))}`,
      client_name: name,
      redirect_uris: redirectUris,
      created_at: new Date(this.now()).toISOString()
    };
    await this.store.putClient(client);
    return client;
  }

  /** Validates an /authorize request and returns what the consent form needs. */
  async authorizeRequest(params: URLSearchParams): Promise<{client: OAuthClient; redirectUri: string; codeChallenge: string; scopes: string[]; resource: string; state: string | null}> {
    if (params.get('response_type') !== 'code') throw invalid('response_type must be "code"');
    const clientId = params.get('client_id') ?? '';
    const client = await this.store.getClient(clientId);
    if (!client) throw invalid('Unknown client_id; register the client first');
    const redirectUri = params.get('redirect_uri') ?? '';
    if (!client.redirect_uris.includes(redirectUri)) throw invalid('redirect_uri does not match the registered client');
    const challenge = params.get('code_challenge') ?? '';
    if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) {
      throw invalid('PKCE is required: send code_challenge with code_challenge_method=S256');
    }
    const requestedResource = params.get('resource') ?? this.resource;
    if (requestedResource !== this.resource) throw invalid(`resource must be ${this.resource}`);
    const requested = (params.get('scope') ?? '').split(/\s+/).filter(Boolean);
    const scopes = new Set<string>(['mcp:access']);
    for (const scope of requested) {
      if (!(SCOPES as readonly string[]).includes(scope)) throw invalid(`Unknown scope: ${scope}`);
      scopes.add(scope);
    }
    return {
      client,
      redirectUri,
      codeChallenge: challenge,
      scopes: [...scopes],
      resource: this.resource,
      state: params.get('state')
    };
  }

  /** Issues a one-time authorization code after the administrator approved the request. */
  async issueCode(grant: {client: OAuthClient; redirectUri: string; codeChallenge: string; scopes: string[]; resource: string}): Promise<string> {
    const code = base64url(randomBytes(32));
    await this.store.putCode({
      code_hash: digest(code),
      client_id: grant.client.client_id,
      redirect_uri: grant.redirectUri,
      code_challenge: grant.codeChallenge,
      scopes: grant.scopes,
      resource: grant.resource,
      expires_at: new Date(this.now() + CODE_TTL_SECONDS * 1000).toISOString()
    });
    return code;
  }

  async exchangeCode(input: {code: string; clientId: string; redirectUri: string; codeVerifier: string}) {
    const record = await this.store.takeCode(digest(input.code));
    if (!record) throw invalid('The authorization code is invalid, already used or expired');
    if (record.client_id !== input.clientId) throw invalid('The authorization code was issued to a different client');
    if (record.redirect_uri !== input.redirectUri) throw invalid('redirect_uri does not match the authorization request');
    const computed = base64url(createHash('sha256').update(input.codeVerifier).digest());
    if (!sameSecret(computed, record.code_challenge)) throw invalid('PKCE verification failed');
    return this.issueTokens({clientId: record.client_id, scopes: record.scopes, resource: record.resource});
  }

  async refreshGrant(input: {refreshToken: string; clientId: string}) {
    const hash = digest(input.refreshToken);
    const record = await this.store.getToken(hash);
    if (!record || record.kind !== 'refresh') throw invalid('The refresh token is unknown');
    if (record.revoked_at) throw invalid('The refresh token was revoked; authorize the connector again');
    if (record.client_id !== input.clientId) throw invalid('The refresh token was issued to a different client');
    if (Date.parse(record.expires_at) <= this.now()) throw invalid('The refresh token expired; authorize the connector again');
    await this.store.revokeToken(hash);
    return this.issueTokens({clientId: record.client_id, scopes: record.scopes, resource: record.resource});
  }

  private async issueTokens(input: {clientId: string; scopes: string[]; resource: string}) {
    const access = base64url(randomBytes(32));
    const refresh = base64url(randomBytes(32));
    await this.store.putToken({
      token_hash: digest(access),
      kind: 'access',
      client_id: input.clientId,
      scopes: input.scopes,
      resource: input.resource,
      expires_at: new Date(this.now() + ACCESS_TTL_SECONDS * 1000).toISOString(),
      revoked_at: null
    });
    await this.store.putToken({
      token_hash: digest(refresh),
      kind: 'refresh',
      client_id: input.clientId,
      scopes: input.scopes,
      resource: input.resource,
      expires_at: new Date(this.now() + REFRESH_TTL_SECONDS * 1000).toISOString(),
      revoked_at: null
    });
    return {
      access_token: access,
      token_type: 'Bearer' as const,
      expires_in: ACCESS_TTL_SECONDS,
      refresh_token: refresh,
      scope: input.scopes.join(' '),
      resource: input.resource
    };
  }

  async revoke(token: string): Promise<void> {
    if (this.isAdminToken(token)) throw invalid('The static admin token is rotated in the deployment, not revoked here');
    await this.store.revokeToken(digest(token));
  }

  /* ------------------------------ signing ------------------------------ */

  /** Signs a short-lived payload (the consent form's parameters, preview links). */
  sign(payload: Record<string, unknown>): string {
    const body = base64url(Buffer.from(JSON.stringify(payload), 'utf8'));
    const mac = createHmac('sha256', this.signingSecret).update(body).digest('base64url');
    return `${body}.${mac}`;
  }

  /** Verifies a signed payload and its `exp` (seconds since the epoch). */
  verify<T extends Record<string, unknown>>(token: string): T | null {
    const [body, mac] = token.split('.');
    if (!body || !mac) return null;
    const expected = createHmac('sha256', this.signingSecret).update(body).digest('base64url');
    if (!sameSecret(mac, expected)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const payload = parsed as T & {exp?: unknown};
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= this.now()) return null;
    return payload;
  }
}
