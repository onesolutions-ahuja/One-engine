import { readPageBuilderModules } from './helpers/builderSources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tabs = readFileSync(new URL('../src/core/builders/PageBuilder/PageManagerTabs.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/core/builders/PageBuilder/PageManagerTabs.css', import.meta.url), 'utf8');
const builder = readPageBuilderModules();

test('Page Builder uses Company Settings-style tab strips: Application first, then page type', () => {
  assert.match(tabs, /md-admin-tabstrip/);
  // Home, App and In-Screen pages are built per app (App Manager), not listed here.
  assert.match(tabs, /label: 'Record'/);
  assert.match(tabs, /label:'Print templates'/);
  for (const label of ['Home', 'App', 'In-Screen']) assert.doesNotMatch(tabs, new RegExp("label: '"+label+"'"));
  assert.ok(tabs.indexOf('label="Pages by application"')<tabs.indexOf('label="Page types"'));
  assert.match(tabs, /label="Pages by application"/);
  assert.match(tabs, /\{ value: 'all', label: 'All Apps' \}/);
  assert.match(tabs, /apps\.map\(item =>/);
  assert.match(tabs, /aria-selected=\{selected === tab\.value\}/);
  assert.match(tabs, /ArrowRight/);
  assert.match(tabs, /ArrowLeft/);
  assert.match(css, /page-manager-main-tabs > button\[aria-selected="true"\]/);
  assert.match(css, /page-manager-app-tabs > button\[aria-selected="true"\]/);
  assert.match(css, /var\(--md-surface/);
});
test('Application filter applies to every page type; popups belong to the apps that open them', () => {
  assert.doesNotMatch(builder, /pageListTypeTab !== 'App Page'/);
  assert.match(builder, /pageAppsWithPopups/);
  assert.match(builder, /pageListTypeTab, setPageListTypeTab\] = useState\('all'\)/);
  assert.match(builder, /<PageManagerTabs/);
  assert.match(builder, /pageListDeviceTab/);
  assert.doesNotMatch(builder, /className="page-manager-app-tabs" aria-label/);
});
