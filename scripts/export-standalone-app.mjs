#!/usr/bin/env node
/**
 * Write the Une converter's plain output: a React + TypeScript app with no Une packages.
 *
 *   node --import tsx scripts/export-standalone-app.mjs pages.json ./out/shop
 *   node --import tsx scripts/export-standalone-app.mjs part1.json part2.json ./out/shop
 *
 * Several files are read and merged (a database dump cut by a size limit comes in parts).
 *
 * Two inputs:
 *  1. A page spec: { "appApi": "shop", "title": "Shop", "objects": [ … ],
 *       "pages": [ { "apiName": "shop_front", "variant": "Desktop", "page": { …components… } } ] }
 *  2. The page code a tenant's database holds (one row per file):
 *       [ { "page_api": "shop_front", "layout_variant": "Desktop",
 *           "path": "shop_front.tsx", "content": "…" }, … ]
 *  3. App Studio's download, the app's saved version (its converter input):
 *       { "app": { …settings… }, "<pageApi>.<Layout>": { …components… }, … }
 *     The "app" settings are not read here: the pages are.
 *     Every variant of every page is read back (readPageSource), so a formula that only
 *     fails on one variant is still reported.
 *
 * A page with several layouts is written as pages/<page>/<layout>/ plus a page.tsx that
 * picks the one that fits the screen width.
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compilePage } from '../apps/server/src/page-compiler/compilePage.ts';
import { buildPageCode } from '../apps/server/src/page-compiler/code/pageCode.ts';
import { readPageSource } from '../apps/server/src/page-compiler/source/readPageSource.ts';
import { generateStandaloneApp } from '../apps/server/src/page-compiler/standalone/standaloneApp.ts';

const args = process.argv.slice(2);
if (args.length < 2) {
  console.error('usage: node --import tsx scripts/export-standalone-app.mjs '
    + '<pages.json|page-code.json> [more.json …] <output folder>');
  process.exit(2);
}
const target = args.pop();

/**
 * One file: the page code rows it holds, and where it stopped when it was cut at a size limit.
 * A whole file is JSON; a cut file is read row by row, keeping the rows that are complete.
 */
function readRows(text) {
  try {
    const parsed = JSON.parse(text);
    return { rows: Array.isArray(parsed) ? parsed : [], spec: Array.isArray(parsed) ? null : parsed,
      cut: null };
  } catch (error) {
    const rows = [];
    let depth = 0, start = -1, inString = false, escaped = false;
    for (let at = 0; at < text.length; at++) {
      const character = text[at];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') inString = true;
      else if (character === '{') { if (!depth++) start = at; }
      else if (character === '}' && depth && !--depth && start >= 0) {
        try { rows.push(JSON.parse(text.slice(start, at + 1))); } catch { /* not a whole row */ }
        start = -1;
      }
    }
    if (!rows.length) throw error;
    const left = start >= 0 ? text.slice(start) : '';
    const field = (name) => new RegExp('"' + name + '"\\s*:\\s*"([^"]*)"').exec(left)?.[1] ?? '';
    return { rows, spec: null, cut: { bytes: Buffer.byteLength(text),
      page: field('page_api'), variant: field('layout_variant'), inRow: left.length > 0 } };
  }
}

const specs = [];
const merged = new Map();
const cuts = [];
let files = 0;
for (const source of args) {
  const read = readRows(await readFile(source, 'utf8'));
  files++;
  if (read.spec) specs.push(read.spec);
  for (const row of read.rows) {
    if (!row || typeof row.path !== 'string' || typeof row.content !== 'string') continue;
    // The same row in two parts of a dump: taken once.
    const key = [row.page_api, row.layout_variant, row.path].join('|');
    if (!merged.has(key)) merged.set(key, row);
  }
  if (read.cut) cuts.push({ source, ...read.cut });
}
const spec = specs[0] ?? {};
// An older App Studio download was one object { appApi, rows, printTemplates, missingPrintTemplates },
// or the rows array itself. Both are read here.
if (!merged.size && Array.isArray(spec?.rows)) {
  for (const row of spec.rows) {
    if (!row || typeof row.path !== 'string' || typeof row.content !== 'string') continue;
    const key = [row.page_api, row.layout_variant, row.path].join('|');
    if (!merged.has(key)) merged.set(key, row);
  }
}
const rows = [...merged.values()];
const objects = Array.isArray(spec?.objects) ? spec.objects : [];
// The templates the app prints that this tenant has no published code for.
const missingTemplates = Array.isArray(spec?.missingPrintTemplates)
  ? spec.missingPrintTemplates.map(String) : [];
if (Array.isArray(spec?.printTemplates))
  console.log('print templates in this download: ' + spec.printTemplates.join(', '));

