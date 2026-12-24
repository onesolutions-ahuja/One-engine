#!/usr/bin/env node
// Live compare: the published app (/quidtill/) against its GO app
// (/quidtill_go/), both running on the real site, side by side.
//
// It signs in, picks a till, picks a name and types the PIN in both apps,
// then taps the same buttons in both and after every step notes:
//   - words on screen in one app but not the other (missing data, labels)
//   - how different the two pictures are
//   - lists that came back empty in GO, card counts in the published app
//   - server errors, failed calls and console errors
// The result is a report folder (index.html, report.json, summary.md).
//
// Logins come from the environment only (GitHub secrets), never from files:
//   QT_TEST_EMAIL, QT_TEST_PASSWORD, QT_TEST_PIN    required
//   QT_TEST_USER        name to pick on the PIN screen (default: first)
//   QT_TEST_TILL_WEB    till for the published app (default: first till)
//   QT_TEST_TILL_GO     till for GO (default: second till, else first)
//   QT_BASE             default https://unesolutions.co.uk
//   QT_APP              default quidtill
//   QT_MAX_TAPS         buttons tapped on the auto tour (default 40)
//   QT_JOURNEYS         JSON file of tap lists to run (default journeys.json)
//   QT_OUT              report folder (default live-compare-report)
//   QT_SIZE             screen size, default 1366x768
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const env = (name, fallback = '') => (process.env[name] ?? '').trim() || fallback;
const BASE = env('QT_BASE', 'https://unesolutions.co.uk').replace(/\/+$/, '');
const APP = env('QT_APP', 'quidtill');
const EMAIL = env('QT_TEST_EMAIL');
const PASSWORD = process.env.QT_TEST_PASSWORD ?? '';
const PIN = env('QT_TEST_PIN');
const USER = env('QT_TEST_USER');
const TILL = { web: env('QT_TEST_TILL_WEB'), go: env('QT_TEST_TILL_GO') };
const MAX_TAPS = Number(env('QT_MAX_TAPS', '40'));
const OUT = env('QT_OUT', 'live-compare-report');
const [WIDTH, HEIGHT] = env('QT_SIZE', '1366x768').split('x').map(Number);
const JOURNEYS = env('QT_JOURNEYS', join(HERE, 'journeys.json'));

if (!EMAIL || !PASSWORD || !PIN) {
  console.error('Set QT_TEST_EMAIL, QT_TEST_PASSWORD and QT_TEST_PIN (GitHub secrets).');
  process.exit(2);
}

// Taps the tour never makes: they leave the till, lose the sale or reach a
// card machine. Journeys can still make them on purpose.
const NEVER_TAP = /log ?out|sign ?out|lock|delete|remove|void|refund|close (day|till|shift|drawer)|end of day|z.?report|card|stripe|paypal|reset|clear all|cancel sale|backspace|hold to clear|^[0-9]$|^⌫$|^c$|^clear$/i;

mkdirSync(join(OUT, 'pics'), { recursive: true });
const report = { started: new Date().toISOString(), base: BASE, app: APP, size: [WIDTH, HEIGHT], steps: [], notes: [] };
const note = (text) => { console.log(`NOTE ${text}`); report.notes.push(text); };

