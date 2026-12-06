import assert from 'node:assert/strict';
import test from 'node:test';
import {HOME_TSX, TENANT_A, TENANT_B, codeOf, fixture} from './helpers.js';

const arts = (workspace: ReturnType<typeof fixture>['workspace'], tenantId: string, appId: string, path: string, baseSha256: string, content: string) =>
  workspace.writeFile({tenantId, appId, path, content, baseSha256});

test('every edit lands in a draft; the live version does not change until publish', async () => {
  const {workspace} = fixture();
  const listed = await workspace.listFiles(TENANT_A, 'Sales');
  assert.equal(listed.version, 1);
  assert.equal(listed.status, 'live');
  assert.deepEqual(listed.files.map(file => file.path), ['Home/Home.css', 'Home/Home.tsx', 'modules/Utils.ts']);

  const original = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  assert.equal(original.content, HOME_TSX);

  const written = await arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', original.sha256, HOME_TSX.replace('Hello', 'Hi'));
  assert.equal(written.draft_version, 2);

  const live = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx', {version: 1});
  assert.equal(live.content, HOME_TSX, 'version 1 must still be what is live');
  const draft = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  assert.equal(draft.content, HOME_TSX.replace('Hello', 'Hi'));
  assert.equal(draft.status, 'draft');

  const history = await workspace.listVersions(TENANT_A, 'Sales');
  assert.equal(history.live_version, 1);
  assert.equal(history.draft_version, 2);
  assert.deepEqual(history.versions.map(version => [version.version, version.status]), [[2, 'draft'], [1, 'live']]);
});

