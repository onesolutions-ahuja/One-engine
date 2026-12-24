// The production server runs from dist-system/, not src/. GO Publish modules
// are plain .mjs that tsc does not emit, so the build must copy them; a
// missing copy crash-looped the live API (2026-12-20). This test builds the
// system bundle and imports the publish routes and server from dist-system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const serverDir = fileURLToPath(new URL('..', import.meta.url));
const dist = (path) => fileURLToPath(new URL(`../dist-system/${path}`, import.meta.url));

test('dist-system carries GO Publish modules and the server imports from it', async () => {
  execFileSync('npm', ['run', 'build:system'], { cwd: serverDir, stdio: 'pipe' });
  for (const file of ['go-converter/index.mjs', 'system-support/go-live-app.js',
    'system-support/go-publish-folder.js']) {
    assert.ok(existsSync(dist(file)), `${file} missing from dist-system`);
  }
  await import(pathToFileURL(dist('system-support/publish-go-routes.js')).href);
  await import(pathToFileURL(dist('system-support/server.js')).href);
});
