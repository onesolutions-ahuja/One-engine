import {z} from 'zod';
import {zodToJsonSchema} from 'zod-to-json-schema';
import type {Scope} from './auth.js';
import {invalid} from './errors.js';
import type {Actor, AuditEntry} from './types.js';
import {AppWorkspace, type BulkOp, type Edit} from './workspace.js';

export type ToolContext = {
  actor: Actor;
  workspace: AppWorkspace;
  requestId: string;
  ip: string | null;
  /** Builds the signed, expiring preview URL for a version. */
  previewUrl: (input: {tenantId: string; appId: string; version: number}) => string;
  /** Appends to the audit trail. Every successful write, publish and rollback is recorded. */
  audit: (entry: AuditEntry) => Promise<void>;
};

const tenantId = z.string().uuid().describe('Tenant id (uuid) from list_tenants');
const appId = z.string().min(1).max(120).describe('App id (the app\'s API name) from list_apps');
const appPath = z.string().min(1).max(240).describe('Path inside the app folder, e.g. "Home/Home.tsx"');
const baseSha = z.string().length(64).describe('sha256 of the file you started from (read_file returns it). Prevents overwriting a newer change.');

const shapes = {
  list_tenants: z.object({}).strict(),
  list_apps: z.object({tenant_id: tenantId}).strict(),
  list_files: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      version: z.number().int().min(1).optional().describe('Version to list. Omit for the open draft, else the live version.')
    })
    .strict(),
  read_file: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      path: appPath,
      version: z.number().int().min(1).optional().describe('Version to read. Omit for the open draft, else the live version.'),
      offset: z.number().int().min(0).optional().describe('Start character (0-based) for a big file'),
      limit: z.number().int().min(1).max(1_000_000).optional().describe('How many characters to return')
    })
    .strict(),
  search_files: z
    .object({
      query: z.string().min(1).max(200).describe('Text (case-insensitive) or /regular expression/flags'),
      tenant_id: tenantId.optional().describe('Limit to one tenant. Omit to search EVERY tenant.'),
      app_id: appId.optional().describe('Limit to one app id (across tenants when tenant_id is omitted)'),
      glob: z.string().min(1).max(240).optional().describe('Path filter such as "**/*.css" or "Home/*"'),
      limit: z.number().int().min(1).max(500).optional().describe('Maximum hits (default 50)')
    })
    .strict(),
  write_file: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      path: appPath,
      content: z.string().max(2_000_000).describe('The complete new file content'),
      base_sha256: baseSha
    })
    .strict(),
  edit_file: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      path: appPath,
      base_sha256: baseSha,
      edits: z
        .array(
          z
            .object({
              old_text: z.string().min(1).max(20_000).describe('Exact text to replace; must occur exactly once in the file'),
              new_text: z.string().max(2_000_000).describe('Replacement text ("" deletes it)')
            })
            .strict()
        )
        .min(1)
        .max(50)
    })
    .strict(),
  create_file: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      path: appPath,
      content: z.string().max(2_000_000),
      base_sha256: z.string().length(64).optional().describe('Only when the file is expected to exist (then it must match)')
    })
    .strict(),
  delete_file: z.object({tenant_id: tenantId, app_id: appId, path: appPath, base_sha256: baseSha}).strict(),
  build_check: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      version: z.number().int().min(1).optional().describe('Version to check. Omit for the open draft.')
    })
    .strict(),
  preview: z.object({tenant_id: tenantId, app_id: appId}).strict(),
  publish: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      draft_version: z.number().int().min(1).describe('The draft version returned by write_file/edit_file/list_files'),
      note: z.string().max(500).describe('What this release changes (shown in version history)')
    })
    .strict(),
  rollback: z
    .object({
      tenant_id: tenantId,
      app_id: appId,
      version: z.number().int().min(1).describe('The version to make live again'),
      note: z.string().max(500).optional().describe('Why you are rolling back (shown in version history)')
    })
    .strict(),
  list_versions: z.object({tenant_id: tenantId, app_id: appId}).strict(),
  bulk_edit: z
    .object({
      ops: z
        .array(
          z
            .object({
              tenant_id: tenantId,
              app_id: appId,
              path: appPath,
              content: z.string().max(2_000_000).optional().describe('Whole new content (write or create)'),
              edits: z
                .array(z.object({old_text: z.string().min(1).max(20_000), new_text: z.string().max(2_000_000)}).strict())
                .min(1)
                .max(50)
                .optional(),
              delete: z.boolean().optional(),
              base_sha256: z.string().length(64).optional().describe('Required when the file already exists')
            })
            .strict()
        )
        .min(1)
        .max(50),
      dry_run: z.boolean().optional().describe('Default true. A dry run changes nothing and returns the list of changes.'),
      confirm_plan: z.string().length(64).optional().describe('The plan_sha256 from a dry run of exactly these changes; required to apply')
    })
    .strict()
};