const asPage = (apiName, variant, page) => ({
  apiName: String(apiName ?? page?.apiName ?? 'page'),
  variant: String(variant ?? 'Desktop'),
  page,
  pageCode: buildPageCode(compilePage(page, objects)),
});

/** The page code a tenant's database holds: one row per file, grouped back per screen. */
function fromCodeRows(all) {
  const screens = new Map();
  for (const row of all) {
    const apiName = String(row.page_api ?? '');
    if (!apiName) continue;
    const variant = String(row.layout_variant ?? 'Desktop');
    const key = apiName + '|' + variant;
    const screen = screens.get(key) ?? { apiName, variant, files: {} };
    screen.files[row.path] = row.content;
    screens.set(key, screen);
  }
  return [...screens.values()].map(screen => {
    const read = readPageSource(screen.files, screen.apiName);
    return { ...asPage(screen.apiName, screen.variant, read.page), issues: read.issues };
  });
}

const asSpecPages = (all) => (Array.isArray(all?.pages) ? all.pages : [])
  .map(page => asPage(page.apiName ?? page.page?.apiName, page.variant, page.page));

/** App Studio's download: "app" settings plus one object keyed "<pageApi>.<Layout>", each a page design. */
const asKeyedPages = (all) => Object.entries(all ?? {}).flatMap(([key, page]) => {
  const match = /^([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/.exec(key);
  return match && page && typeof page === 'object' && Array.isArray(page.components)
    ? [asPage(match[1], match[2], page)] : [];
});

const specPages = asSpecPages(spec);
const pages = rows.length ? fromCodeRows(rows) : specPages.length ? specPages : asKeyedPages(spec);
if (!pages.length) {
  console.error('No page found: expected "pages" or an array of page code rows');
  process.exit(2);
}

const app = generateStandaloneApp({
  appApi: String(spec?.appApi ?? 'app'),
  title: spec?.title,
  pages,
  objects,
});
// One line per missing template: the download knows why it is missing, so its message wins.
const repeated = missingTemplates.map(missing => 'PRINT ' + missing + ': no page of that name');
app.issues = app.issues.filter(issue => !repeated.some(text => issue.startsWith(text)));
for (const missing of missingTemplates)
  app.issues.push('PRINT ' + missing + ': no published code in this company, so it cannot print');

/** Clear the old output, keeping node_modules so a second run needs no install. */
async function clean() {
  let entries;
  try { entries = await readdir(target, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'package-lock.json') continue;
    await rm(path.join(target, entry.name), { recursive: true, force: true });
  }
}
await clean();
for (const file of app.files) {
  const filePath = path.join(target, file.path);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, file.content, 'utf8');
}

const layouts = new Set(pages.map(page => page.apiName + ' / ' + page.variant));
const pageNames = new Set(pages.map(page => page.apiName));
const filesPerLayout = new Map();
for (const row of rows) {
  const key = row.page_api + ' / ' + row.layout_variant;
  filesPerLayout.set(key, (filesPerLayout.get(key) ?? 0) + 1);
}
console.log(`wrote ${app.files.length} files to ${target}`);
console.log(`read ${rows.length} row(s) from ${files} file(s): ${layouts.size} variant(s) of `
  + `${pageNames.size} page(s)`);
for (const layout of [...layouts]) console.log(`  ${layout} (${filesPerLayout.get(layout) ?? 0} files)`);

for (const cut of cuts) {
  console.log('\nINCOMPLETE: ' + cut.source + ' stops at ' + cut.bytes.toLocaleString('en-GB')
    + ' bytes (a size limit), so the rest of the dump is not here.');
  if (cut.page) console.log('  the cut is inside ' + cut.page
    + (cut.variant ? ' / ' + cut.variant : '') + (cut.inRow ? ' (that row is lost)' : ''));
  console.log('  ' + (rows.length ? layouts.size : 0)
    + ' variant(s) were read: anything after the cut is missing. Give the rest of the file '
    + '(or the whole dump split into parts) and run this again with every part.');
}

console.log('');
for (const note of app.notes) console.log('note: ' + note);
if (app.issues.length) {
  console.log(`\n${app.issues.length} formula(s) not converted:`);
  for (const issue of app.issues) console.log('  ' + issue);
  // One line per reason, so the same unsupported formula is counted once.
  const byReason = new Map();
  for (const issue of app.issues) {
    const reason = issue.split(': ').slice(2).join(': ') || issue;
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  }
  console.log('\nby reason:');
  for (const [reason, count] of [...byReason].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
    console.log(`  ${count}x ${reason}`);
} else {
  console.log('no formula was left unconverted');
}
// A cut dump is a report, not a finished export: the shell must be able to see that.
if (cuts.length) process.exitCode = 1;
