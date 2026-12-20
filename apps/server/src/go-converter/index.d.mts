// Type declarations for the plain-ESM go-converter core (index.mjs), so
// TypeScript server code can import it under NodeNext:
//   import { convertApp, readBundle } from '../go-converter/index.mjs';

export interface ConvertAppOptions {
  outDir?: string;
  version?: number;
  keepVersions?: number;
  now?: Date;
  tenantId?: string;
  appId?: string;
  schema?: unknown;
  permissionSchema?: unknown;
}

export interface ConvertAppResult {
  status: 'ok' | 'blocked';
  tenantId: string;
  appId: string;
  version: number;
  versionDir: string;
  report: Record<string, unknown> & {
    unsupported: Array<Record<string, unknown>>;
    unsupportedGrouped: Array<Record<string, unknown>>;
    warnings: string[];
  };
  manifest: Record<string, unknown>;
  dataCounts: Record<string, number>;
  permissionCounts: Record<string, number>;
  pruned: number[];
  alias: string | null;
}

export function convertApp(input: unknown, options?: ConvertAppOptions): ConvertAppResult;
export function findInIndex(outDir: string, query: string): Array<Record<string, unknown>>;
export function normalizeInput(
  input: unknown,
  options?: { tenantId?: string; appId?: string },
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
