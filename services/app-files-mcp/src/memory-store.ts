import {sha256, byteLength} from './files.js';
import type {CreateVersionInput, AppStore, AuthStore} from './store.js';
import type {AuditEntry, OAuthClient, OAuthCode, OAuthToken, PlatformApp, StoredFile, Tenant, VersionRecord} from './types.js';

/** In-memory storage: tests and local development. A restart loses drafts, versions and audit. */
export class MemoryStore implements AppStore, AuthStore {
  private readonly tenants = new Map<string, Tenant>();
  private readonly apps = new Map<string, PlatformApp[]>();
  private readonly seeds = new Map<string, Map<string, string>>();
  private readonly versions = new Map<string, Map<number, VersionRecord>>();
  private readonly clients = new Map<string, OAuthClient>();
  private readonly codes = new Map<string, OAuthCode & {usedAt: string | null}>();
  private readonly tokens = new Map<string, OAuthToken>();
  readonly auditTrail: AuditEntry[] = [];

  constructor(input: {tenants?: Tenant[]; apps?: Record<string, PlatformApp[]>; seeds?: Record<string, Record<string, string>>} = {}) {
    for (const tenant of input.tenants ?? []) this.tenants.set(tenant.tenant_id, tenant);
    for (const [tenantId, apps] of Object.entries(input.apps ?? {})) this.apps.set(tenantId, apps);
    for (const [key, files] of Object.entries(input.seeds ?? {})) this.seeds.set(key, new Map(Object.entries(files)));
  }

  private key(tenantId: string, appId: string): string {
    return `${tenantId}\u0000${appId}`;
  }

  async listTenants(): Promise<Tenant[]> {
    return [...this.tenants.values()];
  }

  async tenantExists(tenantId: string): Promise<boolean> {
    return this.tenants.has(tenantId);
  }

  async listApps(tenantId: string): Promise<PlatformApp[]> {
    return this.apps.get(tenantId) ?? [];
  }

  async appExists(tenantId: string, appId: string): Promise<boolean> {
    return (this.apps.get(tenantId) ?? []).some(app => app.app_id === appId);
  }

  async platformFiles(tenantId: string, appId: string): Promise<Map<string, string>> {
    return new Map(this.seeds.get(this.key(tenantId, appId)) ?? []);
  }

  private byApp(tenantId: string, appId: string, create = false): Map<number, VersionRecord> {
    const key = this.key(tenantId, appId);
    let versions = this.versions.get(key);
    if (!versions && create) {
      versions = new Map();
      this.versions.set(key, versions);
    }
    return versions ?? new Map();
  }

  async listVersions(tenantId: string, appId: string) {
    return [...this.byApp(tenantId, appId).values()]
      .sort((a, b) => b.version - a.version)
      .map(({files, ...rest}) => ({
        ...rest,
        fileCount: Object.keys(files).length,
        bytes: Object.values(files).reduce((total, file) => total + file.size, 0)
      }));
  }

  async readVersion(tenantId: string, appId: string, version: number): Promise<VersionRecord | null> {
    const found = this.byApp(tenantId, appId).get(version);
    return found ? {...found, files: {...found.files}} : null;
  }

  async liveVersion(tenantId: string, appId: string): Promise<number | null> {
    for (const version of this.byApp(tenantId, appId).values()) if (version.status === 'live') return version.version;
    return null;
  }

  async draftVersion(tenantId: string, appId: string): Promise<number | null> {
    for (const version of this.byApp(tenantId, appId).values()) if (version.status === 'draft') return version.version;
    return null;
  }

  async createVersion(input: CreateVersionInput): Promise<number> {
    const versions = this.byApp(input.tenantId, input.appId, true);
    const version = [...versions.keys()].reduce((max, value) => Math.max(max, value), 0) + 1;
    const at = new Date().toISOString();
    const files: Record<string, StoredFile> = {};
    for (const [path, content] of input.files ?? []) {
      files[path] = {content, sha256: sha256(content), size: byteLength(content), updated_at: at};
    }
    versions.set(version, {
      version,
      status: input.status,
      note: input.note,
      author: input.author,
      created_at: at,
      published_at: input.status === 'live' ? at : null,
      parent_version: input.parentVersion,
      files
    });
    return version;
  }

  async writeFile(tenantId: string, appId: string, version: number, path: string, content: string): Promise<StoredFile> {
    const record = this.byApp(tenantId, appId).get(version);
    if (!record) throw new Error('Version not found');
    if (record.status !== 'draft') throw new Error('Only a draft can be written');
    const file = {content, sha256: sha256(content), size: byteLength(content), updated_at: new Date().toISOString()};
    record.files[path] = file;
    return file;
  }

  async deleteFile(tenantId: string, appId: string, version: number, path: string): Promise<boolean> {
    const record = this.byApp(tenantId, appId).get(version);
    if (!record) throw new Error('Version not found');
    if (record.status !== 'draft') throw new Error('Only a draft can be written');
    return delete record.files[path];
  }

  async promote(tenantId: string, appId: string, version: number, input: {note: string; author: string}): Promise<void> {
    const versions = this.byApp(tenantId, appId);
    const target = versions.get(version);
    if (!target) throw new Error('Version not found');
    const at = new Date().toISOString();
    for (const other of versions.values()) if (other.status === 'live') other.status = 'superseded';
    target.status = 'live';
    target.published_at = at;
    target.note = input.note;
    target.author = input.author;
  }

  async audit(entry: AuditEntry): Promise<void> {
    this.auditTrail.push(entry);
  }

  async putClient(client: OAuthClient): Promise<void> {
    this.clients.set(client.client_id, client);
  }

  async getClient(clientId: string): Promise<OAuthClient | null> {
    return this.clients.get(clientId) ?? null;
  }

  async putCode(code: OAuthCode): Promise<void> {
    this.codes.set(code.code_hash, {...code, usedAt: null});
  }

  async takeCode(codeHash: string): Promise<OAuthCode | null> {
    const found = this.codes.get(codeHash);
    if (!found || found.usedAt) return null;
    if (Date.parse(found.expires_at) <= Date.now()) return null;
    found.usedAt = new Date().toISOString();
    return {...found};
  }

  async putToken(token: OAuthToken): Promise<void> {
    this.tokens.set(token.token_hash, token);
  }

  async getToken(tokenHash: string): Promise<OAuthToken | null> {
    return this.tokens.get(tokenHash) ?? null;
  }

  async revokeToken(tokenHash: string): Promise<void> {
    const found = this.tokens.get(tokenHash);
    if (found) found.revoked_at = new Date().toISOString();
  }

  async close(): Promise<void> {}
}
