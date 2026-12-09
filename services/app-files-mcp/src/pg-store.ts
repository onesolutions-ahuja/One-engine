import {Pool, type PoolClient} from 'pg';
import {byteLength, sha256} from './files.js';
import {APP_MCP_SCHEMA} from './schema.js';
import type {AppStore, AuthStore, CreateVersionInput} from './store.js';
import type {AuditEntry, OAuthClient, OAuthCode, OAuthToken, PlatformApp, StoredFile, Tenant, VersionRecord, VersionStatus} from './types.js';

type Queryable = Pick<PoolClient, 'query'>;
type VersionRow = {
  version: number;
  status: VersionStatus;
  note: string;
  created_by: string;
  created_at: Date | string;
  published_at: Date | string | null;
  parent_version: number | null;
};
const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/**
 * Production storage: the platform's Postgres.
 *
 * Reads only platform tables (`md_tenants`, `md_apps`, installations and the published app
 * code in `md_app_packages` / `md_app_code_modules`). Writes only its own `md_mcp_*` tables,
 * so an agent edit can never corrupt platform metadata.
 */
export class PgStore implements AppStore, AuthStore {
  readonly pool: Pool;
  constructor(connectionString: string) {
    this.pool = new Pool({connectionString, max: 8, application_name: 'metadrive-app-mcp'});
  }

  async ensureSchema(): Promise<void> {
    await this.pool.query(APP_MCP_SCHEMA);
  }

  private query<T extends Record<string, unknown>>(text: string, values: unknown[] = []) {
    return this.pool.query<T>(text, values);
  }

  async listTenants(): Promise<Tenant[]> {
    const {rows} = await this.query<{tenant_id: string; slug: string; name: string; status: string}>(
      `SELECT id::text AS tenant_id, slug, name, COALESCE(status,'ACTIVE') AS status FROM md_tenants ORDER BY lower(name)`
    );
    return rows;
  }

  async tenantExists(tenantId: string): Promise<boolean> {
    if (!isUuid(tenantId)) return false;
    const {rowCount} = await this.query('SELECT 1 FROM md_tenants WHERE id=$1', [tenantId]);
    return (rowCount ?? 0) > 0;
  }

  async listApps(tenantId: string): Promise<PlatformApp[]> {
    if (!isUuid(tenantId)) return [];
    const {rows} = await this.query<{app_id: string; name: string; installed: boolean; platform_live_version: number | null; updated_at: Date | string | null}>(
      `SELECT COALESCE(m.api_name,a.api_name) AS app_id,
        COALESCE(m.label,a.label) AS name,
        (i.app_id IS NOT NULL) AS installed,
        (SELECT max(v.version) FROM md_app_versions v
          WHERE v.tenant_id=$1 AND v.app_api=COALESCE(m.api_name,a.api_name) AND v.published) AS platform_live_version,
        GREATEST(COALESCE(p.built_at, a.created_at), COALESCE(m.updated_at, a.created_at)) AS updated_at
       FROM md_apps a
       LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
       LEFT JOIN md_app_installations i ON i.tenant_id=$1 AND i.app_id=a.id
       LEFT JOIN LATERAL (SELECT max(created_at) AS built_at FROM md_app_packages
         WHERE tenant_id=$1 AND app_api=COALESCE(m.api_name,a.api_name)) p ON true
       WHERE a.enabled=true AND (i.app_id IS NOT NULL OR a.tenant_owner_id=$1)
       ORDER BY lower(COALESCE(m.label,a.label))`,
      [tenantId]
    );
    return rows.map(row => ({
      app_id: String(row.app_id),
      name: String(row.name),
      installed: row.installed === true,
      platform_live_version: row.platform_live_version === null ? null : Number(row.platform_live_version),
      updated_at: iso(row.updated_at)
    }));
  }

  async appExists(tenantId: string, appId: string): Promise<boolean> {
    if (!isUuid(tenantId)) return false;
    const {rowCount} = await this.query(
      `SELECT 1 FROM md_apps a
       LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
       LEFT JOIN md_app_installations i ON i.tenant_id=$1 AND i.app_id=a.id
       WHERE COALESCE(m.api_name,a.api_name)=$2 AND a.enabled=true
        AND (i.app_id IS NOT NULL OR a.tenant_owner_id=$1)`,
      [tenantId, appId]
    );
    return (rowCount ?? 0) > 0;
  }

