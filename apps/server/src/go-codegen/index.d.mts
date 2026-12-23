// Type declarations for the plain-ESM go-codegen (index.mjs), so
// TypeScript server code can import it under NodeNext.

export class CodegenError extends Error {
  constructor(reason: string, where?: string);
  reason: string;
  where: string | null;
}

export interface CodegenOptions {
  go?: boolean;
  dart?: boolean;
  runtimePath?: string;
  blockOnNeedsWidget?: boolean;
  /** Called for a component that cannot be written: it is left out, nothing is thrown. */
  onBroken?: (reason: string) => void;
  [key: string]: unknown;
}

/** JSON package -> sorted Map<relativePath, content> (Go + Dart web).
 *  Throws CodegenError on anything unrepresentable. */
export function generate(
  pkg: Record<string, unknown>,
  options?: CodegenOptions,
): Map<string, string>;

export function validatePackage(pkg: Record<string, unknown>): void;
export function generateGo(
  pkg: Record<string, unknown>,
  options?: CodegenOptions,
): Map<string, string>;
export function generateDart(
  pkg: Record<string, unknown>,
  options?: CodegenOptions,
): Map<string, string>;
export function goModuleName(pkg: Record<string, unknown>): string;
/** Saved settings of the last generated app that GO does not draw yet (type.setting + how many). */
export function uiGaps(): Array<{ key: string; count: number }>;
export const COMPONENT_WIDGETS: Record<string, string>;
export const SUPPORTED_STEPS: Set<string>;
export const PURE_FUNCTIONS: Set<string>;
export const DATA_FUNCTIONS: Set<string>;
