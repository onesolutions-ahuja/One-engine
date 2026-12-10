import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build as esbuild } from 'esbuild';
import type { SqlPersistence } from '../../system-files/sql-persistence.js';
import type { AppRuntime } from '../../system-files/app-runtime.js';
import {
  standaloneFolder, standaloneHtml, trimStandalone
} from '../../page-compiler/standalone/standaloneStore.js';
import type { GoFile, GoIssue } from '../types.js';
import { goAppApi, issue } from '../types.js';
import { GO_PRINT_META } from '../../system-support/print-template-lock.js';

/** ",name1,name2," — the templates the pages print by name (printTemplate / createPdf). */
export function printTemplatesOf(files: readonly GoFile[]): string {
  const names = new Set<string>();
  for (const file of files) {
    if (!file.path.endsWith('.actions.ts')) continue;
    for (const match of file.content.matchAll(/\b(?:printTemplate|createPdf)\(\s*"([A-Za-z][A-Za-z0-9_]*)"/g)) names.add(match[1]!);
  }
  return names.size ? ',' + [...names].sort().join(',') + ',' : '';
}

/** What step 9 needs: the database, the app service, and a bundler (esbuild by default). */
export type GoSaveDeps = {
  db: SqlPersistence;
  apps: AppRuntime;
  /** The generated project → one .js and one .css (tests give their own). */
  bundle?: (folder: string) => Promise<{ js: string; css: string }>;
};

export type GoSaveOptions = {
  /** The app the file came from: the new one is "<APP_API>_GO". */
  appApi: string;
  title?: string;
  tenantId: string;
  userId: string;
};

export type GoSaveResult = {
  appApi: string;
  label: string;
  version: number;
  hash: string;
  fileCount: number;
  issues: GoIssue[];
};

/** Where React is installed: the generated folder sits outside the project, so it is named. */
function modulePaths(): string[] {
  const found: string[] = [];
  let dir = process.cwd();
  for (let up = 0; up < 4; up++) {
    found.push(join(dir, 'node_modules'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
}

/** The generated Vite project as one .js and one .css, the same way a standalone app is built. */
async function bundleProject(folder: string): Promise<{ js: string; css: string }> {
  const out = join(folder, 'build');
  await mkdir(out, { recursive: true });
  await esbuild({
    entryPoints: [join(folder, 'src/main.tsx')],
    absWorkingDir: folder,
    outdir: out,
    entryNames: 'app',
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    jsx: 'automatic',
    loader: { '.css': 'css' },
    assetNames: '[name]',
    // React is inside the bundle: the served page needs no import map and no Une runtime.
    nodePaths: modulePaths(),
    logLevel: 'silent'
  });
  const js = await readFile(join(out, 'app.js'), 'utf8');
  const css = await readFile(join(out, 'app.css'), 'utf8').catch(() => '');
  return { js, css };
}

const hashOf = (js: string, css: string): string =>
  createHash('sha256').update(js).update('\u0000').update(css).digest('base64url').slice(0, 32);

/** The build of this app stored now: the next version of this tenant's builds. */
async function nextVersion(db: SqlPersistence, tenantId: string, appApi: string): Promise<number> {
  const { rows } = await db.query<{ version: number }>(
    `SELECT COALESCE(max(version),0) AS version FROM md_app_standalone
     WHERE tenant_id=$1 AND app_api=$2`, [tenantId, appApi]);
  return Number(rows[0]?.version ?? 0) + 1;
}

async function writeProject(files: readonly GoFile[], folder: string): Promise<void> {
  for (const file of files) {
    const target = join(folder, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, 'utf8');
  }
}

/**
 * Step 9: store the generated app as a standalone build of this tenant, and make an app record
 * for it so it shows in the app switcher and opens at /s/<APP_API>_GO.
 *
 * The generated app is never written into the builder tables: no page, component or property
 * row is created or changed. One row of md_app_standalone holds the build (app.js, app.css,
 * index.html); a second run stores the next version of this tenant only.
 */
export async function saveGoApp(deps: GoSaveDeps, files: readonly GoFile[],
  options: GoSaveOptions): Promise<GoSaveResult> {
  const issues: GoIssue[] = [];
  const appApi = goAppApi(options.appApi);
  // The app's own name when the caller gives none ("SMARTTILL" → "SMARTTILL GO").
  const existingApps = await deps.apps.listMetadata(options.tenantId).catch(() => []);
  const own = existingApps.find(app => app.apiName === options.appApi);
  const base = (options.title || own?.label || options.appApi).replace(/\s*GO$/i, '');
  const label = (base + ' GO').slice(0, 200);
  if (!files.length) throw new Error('The generated app has no files.');

  const version = await nextVersion(deps.db, options.tenantId, appApi);
  const ownFolder = standaloneFolder(options.tenantId, appApi, version);
  const folder = ownFolder ?? join(await mkdtemp(join(tmpdir(), 'go-standalone-')), 'v' + version);
  await mkdir(folder, { recursive: true });
  await writeProject(files, folder);

  let bundled: { js: string; css: string };
  try {
    bundled = await (deps.bundle ?? bundleProject)(folder);
  } catch (error) {
    issues.push(issue('save.bundle', appApi,
      'The generated app could not be bundled: ' + (error instanceof Error ? error.message : String(error))));
    throw error;
  }
  const hash = hashOf(bundled.js, bundled.css);
  // The page names its build by the build's hash, and those files need no token: the hash is
  // the name of one exact build, so /s/<app> can show it in a frame. The version shows in a meta
  // tag.
  const asset = (file: string) =>
    '/api/apps/' + encodeURIComponent(appApi) + '/standalone/' + hash + '/' + file;
  const html = standaloneHtml(label)
    .replace('href="app.css"', 'href="' + asset('app.css') + '"')
    .replace('src="app.js"', 'src="' + asset('app.js') + '"')
    .replace('<head>', '<head>\n    <meta name="go-app" content="' + appApi + '" />'
      // The Print Templates this build prints: the server refuses to delete one of them.
      + '\n    <meta name="' + GO_PRINT_META + '" content="' + printTemplatesOf(files) + '" />'
      + '\n    <meta name="go-version" content="' + version + '" />');
  await deps.db.query(
    `INSERT INTO md_app_standalone(tenant_id,app_api,version,hash,js,css,html,issues,file_count)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(tenant_id,app_api,version) DO UPDATE SET hash=EXCLUDED.hash,js=EXCLUDED.js,
      css=EXCLUDED.css,html=EXCLUDED.html,issues=EXCLUDED.issues,
      file_count=EXCLUDED.file_count,built_at=now()`,
    [options.tenantId, appApi, version, hash, bundled.js, bundled.css, html,
      JSON.stringify(issues.map(entry => entry.message)), files.length]);
  // The newest 10 builds stay: older rows and their folders go.
  await trimStandalone(deps.db, options.tenantId, appApi);
  if (!ownFolder) await rm(folder, { recursive: true, force: true }).catch(() => undefined);

  // The app record: a name, a label and nothing else. It has no pages of its own, so the app
  // uses its standalone build; permission "App:<APP>_GO" read follows this row.
  const updating = existingApps.some(app => app.apiName === appApi);
  const metadata = {
    apiName: appApi,
    label,
    description: 'Plain React version of ' + base + ', generated by Go.',
    brandColor: '#2453d6',
    navigationItems: [] as string[],
    navigationPageApiNames: [] as string[],
    navigationOrder: [] as Array<{ type: string; apiName: string }>,
    utilityItems: [] as string[],
    homePageApiName: ''
  };
  try {
    await deps.apps.saveMetadata(options.tenantId, appApi, metadata, updating);
  } catch (error) {
    throw new Error('The build was stored but the app "' + appApi + '" could not be saved: '
      + (error instanceof Error ? error.message : String(error)));
  }
  return { appApi, label, version, hash, fileCount: files.length, issues };
}
