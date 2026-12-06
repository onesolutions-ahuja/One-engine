import assert from 'node:assert/strict';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createHash, randomBytes} from 'node:crypto';
import test from 'node:test';
import {AuthService} from '../src/auth.js';
import type {Config} from '../src/config.js';
import {createHttpApp} from '../src/http.js';
import {MemoryStore} from '../src/memory-store.js';
import {AppWorkspace} from '../src/workspace.js';
import {HOME_TSX, TENANT_A, appOf, tenantA} from './helpers.js';

const ADMIN = 'admin-token-for-tests-0123456789abcdef';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

async function startServer() {
  const config: Config = {
    origin: 'https://mcp.test',
    adminToken: ADMIN,
    signingSecret: 'signing-secret-for-tests',
    databaseUrl: undefined,
    memory: true,
    host: '127.0.0.1',
    port: 0,
    ratePerMinute: 6000,
    rateBurst: 1000,
    maxFileBytes: 2 * 1024 * 1024
  };
  const store = new MemoryStore({
    tenants: [tenantA],
    apps: {[TENANT_A]: [appOf('Sales', 'Sales')]},
    seeds: {[`${TENANT_A}\u0000Sales`]: {'Home/Home.tsx': HOME_TSX}}
  });
  const auth = new AuthService(store, {origin: config.origin, adminToken: ADMIN, signingSecret: config.signingSecret});
  const workspace = new AppWorkspace(store);
  const app = createHttpApp({config, stores: {apps: store, auth: store, close: async () => {}}, auth, workspace});
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
}

