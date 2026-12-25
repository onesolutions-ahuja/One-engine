import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// PublishGO publishes the GO app only; just the Publish button changes the normal live app.
test('PublishGO never makes the normal app live',()=>{
  const code=readFileSync(new URL('../src/core/builders/PageBuilder/editor/management/usePageManagement.tsx',import.meta.url),'utf8');
  const start=code.indexOf('const publishGoSteps=');
  const steps=code.slice(start,code.indexOf('const prepareAppVersion=',start));
  assert.ok(start>0&&steps.includes('/publish-go'));
  assert.doesNotMatch(steps,/makeVersionLive|publishAppVersion/);
  assert.match(steps,/prepareAppVersion\(true\)/);
  assert.match(code,/if\(errors\.length&&!go\)return/);
});
