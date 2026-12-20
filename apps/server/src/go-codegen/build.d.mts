// Type declarations for go-codegen/build.mjs (publish pipeline build).

export interface BuildStep {
  name: string;
  ok: boolean;
  ms: number;
  detail?: string;
  files?: number;
  changed?: number;
}

export interface BuildResult {
  steps: BuildStep[];
  totalMs: number;
  files?: Map<string, string>;
}

export interface BuildOptions {
  skipGo?: boolean;
  skipFlutter?: boolean;
  lowPriority?: boolean;
  go?: string;
  gofmt?: string;
  dart?: string;
  flutter?: string;
  [key: string]: unknown;
}

export function readPackage(packageDir: string): Record<string, unknown>;
export function writeFiles(
  files: Map<string, string>,
  outDir: string,
): string[];
export function buildApp(
  pkg: Record<string, unknown>,
  outDir: string,
  options?: BuildOptions,
): BuildResult;
/** Async build of an already-written generated folder; rejects with
 *  error.steps on first failure. */
export function buildGenerated(
  dir: string,
  options?: BuildOptions,
): Promise<BuildResult>;
