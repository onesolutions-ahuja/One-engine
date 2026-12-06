import {createHash} from 'node:crypto';
import {buildCheck as runBuildCheck, type BuildError, type BuildResult} from './buildCheck.js';
import {McpError, conflict, invalid, notFound} from './errors.js';
import {
  DEFAULT_MAX_FILE_BYTES,
  assertAppPath,
  assertBaseSha,
  assertContent,
  byteLength,
  globToRegExp,
  sha256,
  sliceContent
} from './files.js';
import type {AppStore} from './store.js';
import type {StoredFile, VersionRecord, VersionStatus} from './types.js';

export const MAX_EDIT_ITEMS = 50;
export const MAX_BULK_ITEMS = 50;
export const MAX_SEARCH_RESULTS = 500;

export type WorkspaceOptions = {maxFileBytes?: number; author?: string};

export type Edit = {old_text: string; new_text: string};

export type FileSummary = {path: string; size: number; sha256: string; updated_at: string};

export type SearchHit = {tenant_id: string; app_id: string; path: string; line: number; snippet: string};

export type BulkOp = {
  tenant_id: string;
  app_id: string;
  path: string;
  content?: string | undefined;
  edits?: Edit[] | undefined;
  delete?: boolean | undefined;
  base_sha256?: string | undefined;
};

export type BulkChange = {
  tenant_id: string;
  app_id: string;
  path: string;
  action: 'create' | 'write' | 'edit' | 'delete' | 'error';
  before_sha256: string | null;
  after_sha256: string | null;
  draft_version: number | null;
  error?: string;
};

const statusOf = (value: VersionStatus): VersionStatus => value;
const entriesOf = (record: VersionRecord): Array<[string, string]> => Object.entries(record.files).map(([path, file]) => [path, file.content]);
const manifestHash = (record: VersionRecord): string =>
  createHash('sha256')
    .update(Object.keys(record.files).sort().map(path => `${path}:${record.files[path]!.sha256}`).join('\n'))
    .digest('hex');

/**
 * Every rule of the app-file editing contract, independent of storage and transport.
 *
 * The lifecycle is always the same: edits go into ONE open draft, `publish` makes a draft the
 * live version, and every version ever published stays (so `rollback` always has something to
 * roll back to). A write is accepted only when the caller proves which revision it started
 * from (`base_sha256`), which is what stops one agent from overwriting another's change.
 */
export class AppWorkspace {
  private readonly maxFileBytes: number;
  private readonly author: string;
  constructor(private readonly store: AppStore, options: WorkspaceOptions = {}) {
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    this.author = options.author ?? 'mcp-service-account';
  }

  /** Copies the platform's published code into version 1 the first time an app is opened. */
  private async ensureInitialized(tenantId: string, appId: string): Promise<void> {
    const existing = await this.store.listVersions(tenantId, appId);
    if (existing.length) return;
    const seed = await this.store.platformFiles(tenantId, appId);
    if (seed.size) {
      await this.store.createVersion({
        tenantId,
        appId,
        status: 'live',
        note: 'Imported from the app as the platform published it',
        author: this.author,
        parentVersion: null,
        files: seed
      });
      return;
    }
    await this.store.createVersion({
      tenantId,
      appId,
      status: 'draft',
      note: 'Empty app: no published code on the platform yet',
      author: this.author,
      parentVersion: null
    });
  }

  private async assertApp(tenantId: string, appId: string): Promise<void> {
    if (!(await this.store.tenantExists(tenantId))) throw notFound('No tenant with that tenant_id');
    if (!(await this.store.appExists(tenantId, appId))) {
      throw notFound(`No app "${appId}" in that tenant. Call list_apps(tenant_id) for the app ids.`, {tenant_id: tenantId, app_id: appId});
    }
  }

  private async readOrThrow(tenantId: string, appId: string, version: number): Promise<VersionRecord> {
    const record = await this.store.readVersion(tenantId, appId, version);
    if (!record) throw notFound(`Version ${version} does not exist for this app (versions are never deleted)`, {version});
    return record;
  }