test('a stale base_sha256 is a conflict and overwrites nothing', async () => {
  const {workspace} = fixture();
  const first = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  await arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', first.sha256, HOME_TSX.replace('Hello', 'One'));

  // A second writer still holding the original sha must not clobber the first change.
  assert.equal(await codeOf(() => arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', first.sha256, HOME_TSX.replace('Hello', 'Two'))), 'conflict');
  const current = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  assert.equal(current.content, HOME_TSX.replace('Hello', 'One'));

  // Missing base for an existing file is also a conflict, never a blind overwrite.
  assert.equal(await codeOf(() => arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', '', 'x')), 'conflict');
});

test('path checks hold at the tool boundary', async () => {
  const {workspace} = fixture();
  const file = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  assert.equal(await codeOf(() => workspace.readFile(TENANT_A, 'Sales', '../secrets.ts')), 'invalid_request');
  assert.equal(await codeOf(() => workspace.readFile(TENANT_A, 'Sales', '/etc/passwd')), 'invalid_request');
  assert.equal(await codeOf(() => workspace.createFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/payload.js', content: 'x'})), 'invalid_request');
  assert.equal(await codeOf(() => arts(workspace, TENANT_A, 'Sales', 'Home\\Home.tsx', file.sha256, 'x')), 'invalid_request');
  assert.equal(await codeOf(() => arts(workspace, TENANT_A, 'Sales', 'Home/../../x.ts', file.sha256, 'x')), 'invalid_request');
});

test('file size is capped per file', async () => {
  const {workspace} = fixture({maxFileBytes: 20});
  const file = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  assert.equal(await codeOf(() => arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', file.sha256, 'x'.repeat(21))), 'invalid_request');
  assert.equal(await codeOf(() => workspace.createFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/Big.tsx', content: 'y'.repeat(21)})), 'invalid_request');
});

test('create_file never overwrites and delete_file needs the current sha', async () => {
  const {workspace} = fixture();
  const created = await workspace.createFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/Extra.ts', content: 'export const extra = 1;\n'});
  assert.equal(created.created, true);
  assert.equal(await codeOf(() => workspace.createFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/Extra.ts', content: 'other'})), 'conflict');

  const file = await workspace.readFile(TENANT_A, 'Sales', 'Home/Extra.ts');
  assert.equal(await codeOf(() => workspace.deleteFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/Extra.ts', baseSha256: 'f'.repeat(64)})), 'conflict');
  const deleted = await workspace.deleteFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/Extra.ts', baseSha256: file.sha256});
  assert.equal(deleted.deleted, true);
  assert.equal(await codeOf(() => workspace.readFile(TENANT_A, 'Sales', 'Home/Extra.ts')), 'not_found');
});

test('edit_file applies all edits or nothing', async () => {
  const {workspace} = fixture();
  const file = await workspace.readFile(TENANT_A, 'Sales', 'modules/Utils.ts');
  assert.equal(file.content, 'export const twice = 2;\n');

  // "twice" appears twice: refuse everything, change nothing.
  const ambiguous = await codeOf(() =>
    workspace.editFile({
      tenantId: TENANT_A,
      appId: 'Sales',
      path: 'modules/Utils.ts',
      baseSha256: file.sha256,
      edits: [
        {old_text: 'export const twice', new_text: 'export const once'},
        {old_text: 'twice', new_text: 'nope'}
      ]
    })
  );
  assert.equal(ambiguous, 'invalid_request');
  assert.equal((await workspace.readFile(TENANT_A, 'Sales', 'modules/Utils.ts')).content, 'export const twice = 2;\n');

  const applied = await workspace.editFile({
    tenantId: TENANT_A,
    appId: 'Sales',
    path: 'modules/Utils.ts',
    baseSha256: file.sha256,
    edits: [{old_text: 'export const twice = 2;', new_text: 'export const twice = 4;'}]
  });
  assert.equal(applied.applied, 1);
  assert.equal((await workspace.readFile(TENANT_A, 'Sales', 'modules/Utils.ts')).content, 'export const twice = 4;\n');
});

test('publish refuses a broken draft and then promotes it', async () => {
  const {workspace} = fixture();
  await workspace.createFile({tenantId: TENANT_A, appId: 'Sales', path: 'Home/Broken.tsx', content: 'export const broken = ;\n'});
  const checked = await workspace.buildCheck(TENANT_A, 'Sales');
  assert.equal(checked.ok, false);
  assert.equal(checked.errors[0]?.path, 'Home/Broken.tsx');
  assert.equal(checked.errors[0]?.kind, 'typescript');
  assert.ok((checked.errors[0]?.line ?? 0) >= 1);

  const draft = (await workspace.listFiles(TENANT_A, 'Sales')).version;
  assert.equal(await codeOf(() => workspace.publish({tenantId: TENANT_A, appId: 'Sales', draftVersion: draft, note: 'bad'})), 'build_failed');
  assert.equal((await workspace.listVersions(TENANT_A, 'Sales')).live_version, 1, 'a failed build must not go live');

  const fixed = await workspace.readFile(TENANT_A, 'Sales', 'Home/Broken.tsx');
  await arts(workspace, TENANT_A, 'Sales', 'Home/Broken.tsx', fixed.sha256, 'export const broken = true;\n');
  const published = await workspace.publish({tenantId: TENANT_A, appId: 'Sales', draftVersion: draft, note: 'Fix the broken page'});
  assert.equal(published.live_version, draft);
  assert.equal(published.status, 'live');
  assert.equal(published.note, 'Fix the broken page');

  const history = await workspace.listVersions(TENANT_A, 'Sales');
  assert.equal(history.live_version, draft);
  assert.equal(history.draft_version, null);
  assert.deepEqual(history.versions.map(version => [version.version, version.status]), [[draft, 'live'], [1, 'superseded']]);
});

test('rollback makes an earlier version live again and keeps every version', async () => {
  const {workspace} = fixture();
  const file = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  const first = await arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', file.sha256, HOME_TSX.replace('Hello', 'Release 2'));
  await workspace.publish({tenantId: TENANT_A, appId: 'Sales', draftVersion: first.draft_version, note: 'Release 2'});

  const second = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  const next = await arts(workspace, TENANT_A, 'Sales', 'Home/Home.tsx', second.sha256, HOME_TSX.replace('Hello', 'Release 3'));
  await workspace.publish({tenantId: TENANT_A, appId: 'Sales', draftVersion: next.draft_version, note: 'Release 3'});

  const rolled = await workspace.rollback({tenantId: TENANT_A, appId: 'Sales', version: 1, note: 'Release 1 was better'});
  assert.equal(rolled.live_version, 1);
  assert.equal(rolled.draft_version, next.draft_version + 1, 'editing continues from the rolled-back version');
  assert.equal((await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx')).content, HOME_TSX);

  const history = await workspace.listVersions(TENANT_A, 'Sales');
  assert.deepEqual(
    history.versions.map(version => [version.version, version.status]),
    [[rolled.draft_version, 'draft'], [next.draft_version, 'superseded'], [first.draft_version, 'superseded'], [1, 'live']]
  );
  assert.equal(history.versions.find(version => version.version === next.draft_version)?.note, 'Release 3');
  assert.equal(history.versions.find(version => version.version === 1)?.note, 'Release 1 was better');

  // A superseded version is history, not a shortcut around the draft.
  assert.equal(await codeOf(() => workspace.publish({tenantId: TENANT_A, appId: 'Sales', draftVersion: next.draft_version, note: 'again'})), 'conflict');
  assert.equal(await codeOf(() => workspace.publish({tenantId: TENANT_A, appId: 'Sales', draftVersion: 1, note: 'live'})), 'conflict');
});

test('search_files finds code in one tenant or every tenant', async () => {
  const {workspace} = fixture();
  const all = await workspace.searchFiles({query: 'export default function Home'});
  assert.equal(all.count, 2, 'both tenants have a match, and neither app has been opened yet');
  assert.deepEqual(all.hits.map(hit => hit.tenant_id).sort(), [TENANT_A, TENANT_B].sort());
  assert.equal(all.hits.every(hit => hit.path === 'Home/Home.tsx'), true);
  assert.equal(all.hits[0]?.line, 1);

  const one = await workspace.searchFiles({query: 'Globex', tenantId: TENANT_B});
  assert.equal(one.count, 1);
  assert.equal(one.hits[0]?.app_id, 'Sales');

  const css = await workspace.searchFiles({query: 'color', glob: '**/*.css'});
  assert.equal(css.count, 1);

  assert.equal(await codeOf(() => workspace.searchFiles({query: '/[/'})), 'invalid_request');
});

test('bulk_edit is a dry run first and refuses to apply a stale plan', async () => {
  const {workspace} = fixture();
  const a = await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx');
  const b = await workspace.readFile(TENANT_B, 'Sales', 'Home/Home.tsx');
  const ops = [
    {tenant_id: TENANT_A, app_id: 'Sales', path: 'Home/Home.tsx', content: HOME_TSX.replace('Hello', 'Bulk A'), base_sha256: a.sha256},
    {tenant_id: TENANT_B, app_id: 'Sales', path: 'Home/Home.tsx', edits: [{old_text: 'Globex', new_text: 'Bulk B'}], base_sha256: b.sha256}
  ];

  const planned = await workspace.bulkEdit({ops, dryRun: true});
  assert.equal(planned.dry_run, true);
  assert.equal(planned.changes.length, 2);
  assert.equal(planned.errors, 0);
  assert.deepEqual(planned.changes.map(change => change.action), ['write', 'edit']);
  assert.equal((await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx')).content, HOME_TSX, 'a dry run writes nothing');
  assert.equal(planned.plan_sha256.length, 64);

  assert.equal(await codeOf(() => workspace.bulkEdit({ops, dryRun: false, confirmPlan: 'f'.repeat(64)})), 'conflict');
  assert.equal(await codeOf(() => workspace.bulkEdit({ops, dryRun: false})), 'conflict');

  const applied = await workspace.bulkEdit({ops, dryRun: false, confirmPlan: planned.plan_sha256});
  assert.equal(applied.dry_run, false);
  assert.equal(applied.applied, 2);
  assert.equal((await workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx')).content, HOME_TSX.replace('Hello', 'Bulk A'));
  assert.equal((await workspace.readFile(TENANT_B, 'Sales', 'Home/Home.tsx')).content, HOME_TSX.replace('Hello', 'Bulk B'));

  // The same plan can no longer be applied once the files have moved.
  assert.equal(await codeOf(() => workspace.bulkEdit({ops, dryRun: false, confirmPlan: planned.plan_sha256})), 'conflict');
});

test('unknown tenants and apps are not_found, not empty results', async () => {
  const {workspace} = fixture();
  assert.equal(await codeOf(() => workspace.listApps('33333333-3333-4333-8333-333333333333')), 'not_found');
  assert.equal(await codeOf(() => workspace.listFiles(TENANT_A, 'Missing')), 'not_found');
  assert.equal(await codeOf(() => workspace.readFile(TENANT_A, 'Sales', 'Home/Missing.tsx')), 'not_found');
  assert.equal(await codeOf(() => workspace.readFile(TENANT_A, 'Sales', 'Home/Home.tsx', {version: 99})), 'not_found');
});