export type ToolName = keyof typeof shapes;

const descriptions: Record<ToolName, string> = {
  list_tenants:
    'List every tenant (company) on the platform. Start here when you need a tenant_id: every other tool is scoped by tenant. Read-only.',
  list_apps:
    'List the apps in one tenant with their status, current live version and the open draft version. Use it to find an app_id before listing or reading files. Read-only.',
  list_files:
    'List the code files of one app version with path, size, sha256 and updated_at. Without a version it shows the open draft if there is one, otherwise the live version. Use it to discover paths and to get the sha256 values you must send as base_sha256 before editing. Read-only.',
  read_file:
    'Read one app file. Returns content, sha256, version and, for big files, next_offset so you can page with offset/limit. The sha256 is the value to pass as base_sha256 when you change this file. Read-only.',
  search_files:
    'Search file contents across one app, one tenant, or EVERY tenant at once. Use it to find where something is used before changing it, or to survey all tenants for the same pattern. Optional glob filters paths (e.g. "**/*.tsx"). Read-only.',
  write_file:
    'Replace a whole existing file with new content in the DRAFT. Requires base_sha256 (from read_file/list_files); if someone changed the file since you read it, the write is rejected with a conflict and nothing is overwritten. Nothing goes live until publish.',
  edit_file:
    'Apply exact text replacements to one file in the DRAFT. Each old_text must match exactly once; if any does not, nothing at all is applied. Prefer this over write_file for small changes. Requires base_sha256. Nothing goes live until publish.',
  create_file:
    'Add a NEW file to the DRAFT. Rejected if the path already exists (use write_file or edit_file for those). Nothing goes live until publish.',
  delete_file:
    'Delete one file from the DRAFT. Requires base_sha256 so a newer version is never deleted by mistake. Nothing goes live until publish.',
  build_check:
    'Check the draft for TypeScript/TSX and CSS build errors before publishing. Returns every error with path, line, column and message. Call it after a set of edits and before publish; publish itself refuses a broken draft.',
  preview:
    'Get a signed, expiring URL that shows the DRAFT of an app (its files, with HTML and CSS rendered) so a human can look at it before publishing. Read-only.',
  publish:
    'Make a draft version the LIVE version of the app. Checks the build first and refuses a broken draft. Every published version is kept forever, so it can be rolled back. Call it only when the user asked for the change to go live.',
  rollback:
    'Make an earlier version live again (for example after a bad release). The current live version is kept in history, and a draft is opened from the rolled-back version so editing can continue. Call it only when the user asked for a rollback.',
  list_versions:
    'Show an app\'s version history: version number, status (draft/live/superseded), author, note, timestamps and file counts. Use it to pick a version for rollback or to explain what changed and when. Read-only.',
  bulk_edit:
    'Change files across many tenants/apps in one call. It runs as a DRY RUN by default: nothing is written and you get the exact list of changes plus a plan_sha256. Show that list to the user, then call again with dry_run:false and that confirm_plan to apply it. Any conflict aborts the whole apply.'
};

