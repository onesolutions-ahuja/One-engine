import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { readPageSource } from './src/page-compiler/source/readPageSource.js';
import { compilePage } from './src/page-compiler/compilePage.js';
import { buildPageCode } from './src/page-compiler/code/pageCode.js';
import { generateStandaloneApp } from './src/page-compiler/standalone/standaloneApp.js';
const fixture = JSON.parse(fs.readFileSync('test/fixtures/apps/smarttill-real.json', 'utf8'));
const groups = new Map();
for (const row of fixture.rows) { const key = row.page_api + '|' + row.layout_variant; const files = groups.get(key) ?? {}; files[row.path] = row.content; groups.set(key, files); }
const pages = [];
for (const [key, files] of groups) { const [apiName, variant] = key.split('|'); const read = readPageSource(files, apiName); pages.push({ apiName, variant, page: read.page, pageCode: buildPageCode(compilePage(read.page, fixture.objects)) }); }
const app = generateStandaloneApp({ appApi: fixture.appApi, title: fixture.appApi, pages, objects: fixture.objects });
const out = 'C:/Users/cc/Desktop/logo/one-engine-final/.tmp-real-app';
fs.rmSync(out, { recursive: true, force: true });
for (const file of app.files) { const t = join(out, file.path); fs.mkdirSync(dirname(t), { recursive: true }); fs.writeFileSync(t, file.content); }
console.log('files', app.files.length);