// ---- one app in its own browser (its own device and till) -----------------
async function openApp(browser, kind) {
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, locale: 'en-GB', timezoneId: 'Europe/London' });
  const page = await context.newPage();
  const app = { kind, page, errors: [], lists: {} };
  page.on('console', (message) => {
    if (message.type() === 'error') app.errors.push(`console: ${message.text().slice(0, 300)}`);
  });
  page.on('pageerror', (error) => app.errors.push(`page error: ${String(error.message ?? error).slice(0, 300)}`));
  page.on('requestfailed', (request) => {
    const why = request.failure()?.errorText ?? '';
    if (!/ERR_ABORTED/.test(why)) app.errors.push(`failed call: ${request.method()} ${shortUrl(request.url())} ${why}`);
  });
  page.on('response', async (response) => {
    const url = response.url();
    if (!url.startsWith(BASE)) return;
    if (response.status() >= 400) app.errors.push(`server ${response.status()}: ${response.request().method()} ${shortUrl(url)}`);
    // GO page data: note each list's row count, so an empty grid shows up.
    if (kind === 'go' && /\/api\/go\/apps\/[^/]+\/pages\/[^/]+\/data$/.test(new URL(url).pathname) && response.ok()) {
      try {
        const body = await response.json();
        for (const [key, value] of Object.entries(body?.data ?? {})) {
          if (value && typeof value === 'object' && Array.isArray(value.Records)) app.lists[key] = value.Records.length;
        }
      } catch { /* not JSON */ }
    }
  });
  await signIn(page);
  if (kind === 'web') {
    await page.goto(`${BASE}/${APP}/`, { waitUntil: 'domcontentloaded' });
  } else {
    const tenantId = await goTenant(page);
    await context.addCookies([{ name: 'go_tenant', value: tenantId, url: BASE, sameSite: 'Lax', secure: BASE.startsWith('https') }]);
    await page.goto(`${BASE}/${APP}_go/?semantics=1`, { waitUntil: 'domcontentloaded' });
    await settle(page, 4000);
    await turnOnFlutterWords(page);
  }
  await settle(page, 3000);
  return app;
}

const shortUrl = (url) => url.replace(BASE, '').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '{id}').slice(0, 160);

async function signIn(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  const email = page.locator('input[type="email"], input[name*="email" i], input[autocomplete="username"]').first();
  await email.waitFor({ timeout: 30000 });
  await email.fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).first().click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 });
}

// Which tenant's GO build to open: the Apps menu's own list (the menu sets
// the same cookie when "Quidtill (GO)" is picked).
async function goTenant(page) {
  const listed = page.waitForResponse((response) => response.url().includes('/api/go-publish/apps') && response.ok(), { timeout: 30000 })
    .then((response) => response.json()).catch(() => null);
  await page.goto(`${BASE}/une/setup/home`, { waitUntil: 'domcontentloaded' });
  const body = await listed;
  const found = (body?.apps ?? []).find((item) => String(item.apiName).toLowerCase() === APP.toLowerCase());
  if (found?.tenantId) return found.tenantId;
  const fromMenu = await page.evaluate((app) => [...document.querySelectorAll('option')]
    .map((option) => option.value).find((value) => value.toLowerCase().startsWith('go:') && value.toLowerCase().endsWith(`:${app.toLowerCase()}`)), APP);
  if (fromMenu) return fromMenu.split(':')[1];
  throw new Error(`No GO version of ${APP} is published for this login`);
}

// Flutter draws on a canvas; its words and buttons are in the page only with
// semantics on (?semantics=1 in new builds, or the hidden "enable" button).
async function turnOnFlutterWords(page) {
  if (await flutterNodes(page) > 0) return;
  await page.evaluate(() => {
    const placeholder = document.querySelector('flt-semantics-placeholder');
    placeholder?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    placeholder?.click();
  });
  await page.waitForTimeout(1500);
  if (await flutterNodes(page) === 0) {
    note('GO shows no words to the test (needs a GO republish with this change). GO is compared by picture only.');
  }
}
const flutterNodes = (page) => page.evaluate(() => document.querySelectorAll('flt-semantics-host flt-semantics').length);

async function settle(page, extra = 800) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(extra);
}

// ---- what is on screen ------------------------------------------------------
async function screenWords(app) {
  const raw = await app.page.evaluate((kind) => {
    if (kind === 'web') return document.body.innerText;
    const host = document.querySelector('flt-semantics-host');
    if (!host) return '';
    const words = [];
    host.querySelectorAll('*').forEach((node) => {
      const label = node.getAttribute('aria-label');
      if (label) words.push(label);
      node.childNodes.forEach((child) => { if (child.nodeType === 3 && child.textContent.trim()) words.push(child.textContent); });
    });
    // Text boxes show what is typed.
    host.querySelectorAll('input, textarea').forEach((box) => { if (box.value) words.push(box.value); });
    return words.join('\n');
  }, app.kind);
  return new Set(raw.split(/\n+/).map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line && line.length < 200));
}