  /**
   * The version a read or write works on: the explicit version, else the open draft, else the
   * live version. A read never creates anything it does not have to.
   */
  private async workingVersion(tenantId: string, appId: string, version?: number): Promise<number> {
    if (version !== undefined) {
      await this.readOrThrow(tenantId, appId, version);
      return version;
    }
    await this.ensureInitialized(tenantId, appId);
    const draft = await this.store.draftVersion(tenantId, appId);
    if (draft !== null) return draft;
    const live = await this.store.liveVersion(tenantId, appId);
    if (live !== null) return live;
    throw notFound('This app has no live version and no draft');
  }

  /** The draft every edit goes into; forked from the live version on the first edit. */
  private async ensureDraft(tenantId: string, appId: string): Promise<number> {
    await this.ensureInitialized(tenantId, appId);
    const open = await this.store.draftVersion(tenantId, appId);
    if (open !== null) return open;
    const live = await this.store.liveVersion(tenantId, appId);
    const liveRecord = live === null ? null : await this.store.readVersion(tenantId, appId, live);
    try {
      return await this.store.createVersion({
        tenantId,
        appId,
        status: 'draft',
        note: liveRecord ? `Draft from live version ${liveRecord.version}` : 'New draft',
        author: this.author,
        parentVersion: liveRecord ? liveRecord.version : null,
        files: liveRecord ? entriesOf(liveRecord) : []
      });
    } catch (error) {
      // Two first edits at once: the unique draft index keeps one, the other joins it.
      const raced = await this.store.draftVersion(tenantId, appId);
      if (raced !== null) return raced;
      throw error;
    }
  }

  /* ------------------------------- reads ------------------------------- */

  async listTenants(): Promise<Array<{tenant_id: string; name: string; slug: string; status: string}>> {
    const tenants = await this.store.listTenants();
    return tenants.map(tenant => ({tenant_id: tenant.tenant_id, name: tenant.name, slug: tenant.slug, status: tenant.status}));
  }

  async listApps(tenantId: string) {
    if (!(await this.store.tenantExists(tenantId))) throw notFound('No tenant with that tenant_id');
    const apps = await this.store.listApps(tenantId);
    const result = [];
    for (const app of apps) {
      const live = await this.store.liveVersion(tenantId, app.app_id);
      const draft = await this.store.draftVersion(tenantId, app.app_id);
      result.push({
        app_id: app.app_id,
        name: app.name,
        status: app.platform_live_version !== null ? 'published' : app.installed ? 'installed' : 'draft',
        live_version: live,
        draft_version: draft,
        platform_live_version: app.platform_live_version,
        updated_at: app.updated_at
      });
    }
    return result;
  }

  async listFiles(tenantId: string, appId: string, version?: number) {
    await this.assertApp(tenantId, appId);
    const resolved = await this.workingVersion(tenantId, appId, version);
    const record = await this.readOrThrow(tenantId, appId, resolved);
    const files: FileSummary[] = Object.entries(record.files)
      .map(([path, file]) => ({path, size: file.size, sha256: file.sha256, updated_at: file.updated_at}))
      .sort((a, b) => a.path.localeCompare(b.path));
    return {
      tenant_id: tenantId,
      app_id: appId,
      version: record.version,
      status: record.status,
      files,
      total_bytes: files.reduce((total, file) => total + file.size, 0)
    };
  }

