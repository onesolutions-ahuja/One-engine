import {randomUUID} from 'node:crypto';
import express, {type Express, type Request, type Response, type NextFunction} from 'express';
import type {Config} from './config.js';
import {AuthService, SCOPES} from './auth.js';
import {McpError, invalid, toErrorPayload} from './errors.js';
import {RateLimiter} from './rateLimit.js';
import type {Stores} from './store.js';
import {TOOL_NAMES, callTool, isToolName, toolScope, tools} from './tools.js';
import type {AuditEntry, Actor} from './types.js';
import {AppWorkspace} from './workspace.js';

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = {name: 'metadrive-app-files', version: '1.0.0'};

export type HttpDeps = {
  config: Config;
  stores: Stores;
  auth: AuthService;
  workspace: AppWorkspace;
};

type JsonRpc = {jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]!);

/**
 * The HTTP surface:
 *  - POST /mcp            MCP Streamable HTTP (JSON responses, one JSON-RPC message per request)
 *  - OAuth 2.1            discovery, dynamic registration, authorize (PKCE), token, revoke
 *  - GET  /preview/...    signed, expiring draft preview for a human
 *  - GET  /api/apps/...   the live/versioned file set for the platform's own pipeline
 *
 * Secrets never appear in a response body: the admin token is read from a form field or the
 * Authorization header and is only ever compared by hash.
 */