async function webCards(page) {
  return page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[role="region"][aria-label]')]
    .filter((region) => /card|list|grid|table/i.test(region.getAttribute('aria-label')))
    .map((region) => [region.getAttribute('aria-label'), region.querySelectorAll('[role="button"], button, [role="row"], tr').length])));
}

async function tappableNames(app) {
  if (app.kind === 'web') {
    return app.page.evaluate(() => [...document.querySelectorAll('button, [role="button"], [role="tab"], a[href]')]
      .filter((node) => node.offsetParent !== null && !node.disabled)
      .map((node) => (node.getAttribute('aria-label') || node.innerText || '').replace(/\s+/g, ' ').trim())
      .filter((name) => name && name.length <= 60));
  }
  return app.page.evaluate(() => [...document.querySelectorAll('flt-semantics-host [role="button"], flt-semantics-host [role="tab"]')]
    .map((node) => (node.getAttribute('aria-label') || node.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((name) => name && name.length <= 60));
}

function target(app, name, exact = false) {
  const page = app.page;
  const roles = ['button', 'tab', 'link'];
  return (async () => {
    for (const role of roles) {
      const found = page.getByRole(role, { name, exact }).first();
      if (await found.count() && await found.isVisible().catch(() => false)) return found;
    }
    const text = page.getByText(name, { exact }).first();
    if (await text.count() && await text.isVisible().catch(() => false)) return text;
    return null;
  })();
}

async function tap(app, name, exact = false) {
  const found = await target(app, name, exact);
  if (!found) return false;
  await found.click({ timeout: 5000 }).catch(() => found.click({ timeout: 5000, force: true }));
  return true;
}

// ---- till, name and PIN -----------------------------------------------------
async function unlock(app) {
  const done = { till: false, name: false, pin: false };
  for (let round = 0; round < 10; round += 1) {
    await settle(app.page, 1200);
    const words = [...await screenWords(app)].join('\n');
    if (!done.till && /which till is this/i.test(words)) {
      done.till = await pickTill(app, words);
      continue;
    }
    if (!done.name && /pick your name/i.test(words)) {
      done.name = USER ? await tap(app, USER) : await pickFirstName(app);
      if (!done.name) note(`${app.kind}: could not pick the name "${USER || '(first)'}"`);
      continue;
    }
    if (!done.pin && /pin/i.test(words) && await target(app, '1', true)) {
      for (const digit of PIN) {
        if (!await tap(app, digit, true)) { note(`${app.kind}: a PIN key is missing`); break; }
      }
      await tap(app, 'Sign in', true);
      done.pin = true;
      continue;
    }
    if (done.pin || !/pick your name|which till is this|enter your pin/i.test(words)) break;
  }
  if (!done.pin) note(`${app.kind}: the PIN was never asked for (already unlocked, or the screen looks different)`);
}

async function pickTill(app, words) {
  const wanted = TILL[app.kind];
  if (wanted) {
    if (await tap(app, wanted)) return true;
    note(`${app.kind}: till "${wanted}" not found`);
  }
  // Default: web takes the first till, GO the second, so they do not take each other over.
  const tills = (await tappableNames(app)).filter((name) => /till/i.test(name) && !/which till/i.test(name));
  const choice = tills[app.kind === 'go' && tills.length > 1 ? 1 : 0];
  if (choice && await tap(app, choice)) return true;
  if (/not now/i.test(words)) return tap(app, 'Not now');
  return false;
}

async function pickFirstName(app) {
  const names = (await tappableNames(app)).filter((name) => !/^[0-9]$|sign in|clear|backspace|till|⌫/i.test(name));
  return names.length ? tap(app, names[0]) : false;
}

// ---- one compared step ------------------------------------------------------
let stepNumber = 0;
async function compare(apps, label, didTap = { web: true, go: true }) {
  stepNumber += 1;
  const id = String(stepNumber).padStart(3, '0');
  await Promise.all([settle(apps.web.page), settle(apps.go.page)]);
  const [webPic, goPic] = await Promise.all([apps.web.page.screenshot(), apps.go.page.screenshot()]);
  writeFileSync(join(OUT, 'pics', `${id}-web.png`), webPic);
  writeFileSync(join(OUT, 'pics', `${id}-go.png`), goPic);
  const a = PNG.sync.read(webPic), b = PNG.sync.read(goPic);
  let picture = null;
  if (a.width === b.width && a.height === b.height) {
    const diff = new PNG({ width: a.width, height: a.height });
    const changed = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.15 });
    writeFileSync(join(OUT, 'pics', `${id}-diff.png`), PNG.sync.write(diff));
    picture = Math.round((changed / (a.width * a.height)) * 1000) / 10;
  }
  const [webWords, goWords] = await Promise.all([screenWords(apps.web), screenWords(apps.go)]);
  const goHasWords = goWords.size > 0;
  const step = {
    id, label, didTap,
    pictureDifferencePercent: picture,
    missingInGo: goHasWords ? [...webWords].filter((word) => !goWords.has(word)).slice(0, 80) : [],
    onlyInGo: goHasWords ? [...goWords].filter((word) => !webWords.has(word)).slice(0, 80) : [],
    webCards: await webCards(apps.web.page),
    goEmptyLists: Object.entries(apps.go.lists).filter(([, rows]) => rows === 0).map(([key]) => key),
    goListRows: { ...apps.go.lists },
    webErrors: apps.web.errors.splice(0),
    goErrors: apps.go.errors.splice(0),
  };
  report.steps.push(step);
  console.log(`${id} ${label}: picture ${picture ?? '?'}% different, ${step.missingInGo.length} missing in GO, `
    + `${step.webErrors.length}/${step.goErrors.length} errors (web/GO)`);
  writeReport();
  return step;
}

