import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GoFile, GoIssue, GoPage, GoPropertyUse, GoRun } from './types.js';
import { goAppApi, issue } from './types.js';
import { drawnVariables, propertyReport, propertyReportMd } from './properties.js';
import { iconsTs, usedIcons } from './icons.js';
import { readGoInput, pagesByName, type GoInput } from './steps/1-read-file.js';
import { dataModules, resolveData, type GoSnapshot } from './steps/3-resolve-data.js';
import { preparePage, writePage, type GoLayoutRender } from './steps/6-write-tsx.js';
import { layoutSource, planLayouts } from './steps/7-layouts.js';
import { appShellSource, isPopup, routerSource } from './steps/8-router-popups.js';
import { serverRuntimeFiles } from './server-runtime.js';
import { projectFiles } from './steps/10-zip.js';
import { appTs, baseCss, dataTs, fitCanvasTsx, formulaTs, pageStateTs, settingsTs, typesTs } from './templates.js';

export type GoOptions = {
  /** The app the file was exported from, e.g. SMARTTILL: the new app is SMARTTILL_GO. */
  appApi: string;
  title?: string;
  /** Tenant values and records read from Une when the app is converted. */
  snapshot?: GoSnapshot;
};

/** Where the handwritten component files live, both from source and from a built server. */
function componentDirectory(): string {
  const here = new URL('./components/', import.meta.url);
  try {
    readFileSync(new URL('smart_text.tsx', here), 'utf8');
    return here.pathname.replace(/^\/([A-Za-z]:)/, '$1');
  } catch { /* not next to the built file: try the project folders */ }
  const candidates = [
    join(process.cwd(), 'src/go/components'),
    join(process.cwd(), 'apps/server/src/go/components'),
    join(process.cwd(), '..', '..', 'apps/server/src/go/components')
  ];
  for (const candidate of candidates) {
    try {
      readFileSync(join(candidate, 'smart_text.tsx'), 'utf8');
      return candidate;
    } catch { /* try the next place */ }
  }
  throw new Error('The component folder of Go is missing: expected apps/server/src/go/components.');
}

/** A file of the component folder, as it is copied into the app. */
export function componentFile(name: string): string {
  return readFileSync(join(componentDirectory(), name), 'utf8');
}

/** The component file of one library type, as it is copied into the app. */
export function componentSource(library: string): string {
  return componentFile(library + '.tsx');
}

/**
 * Go, end to end: read the file, build the trees, classify the data, convert the formulas,
 * the styles, the pages, the layouts and the router, then the plain Vite project.
 * Everything that could not be done is collected in `issues`; nothing throws for a bad page.
 */
export function runGo(raw: string | unknown, options: GoOptions): GoRun {
  const issues: GoIssue[] = [];
  const input: GoInput = readGoInput(raw);
  issues.push(...input.issues);
  const plan = resolveData(input, issues);
  const layouts = planLayouts(input);
  issues.push(...layouts.issues);

  const byName = pagesByName(input);
  const pageApis = [...byName.keys()];
  const first = input.pages[0]!;
  // The app's own name, else the name of its first page.
  const title = options.title || (input.app.label ? input.app.label + ' GO' : first.label) || options.appApi;

  const files: GoFile[] = [];
  const used = new Set<string>();
  for (const pageApi of pageApis) {
    const designs = byName.get(pageApi)!;
    const renders: GoLayoutRender[] = designs.map(page => preparePage(page, issues));
    const pageOutput = writePage(pageApi, renders, plan);
    files.push(...pageOutput.files);
    pageOutput.used.forEach(library => used.add(library));
    issues.push(...pageOutput.issues);
  }

  const firstDesignOf = (pageApi: string): GoPage => byName.get(pageApi)![0]!;
  const routerPages = pageApis.map(firstDesignOf);
  const base = goAppApi(options.appApi);
  files.push({ path: 'src/router.tsx', content: routerSource(routerPages, input.app.navigationOrder) });
  files.push({ path: 'src/lib/settings.ts', content: settingsTs(base, title, input.app, 0) });
  files.push({ path: 'src/lib/AppShell.tsx', content: appShellSource() });

  files.push({ path: 'src/layouts/pickLayout.ts', content: layoutSource() });
  files.push({ path: 'src/layouts/FitCanvas.tsx', content: fitCanvasTsx() });
  files.push({ path: 'src/lib/formula.ts', content: formulaTs() });
  files.push({ path: 'src/lib/types.ts', content: typesTs() });
  files.push({ path: 'src/lib/data.ts', content: dataTs() });
  files.push({ path: 'src/lib/app.ts', content: appTs() });
  files.push({ path: 'src/lib/usePageState.ts', content: pageStateTs() });
  const runtime = serverRuntimeFiles(base, options.appApi);
  files.push(...runtime.files);
  if (runtime.error) issues.push(issue('component.copy', 'ActionDevices', runtime.error));
  files.push({ path: 'src/styles/base.css', content: baseCss(input.app.brandColor) });
  files.push(...dataModules(plan, options.snapshot ?? {}, title));
  // Exactly the icons the design draws, copied from the builder's icon library: no icon package in the app.
  files.push({ path: 'src/components/icons.ts', content: iconsTs(componentFile('icons.ts'), usedIcons(input)) });
  // What every property of the design became, and the ones that do nothing. A look counts as drawn when the
  // stylesheet or one of the components this app uses reads its custom property.
  const sources: string[] = [baseCss(input.app.brandColor)];
  for (const library of used) {
    try { sources.push(componentSource(library)); } catch { /* reported below, where the file is copied */ }
  }
  const properties = propertyReport(input, drawnVariables(...sources));
  files.push({ path: 'PROPERTIES.md', content: propertyReportMd(properties) });

  for (const library of [...used].sort()) {
    try {
      files.push({ path: 'src/components/' + library + '.tsx', content: componentSource(library) });
    } catch (error) {
      issues.push(issue('component.copy', library,
        'The React file of ' + library + ' could not be read: ' + (error instanceof Error ? error.message : String(error))));
    }
  }

  const notes = [
    pageApis.length + ' page(s), ' + input.pages.length + ' layout(s), ' + used.size + ' component type(s).',
    'The app menu, the start page of each screen, the lock screen and the colour come from the app Settings in the file.',
    'The records of this app are a copy taken when it was generated; it does not write back to Une.',
    'Connectors (CALLOUT), email, PDFs, guest links, staff sign-in, printing and customer displays call the Une server (/api) and sign in the way Une apps do: open Une in the same browser first.',
    'Devices (cash drawer, printer) use Une\'s own ActionDevices code in src/lib/ActionDevices.ts.'
  ];
  for (const entry of plan.objects) {
    const count = options.snapshot?.objects?.[entry.apiName]?.length ?? 0;
    if (!count) issues.push(issue('data.empty', entry.apiName,
      'No records of ' + entry.apiName + ' were loaded, so the parts of the design that read it are empty.'));
  }
  const appApi = base;
  const all = projectFiles(appApi, title, files, notes);
  if (!all.some(file => file.path.startsWith('src/pages/'))) issues.push(issue('output.empty', appApi, 'No page file was written.'));
  return { files: all, issues, appApi, zipName: appApi + '_plain_react.zip', properties };
}

export { isPopup };
export type { GoFile, GoIssue, GoPropertyUse, GoRun } from './types.js';
export { zipProject } from './steps/10-zip.js';