  async readFile(tenantId: string, appId: string, path: string, options: {version?: number; offset?: number; limit?: number} = {}) {
    await this.assertApp(tenantId, appId);
    const safePath = assertAppPath(path);
    const resolved = await this.workingVersion(tenantId, appId, options.version);
    const record = await this.readOrThrow(tenantId, appId, resolved);
    const file: StoredFile | undefined = record.files[safePath];
    if (!file) {
      throw notFound(`"${safePath}" is not in this app version. Call list_files to see the paths that exist.`, {
        path: safePath,
        version: record.version
      });
    }
    const slice = sliceContent(file.content, options.offset, options.limit);
    return {
      tenant_id: tenantId,
      app_id: appId,
      path: safePath,
      version: record.version,
      status: record.status,
      content: slice.text,
      sha256: file.sha256,
      size: slice.size,
      offset: slice.offset,
      next_offset: slice.nextOffset,
      truncated: slice.truncated
    };
  }

  async searchFiles(input: {tenantId?: string | undefined; appId?: string | undefined; query: string; glob?: string | undefined; limit?: number}) {
    const query = input.query.trim();
    if (!query) throw invalid('query is required');
    if (query.length > 200) throw invalid('query must be at most 200 characters');
    const matcher = compileMatcher(query);
    const glob = input.glob ? globToRegExp(input.glob) : null;
    const limit = Math.min(MAX_SEARCH_RESULTS, Math.max(1, input.limit ?? 50));
    const hits: SearchHit[] = [];
    let scannedFiles = 0;
    let truncated = false;

    const tenantIds = input.tenantId ? [input.tenantId] : (await this.store.listTenants()).slice(0, 200).map(tenant => tenant.tenant_id);
    if (input.tenantId && !(await this.store.tenantExists(input.tenantId))) throw notFound('No tenant with that tenant_id');

    for (const tenantId of tenantIds) {
      const apps = await this.store.listApps(tenantId);
      for (const app of apps) {
        if (input.appId && app.app_id !== input.appId) continue;
        const version = (await this.store.draftVersion(tenantId, app.app_id)) ?? (await this.store.liveVersion(tenantId, app.app_id));
        const record = version === null ? null : await this.store.readVersion(tenantId, app.app_id, version);
        // An app nobody has opened yet is searched in the code the platform published for it.
        const files: Record<string, {content: string}> = record
          ? record.files
          : Object.fromEntries(
              [...(await this.store.platformFiles(tenantId, app.app_id))].map(([path, content]) => [path, {content}])
            );
        for (const [path, file] of Object.entries(files)) {
          if (glob && !glob.test(path)) continue;
          scannedFiles += 1;
          if (scannedFiles > 20_000) {
            truncated = true;
            break;
          }
          const lines = file.content.split('\n');
          for (let index = 0; index < lines.length; index += 1) {
            const line = lines[index]!;
            if (!matcher.test(line)) continue;
            hits.push({
              tenant_id: tenantId,
              app_id: app.app_id,
              path,
              line: index + 1,
              snippet: line.trim().slice(0, 300)
            });
            if (hits.length >= limit) {
              truncated = true;
              break;
            }
          }
          if (hits.length >= limit) break;
        }
        if (hits.length >= limit) break;
      }
      if (hits.length >= limit) break;
    }
    return {query: input.query, glob: input.glob ?? null, hits, count: hits.length, truncated, scanned_files: scannedFiles};
  }

  /* ------------------------------- writes ------------------------------- */

  private async currentFile(tenantId: string, appId: string, draftVersion: number, path: string): Promise<StoredFile | null> {
    const record = await this.readOrThrow(tenantId, appId, draftVersion);
    return record.files[path] ?? null;
  }

  private assertBase(path: string, base: string, current: StoredFile | null): void {
    const actual = current?.sha256 ?? '';
    if (base === actual) return;
    throw conflict(
      `"${path}" changed since you read it. Read it again and send the current sha256 as base_sha256.`,
      {path, expected_sha256: actual, provided_sha256: base || null}
    );
  }