export function createHttpApp(deps: HttpDeps): Express {
  const {config, stores, auth, workspace} = deps;
  const limiter = new RateLimiter({perMinute: config.ratePerMinute, burst: config.rateBurst});
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.use(express.json({limit: '4mb'}));
  app.use(express.urlencoded({extended: false, limit: '64kb'}));

  const auditSink = (entry: AuditEntry) => stores.apps.audit(entry);

  const resourceUrl = auth.mcpResource;
  const wellKnown = (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({
      resource: resourceUrl,
      authorization_servers: [auth.issuer],
      scopes_supported: [...SCOPES],
      bearer_methods_supported: ['header'],
      resource_documentation: `${config.origin}/`
    });
  };
  const authorizationServer = (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({
      issuer: auth.issuer,
      authorization_endpoint: `${config.origin}/authorize`,
      token_endpoint: `${config.origin}/token`,
      registration_endpoint: `${config.origin}/register`,
      revocation_endpoint: `${config.origin}/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...SCOPES],
      service_documentation: `${config.origin}/`
    });
  };
  app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], wellKnown);
  app.get(['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp'], authorizationServer);

  app.get('/health', async (_req, res) => {
    try {
      await stores.apps.listTenants();
      res.setHeader('Cache-Control', 'no-store');
      res.json({status: 'ok', storage: config.memory || !config.databaseUrl ? 'memory' : 'sql', tools: TOOL_NAMES.length});
    } catch {
      res.status(503).json({status: 'unavailable'});
    }
  });

  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      mcp_endpoint: resourceUrl,
      transport: 'streamable-http',
      authorization: 'oauth2.1 (PKCE) or a platform administrator bearer token',
      tools: TOOL_NAMES
    });
  });

  /* --------------------------- OAuth 2.1 endpoints --------------------------- */

  app.post('/register', async (req, res, next) => {
    try {
      const client = await auth.registerClient(req.body);
      res.status(201).setHeader('Cache-Control', 'no-store');
      res.json({
        client_id: client.client_id,
        client_name: client.client_name,
        redirect_uris: client.redirect_uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code']
      });
    } catch (error) {
      next(error);
    }
  });

  const consentPage = (request: string, clientName: string, scopes: string[], redirectUri: string, error?: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize ${escapeHtml(clientName)}</title>
<style>
 body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#16181d}
 main{max-width:34rem;margin:8vh auto;background:#fff;border:1px solid #e3e6ea;border-radius:12px;padding:2rem}
 h1{font-size:1.25rem;margin:0 0 .5rem} p{margin:.5rem 0} code{font-size:.85rem;word-break:break-all}
 label{display:block;margin:1.25rem 0 .35rem;font-weight:600} input{width:100%;padding:.6rem;border:1px solid #c8ccd2;border-radius:8px}
 button{margin-top:1.25rem;width:100%;padding:.75rem;border:0;border-radius:8px;background:#16181d;color:#fff;font-weight:600;cursor:pointer}
 .err{color:#a4262c;margin-top:1rem} ul{padding-left:1.1rem;margin:.5rem 0}
</style></head><body><main>
<h1>Authorize ${escapeHtml(clientName)}</h1>
<p>This connector can read and edit the published app files of <strong>every tenant</strong> on this platform.</p>
<p>It asks for: <code>${escapeHtml(scopes.join(' '))}</code></p>
<p>It will return to: <code>${escapeHtml(redirectUri)}</code></p>
<form method="post" action="/authorize">
 <input type="hidden" name="request" value="${escapeHtml(request)}">
 <label for="admin_token">Platform administrator token</label>
 <input id="admin_token" name="admin_token" type="password" autocomplete="off" required>
 <button type="submit">Authorize</button>
</form>
${error ? `<p class="err">${escapeHtml(error)}</p>` : ''}
</main></body></html>`;

  app.get('/authorize', async (req, res, next) => {
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(req.query)) if (typeof value === 'string') params.set(key, value);
      const grant = await auth.authorizeRequest(params);
      const request = auth.sign({
        k: 'consent',
        client_id: grant.client.client_id,
        redirect_uri: grant.redirectUri,
        code_challenge: grant.codeChallenge,
        scopes: grant.scopes,
        resource: grant.resource,
        state: grant.state,
        exp: Math.floor(Date.now() / 1000) + 600
      });
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(consentPage(request, grant.client.client_name, grant.scopes, grant.redirectUri));
    } catch (error) {
      if (error instanceof McpError) {
        res.status(400).setHeader('Cache-Control', 'no-store').type('html').send(
          `<!doctype html><meta charset="utf-8"><title>Cannot authorize</title><p>${escapeHtml(error.message)}</p>`
        );
        return;
      }
      next(error);
    }
  });

  app.post('/authorize', async (req, res, next) => {
    try {
      const request = typeof req.body?.request === 'string' ? req.body.request : '';
      const granted = auth.verify<{client_id: string; redirect_uri: string; code_challenge: string; scopes: string[]; resource: string; state: string | null}>(request);
      if (!granted) throw invalid('This authorization request expired or was tampered with. Start again from the connector.');
      const token = typeof req.body?.admin_token === 'string' ? req.body.admin_token : '';
      if (!auth.isAdminToken(token)) {
        // Wrong credential: show the form again, never redirect with a code.
        const client = await stores.auth.getClient(granted.client_id);
        const fresh = auth.sign({...granted, k: 'consent', exp: Math.floor(Date.now() / 1000) + 600});
        res.status(401).setHeader('Cache-Control', 'no-store').type('html').send(
          consentPage(fresh, client?.client_name ?? 'connector', granted.scopes, granted.redirect_uri, 'That administrator token is not valid.')
        );
        return;
      }
      const client = await stores.auth.getClient(granted.client_id);
      if (!client) throw invalid('Unknown client_id');
      const code = await auth.issueCode({
        client,
        redirectUri: granted.redirect_uri,
        codeChallenge: granted.code_challenge,
        scopes: granted.scopes,
        resource: granted.resource
      });
      const target = new URL(granted.redirect_uri);
      target.searchParams.set('code', code);
      if (granted.state) target.searchParams.set('state', granted.state);
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(303, target.toString());
    } catch (error) {
      next(error);
    }
  });

  app.post('/token', async (req, res, next) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '');
      const grantType = text('grant_type');
      const clientId = text('client_id');
      if (!clientId) throw invalid('client_id is required');
      const tokens =
        grantType === 'authorization_code'
          ? await auth.exchangeCode({
              code: text('code'),
              clientId,
              redirectUri: text('redirect_uri'),
              codeVerifier: text('code_verifier')
            })
          : grantType === 'refresh_token'
            ? await auth.refreshGrant({refreshToken: text('refresh_token'), clientId})
            : null;
      if (!tokens) throw invalid('grant_type must be authorization_code or refresh_token');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.json(tokens);
    } catch (error) {
      next(error);
    }
  });

  app.post('/revoke', async (req, res, next) => {
    try {
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      if (!token) throw invalid('token is required');
      await auth.revoke(token);
      res.setHeader('Cache-Control', 'no-store');
      res.json({revoked: true});
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------- MCP endpoint ------------------------------- */

  const mcpActor = async (req: Request): Promise<{actor: Actor; requestId: string}> => {
    const authorization = req.get('authorization');
    const actor = await auth.authenticate(authorization);
    limiter.take(actor.token_id);
    return {actor, requestId: req.get('x-request-id') ?? randomUUID()};
  };

  const previewUrlFor = (input: {tenantId: string; appId: string; version: number}): string => {
    const payload = auth.sign({
      k: 'preview',
      t: input.tenantId,
      a: input.appId,
      v: input.version,
      exp: Math.floor(Date.now() / 1000) + 24 * 3600
    });
    return `${config.origin}/preview/${encodeURIComponent(input.tenantId)}/${encodeURIComponent(input.appId)}/${input.version}/?t=${encodeURIComponent(payload)}`;
  };

  const rpcError = (res: Response, id: unknown, code: number, message: string) => {
    res.json({jsonrpc: '2.0', id: id ?? null, error: {code, message}});
  };

  const toolFailure = (res: Response, id: unknown, error: unknown) => {
    const payload = toErrorPayload(error);
    res.json({
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{type: 'text', text: JSON.stringify({ok: false, error: payload}, null, 1)}],
        structuredContent: {ok: false, error: payload}
      }
    });
  };

  app.post('/mcp', async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${config.origin}/.well-known/oauth-protected-resource/mcp"`);
    let actor: Actor;
    let requestId: string;
    try {
      ({actor, requestId} = await mcpActor(req));
    } catch (error) {
      next(error);
      return;
    }
    const message = req.body as JsonRpc;
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      rpcError(res, message && typeof message === 'object' ? (message as JsonRpc).id : null, -32600, 'Invalid JSON-RPC request');
      return;
    }
    // Notifications carry no id and get no body back.
    if (message.id === undefined || message.id === null) {
      res.status(202).end();
      return;
    }
    const id = message.id;
    try {
      if (message.method === 'initialize') {
        const params = (message.params ?? {}) as {protocolVersion?: unknown; clientInfo?: unknown; capabilities?: unknown};
        if (typeof params.protocolVersion !== 'string' || !params.clientInfo || !params.capabilities) {
          rpcError(res, id, -32602, 'initialize needs protocolVersion, clientInfo and capabilities');
          return;
        }
        res.setHeader('Mcp-Session-Id', randomUUID());
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0],
            capabilities: {tools: {listChanged: false}},
            serverInfo: SERVER_INFO,
            instructions:
              'Reads and edits the published app files (.tsx, .ts, .css, .json, .html, .md) of every tenant. ' +
              'Every edit goes to a draft; nothing is live until publish. Always read a file (or list_files) first and send ' +
              'its sha256 as base_sha256, so you never overwrite a newer change. Use list_tenants/list_apps to find ids, ' +
              'search_files to locate code (it can search all tenants), build_check after edits, preview for a review link, ' +
              'and list_versions/publish/rollback for releases.'
          }
        });
        return;
      }
      if (message.method === 'ping') {
        res.json({jsonrpc: '2.0', id, result: {}});
        return;
      }
      if (message.method === 'tools/list') {
        res.json({jsonrpc: '2.0', id, result: {tools}});
        return;
      }
      if (message.method === 'tools/call') {
        const params = (message.params ?? {}) as {name?: unknown; arguments?: unknown};
        if (!isToolName(params.name)) {
          rpcError(res, id, -32602, 'Unknown tool');
          return;
        }
        const context = {actor, workspace, requestId, ip: req.ip ?? null, previewUrl: previewUrlFor, audit: auditSink};
        try {
          auth.requireScope(actor, toolScope(params.name));
          const data = await callTool(params.name, params.arguments ?? {}, context);
          res.json({
            jsonrpc: '2.0',
            id,
            result: {
              isError: false,
              content: [{type: 'text', text: JSON.stringify({ok: true, ...(data as Record<string, unknown>)}, null, 1)}],
              structuredContent: data
            }
          });
        } catch (error) {
          try {
            await auditSink({
              token_id: actor.token_id,
              actor: actor.label,
              action: 'tool_failed',
              tenant_id: null,
              app_id: null,
              path: null,
              version: null,
              request_id: requestId,
              ip: req.ip ?? null,
              detail: {tool: params.name, code: toErrorPayload(error).code}
            });
          } catch {
            // The tool result is the useful answer; auditing already failed above if it mattered.
          }
          toolFailure(res, id, error);
        }
        return;
      }
      rpcError(res, id, -32601, 'Method not found');
    } catch (error) {
      next(error);
    }
  });

  app.get('/mcp', (_req, res) => {
    res.setHeader('Allow', 'POST, DELETE');
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({error: 'This server answers MCP over POST (Streamable HTTP, JSON responses). It does not open a server-sent event stream.'});
  });
  app.delete('/mcp', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(204).end();
  });

  /* ------------------------------- preview ------------------------------- */

  const signedPreview = (req: Request) => {
    const payload = auth.verify<{k: string; t: string; a: string; v: number}>(String(req.query.t ?? ''));
    if (!payload || payload.k !== 'preview') throw invalid('This preview link is invalid or has expired');
    return payload;
  };

  const contentType = (path: string): string => {
    if (path.endsWith('.html')) return 'text/html; charset=utf-8';
    if (path.endsWith('.css')) return 'text/css; charset=utf-8';
    if (path.endsWith('.json')) return 'application/json; charset=utf-8';
    if (path.endsWith('.md')) return 'text/markdown; charset=utf-8';
    return 'text/plain; charset=utf-8';
  };

  app.get('/preview/:tenantId/:appId/:version', (req, res, next) => {
    void (async () => {
      const payload = signedPreview(req);
      const version = Number(req.params.version);
      const record = await stores.apps.readVersion(payload.t, payload.a, version);
      if (!record) throw invalid('That version no longer exists');
      if (record.version !== payload.v) throw invalid('The preview link does not match this version');
      const paths = Object.keys(record.files).sort();
      const base = `/preview/${encodeURIComponent(payload.t)}/${encodeURIComponent(payload.a)}/${version}`;
      const link = (path: string) => `${base}/file/${path.split('/').map(encodeURIComponent).join('/')}?t=${encodeURIComponent(String(req.query.t ?? ''))}`;
      const hasIndex = paths.includes('index.html');
      const rows = paths
        .map(path => `<li><a href="${escapeHtml(link(path))}">${escapeHtml(path)}</a> <span>${record.files[path]!.size} B</span></li>`)
        .join('');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self'");
      res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(payload.a)} version ${version} (${escapeHtml(record.status)})</title>
<style>
 body{font:15px/1.5 system-ui,sans-serif;margin:0;display:grid;grid-template-columns:18rem 1fr;height:100vh}
 aside{border-right:1px solid #e3e6ea;padding:1rem;overflow:auto;background:#fafbfc}
 h1{font-size:.95rem;margin:0 0 .25rem} p{margin:0 0 1rem;color:#5b616b;font-size:.85rem}
 ul{list-style:none;padding:0;margin:0} li{display:flex;justify-content:space-between;gap:.5rem;padding:.2rem 0;font-size:.82rem}
 li span{color:#8a9099} a{color:#16181d} iframe{border:0;width:100%;height:100%;background:#fff}
 .empty{display:grid;place-items:center;color:#5b616b}
</style></head><body>
<aside><h1>${escapeHtml(payload.a)}</h1><p>Version ${version} · ${escapeHtml(record.status)} · ${paths.length} files</p><ul>${rows || '<li>No files</li>'}</ul></aside>
${hasIndex ? `<iframe title="Preview" src="${escapeHtml(link('index.html'))}"></iframe>` : '<div class="empty">This version has no index.html. Open a file on the left to see it.</div>'}
</body></html>`);
    })().catch(next);
  });

  app.get('/preview/:tenantId/:appId/:version/file/*', (req, res, next) => {
    void (async () => {
      const payload = signedPreview(req);
      const version = Number(req.params.version);
      const raw = (req.params as Record<string, unknown>)[0];
      const path = Array.isArray(raw) ? raw.join('/') : String(raw ?? '');
      const record = await stores.apps.readVersion(payload.t, payload.a, version);
      const file = record?.files[path];
      if (!file) throw invalid('That file is not in this version');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Security-Policy', "default-src 'self' data:; img-src 'self' data:; style-src 'self' 'unsafe-inline'");
      res.type(contentType(path)).send(file.content);
    })().catch(next);
  });

  /* --------------------- versioned file set for the pipeline --------------------- */

  app.get('/api/apps/:tenantId/:appId/versions/:version/files', async (req, res, next) => {
    try {
      const {actor} = await mcpActor(req);
      auth.requireScope(actor, 'apps:read');
      const version = Number(req.params.version);
      if (!Number.isInteger(version) || version < 1) throw invalid('version must be a whole number');
      const record = await stores.apps.readVersion(String(req.params.tenantId), String(req.params.appId), version);
      if (!record) throw new McpError('not_found', 'Version not found');
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        tenant_id: req.params.tenantId,
        app_id: req.params.appId,
        version: record.version,
        status: record.status,
        files: Object.entries(record.files)
          .map(([path, file]) => ({path, sha256: file.sha256, size: file.size}))
          .sort((a, b) => a.path.localeCompare(b.path))
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/apps/:tenantId/:appId/live/file/*', async (req, res, next) => {
    try {
      const {actor} = await mcpActor(req);
      auth.requireScope(actor, 'apps:read');
      const raw = (req.params as Record<string, unknown>)[0];
      const path = Array.isArray(raw) ? raw.join('/') : String(raw ?? '');
      const live = await stores.apps.liveVersion(String(req.params.tenantId), String(req.params.appId));
      if (live === null) throw new McpError('not_found', 'This app has no live version');
      const record = await stores.apps.readVersion(String(req.params.tenantId), String(req.params.appId), live);
      const file = record?.files[path];
      if (!file) throw new McpError('not_found', 'File not found in the live version');
      res.setHeader('Cache-Control', 'no-store');
      res.type(contentType(path)).send(file.content);
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------- errors ------------------------------- */

  app.use((_req, res) => {
    res.status(404).json({error: {code: 'not_found', message: 'No such endpoint'}});
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    const status = error instanceof McpError ? error.status : 500;
    const payload = toErrorPayload(error);
    res.setHeader('Cache-Control', 'no-store');
    res.status(status).json({error: payload});
  });

  return app;
}
