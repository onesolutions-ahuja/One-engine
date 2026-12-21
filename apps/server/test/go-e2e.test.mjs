// GO Publish end-to-end chain (sample package, fast): throwaway
// Postgres + platform schema + seed -> convert -> codegen + go build
// -> shared Go runtime -> app session -> page-data (not 503, expect
// 200). The chain itself lives in scripts/go-publish/e2e-local.mjs so
// it can also run by hand against a real export:
//   node scripts/go-publish/e2e-local.mjs --export <quidtill-export.json>
// Skips only when the tools are genuinely absent (no Go, and no
// Postgres binaries / DATABASE_URL); CI provides both, so it runs there.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const REPO = new URL('../../../', import.meta.url).pathname;
const SCRIPT = join(REPO, 'scripts/go-publish/e2e-local.mjs');

function tool(envName, candidates, fallback, args) {
  const command = process.env[envName]
    ?? candidates.find((path) => existsSync(path)) ?? fallback;
  try {
    execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' });
    return command;
  } catch {
    return null;
  }
}

test('go publish chain: postgres + convert + codegen + runtime + page-data',
  { timeout: 300_000 }, (t) => {
    const go = tool('GO_BIN', [join(homedir(), 'workspace/tools/go/bin/go')], 'go', ['version']);
    if (!go) { t.skip('go toolchain not available (set GO_BIN)'); return; }
    if (!process.env.DATABASE_URL) {
      const pgBin = process.env.PG_BIN_DIR
        ?? [join(homedir(), 'workspace/tools/postgres/bin')]
          .find((path) => existsSync(join(path, 'initdb')));
      const initdb = pgBin ? join(pgBin, 'initdb') : 'initdb';
      if (!tool('PG_INITDB', [initdb], 'initdb', ['--version'])) {
        t.skip('postgres binaries not available (set PG_BIN_DIR or DATABASE_URL)');
        return;
      }
    }
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: REPO, encoding: 'utf8', timeout: 280_000,
      env: { ...process.env, GO_BIN: go },
    });
    assert.equal(result.status, 0,
      `e2e chain failed:\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /PASS go-e2e sample/);
    assert.match(result.stdout, /page-data .* — 200/);
  });