const scopes: Record<ToolName, Scope> = {
  list_tenants: 'tenants:read',
  list_apps: 'apps:read',
  list_files: 'apps:read',
  read_file: 'apps:read',
  search_files: 'apps:read',
  write_file: 'apps:write',
  edit_file: 'apps:write',
  create_file: 'apps:write',
  delete_file: 'apps:write',
  build_check: 'apps:read',
  preview: 'apps:read',
  publish: 'apps:publish',
  rollback: 'apps:publish',
  list_versions: 'apps:read',
  bulk_edit: 'apps:write'
};

const readOnly: ToolName[] = ['list_tenants', 'list_apps', 'list_files', 'read_file', 'search_files', 'build_check', 'preview', 'list_versions'];

export const TOOL_NAMES = Object.keys(shapes) as ToolName[];

export function toolScope(name: ToolName): Scope {
  return scopes[name];
}

export function isReadOnly(name: ToolName): boolean {
  return readOnly.includes(name);
}

/** JSON schemas derived from the same Zod validators the handlers use. */
export const tools = TOOL_NAMES.map(name => ({
  name,
  description: descriptions[name],
  inputSchema: zodToJsonSchema(shapes[name], {$refStrategy: 'none'}) as Record<string, unknown>,
  annotations: {
    title: name,
    readOnlyHint: isReadOnly(name),
    destructiveHint: ['write_file', 'delete_file', 'edit_file', 'publish', 'rollback', 'bulk_edit'].includes(name),
    idempotentHint: isReadOnly(name),
    openWorldHint: name === 'preview'
  }
}));

export function isToolName(value: unknown): value is ToolName {
  return typeof value === 'string' && (TOOL_NAMES as string[]).includes(value);
}

/** Writes the audit row for a successful mutation. If auditing fails, the call fails. */
async function record(ctx: ToolContext, entry: Omit<AuditEntry, 'token_id' | 'actor' | 'request_id' | 'ip'>): Promise<void> {
  await ctx.audit({
    ...entry,
    token_id: ctx.actor.token_id,
    actor: ctx.actor.label,
    request_id: ctx.requestId,
    ip: ctx.ip
  });
}

/**
 * Runs one tool. Arguments are validated with the tool's own Zod schema, so an invalid call
 * fails with a message naming the field instead of a generic error.
 */