  async writeFile(input: {tenantId: string; appId: string; path: string; content: string; baseSha256?: string | undefined}) {
    await this.assertApp(input.tenantId, input.appId);
    const path = assertAppPath(input.path);
    const content = assertContent(input.content, this.maxFileBytes);
    const base = assertBaseSha(input.baseSha256);
    const draft = await this.ensureDraft(input.tenantId, input.appId);
    const current = await this.currentFile(input.tenantId, input.appId, draft, path);
    if (!current) throw notFound(`"${path}" does not exist yet. Use create_file to add a new file.`, {path});
    this.assertBase(path, base, current);
    if (current.content === content) {
      return {tenant_id: input.tenantId, app_id: input.appId, path, unchanged: true, new_sha256: current.sha256, draft_version: draft, size: current.size};
    }
    const stored = await this.store.writeFile(input.tenantId, input.appId, draft, path, content);
    return {
      tenant_id: input.tenantId,
      app_id: input.appId,
      path,
      unchanged: false,
      previous_sha256: current.sha256,
      new_sha256: stored.sha256,
      size: stored.size,
      draft_version: draft
    };
  }

  async createFile(input: {tenantId: string; appId: string; path: string; content: string; baseSha256?: string | undefined}) {
    await this.assertApp(input.tenantId, input.appId);
    const path = assertAppPath(input.path);
    const content = assertContent(input.content, this.maxFileBytes);
    const base = assertBaseSha(input.baseSha256);
    const draft = await this.ensureDraft(input.tenantId, input.appId);
    const current = await this.currentFile(input.tenantId, input.appId, draft, path);
    if (current) {
      throw conflict(`"${path}" already exists. Use write_file (with its sha256 as base_sha256) or edit_file.`, {
        path,
        expected_sha256: current.sha256
      });
    }
    if (base) throw conflict('base_sha256 was sent for a file that does not exist', {path, expected_sha256: null, provided_sha256: base});
    const stored = await this.store.writeFile(input.tenantId, input.appId, draft, path, content);
    return {tenant_id: input.tenantId, app_id: input.appId, path, created: true, new_sha256: stored.sha256, size: stored.size, draft_version: draft};
  }

  async editFile(input: {tenantId: string; appId: string; path: string; edits: Edit[]; baseSha256: string}) {
    await this.assertApp(input.tenantId, input.appId);
    const path = assertAppPath(input.path);
    const base = assertBaseSha(input.baseSha256);
    if (!Array.isArray(input.edits) || input.edits.length === 0) throw invalid('edits must contain at least one {old_text, new_text}');
    if (input.edits.length > MAX_EDIT_ITEMS) throw invalid(`edits is limited to ${MAX_EDIT_ITEMS} items per call`);
    for (const edit of input.edits) {
      if (!edit || typeof edit.old_text !== 'string' || edit.old_text.length === 0) throw invalid('every edit needs a non-empty old_text');
      if (edit.old_text.length > 20_000) throw invalid('old_text must be at most 20000 characters; split the change');
      if (typeof edit.new_text !== 'string') throw invalid('every edit needs new_text (use "" to delete the text)');
    }
    const draft = await this.ensureDraft(input.tenantId, input.appId);
    const current = await this.currentFile(input.tenantId, input.appId, draft, path);
    if (!current) throw notFound(`"${path}" is not in this app version. Call list_files to see the paths that exist.`, {path});
    this.assertBase(path, base, current);

    // Validate every edit against the text the previous ones produced. If any old_text is not
    // found exactly once, nothing is written at all.
    let next = current.content;
    for (const [index, edit] of input.edits.entries()) {
      const at = next.indexOf(edit.old_text);
      const second = at < 0 ? -1 : next.indexOf(edit.old_text, at + edit.old_text.length);
      if (at < 0) throw invalid(`edit ${index + 1}: old_text was not found in "${path}". Nothing was changed.`, {edit: index + 1, path});
      if (second >= 0) {
        throw invalid(`edit ${index + 1}: old_text matches more than once in "${path}". Add surrounding text so it is unique. Nothing was changed.`, {
          edit: index + 1,
          path
        });
      }
      next = next.slice(0, at) + edit.new_text + next.slice(at + edit.old_text.length);
    }
    const content = assertContent(next, this.maxFileBytes);
    if (content === current.content) throw invalid('The edits leave the file unchanged');
    const stored = await this.store.writeFile(input.tenantId, input.appId, draft, path, content);
    return {
      tenant_id: input.tenantId,
      app_id: input.appId,
      path,
      applied: input.edits.length,
      previous_sha256: current.sha256,
      new_sha256: stored.sha256,
      size: stored.size,
      draft_version: draft
    };
  }