  /** The platform's own naming for an app: `md_tenant_app_metadata` wins over `md_apps`. */
  private async platformAppApi(tenantId: string, appId: string): Promise<string> {
    const {rows} = await this.query<{api_name: string}>(
      `SELECT COALESCE(m.api_name,a.api_name) AS api_name FROM md_apps a
       LEFT JOIN md_tenant_app_metadata m ON m.tenant_id=$1 AND m.app_id=a.id
       LEFT JOIN md_app_installations i ON i.tenant_id=$1 AND i.app_id=a.id
       WHERE COALESCE(m.api_name,a.api_name)=$2 AND a.enabled=true
        AND (i.app_id IS NOT NULL OR a.tenant_owner_id=$1)
       LIMIT 1`,
      [tenantId, appId]
    );
    return rows[0]?.api_name ?? appId;
  }

  async platformFiles(tenantId: string, appId: string): Promise<Map<string, string>> {
    if (!isUuid(tenantId)) return new Map();
    const api = await this.platformAppApi(tenantId, appId);
    const files = new Map<string, string>();
    const pkg = await this.query<{pages_json: string}>(
      `SELECT pages_json FROM md_app_packages
       WHERE tenant_id=$1 AND app_api=$2 AND layout_variant='All'
       ORDER BY created_at DESC, hash LIMIT 1`,
      [tenantId, api]
    );
    for (const [path, content] of flattenPackageFiles(pkg.rows[0]?.pages_json)) files.set(path, content);
    const modules = await this.query<{name: string; code: string}>(
      `SELECT name, code FROM md_app_code_modules WHERE tenant_id=$1 AND app_api=$2 ORDER BY lower(name)`,
      [tenantId, api]
    );
    for (const module of modules.rows) files.set(`modules/${module.name}.ts`, String(module.code));
    return files;
  }

  private async versionRows(tenantId: string, appId: string): Promise<Array<VersionRow & {file_count: number; bytes: string}>> {
    const {rows} = await this.query<VersionRow & {file_count: number; bytes: string}>(
      `SELECT v.version,v.status,v.note,v.created_by,v.created_at,v.published_at,v.parent_version,
        COALESCE(f.n,0)::int AS file_count, COALESCE(f.bytes,0)::text AS bytes
       FROM md_mcp_app_versions v
       LEFT JOIN LATERAL (
         SELECT count(*) AS n, sum(x.size) AS bytes FROM md_mcp_app_version_files x
         WHERE x.tenant_id=v.tenant_id AND x.app_id=v.app_id AND x.version=v.version) f ON true
       WHERE v.tenant_id=$1 AND v.app_id=$2 ORDER BY v.version DESC`,
      [tenantId, appId]
    );
    return rows;
  }

  async listVersions(tenantId: string, appId: string) {
    const rows = await this.versionRows(tenantId, appId);
    return rows.map(row => ({
      version: Number(row.version),
      status: row.status,
      note: row.note,
      author: row.created_by,
      created_at: iso(row.created_at)!,
      published_at: iso(row.published_at),
      parent_version: row.parent_version === null ? null : Number(row.parent_version),
      fileCount: Number(row.file_count),
      bytes: Number(row.bytes)
    }));
  }

  async readVersion(tenantId: string, appId: string, version: number): Promise<VersionRecord | null> {
    const rows = await this.versionRows(tenantId, appId);
    const head = rows.find(row => Number(row.version) === version);
    if (!head) return null;
    const {rows: fileRows} = await this.query<{path: string; content: string; sha256: string; size: number; updated_at: Date | string}>(
      `SELECT path,content,sha256,size,updated_at FROM md_mcp_app_version_files
       WHERE tenant_id=$1 AND app_id=$2 AND version=$3 ORDER BY path`,
      [tenantId, appId, version]
    );
    const files: Record<string, StoredFile> = {};
    for (const file of fileRows) {
      files[String(file.path)] = {
        content: String(file.content),
        sha256: String(file.sha256),
        size: Number(file.size),
        updated_at: iso(file.updated_at)!
      };
    }
    return {
      version: Number(head.version),
      status: head.status,
      note: head.note,
      author: head.created_by,
      created_at: iso(head.created_at)!,
      published_at: iso(head.published_at),
      parent_version: head.parent_version === null ? null : Number(head.parent_version),
      files
    };
  }

  async liveVersion(tenantId: string, appId: string): Promise<number | null> {
    const {rows} = await this.query<{version: number}>(
      `SELECT version FROM md_mcp_app_versions WHERE tenant_id=$1 AND app_id=$2 AND status='live' LIMIT 1`,
      [tenantId, appId]
    );
    return rows[0] ? Number(rows[0].version) : null;
  }

  async draftVersion(tenantId: string, appId: string): Promise<number | null> {
    const {rows} = await this.query<{version: number}>(
      `SELECT version FROM md_mcp_app_versions WHERE tenant_id=$1 AND app_id=$2 AND status='draft' LIMIT 1`,
      [tenantId, appId]
    );
    return rows[0] ? Number(rows[0].version) : null;
  }