// ---- runs -------------------------------------------------------------------
async function tour(apps) {
  const seen = new Set();
  const names = [...new Set(await tappableNames(apps.web))].filter((name) => !NEVER_TAP.test(name));
  for (const name of names) {
    if (seen.size >= MAX_TAPS) break;
    if (seen.has(name)) continue;
    seen.add(name);
    const web = await tap(apps.web, name, true);
    if (!web) continue; // gone after an earlier tap
    const go = await tap(apps.go, name, true) || await tap(apps.go, name);
    if (!go) note(`GO has no button "${name}" where the published app has one`);
    await compare(apps, `tap "${name}"`, { web, go });
    // Close a pop-up the tap opened, in both.
    await Promise.all([apps.web.page.keyboard.press('Escape'), apps.go.page.keyboard.press('Escape')]);
  }
}

async function journeys(apps) {
  if (!existsSync(JOURNEYS)) return;
  const list = JSON.parse(readFileSync(JOURNEYS, 'utf8'));
  for (const journey of Array.isArray(list) ? list : []) {
    // Each journey starts from a fresh, unlocked app.
    await Promise.all([apps.web.page.reload(), apps.go.page.reload()]);
    await turnOnFlutterWords(apps.go.page);
    await Promise.all([unlock(apps.web), unlock(apps.go)]);
    await compare(apps, `${journey.name}: start`);
    for (const stepText of journey.steps ?? []) {
      const [kind, ...rest] = String(stepText).split(':');
      const value = rest.join(':');
      const didTap = { web: false, go: false };
      if (kind === 'tap') {
        didTap.web = await tap(apps.web, value);
        didTap.go = await tap(apps.go, value);
      } else if (kind === 'type') {
        await apps.web.page.keyboard.type(value);
        await apps.go.page.keyboard.type(value);
        didTap.web = didTap.go = true;
      } else if (kind === 'wait') {
        await Promise.all([apps.web.page.waitForTimeout(Number(value) || 1000), apps.go.page.waitForTimeout(Number(value) || 1000)]);
        didTap.web = didTap.go = true;
      }
      if (!didTap.web) note(`${journey.name}: published app has no "${value}"`);
      if (!didTap.go) note(`${journey.name}: GO has no "${value}"`);
      await compare(apps, `${journey.name}: ${stepText}`, didTap);
    }
  }
}

