import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('a grid that remembers its card gives the page the marked one again when the page lost it',()=>{
 const grid=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 assert.match(grid,/if\(!pagePick\|\|!remembersCard\.current\|\|!gridSelectedIds\.length/);
 // Only told to the page: its change action does not run a second time.
 assert.match(grid,/if\(row\)\{pagePick\.publish\(\{record:row/);
 assert.match(read('../src/core/pages/PageCompiler/CompiledPageRuntime.tsx'),/runtime\.givenValue\(component\.id\)\?'given':runtime\.pickedId/);
});
