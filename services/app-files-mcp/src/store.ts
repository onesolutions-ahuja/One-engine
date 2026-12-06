import type {AuditEntry, OAuthClient, OAuthCode, OAuthToken, PlatformApp, StoredFile, Tenant, VersionRecord, VersionStatus} from './types.js';

/** One version to create. Files are optional (a draft may start empty). */
export type CreateVersionInput = {
  tenantId: string;
  appId: string;
  status: VersionStatus;
  note: string;
  author: string;
  parentVersion: number | null;
  files?: Iterable<[string, string]> | undefined;
};

/**
 * Everything the tools need from storage. Two implementations: SQL (production, the platform
 * database) and memory (tests and local development). The workspace holds every rule; a store
 * only reads and writes rows, so the same rules are exercised by both.
 */
export interface AppStore {
  listTenants(): Promise<Tenant[]>;
  tenantExists(tenantId: string): Promise<boolean>;
  listApps(tenantId: string): Promise<PlatformApp[]>;
  appExists(tenantId: string, appId: string): Promise<boolean>;
  /** The app's files as the platform last published them (the seed for version 1). */
  platformFiles(tenantId: string, appId: string): Promise<Map<string, string>>;

  /** Newest first, without contents (counts and byte sizes only). */
  listVersions(tenantId: string, appId: string): Promise<Array<Omit<VersionRecord, 'files'> & {fileCount: number; bytes: number}>>;
  readVersion(tenantId: string, appId: string, version: number): Promise<VersionRecord | null>;
  liveVersion(tenantId: string, appId: string): Promise<number | null>;
  draftVersion(tenantId: string, appId: string): Promise<number | null>;
  createVersion(input: CreateVersionInput): Promise<number>;
  /** Writes one file into a DRAFT version and returns the stored row. Refuses non-draft versions. */
  writeFile(tenantId: string, appId: string, version: number, path: string, content: string): Promise<StoredFile>;
  /** Removes one file from a DRAFT version. False when it was not there. */
  deleteFile(tenantId: string, appId: string, version: number, path: string): Promise<boolean>;
  /** Makes `version` live (one live version per app) in one transaction. */
  promote(tenantId: string, appId: string, version: number, input: {note: string; author: string}): Promise<void>;
  /** Appends to the audit trail. Never stores file contents or credentials. */
  audit(entry: AuditEntry): Promise<void>;
  close(): Promise<void>;
}

/** OAuth 2.1 state: dynamically registered clients, one-time codes and hashed tokens. */
export interface AuthStore {
  putClient(client: OAuthClient): Promise<void>;
  getClient(clientId: string): Promise<OAuthClient | null>;
  putCode(code: OAuthCode): Promise<void>;
  /** Single use: returns the code and marks it used, or null when missing/used/expired. */
  takeCode(codeHash: string): Promise<OAuthCode | null>;
  putToken(token: OAuthToken): Promise<void>;
  getToken(tokenHash: string): Promise<OAuthToken | null>;
  revokeToken(tokenHash: string): Promise<void>;
}

export type Stores = {apps: AppStore; auth: AuthStore; close(): Promise<void>};