  async createVersion(input: CreateVersionInput): Promise<number> {
    return this.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`mcp-app-version|${input.tenantId}|${input.appId}`]);
      const next = await client.query<{next: number}>(
        `SELECT COALESCE(MAX(version),0)+1 AS next FROM md_mcp_app_versions WHERE tenant_id=$1 AND app_id=$2`,
        [input.tenantId, input.appId]
      );
      const version = Number(next.rows[0]!.next);
      await client.query(
        `INSERT INTO md_mcp_app_versions(tenant_id,app_id,version,status,note,created_by,parent_version,published_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [input.tenantId, input.appId, version, input.status, input.note, input.author, input.parentVersion,
         input.status === 'live' ? new Date() : null]
      );
      const entries = [...(input.files ?? [])];
      if (entries.length) await this.insertFiles(client, input.tenantId, input.appId, version, entries);
      return version;
    });
  }

  private async insertFiles(client: Queryable, tenantId: string, appId: string, version: number, entries: Array<[string, string]>) {
    await client.query(
      `INSERT INTO md_mcp_app_version_files(tenant_id,app_id,version,path,content,sha256,size)
       SELECT $1,$2,$3,t.path,t.content,t.sha256,t.size
       FROM unnest($4::text[],$5::text[],$6::text[],$7::int[]) AS t(path,content,sha256,size)`,
      [tenantId, appId, version, entries.map(([path]) => path), entries.map(([, content]) => content),
       entries.map(([, content]) => sha256(content)), entries.map(([, content]) => byteLength(content))]
    );
  }

  private async assertDraft(client: Queryable, tenantId: string, appId: string, version: number) {
    const {rows} = await client.query<{status: VersionStatus}>(
      `SELECT status FROM md_mcp_app_versions WHERE tenant_id=$1 AND app_id=$2 AND version=$3 FOR UPDATE`,
      [tenantId, appId, version]
    );
    if (!rows[0]) throw new Error('Version not found');
    if (rows[0].status !== 'draft') throw new Error('Only a draft can be written');
  }

  async writeFile(tenantId: string, appId: string, version: number, path: string, content: string): Promise<StoredFile> {
    return this.transaction(async client => {
      await this.assertDraft(client, tenantId, appId, version);
      const {rows} = await client.query<{updated_at: Date | string}>(
        `INSERT INTO md_mcp_app_version_files(tenant_id,app_id,version,path,content,sha256,size,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT(tenant_id,app_id,version,path)
         DO UPDATE SET content=EXCLUDED.content,sha256=EXCLUDED.sha256,size=EXCLUDED.size,updated_at=now()
         RETURNING updated_at`,
        [tenantId, appId, version, path, content, sha256(content), byteLength(content)]
      );
      return {content, sha256: sha256(content), size: byteLength(content), updated_at: iso(rows[0]!.updated_at)!};
    });
  }

  async deleteFile(tenantId: string, appId: string, version: number, path: string): Promise<boolean> {
    return this.transaction(async client => {
      await this.assertDraft(client, tenantId, appId, version);
      const {rowCount} = await client.query(
        `DELETE FROM md_mcp_app_version_files WHERE tenant_id=$1 AND app_id=$2 AND version=$3 AND path=$4`,
        [tenantId, appId, version, path]
      );
      return (rowCount ?? 0) > 0;
    });
  }

  async promote(tenantId: string, appId: string, version: number, input: {note: string; author: string}): Promise<void> {
    await this.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`mcp-app-promote|${tenantId}|${appId}`]);
      const found = await client.query(
        `SELECT 1 FROM md_mcp_app_versions WHERE tenant_id=$1 AND app_id=$2 AND version=$3`,
        [tenantId, appId, version]
      );
      if (!found.rowCount) throw new Error('Version not found');
      await client.query(
        `UPDATE md_mcp_app_versions SET status='superseded'
         WHERE tenant_id=$1 AND app_id=$2 AND status='live' AND version<>$3`,
        [tenantId, appId, version]
      );
      await client.query(
        `UPDATE md_mcp_app_versions SET status='live', published_at=now(), note=$4
         WHERE tenant_id=$1 AND app_id=$2 AND version=$3`,
        [tenantId, appId, version, input.note]
      );
    });
  }

  async audit(entry: AuditEntry): Promise<void> {
    await this.query(
      `INSERT INTO md_mcp_audit(token_id,actor,action,tenant_id,app_id,path,version,request_id,ip,detail)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
      [entry.token_id, entry.actor, entry.action, entry.tenant_id, entry.app_id, entry.path, entry.version,
       entry.request_id, entry.ip, JSON.stringify(entry.detail ?? {})]
    );
  }

  async putClient(client: OAuthClient): Promise<void> {
    await this.query(
      `INSERT INTO md_mcp_oauth_clients(client_id,client_name,redirect_uris,created_at) VALUES($1,$2,$3,$4)
       ON CONFLICT(client_id) DO NOTHING`,
      [client.client_id, client.client_name, client.redirect_uris, client.created_at]
    );
  }

  async getClient(clientId: string): Promise<OAuthClient | null> {
    const {rows} = await this.query<{client_id: string; client_name: string; redirect_uris: string[]; created_at: Date | string}>(
      'SELECT client_id,client_name,redirect_uris,created_at FROM md_mcp_oauth_clients WHERE client_id=$1',
      [clientId]
    );
    const row = rows[0];
    return row ? {client_id: row.client_id, client_name: row.client_name, redirect_uris: row.redirect_uris, created_at: iso(row.created_at)!} : null;
  }

  async putCode(code: OAuthCode): Promise<void> {
    await this.query(
      `INSERT INTO md_mcp_oauth_codes(code_hash,client_id,redirect_uri,code_challenge,scopes,resource,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [code.code_hash, code.client_id, code.redirect_uri, code.code_challenge, code.scopes, code.resource, code.expires_at]
    );
  }

  async takeCode(codeHash: string): Promise<OAuthCode | null> {
    return this.transaction(async client => {
      const {rows} = await client.query<OAuthCode>(
        `UPDATE md_mcp_oauth_codes SET used_at=now()
         WHERE code_hash=$1 AND used_at IS NULL AND expires_at>now()
         RETURNING code_hash,client_id,redirect_uri,code_challenge,scopes,resource,expires_at`,
        [codeHash]
      );
      const row = rows[0];
      return row ? {...row, expires_at: iso(row.expires_at)!} : null;
    });
  }

  async putToken(token: OAuthToken): Promise<void> {
    await this.query(
      `INSERT INTO md_mcp_oauth_tokens(token_hash,kind,client_id,scopes,resource,expires_at)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [token.token_hash, token.kind, token.client_id, token.scopes, token.resource, token.expires_at]
    );
  }

  async getToken(tokenHash: string): Promise<OAuthToken | null> {
    const {rows} = await this.query<OAuthToken>(
      `SELECT token_hash,kind,client_id,scopes,resource,expires_at,revoked_at
       FROM md_mcp_oauth_tokens WHERE token_hash=$1`,
      [tokenHash]
    );
    const row = rows[0];
    return row ? {...row, expires_at: iso(row.expires_at)!, revoked_at: iso(row.revoked_at)} : null;
  }

  async revokeToken(tokenHash: string): Promise<void> {
    await this.query('UPDATE md_mcp_oauth_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [tokenHash]);
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // The original error is the one worth reporting.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value);

type PackageScreen = {pageApi?: unknown; variant?: unknown; files?: unknown};

/**
 * Turns a stored app package (`pages_json`: one entry per screen, each holding its code files)
 * into one flat app tree: `Home/Home.tsx`, `Checkout/Checkout.css`, `modules/Utils.ts`.
 * When a page has several layouts, each layout gets its own folder (`Home@Mobile/...`) so no
 * file is silently overwritten.
 */
export function flattenPackageFiles(raw: unknown): Map<string, string> {
  const files = new Map<string, string>();
  let pages: Record<string, PackageScreen> = {};
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) pages = parsed as Record<string, PackageScreen>;
  } catch {
    return files;
  }
  const screens = Object.values(pages).filter(
    (screen): screen is PackageScreen & {pageApi: string; files: Record<string, string>} =>
      !!screen && typeof screen === 'object' && typeof screen.pageApi === 'string' && !!screen.files && typeof screen.files === 'object'
  );
  const layouts = new Map<string, Set<string>>();
  for (const screen of screens) {
    const set = layouts.get(screen.pageApi) ?? new Set<string>();
    set.add(String(screen.variant ?? 'Desktop'));
    layouts.set(screen.pageApi, set);
  }
  for (const screen of screens) {
    const variant = String(screen.variant ?? 'Desktop');
    const multiple = (layouts.get(screen.pageApi)?.size ?? 1) > 1;
    const folder = multiple ? `${screen.pageApi}@${variant}` : screen.pageApi;
    for (const [name, content] of Object.entries(screen.files ?? {})) {
      if (typeof content !== 'string') continue;
      files.set(`${folder}/${name}`, content);
    }
  }
  return files;
}
