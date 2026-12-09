import {transform,type Loader as EsbuildLoader} from 'esbuild';
import postcss from 'postcss';
import {inspect as inspectKind} from 'node:util';

/**
 * Build checks for one version of an app's files.
 *
 * TypeScript/TSX is parsed and transformed by esbuild with the same loaders the platform's
 * app package uses (`tsx` / `ts`), so syntax and transpile errors are reported with a path,
 * line and column. CSS is parsed by PostCSS, which reports selector/declaration syntax errors.
 * JSON is parsed strictly (a bad JSON file breaks an app at load time).
 *
 * This is a build (syntax + transpile) check, not a full type-check of the whole program:
 * running `tsc` over an app whose files import React and platform modules would need a
 * generated type environment. Errors that a bundler would report are what is covered here.
 */
export type BuildError = {path: string; line: number; column: number; message: string; kind: 'typescript' | 'css' | 'json'};
export type BuildResult = {ok: boolean; errors: BuildError[]; checked: number};

const LOADERS: Record<string, EsbuildLoader> = {'.tsx': 'tsx', '.ts': 'ts'};

function lineColumnFromOffset(text: string, offset: number): {line: number; column: number} {
  const before = text.slice(0, Math.max(0, Math.min(offset, text.length)));
  const line = before.split('\n').length;
  const column = before.length - before.lastIndexOf('\n');
  return {line, column};
}

function jsonError(path: string, text: string, error: unknown): BuildError {
  const message = error instanceof Error ? error.message : String(error);
  // V8 reports "at position 123" for JSON.parse failures; turn it into line and column.
  const position = /position (\d+)/.exec(message);
  const {line, column} = position ? lineColumnFromOffset(text, Number(position[1])) : {line: 1, column: 1};
  return {path, line, column, message: message.replace(/^JSON\.parse: /, ''), kind: 'json'};
}

async function checkTypeScript(path: string, text: string): Promise<BuildError[]> {
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
  try {
    await transform(text, {
      loader: LOADERS[extension] ?? 'ts',
      format: 'esm',
      target: 'es2022',
      jsx: 'transform',
      jsxFactory: '__h',
      jsxFragment: '__Fragment',
      sourcefile: path,
      logLevel: 'silent'
    });
    return [];
  } catch (error) {
    const problems = (error as {errors?: Array<{text?: string; location?: {line?: number; column?: number} | null}>}).errors;
    if (Array.isArray(problems) && problems.length) {
      return problems.slice(0, 20).map(problem => ({
        path,
        line: problem.location?.line ?? 1,
        column: problem.location?.column ?? 1,
        message: problem.text ?? 'TypeScript build error',
        kind: 'typescript' as const
      }));
    }
    return [{path, line: 1, column: 1, message: error instanceof Error ? error.message : String(error), kind: 'typescript'}];
  }
}

function checkCss(path: string, text: string): BuildError[] {
  try {
    postcss.parse(text, {from: path});
    return [];
  } catch (error) {
    const problem = error as {line?: number; column?: number; reason?: string};
    return [
      {
        path,
        line: typeof problem.line === 'number' ? problem.line : 1,
        column: typeof problem.column === 'number' ? problem.column : 1,
        message: problem.reason ?? (error instanceof Error ? error.message : inspectKind(error)),
        kind: 'css'
      }
    ];
  }
}

/** Checks every file of one version. Pure: it reads nothing but the given files. */
export async function buildCheck(files: Iterable<[string, string]>): Promise<BuildResult> {
  const errors: BuildError[] = [];
  let checked = 0;
  for (const [path, text] of files) {
    checked += 1;
    if (path.endsWith('.tsx') || path.endsWith('.ts')) {
      errors.push(...(await checkTypeScript(path, text)));
    } else if (path.endsWith('.css')) {
      errors.push(...checkCss(path, text));
    } else if (path.endsWith('.json')) {
      try {
        JSON.parse(text);
      } catch (error) {
        errors.push(jsonError(path, text, error));
      }
    }
  }
  return {ok: errors.length === 0, errors: errors.slice(0, 200), checked};
}
