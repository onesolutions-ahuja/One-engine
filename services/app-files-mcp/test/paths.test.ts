import assert from 'node:assert/strict';
import test from 'node:test';
import {assertAppPath, assertContent, globToRegExp, sha256, sliceContent} from '../src/files.js';

test('accepts normal app paths and nested folders', () => {
  assert.equal(assertAppPath('Home/Home.tsx'), 'Home/Home.tsx');
  assert.equal(assertAppPath('modules/Utils.ts'), 'modules/Utils.ts');
  assert.equal(assertAppPath('a/b/c/theme.css'), 'a/b/c/theme.css');
  assert.equal(assertAppPath('README.md'), 'README.md');
  assert.equal(assertAppPath('manifest.json'), 'manifest.json');
  assert.equal(assertAppPath('index.html'), 'index.html');
});

test('blocks every way out of the app folder', () => {
  for (const path of [
    '../secrets.ts',
    'Home/../../outside.ts',
    '..',
    './Home.tsx',
    'Home/./Home.tsx',
    '/etc/passwd',
    'C:/Windows/file.ts',
    'C:\\Windows\\file.ts',
    'Home\\Home.tsx',
    '',
    'Home//Home.tsx',
    '.hidden/file.ts',
    'Home/.env.ts'
  ]) {
    assert.throws(() => assertAppPath(path), /path|segment/, `expected ${JSON.stringify(path)} to be refused`);
  }
});

test('refuses file types outside the allow list', () => {
  assert.throws(() => assertAppPath('Home/Home.js'), /only .* files can be edited/);
  assert.throws(() => assertAppPath('Home/Home.exe'), /only .* files can be edited/);
  assert.throws(() => assertAppPath('Home/Home'), /only .* files can be edited/);
  // Upper case extensions are accepted; the check is on the type, not the spelling.
  assert.equal(assertAppPath('Home/Home.TSX'), 'Home/Home.TSX');
});

test('refuses control characters and over-long paths', () => {
  assert.throws(() => assertAppPath('Home/Home\u0000.tsx'), /control/);
  assert.throws(() => assertAppPath('a'.repeat(101) + '/x.ts'), /segment/);
  assert.throws(() => assertAppPath(`Home/${'b'.repeat(240)}.ts`), /path is longer/);
});

test('enforces the per-file size limit', () => {
  assert.equal(assertContent('abc', 3), 'abc');
  assert.throws(() => assertContent('abcd', 3), /limit is 3 bytes/);
});

test('sha256 is stable and sliceContent pages without losing the whole-file hash', () => {
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const content = 'line1\nline2\nline3';
  const slice = sliceContent(content, 6, 5);
  assert.equal(slice.text, 'line2');
  assert.equal(slice.nextOffset, 11);
  assert.equal(slice.truncated, true);
  assert.equal(slice.size, content.length);
  assert.equal(sliceContent(content, 0, 1000).truncated, false);
  assert.throws(() => sliceContent(content, 99, 1), /past the end/);
  assert.throws(() => sliceContent(content, -1, 1), /offset/);
});

test('glob matching stays inside app paths', () => {
  assert.equal(globToRegExp('**/*.css').test('Home/Home.css'), true);
  assert.equal(globToRegExp('**/*.css').test('Home/Home.tsx'), false);
  assert.equal(globToRegExp('Home/*').test('Home/Home.tsx'), true);
  assert.equal(globToRegExp('Home/*').test('Home/Sub/Home.tsx'), false);
  assert.equal(globToRegExp('*.json').test('manifest.json'), true);
});
