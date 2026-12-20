// Build a generated tenant folder: generate -> gofmt -> go vet ->
// go build -> dart format -> dart analyze -> flutter build web.
// Reports each step timing. A missing tool is a clear failure for that
// step, never a silent pass (pass --skip-flutter / --skip-go to opt out
// explicitly). Usage:
//   node build.mjs <packageDir> <outDir> [--skip-go] [--skip-flutter]
// packageDir holds manifest.json, ui.json, functions.json, data.json,
// permissions.json (the converter output).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

export function writeFiles(files, outDir) {
  for (const [path, content] of files) {
    const target = join(outDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

function runStep(name, command, args, cwd, steps) {
  const started = Date.now();
  try {
    execFileSync(command, args, { cwd, stdio: 'pipe', encoding: 'utf8' });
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
  writeFiles(files, outDir);
  steps.push({ name: 'generate', ok: true, ms: Date.now() - started, files: files.size });
  if (!options.skipGo) {
    runStep('gofmt', options.gofmt ?? 'gofmt', ['-w', '.'], outDir, steps);
    runStep('go vet', options.go ?? 'go', ['vet', './...'], outDir, steps);
    runStep('go build', options.go ?? 'go', ['build', './...'], outDir, steps);
  }
  if (!options.skipFlutter) {
    const webDir = join(outDir, 'web');
    runStep('dart format', options.dart ?? 'dart', ['format', 'lib', 'smart_widgets/lib'], webDir, steps);
    runStep('flutter pub get', options.flutter ?? 'flutter', ['pub', 'get'], webDir, steps);
    runStep('dart analyze', options.dart ?? 'dart', ['analyze'], webDir, steps);
    runStep('flutter build web', options.flutter ?? 'flutter',
      ['build', 'web', '--release'], webDir, steps);
  }
  return { files, steps, totalMs: Date.now() - started };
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
