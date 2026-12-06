/** Shared shapes. Everything crossing a tool boundary is plain JSON. */

export type Tenant = {tenant_id: string; slug: string; name: string; status: string};

export type PlatformApp = {
  /** The app's API name: stable, unique inside the tenant, and what file paths use. */
  app_id: string;
  name: string;
  installed: boolean;
  /** The app's published version on the platform (null when it has never been published). */
  platform_live_version: number | null;
  /** Last time the platform touched the app (package build or metadata change). */
  updated_at: string | null;
};

export type VersionStatus = 'draft' | 'live' | 'superseded';

export type StoredFile = {content: string; sha256: string; size: number; updated_at: string};

export type VersionRecord = {
  version: number;
  status: VersionStatus;
  note: string;
  author: string;
  created_at: string;
  published_at: string | null;
  parent_version: number | null;
  files: Record<string, StoredFile>;
};

export type VersionSummary = Omit<VersionRecord, 'files'> & {files: number; bytes: number};

export type AuditEntry = {
  token_id: string;
  actor: string;
  action: string;
  tenant_id: string | null;
  app_id: string | null;
  path: string | null;
  version: number | null;
  request_id: string;
  ip: string | null;
  detail?: Record<string, unknown> | undefined;
};

export type OAuthClient = {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  created_at: string;
};

export type OAuthCode = {
  code_hash: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  scopes: string[];
  resource: string;
  expires_at: string;
};

export type OAuthToken = {
  token_hash: string;
  kind: 'access' | 'refresh';
  client_id: string;
  scopes: string[];
  resource: string;
  expires_at: string;
  revoked_at: string | null;
};

/** The platform administrator every credential acts as. Never a tenant user. */
export type Actor = {
  /** Stable id of the credential that made the call (for the audit trail). */
  token_id: string;
  label: string;
  /** Always true: these credentials read and edit every tenant by design. */
  all_tenants: true;
  scopes: Set<string>;
  kind: 'admin-token' | 'oauth';
};
