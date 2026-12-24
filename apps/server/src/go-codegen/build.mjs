// Build a generated tenant folder: generate -> gofmt -> go vet ->
// go build -> dart format -> dart analyze -> flutter build web.
// Reports each step timing. A missing tool is a clear failure for that
// step, never a silent pass (pass --skip-flutter / --skip-go to opt out
// explicitly). Usage:
//   node build.mjs <packageDir> <outDir> [--skip-go] [--skip-flutter]
// packageDir holds manifest.json, ui.json, functions.json, data.json,
// permissions.json (the converter output).
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from './index.mjs';

export function readPackage(packageDir) {
  const read = (name) => JSON.parse(readFileSync(join(packageDir, name), 'utf8'));
  return {
    manifest: read('manifest.json'),
    ui: read('ui.json'),
    functions: read('functions.json'),
    data: read('data.json'),
    permissions: read('permissions.json'),
  };
}

// Write only files whose content changed, so republish rebuilds only
// what changed (Go/Dart/Flutter caches key off file mtimes).
// Returns the changed paths.
export function writeFiles(files, outDir) {
  // Hash cache: gofmt/dart format rewrite files on disk, so compare
  // against the last generated hash, not the formatted content.
  const cachePath = join(outDir, '.codegen-hashes.json');
  let hashes = {};
  try { hashes = JSON.parse(readFileSync(cachePath, 'utf8')); } catch { /* first build */ }
  const changed = [];
  const nextHashes = {};
  for (const [path, content] of files) {
    const hash = createHash('sha256').update(content).digest('hex');
    nextHashes[path] = hash;
    const target = join(outDir, path);
    if (hashes[path] === hash && existsSync(target)) continue;
    let current = null;
    try { current = readFileSync(target, 'utf8'); } catch { /* new file */ }
    if (current === content) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    changed.push(path);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(cachePath, JSON.stringify(nextHashes));
  return changed;
}

function runStep(name, command, args, cwd, steps) {
  const started = Date.now();
  try {
    execFileSync(command, args, {
      cwd, stdio: 'pipe', encoding: 'utf8',
      env: {
        ...process.env,
        GOCACHE: process.env.GOCACHE ?? join(cwd, '..', '.go-cache'),
        GOTMPDIR: process.env.GOTMPDIR ?? join(cwd, '..', '.go-tmp'),
      },
    });
    steps.push({ name, ok: true, ms: Date.now() - started });
  } catch (error) {
    const ms = Date.now() - started;
    const detail = error.code === 'ENOENT'
      ? `${command} not found on PATH`
      : String(error.stdout ?? '') + String(error.stderr ?? '');
    steps.push({ name, ok: false, ms, detail: detail.trim().slice(0, 4000) });
    throw Object.assign(new Error(`${name} failed: ${detail.trim().slice(0, 500)}`), { steps });
  }
}

export function buildApp(pkg, outDir, options = {}) {
  const steps = [];
  const started = Date.now();
  const files = generate(pkg, options);
  const changed = writeFiles(files, outDir);
  steps.push({
    name: 'generate', ok: true, ms: Date.now() - started,
    files: files.size, changed: changed.length,
  });
  if (!options.skipGo) {
    const changedGo = changed.filter((path) => path.endsWith('.go'));
    if (changedGo.length) {
      runStep('gofmt', options.gofmt ?? 'gofmt', ['-w', ...changedGo], outDir, steps);
    } else {
      steps.push({ name: 'gofmt (cached)', ok: true, ms: 0 });
    }
    runStep('go vet', options.go ?? 'go', ['vet', './...'], outDir, steps);
    runStep('go build', options.go ?? 'go', ['build', './...'], outDir, steps);
  }
  if (!options.skipFlutter) {
    const webDir = join(outDir, 'web');
    const changedDart = changed.filter((path) => path.endsWith('.dart'))
      .map((path) => path.replace(/^web\//, ''));
    if (changedDart.length) {
      runStep('dart format', options.dart ?? 'dart', ['format', ...changedDart], webDir, steps);
    } else {
      steps.push({ name: 'dart format (cached)', ok: true, ms: 0 });
    }
    runStep('setup flutter assets', process.execPath,
      [join(dirname(fileURLToPath(import.meta.url)), '../../../flutter/tool/setup_assets.mjs')],
      outDir, steps);
    const pubspecChanged = changed.some((path) => path.endsWith('pubspec.yaml'));
    if (pubspecChanged || !existsSync(join(webDir, '.dart_tool', 'package_config.json'))) {
      runStep('flutter pub get', options.flutter ?? 'flutter', ['pub', 'get'], webDir, steps);
    } else {
      steps.push({ name: 'flutter pub get (cached)', ok: true, ms: 0 });
    }
    runStep('dart analyze', options.dart ?? 'dart', ['analyze'], webDir, steps);
    runStep('flutter build web', options.flutter ?? 'flutter',
      ['build', 'web', '--release'], webDir, steps);
  }
  return { files, steps, totalMs: Date.now() - started };
}

// Async build of an already-written generated folder (publish pipeline):
// go vet/build + dart analyze + flutter build web, every child process
// at low CPU/IO priority (nice/ionice) so live traffic wins. Resolves
// {steps,totalMs}; rejects with error.steps on the first failure.
export async function buildGenerated(dir, options = {}) {
  const steps = [];
  const started = Date.now();
  // Go refuses a GOTMPDIR/GOCACHE that does not exist yet.
  const goCache = process.env.GOCACHE ?? join(dir, '..', '.go-cache');
  const goTmp = process.env.GOTMPDIR ?? join(dir, '..', '.go-tmp');
  mkdirSync(goCache, { recursive: true });
  mkdirSync(goTmp, { recursive: true });
  const run = (name, command, args, cwd) => new Promise((resolve, reject) => {
    const stepStarted = Date.now();
    const wrapped = options.lowPriority === false
      ? [command, args]
      : ['nice', ['-n', '19', 'ionice', '-c', '3', command, ...args]];
    execFile(wrapped[0], wrapped[1], {
      cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        GOCACHE: goCache,
        GOTMPDIR: goTmp,
        // Let go fill go.sum/download modules for this folder only.
        GOFLAGS: process.env.GOFLAGS ?? '-mod=mod',
        // The API's own HOME may be read-only (systemd ProtectHome);
        // Flutter/Dart keep config and caches under HOME.
        ...(process.env.GO_PUBLISH_BUILD_HOME
          ? { HOME: process.env.GO_PUBLISH_BUILD_HOME } : {}),
      },
    }, (error, stdout, stderr) => {
      const ms = Date.now() - stepStarted;
      if (!error) { steps.push({ name, ok: true, ms }); resolve(); return; }
      const detail = error.code === 'ENOENT'
        ? `${wrapped[0]} not found on PATH`
        : `${stdout ?? ''}${stderr ?? ''}`.trim().slice(0, 4000);
      steps.push({ name, ok: false, ms, detail });
      reject(Object.assign(
        new Error(`${name} failed: ${detail.slice(0, 500)}`), { steps }));
    });
  });
  // The live server runs the package itself, not this generated Go code, and
  // `flutter build web` finds every real Dart error: these three only add a
  // note to the report, they never stop the app.
  const check = (...args) => run(...args).catch(() => undefined);
  if (!options.skipGo && existsSync(join(dir, 'go.mod'))) {
    await check('go vet', options.go ?? 'go', ['vet', './...'], dir);
    await check('go build', options.go ?? 'go', ['build', './...'], dir);
  }
  if (!options.skipFlutter) {
    const webDir = join(dir, 'web');
    // Assets: publish copies the real smart_widgets (with paypal.png)
    // into this folder; setup_assets would write into the read-only
    // release folder, so it is not run here.
    if (!existsSync(join(webDir, 'smart_widgets', 'assets', 'paypal.png'))) {
      await run('setup flutter assets', process.execPath,
        [join(dirname(fileURLToPath(import.meta.url)),
          '../../../flutter/tool/setup_assets.mjs')], webDir);
    }
    if (!existsSync(join(webDir, '.dart_tool', 'package_config.json'))) {
      await run('flutter pub get', options.flutter ?? 'flutter', ['pub', 'get'], webDir);
    }
    await check('dart analyze', options.dart ?? 'dart', ['analyze'], webDir);
    await run('flutter build web', options.flutter ?? 'flutter',
      ['build', 'web', '--release'], webDir);
  }
  return { steps, totalMs: Date.now() - started };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const [packageDir, outDir, ...flags] = process.argv.slice(2);
  if (!packageDir || !outDir) {
    console.error('usage: node build.mjs <packageDir> <outDir> [--skip-go] [--skip-flutter]');
    process.exit(2);
  }
  try {
    const { steps, totalMs } = buildApp(readPackage(packageDir), outDir, {
      skipGo: flags.includes('--skip-go'),
      skipFlutter: flags.includes('--skip-flutter'),
    });
    for (const step of steps) console.log(`${step.name}: ok (${step.ms}ms)`);
    console.log(`total: ${totalMs}ms`);
  } catch (error) {
    for (const step of error.steps ?? []) {
      console.log(`${step.name}: ${step.ok ? 'ok' : 'FAILED'} (${step.ms}ms)`);
      if (step.detail) console.log(step.detail);
    }
    console.error(error.message);
    process.exit(1);
  }
}
