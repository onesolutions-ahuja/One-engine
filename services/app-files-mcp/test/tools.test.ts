import assert from 'node:assert/strict';
import test from 'node:test';
import {SCOPES} from '../src/auth.js';
import {callTool, tools, type ToolContext} from '../src/tools.js';
import type {AuditEntry, Actor} from '../src/types.js';
import {HOME_TSX, TENANT_A, fixture} from './helpers.js';

const admin: Actor = {
  token_id: 'admin-token#test',
  label: 'Platform administrator token',
  all_tenants: true,
  scopes: new Set<string>(SCOPES),
  kind: 'admin-token'
};

function context(options: {maxFileBytes?: number} = {}) {
  const {workspace, store} = fixture(options);
  const audit: AuditEntry[] = [];
  const ctx: ToolContext = {
    actor: admin,
    workspace,
    requestId: 'req-1',
    ip: '127.0.0.1',
    previewUrl: ({version}) => `https://mcp.test/preview/${version}?t=signed`,
    audit: async entry => {
      audit.push(entry);
      await store.audit(entry);
    }
  };
  return {ctx, audit, workspace, store};
}

test('every tool has an agent-facing description and a JSON schema', () => {
  const expected = [
    'list_tenants',
    'list_apps',
    'list_files',
    'read_file',
    'search_files',
    'write_file',
    'edit_file',
    'create_file',
    'delete_file',
    'build_check',
    'preview',
    'publish',
    'rollback',
    'list_versions',
    'bulk_edit'
  ];
  assert.deepEqual(tools.map(tool => tool.name).sort(), [...expected].sort());
  for (const tool of tools) {
    assert.ok(tool.description.length > 60, `${tool.name} needs a description that says when to use it`);
    assert.equal(typeof tool.inputSchema, 'object');
    assert.equal(tool.inputSchema.type, 'object');
  }
  const publish = tools.find(tool => tool.name === 'publish');
  assert.match(publish!.description, /live/i);
  assert.match(tools.find(tool => tool.name === 'search_files')!.description, /EVERY tenant/i);
});

test('read tools return clear JSON and write tools return the new sha and draft version', async () => {
  const {ctx, audit} = context();
  const tenants = (await callTool('list_tenants', {}, ctx)) as {tenants: Array<{tenant_id: string}>; count: number};
  assert.equal(tenants.count, 2);
  assert.ok(tenants.tenants.every(item => item.tenant_id && typeof item.tenant_id === 'string'));

  const apps = (await callTool('list_apps', {tenant_id: TENANT_A}, ctx)) as {apps: Array<{app_id: string; live_version: number | null}>};
  assert.deepEqual(apps.apps.map(app => app.app_id).sort(), ['Sales', 'Till']);

  const read = (await callTool('read_file', {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx'}, ctx)) as {content: string; sha256: string; version: number};
  assert.equal(read.content, HOME_TSX);
  assert.equal(read.version, 1);

  const written = (await callTool(
    'write_file',
    {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx', content: HOME_TSX.replace('Hello', 'Tool'), base_sha256: read.sha256},
    ctx
  )) as {new_sha256: string; draft_version: number};
  assert.equal(written.draft_version, 2);
  assert.match(written.new_sha256, /^[a-f0-9]{64}$/);

  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.action, 'write_file');
  assert.equal(audit[0]?.tenant_id, TENANT_A);
  assert.equal(audit[0]?.app_id, 'Sales');
  assert.equal(audit[0]?.path, 'Home/Home.tsx');
  assert.equal(audit[0]?.token_id, 'admin-token#test');
  assert.equal(audit[0]?.request_id, 'req-1');
  assert.equal(JSON.stringify(audit[0]).includes('Tool'), false, 'the audit row never stores file contents');
});

test('publish is audited with its note and live version', async () => {
  const {ctx, audit} = context();
  const read = (await callTool('read_file', {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx'}, ctx)) as {sha256: string};
  const written = (await callTool(
    'write_file',
    {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx', content: HOME_TSX.replace('Hello', 'Shipped'), base_sha256: read.sha256},
    ctx
  )) as {draft_version: number};
  const published = (await callTool(
    'publish',
    {tenant_id: TENANT_A, app_id: 'Sales', draft_version: written.draft_version, note: 'Ship the new home page'},
    ctx
  )) as {live_version: number; note: string};
  assert.equal(published.live_version, written.draft_version);
  assert.equal(published.note, 'Ship the new home page');
  assert.deepEqual(audit.map(entry => entry.action), ['write_file', 'publish']);
  assert.equal(audit[1]?.version, written.draft_version);
  assert.equal((audit[1]?.detail as {note?: string}).note, 'Ship the new home page');
});

test('invalid arguments name the field they are missing', async () => {
  const {ctx} = context();
  await assert.rejects(
    async () => callTool('write_file', {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx', content: 'x'}, ctx),
    (error: {name?: string; message?: string}) => error.name === 'ZodError' && /base_sha256/.test(String(error.message))
  );
  await assert.rejects(async () => callTool('read_file', {tenant_id: 'not-a-uuid', app_id: 'Sales', path: 'Home/Home.tsx'}, ctx), /tenant_id/);
});

test('preview returns a signed URL for the draft', async () => {
  const {ctx} = context();
  const read = (await callTool('read_file', {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx'}, ctx)) as {sha256: string};
  await callTool('write_file', {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx', content: HOME_TSX.replace('Hello', 'Preview'), base_sha256: read.sha256}, ctx);
  const preview = (await callTool('preview', {tenant_id: TENANT_A, app_id: 'Sales'}, ctx)) as {url: string; version: number; status: string; files: number};
  assert.equal(preview.status, 'draft');
  assert.equal(preview.version, 2);
  assert.equal(preview.files, 3);
  assert.match(preview.url, /^https:\/\/mcp\.test\/preview\/2\?t=signed$/);
});

test('build_check reports the draft errors with path and position', async () => {
  const {ctx} = context();
  await callTool('create_file', {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Broken.css', content: '.home { color: '}, ctx);
  const result = (await callTool('build_check', {tenant_id: TENANT_A, app_id: 'Sales'}, ctx)) as {
    ok: boolean;
    errors: Array<{path: string; kind: string; line: number; column: number}>;
  };
  assert.equal(result.ok, false);
  assert.equal(result.errors[0]?.path, 'Home/Broken.css');
  assert.equal(result.errors[0]?.kind, 'css');
  assert.ok((result.errors[0]?.line ?? 0) >= 1);
  assert.ok((result.errors[0]?.column ?? 0) >= 1);
});
