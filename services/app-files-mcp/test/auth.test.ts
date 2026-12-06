import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import test from 'node:test';
import {AuthService} from '../src/auth.js';
import {MemoryStore} from '../src/memory-store.js';
import {codeOf} from './helpers.js';

const ADMIN = 'admin-token-for-tests-0123456789abcdef';
const ORIGIN = 'https://mcp.test';

const service = (store = new MemoryStore()) =>
  new AuthService(store, {origin: ORIGIN, adminToken: ADMIN, signingSecret: 'signing-secret-for-tests'});
const challengeFor = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

test('the admin token is accepted, a wrong or missing one is unauthorized', async () => {
  const auth = service();
  const actor = await auth.authenticate(`Bearer ${ADMIN}`);
  assert.equal(actor.kind, 'admin-token');
  assert.equal(actor.all_tenants, true);
  assert.ok(actor.scopes.has('apps:publish'));
  assert.equal(actor.token_id.includes(ADMIN), false, 'the audit id must not be the token itself');
  assert.equal(await codeOf(() => auth.authenticate('Bearer wrong-token')), 'unauthorized');
  assert.equal(await codeOf(() => auth.authenticate(undefined)), 'unauthorized');
  assert.equal(await codeOf(() => auth.authenticate(`Basic ${ADMIN}`)), 'unauthorized');
});

test('scopes are enforced per credential', async () => {
  const auth = service();
  const actor = await auth.authenticate(`Bearer ${ADMIN}`);
  auth.requireScope(actor, 'apps:publish');
  const narrow = {...actor, scopes: new Set(['mcp:access', 'apps:read'])};
  assert.equal(await codeOf(async () => auth.requireScope(narrow, 'apps:write')), 'forbidden');
});

test('full OAuth 2.1 flow: registration, PKCE, code exchange, refresh', async () => {
  const store = new MemoryStore();
  const auth = service(store);

  const client = await auth.registerClient({
    client_name: 'Claude',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    token_endpoint_auth_method: 'none'
  });
  assert.match(client.client_id, /^mcp_/);

  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    code_challenge: challengeFor(verifier),
    code_challenge_method: 'S256',
    scope: 'mcp:access apps:read apps:write',
    state: 'state-123'
  });
  const grant = await auth.authorizeRequest(params);
  assert.deepEqual([...grant.scopes].sort(), ['apps:read', 'apps:write', 'mcp:access']);
  assert.equal(grant.resource, `${ORIGIN}/mcp`);

  const code = await auth.issueCode(grant);
  const tokens = await auth.exchangeCode({
    code,
    clientId: client.client_id,
    redirectUri: 'https://claude.ai/api/mcp/auth_callback',
    codeVerifier: verifier
  });
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.expires_in, 3600);
  assert.deepEqual([...tokens.scope.split(' ')].sort(), ['apps:read', 'apps:write', 'mcp:access']);

  const actor = await auth.authenticate(`Bearer ${tokens.access_token}`);
  assert.equal(actor.kind, 'oauth');
  assert.equal(actor.scopes.has('apps:write'), true);
  assert.equal(await codeOf(async () => auth.requireScope(actor, 'apps:publish')), 'forbidden');

  // The authorization code is single use.
  assert.equal(
    await codeOf(() =>
      auth.exchangeCode({code, clientId: client.client_id, redirectUri: 'https://claude.ai/api/mcp/auth_callback', codeVerifier: verifier})
    ),
    'invalid_request'
  );

  const refreshed = await auth.refreshGrant({refreshToken: tokens.refresh_token, clientId: client.client_id});
  assert.notEqual(refreshed.access_token, tokens.access_token);
  await auth.authenticate(`Bearer ${refreshed.access_token}`);
  // The old refresh token was rotated out.
  assert.equal(await codeOf(() => auth.refreshGrant({refreshToken: tokens.refresh_token, clientId: client.client_id})), 'invalid_request');
});

test('PKCE, redirect_uri and resource are all verified', async () => {
  const auth = service();
  const client = await auth.registerClient({redirect_uris: ['https://claude.ai/api/mcp/auth_callback']});
  const verifier = randomBytes(32).toString('base64url');
  const base = {
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    code_challenge: challengeFor(verifier),
    code_challenge_method: 'S256'
  };
  const grant = await auth.authorizeRequest(new URLSearchParams(base));

  // Wrong verifier: rejected before any token is issued.
  const code = await auth.issueCode(grant);
  assert.equal(
    await codeOf(() =>
      auth.exchangeCode({code, clientId: client.client_id, redirectUri: base.redirect_uri, codeVerifier: randomBytes(32).toString('base64url')})
    ),
    'invalid_request'
  );

  // An unregistered redirect_uri never gets a code.
  assert.equal(
    await codeOf(() => auth.authorizeRequest(new URLSearchParams({...base, redirect_uri: 'https://evil.example/cb'}))),
    'invalid_request'
  );
  // A different resource is refused.
  assert.equal(
    await codeOf(() => auth.authorizeRequest(new URLSearchParams({...base, resource: 'https://other.example/mcp'}))),
    'invalid_request'
  );
  // PKCE is mandatory.
  assert.equal(
    await codeOf(() => auth.authorizeRequest(new URLSearchParams({...base, code_challenge_method: 'plain'}))),
    'invalid_request'
  );
});

test('an access token issued for another resource is not accepted', async () => {
  const store = new MemoryStore();
  const auth = service(store);
  const client = await auth.registerClient({redirect_uris: ['https://claude.ai/api/mcp/auth_callback']});
  const verifier = randomBytes(32).toString('base64url');
  const grant = await auth.authorizeRequest(
    new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: challengeFor(verifier),
      code_challenge_method: 'S256'
    })
  );
  const code = await auth.issueCode({...grant, resource: 'https://other.example/mcp'});
  const tokens = await auth.exchangeCode({
    code,
    clientId: client.client_id,
    redirectUri: 'https://claude.ai/api/mcp/auth_callback',
    codeVerifier: verifier
  });
  assert.equal(await codeOf(() => auth.authenticate(`Bearer ${tokens.access_token}`)), 'unauthorized');
});

test('signed payloads are tamper evident and expire', async () => {
  let now = 1_000_000;
  const auth = new AuthService(new MemoryStore(), {
    origin: ORIGIN,
    adminToken: ADMIN,
    signingSecret: 'signing-secret-for-tests',
    now: () => now
  });
  const token = auth.sign({k: 'preview', t: 'a', a: 'b', v: 1, exp: Math.floor(now / 1000) + 60});
  assert.deepEqual(auth.verify(token), {k: 'preview', t: 'a', a: 'b', v: 1, exp: Math.floor(now / 1000) + 60});
  const [body, mac] = token.split('.');
  const flipped = (mac!.startsWith('a') ? 'b' : 'a') + mac!.slice(1);
  assert.equal(auth.verify(`${body}.${flipped}`), null);
  now += 61_000;
  assert.equal(auth.verify(token), null);
});