export async function callTool(name: ToolName, input: unknown, ctx: ToolContext): Promise<unknown> {
  const {workspace, actor} = ctx;
  const tenant = (value: {tenant_id: string}) => value.tenant_id;

  if (name === 'list_tenants') {
    shapes.list_tenants.parse(input ?? {});
    const tenants = await workspace.listTenants();
    return {tenants, count: tenants.length, all_tenants: true};
  }

  if (name === 'list_apps') {
    const args = shapes.list_apps.parse(input);
    const apps = await workspace.listApps(tenant(args));
    return {tenant_id: tenant(args), apps, count: apps.length};
  }

  if (name === 'list_files') {
    const args = shapes.list_files.parse(input);
    return await workspace.listFiles(args.tenant_id, args.app_id, args.version);
  }

  if (name === 'read_file') {
    const args = shapes.read_file.parse(input);
    return await workspace.readFile(args.tenant_id, args.app_id, args.path, {
      version: args.version,
      offset: args.offset,
      limit: args.limit
    });
  }

  if (name === 'search_files') {
    const args = shapes.search_files.parse(input);
    return await workspace.searchFiles({
      tenantId: args.tenant_id,
      appId: args.app_id,
      query: args.query,
      glob: args.glob,
      limit: args.limit
    });
  }

  if (name === 'write_file') {
    const args = shapes.write_file.parse(input);
    const result = await workspace.writeFile({
      tenantId: args.tenant_id,
      appId: args.app_id,
      path: args.path,
      content: args.content,
      baseSha256: args.base_sha256
    });
    await record(ctx, {action: 'write_file', tenant_id: args.tenant_id, app_id: args.app_id, path: args.path, version: result.draft_version, detail: {new_sha256: result.new_sha256}});
    return result;
  }

  if (name === 'edit_file') {
    const args = shapes.edit_file.parse(input);
    const edits: Edit[] = args.edits;
    const result = await workspace.editFile({
      tenantId: args.tenant_id,
      appId: args.app_id,
      path: args.path,
      edits,
      baseSha256: args.base_sha256
    });
    await record(ctx, {
      action: 'edit_file',
      tenant_id: args.tenant_id,
      app_id: args.app_id,
      path: args.path,
      version: result.draft_version,
      detail: {edits: result.applied, new_sha256: result.new_sha256}
    });
    return result;
  }

  if (name === 'create_file') {
    const args = shapes.create_file.parse(input);
    const result = await workspace.createFile({
      tenantId: args.tenant_id,
      appId: args.app_id,
      path: args.path,
      content: args.content,
      baseSha256: args.base_sha256
    });
    await record(ctx, {action: 'create_file', tenant_id: args.tenant_id, app_id: args.app_id, path: args.path, version: result.draft_version, detail: {new_sha256: result.new_sha256}});
    return result;
  }

  if (name === 'delete_file') {
    const args = shapes.delete_file.parse(input);
    const result = await workspace.deleteFile({
      tenantId: args.tenant_id,
      appId: args.app_id,
      path: args.path,
      baseSha256: args.base_sha256
    });
    await record(ctx, {action: 'delete_file', tenant_id: args.tenant_id, app_id: args.app_id, path: args.path, version: result.draft_version, detail: {previous_sha256: result.previous_sha256}});
    return result;
  }

  if (name === 'build_check') {
    const args = shapes.build_check.parse(input);
    return await workspace.buildCheck(args.tenant_id, args.app_id, args.version);
  }

  if (name === 'preview') {
    const args = shapes.preview.parse(input);
    const target = await workspace.previewTarget(args.tenant_id, args.app_id);
    return {
      tenant_id: args.tenant_id,
      app_id: args.app_id,
      version: target.version,
      status: target.status,
      files: target.files,
      url: ctx.previewUrl({tenantId: args.tenant_id, appId: args.app_id, version: target.version}),
      note: 'The link shows this exact version and expires in 24 hours.'
    };
  }

  if (name === 'publish') {
    const args = shapes.publish.parse(input);
    const result = await workspace.publish({
      tenantId: args.tenant_id,
      appId: args.app_id,
      draftVersion: args.draft_version,
      note: args.note
    });
    await record(ctx, {
      action: 'publish',
      tenant_id: args.tenant_id,
      app_id: args.app_id,
      path: null,
      version: result.live_version,
      detail: {note: result.note, files: result.files, manifest_sha256: result.manifest_sha256}
    });
    return result;
  }

  if (name === 'rollback') {
    const args = shapes.rollback.parse(input);
    const result = await workspace.rollback({
      tenantId: args.tenant_id,
      appId: args.app_id,
      version: args.version,
      note: args.note
    });
    await record(ctx, {
      action: 'rollback',
      tenant_id: args.tenant_id,
      app_id: args.app_id,
      path: null,
      version: result.live_version,
      detail: {note: result.note, draft_version: result.draft_version}
    });
    return result;
  }

  if (name === 'list_versions') {
    const args = shapes.list_versions.parse(input);
    return await workspace.listVersions(args.tenant_id, args.app_id);
  }

  if (name === 'bulk_edit') {
    const args = shapes.bulk_edit.parse(input);
    if (!args.dry_run && !actor.scopes.has('apps:admin') && !actor.scopes.has('apps:publish')) {
      throw invalid('Applying a bulk edit needs the apps:publish scope; dry runs need apps:write');
    }
    const ops: BulkOp[] = args.ops.map(op => ({...op, edits: op.edits as Edit[] | undefined}));
    const dryRun = args.dry_run !== false;
    const result = await workspace.bulkEdit({ops, dryRun, confirmPlan: args.confirm_plan});
    if (!dryRun) {
      for (const change of result.changes) {
        if (change.action === 'error') continue;
        await record(ctx, {
          action: 'bulk_edit',
          tenant_id: change.tenant_id,
          app_id: change.app_id,
          path: change.path,
          version: change.draft_version,
          detail: {change: change.action, before_sha256: change.before_sha256, after_sha256: change.after_sha256, plan_sha256: result.plan_sha256}
        });
      }
    }
    return result;
  }

  throw invalid('Unknown tool');
}