  async deleteFile(input: {tenantId: string; appId: string; path: string; baseSha256: string}) {
    await this.assertApp(input.tenantId, input.appId);
    const path = assertAppPath(input.path);
    const base = assertBaseSha(input.baseSha256);
    const draft = await this.ensureDraft(input.tenantId, input.appId);
    const current = await this.currentFile(input.tenantId, input.appId, draft, path);
    if (!current) throw notFound(`"${path}" is not in this app version.`, {path});
    this.assertBase(path, base, current);
    await this.store.deleteFile(input.tenantId, input.appId, draft, path);
    return {
      tenant_id: input.tenantId,
      app_id: input.appId,
      path,
      deleted: true,
      previous_sha256: current.sha256,
      draft_version: draft
    };
  }

  /* --------------------------- build / release --------------------------- */

  async buildCheck(tenantId: string, appId: string, version?: number): Promise<BuildResult & {tenant_id: string; app_id: string; version: number; status: VersionStatus}> {
    await this.assertApp(tenantId, appId);
    const resolved = await this.workingVersion(tenantId, appId, version);
    const record = await this.readOrThrow(tenantId, appId, resolved);
    const result = await runBuildCheck(Object.entries(record.files).map(([path, file]) => [path, file.content] as [string, string]));
    return {...result, tenant_id: tenantId, app_id: appId, version: record.version, status: record.status};
  }

  /** The draft a preview should show, without creating one. */
  async previewTarget(tenantId: string, appId: string) {
    await this.assertApp(tenantId, appId);
    await this.ensureInitialized(tenantId, appId);
    const version = (await this.store.draftVersion(tenantId, appId)) ?? (await this.store.liveVersion(tenantId, appId));
    if (version === null) throw notFound('This app has nothing to preview yet');
    const record = await this.readOrThrow(tenantId, appId, version);
    return {version: record.version, status: record.status, files: Object.keys(record.files).length, manifest: manifestHash(record)};
  }

  async publish(input: {tenantId: string; appId: string; draftVersion: number; note: string}) {
    await this.assertApp(input.tenantId, input.appId);
    const note = (input.note ?? '').trim();
    if (note.length > 500) throw invalid('note must be at most 500 characters');
    const record = await this.readOrThrow(input.tenantId, input.appId, input.draftVersion);
    if (record.status === 'live') throw conflict(`Version ${record.version} is already the live version`, {live_version: record.version});
    if (record.status !== 'draft') {
      throw conflict(`Version ${record.version} is superseded and cannot be published. Edit again to open a draft from the live version.`, {
        live_version: await this.store.liveVersion(input.tenantId, input.appId)
      });
    }
    const openDraft = await this.store.draftVersion(input.tenantId, input.appId);
    if (openDraft !== record.version) {
      throw conflict('The open draft has moved on. Call read_file or list_files to get the current draft_version.', {
        current_draft_version: openDraft
      });
    }
    if (Object.keys(record.files).length === 0) throw invalid('The draft is empty; nothing to publish');

    // A broken draft never goes live.
    const checked = await runBuildCheck(Object.entries(record.files).map(([path, file]) => [path, file.content] as [string, string]));
    if (!checked.ok) {
      throw new McpError('build_failed', `The draft has ${checked.errors.length} build error(s); fix them before publishing`, {
        errors: checked.errors,
        draft_version: record.version
      });
    }
    await this.store.promote(input.tenantId, input.appId, record.version, {note, author: this.author});
    const published = await this.readOrThrow(input.tenantId, input.appId, record.version);
    return {
      tenant_id: input.tenantId,
      app_id: input.appId,
      live_version: published.version,
      status: published.status,
      note: published.note,
      files: Object.keys(published.files).length,
      manifest_sha256: manifestHash(published)
    };
  }

