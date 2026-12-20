// Type declarations for the plain-ESM go-converter core (index.mjs), so
// TypeScript server code can import it under NodeNext:
//   import { convertApp, readBundle } from '../go-converter/index.mjs';

export interface ConvertAppOptions {
  outDir?: string;
  /** Convert only: no folder created/written/indexed/pruned; packages
   *  come back in result.packages for the caller to store (SQL). */
  memory?: boolean;
  version?: number;
  keepVersions?: number;
  now?: Date;
  tenantId?: string;
  appId?: string;
  /** Real publish: missing/placeholder tenantId throws (blocks), never
   *  the local-test-tenant fallback. Bundle mode sets this. */
  requireTenantId?: boolean;
  /** Enabled tenant credential names (existence check by name only). */
  tenantCredentialNames?: string[];
  credentialNameById?: Record<string, string>;
  schema?: unknown;
  permissionSchema?: unknown;
  assets?: Array<Record<string, unknown>>;
}

export interface ConvertAppResult {
  status: 'ok' | 'blocked';
  tenantId: string;
  appId: string;
  version: number;
  /** Null in memory mode (nothing was written to a folder). */
  versionDir: string | null;
  report: Record<string, unknown> & {
    unsupported: Array<Record<string, unknown>>;
    unsupportedGrouped: Array<Record<string, unknown>>;
    warnings: string[];
  };
  manifest: Record<string, unknown>;
  /** The converted packages. When blocked, ui/data/functions/permissions
   *  are null and assets empty — only manifest + report explain why. */
  packages: {
    ui: Record<string, unknown> | null;
    data: Record<string, unknown> | null;
    functions: Record<string, unknown> | null;
    permissions: Record<string, unknown> | null;
    assets: Array<{
      id: string; path: string; name: string | null;
      contentType: string | null; checksum: string | null;
      byteSize: number; contentBase64: string;
    }>;
    manifest: Record<string, unknown>;
    report: Record<string, unknown>;
  };
  dataCounts: Record<string, number>;
  permissionCounts: Record<string, number>;
  pruned: number[];
  alias: string | null;
}

export function convertApp(input: unknown, options?: ConvertAppOptions): ConvertAppResult;
export function findInIndex(outDir: string, query: string): Array<Record<string, unknown>>;
export function normalizeInput(
  input: unknown,
  options?: { tenantId?: string; appId?: string; requireTenantId?: boolean },
): Record<string, unknown>;
export function slugify(value: unknown): string;

export interface PgLikeClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface ReadBundleOptions {
  tenantId: string;
  appApi: string;
  version?: number;
  isolation?: 'repeatable-read';
}

export function readBundle(
  client: PgLikeClient,
  options: ReadBundleOptions,
): Promise<Record<string, unknown>>;

export interface ValidateBundleResult {
  ok: boolean;
  blocked: string[];
  warnings: string[];
}

export function validateBundle(
  bundle: unknown,
  options?: { real?: boolean },
): ValidateBundleResult;

export function bundleToConvertArgs(bundle: unknown): {
  input: Record<string, unknown>;
  options: ConvertAppOptions;
};

export const BUNDLE_KIND: string;
