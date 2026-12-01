import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('switching to an app opens its start page, not the first menu page',()=>{
 const shell=readFileSync(new URL('../src/core/workspace/SetupShell/setupShellPresentation.tsx',import.meta.url),'utf8');
 assert.match(shell,/navigateRoute\(\{ kind: 'app-home', appId: selectedApp\.apiName \}\);/);
 assert.doesNotMatch(shell,/const firstPage = selectedApp\.navigationOrder\.find/);
});