// ---- report -----------------------------------------------------------------
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function writeReport() {
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  const gaps = report.steps.filter((step) => step.missingInGo.length || step.goErrors.length || (step.pictureDifferencePercent ?? 0) > 5
    || !step.didTap.go || step.goEmptyLists.length);
  const summary = [
    `# QuidTill vs QuidTill GO`,
    `${report.steps.length} screens compared, ${gaps.length} with gaps.`,
    ...report.notes.map((text) => `- ${text}`),
    '',
    '| # | Step | Picture diff | Missing in GO | GO errors | Web errors |',
    '|---|---|---|---|---|---|',
    ...report.steps.map((step) => `| ${step.id} | ${step.label.replace(/\|/g, '/')} | ${step.pictureDifferencePercent ?? '?'}% | `
      + `${step.missingInGo.slice(0, 5).join(', ').replace(/\|/g, '/')}${step.missingInGo.length > 5 ? ` (+${step.missingInGo.length - 5})` : ''} | `
      + `${step.goErrors.length} | ${step.webErrors.length} |`),
  ].join('\n');
  writeFileSync(join(OUT, 'summary.md'), summary);
  const list = (title, items) => items.length ? `<h4>${esc(title)}</h4><ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : '';
  const html = `<!doctype html><meta charset="utf-8"><title>QuidTill vs GO</title>
<style>body{font:14px Inter,system-ui,sans-serif;margin:24px;color:#111}section{border-top:1px solid #ddd;padding:16px 0}
.pics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.pics img{width:100%;border:1px solid #ccc}
.bad{color:#b00020}h3{margin:0 0 8px}small{color:#666}</style>
<h1>QuidTill vs QuidTill GO</h1><p>${esc(report.started)} · ${esc(BASE)} · ${report.steps.length} screens</p>
${list('Notes', report.notes)}
${report.steps.map((step) => `<section id="s${step.id}"><h3>${step.id} · ${esc(step.label)}</h3>
<p>Picture difference: <b class="${(step.pictureDifferencePercent ?? 0) > 5 ? 'bad' : ''}">${step.pictureDifferencePercent ?? '?'}%</b>
${step.didTap.go ? '' : ' · <b class="bad">GO had nothing to tap</b>'}</p>
<div class="pics"><div><small>Published</small><img src="pics/${step.id}-web.png"></div>
<div><small>GO</small><img src="pics/${step.id}-go.png"></div>
<div><small>Difference</small><img src="pics/${step.id}-diff.png"></div></div>
${list('On screen in the published app, not in GO', step.missingInGo)}
${list('Only in GO', step.onlyInGo)}
${list('GO lists that came back empty', step.goEmptyLists)}
${list('Cards in the published app', Object.entries(step.webCards).map(([k, v]) => `${k}: ${v}`))}
${list('GO errors', step.goErrors)}${list('Published app errors', step.webErrors)}</section>`).join('')}`;
  writeFileSync(join(OUT, 'index.html'), html);
}

// ---- main -------------------------------------------------------------------
const browser = await chromium.launch();
let failed = false;
try {
  const [web, go] = await Promise.all([openApp(browser, 'web'), openApp(browser, 'go')]);
  const apps = { web, go };
  await compare(apps, 'start screen');
  await Promise.all([unlock(web), unlock(go)]);
  await compare(apps, 'after PIN');
  await tour(apps);
  await journeys(apps);
} catch (error) {
  failed = true;
  note(`stopped: ${String(error?.message ?? error).split('\n')[0]}`);
} finally {
  writeReport();
  await browser.close();
}
console.log(`Report: ${join(OUT, 'index.html')}`);
process.exit(failed ? 1 : 0);