test('remote MCP over Streamable HTTP with OAuth 2.1', async t => {
  const {base, close} = await startServer();
  try {
    const rpc = (body: unknown, token?: string) =>
      fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {'content-type': 'application/json', ...(token ? {authorization: `Bearer ${token}`} : {})},
        body: JSON.stringify(body)
      });

    await t.test('discovery documents point at this MCP resource', async () => {
      const protectedResource = await fetch(`${base}/.well-known/oauth-protected-resource`);
      const resource = (await protectedResource.json()) as {resource: string; authorization_servers: string[]; scopes_supported: string[]};
      assert.equal(resource.resource, 'https://mcp.test/mcp');
      assert.deepEqual(resource.authorization_servers, ['https://mcp.test']);
      assert.ok(resource.scopes_supported.includes('mcp:access'));

      const server = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as {
        authorization_endpoint: string;
        token_endpoint: string;
        registration_endpoint: string;
        code_challenge_methods_supported: string[];
      };
      assert.equal(server.authorization_endpoint, 'https://mcp.test/authorize');
      assert.equal(server.token_endpoint, 'https://mcp.test/token');
      assert.equal(server.registration_endpoint, 'https://mcp.test/register');
      assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
    });

    await t.test('an unauthenticated call is 401 with a resource_metadata challenge', async () => {
      const response = await rpc({jsonrpc: '2.0', id: 1, method: 'tools/list'});
      assert.equal(response.status, 401);
      assert.match(String(response.headers.get('www-authenticate')), /resource_metadata="https:\/\/mcp\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
    });

    await t.test('initialize, tools/list and tools/call with the admin token', async () => {
      const init = await rpc(
        {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', clientInfo: {name: 'test'}, capabilities: {}}},
        ADMIN
      );
      assert.equal(init.status, 200);
      assert.ok(init.headers.get('mcp-session-id'));
      const initialized = (await init.json()) as {result: {protocolVersion: string; serverInfo: {name: string}}};
      assert.equal(initialized.result.protocolVersion, '2025-06-18');
      assert.equal(initialized.result.serverInfo.name, 'metadrive-app-files');

      const list = (await (await rpc({jsonrpc: '2.0', id: 2, method: 'tools/list'}, ADMIN)).json()) as {
        result: {tools: Array<{name: string; description: string}>};
      };
      assert.equal(list.result.tools.length, 15);

      const call = (await (
        await rpc({jsonrpc: '2.0', id: 3, method: 'tools/call', params: {name: 'list_tenants', arguments: {}}}, ADMIN)
      ).json()) as {result: {isError: boolean; structuredContent: {tenants: Array<{name: string}>}}};
      assert.equal(call.result.isError, false);
      assert.deepEqual(call.result.structuredContent.tenants.map(tenant => tenant.name), ['Acme Ltd']);

      const invalid = (await (
        await rpc(
          {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: {name: 'read_file', arguments: {tenant_id: TENANT_A, app_id: 'Sales', path: '../escape.ts'}}
          },
          ADMIN
        )
      ).json()) as {result: {isError: boolean; structuredContent: {error: {code: string}}}};
      assert.equal(invalid.result.isError, true);
      assert.equal(invalid.result.structuredContent.error.code, 'invalid_request');
    });

    await t.test('GET /mcp is 405 and notifications are 202', async () => {
      const get = await fetch(`${base}/mcp`, {headers: {authorization: `Bearer ${ADMIN}`}});
      assert.equal(get.status, 405);
      const notification = await rpc({jsonrpc: '2.0', method: 'notifications/initialized'}, ADMIN);
      assert.equal(notification.status, 202);
    });

    await t.test('a preview link renders the draft', async () => {
      const read = (await (
        await rpc(
          {jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'read_file', arguments: {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx'}}},
          ADMIN
        )
      ).json()) as {result: {structuredContent: {sha256: string}}};
      await rpc(
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'write_file',
            arguments: {
              tenant_id: TENANT_A,
              app_id: 'Sales',
              path: 'Home/Home.tsx',
              content: HOME_TSX.replace('Hello', 'Preview me'),
              base_sha256: read.result.structuredContent.sha256
            }
          }
        },
        ADMIN
      );
      const preview = (await (
        await rpc({jsonrpc: '2.0', id: 7, method: 'tools/call', params: {name: 'preview', arguments: {tenant_id: TENANT_A, app_id: 'Sales'}}}, ADMIN)
      ).json()) as {result: {structuredContent: {url: string}}};
      const target = new URL(preview.result.structuredContent.url);
      const page = await fetch(`${base}${target.pathname}${target.search}`);
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.match(html, /Home\/Home\.tsx/);
      assert.match(html, /draft/);
    });

    await t.test('the full OAuth 2.1 flow issues a working access token', async () => {
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const registration = (await (
        await fetch(`${base}/register`, {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none'})
        })
      ).json()) as {client_id: string};
      assert.match(registration.client_id, /^mcp_/);

      const authorizeUrl = new URL(`${base}/authorize`);
      authorizeUrl.search = new URLSearchParams({
        response_type: 'code',
        client_id: registration.client_id,
        redirect_uri: REDIRECT,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'mcp:access apps:read',
        state: 'state-1'
      }).toString();
      const consent = await fetch(authorizeUrl);
      assert.equal(consent.status, 200);
      const html = await consent.text();
      const signed = /name="request" value="([^"]+)"/.exec(html)?.[1];
      assert.ok(signed, 'the consent form carries a signed request');

      const approved = await fetch(`${base}/authorize`, {
        method: 'POST',
        headers: {'content-type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({request: signed!, admin_token: ADMIN}).toString(),
        redirect: 'manual'
      });
      assert.equal(approved.status, 303);
      const location = new URL(String(approved.headers.get('location')));
      assert.equal(location.origin + location.pathname, REDIRECT);
      assert.equal(location.searchParams.get('state'), 'state-1');
      const code = location.searchParams.get('code');
      assert.ok(code);

      const tokens = (await (
        await fetch(`${base}/token`, {
          method: 'POST',
          headers: {'content-type': 'application/x-www-form-urlencoded'},
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code: code!,
            client_id: registration.client_id,
            redirect_uri: REDIRECT,
            code_verifier: verifier
          }).toString()
        })
      ).json()) as {access_token: string; token_type: string; scope: string};
      assert.equal(tokens.token_type, 'Bearer');
      assert.equal(tokens.scope, 'mcp:access apps:read');

      const call = await rpc({jsonrpc: '2.0', id: 8, method: 'tools/call', params: {name: 'list_apps', arguments: {tenant_id: TENANT_A}}}, tokens.access_token);
      assert.equal(call.status, 200);
      // The token only has read scopes: a write is refused by scope, not by RBAC.
      const write = (await (
        await rpc(
          {
            jsonrpc: '2.0',
            id: 9,
            method: 'tools/call',
            params: {name: 'write_file', arguments: {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx', content: 'x', base_sha256: 'a'.repeat(64)}}
          },
          tokens.access_token
        )
      ).json()) as {result: {isError: boolean; structuredContent: {error: {code: string}}}};
      assert.equal(write.result.isError, true);
      assert.equal(write.result.structuredContent.error.code, 'forbidden');
    });
  } finally {
    await close();
  }
});