  async rollback(input: {tenantId: string; appId: string; version: number; note?: string | undefined}) {
    await this.assertApp(input.tenantId, input.appId);
    const record = await this.readOrThrow(input.tenantId, input.appId, input.version);
    if (record.status === 'draft') {
      throw conflict(`Version ${record.version} is the open draft. Use publish to make it live.`, {draft_version: record.version});
    }
    const note = (input.note ?? '').trim().slice(0, 500) || `Rolled back to version ${record.version}`;
    await this.store.promote(input.tenantId, input.appId, record.version, {note, author: this.author});
    // Editing continues from the rolled-back version.
    const draft = await this.ensureDraft(input.tenantId, input.appId);
    return {
      tenant_id: input.tenantId,
      app_id: input.appId,
      live_version: record.version,
      draft_version: draft,
      status: statusOf('live'),
      note,
      files: Object.keys(record.files).length
    };
  }

  async listVersions(tenantId: string, appId: string) {
    await this.assertApp(tenantId, appId);
    const versions = await this.store.listVersions(tenantId, appId);
    return {
      tenant_id: tenantId,
      app_id: appId,
      live_version: await this.store.liveVersion(tenantId, appId),
      draft_version: await this.store.draftVersion(tenantId, appId),
      versions: versions.map(version => ({
        version: version.version,
        status: version.status,
        author: version.author,
        note: version.note,
        created_at: version.created_at,
        published_at: version.published_at,
        parent_version: version.parent_version,
        files: version.fileCount,
        bytes: version.bytes
      }))
    };
  }

  /* ------------------------------- bulk ------------------------------- */

  /**
   * Plans a set of cross-tenant changes. `dry_run` (the default) changes nothing and returns
   * the exact list of changes plus a plan hash; applying requires that hash back, so a plan
   * cannot be applied against files that moved in between.
   */
  async bulkEdit(input: {ops: BulkOp[]; dryRun: boolean; confirmPlan?: string | undefined}) {
    if (!Array.isArray(input.ops) || input.ops.length === 0) throw invalid('ops must contain at least one change');
    if (input.ops.length > MAX_BULK_ITEMS) throw invalid(`A bulk edit is limited to ${MAX_BULK_ITEMS} changes`);
    const changes: BulkChange[] = [];
    for (const op of input.ops) {
      changes.push(await this.planOp(op));
    }
    const planHash = createHash('sha256')
      .update(changes.map(change =>
        [change.tenant_id, change.app_id, change.path, change.action, change.before_sha256 ?? '-', change.after_sha256 ?? '-'].join('\u0000')
      ).join('\n'))
      .digest('hex');
    const errors = changes.filter(change => change.action === 'error');
    if (input.dryRun) {
      return {dry_run: true, plan_sha256: planHash, changes, applyable: changes.length - errors.length, errors: errors.length};
    }
    if (!input.confirmPlan || input.confirmPlan !== planHash) {
      throw conflict('bulk_edit must be applied with the plan_sha256 from a dry run of the same changes. Run dry_run first (it is the default).', {
        current_plan_sha256: planHash
      });
    }
    if (errors.length) {
      throw new McpError('precondition_failed', `${errors.length} change(s) cannot be applied; nothing was written. Fix them and run the dry run again.`, {
        errors: errors.map(change => ({tenant_id: change.tenant_id, app_id: change.app_id, path: change.path, error: change.error}))
      });
    }
    const applied: BulkChange[] = [];
    for (const [index, op] of input.ops.entries()) {
      const planned = changes[index]!;
      try {
        await this.applyOp(op);
        applied.push(planned);
      } catch (error) {
        applied.push({
          tenant_id: op.tenant_id,
          app_id: op.app_id,
          path: op.path,
          action: 'error',
          before_sha256: planned.before_sha256,
          after_sha256: null,
          draft_version: planned.draft_version,
          error: error instanceof McpError ? error.message : 'change failed'
        });
      }
    }
    return {dry_run: false, plan_sha256: planHash, applied: applied.filter(change => change.action !== 'error').length, changes: applied};
  }

