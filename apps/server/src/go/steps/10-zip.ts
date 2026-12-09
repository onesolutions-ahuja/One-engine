import { zipFiles } from '../../system-support/app-code-export.js';
import type { GoFile } from '../types.js';
import { indexHtml, mainTsx, packageJson, readme, tsconfigJson, viteConfig } from '../templates.js';

/**
 * Step 10: the plain Vite + React + TypeScript project.
 * package.json, index.html, tsconfig, vite.config, src/main.tsx and a README; the pages,
 * components, styles and data come from the steps before this one.
 */
export function projectFiles(appApi: string, title: string, files: GoFile[], notes: string[]): GoFile[] {
  const head: GoFile[] = [
    { path: 'package.json', content: packageJson(appApi, title) },
    { path: 'index.html', content: indexHtml(title) },
    { path: 'tsconfig.json', content: tsconfigJson() },
    { path: 'vite.config.ts', content: viteConfig() },
    { path: 'src/main.tsx', content: mainTsx() },
    { path: '.gitignore', content: 'node_modules\ndist\n.DS_Store\n' },
    { path: 'README.md', content: readme(appApi, title, notes) }
  ];
  return [...head, ...files].sort((a, b) => a.path.localeCompare(b.path));
}

/** The same files as one .zip (written by the platform's dependency-free zip writer). */
export function zipProject(files: readonly GoFile[]): Buffer {
  return zipFiles(files);
}