  private async planOp(op: BulkOp): Promise<BulkChange> {
    const base: BulkChange = {
      tenant_id: op.tenant_id,
      app_id: op.app_id,
      path: op.path,
      action: 'error',
      before_sha256: null,
      after_sha256: null,
      draft_version: null
    };
    try {
      await this.assertApp(op.tenant_id, op.app_id);
      const path = assertAppPath(op.path);
      const draft = await this.ensureDraft(op.tenant_id, op.app_id);
      const current = await this.currentFile(op.tenant_id, op.app_id, draft, path);
      const baseSha = assertBaseSha(op.base_sha256);
      base.before_sha256 = current?.sha256 ?? null;
      base.draft_version = draft;
      if (op.delete) {
        if (!current) throw notFound('File does not exist');
        this.assertBase(path, baseSha, current);
        return {...base, action: 'delete'};
      }
      if (op.edits?.length) {
        if (!current) throw notFound('File does not exist');
        this.assertBase(path, baseSha, current);
        let next = current.content;
        for (const edit of op.edits) {
          const at = next.indexOf(edit.old_text);
          if (at < 0 || next.indexOf(edit.old_text, at + edit.old_text.length) >= 0) {
            throw invalid('old_text must match exactly once');
          }
          next = next.slice(0, at) + edit.new_text + next.slice(at + edit.old_text.length);
        }
        return {...base, action: 'edit', after_sha256: sha256(next)};
      }
      if (typeof op.content !== 'string') throw invalid('each change needs content, edits or delete');
      assertContent(op.content, this.maxFileBytes);
      if (!current) return {...base, action: 'create', after_sha256: sha256(op.content)};
      this.assertBase(path, baseSha, current);
      return {...base, action: 'write', after_sha256: sha256(op.content)};
    } catch (error) {
      return {...base, action: 'error', error: error instanceof McpError ? error.message : 'change failed'};
    }
  }

  private async applyOp(op: BulkOp): Promise<void> {
    if (op.delete) {
      await this.deleteFile({tenantId: op.tenant_id, appId: op.app_id, path: op.path, baseSha256: op.base_sha256 ?? ''});
      return;
    }
    if (op.edits?.length) {
      await this.editFile({tenantId: op.tenant_id, appId: op.app_id, path: op.path, edits: op.edits, baseSha256: op.base_sha256 ?? ''});
      return;
    }
    const content = op.content ?? '';
    const draft = await this.ensureDraft(op.tenant_id, op.app_id);
    const path = assertAppPath(op.path);
    const current = await this.currentFile(op.tenant_id, op.app_id, draft, path);
    if (current) await this.writeFile({tenantId: op.tenant_id, appId: op.app_id, path, content, baseSha256: op.base_sha256});
    else await this.createFile({tenantId: op.tenant_id, appId: op.app_id, path, content});
  }
}

/** A literal (case-insensitive) or `/regex/flags` matcher for search_files. */
function compileMatcher(query: string): RegExp {
  if (query.length >= 2 && query.startsWith('/')) {
    const end = query.lastIndexOf('/');
    if (end > 0) {
      const body = query.slice(1, end);
      const flags = query.slice(end + 1);
      if (!/^[imsu]*$/.test(flags)) throw invalid('regex flags must be i, m, s or u');
      try {
        return new RegExp(body, flags);
      } catch (error) {
        throw invalid('query is not a valid regular expression: ' + (error instanceof Error ? error.message : 'invalid'));
      }
    }
  }
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

export type {BuildError};
