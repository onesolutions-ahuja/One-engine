import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

/**
 * `vite build` for the web app, with a wall in front of it.
 *
 * The web bundle must never reach server-only code: the Page Builder's code editor converts
 * formulas in the browser, so it imports the server's converter (pageCode.ts). When that file
 * reached script-sandbox.ts (isolated-vm, node:async_hooks) and legacy-isolate.ts, Vite silently
 * replaced every Node built-in with an empty stub — the build passed, and the app crashed in the
 * browser with "process is not defined". These two checks turn that silent substitution into a
 * failed build:
 *
 *  1. Vite printed "Module \"fs\" has been externalized for browser compatibility" — any such line
 *     fails the build, because it means the browser got a stub instead of the module.
 *  2. The built files must not contain isolated-vm, esbuild or node-gyp-build at all.
 */
const root=path.dirname(fileURLToPath(import.meta.url));
const require=createRequire(import.meta.url);
// vite's own bin, found through its package.json (its exports map need not expose bin/vite.js).
const viteDir=path.dirname(require.resolve('vite/package.json'));
const viteBin=path.join(viteDir,JSON.parse(fs.readFileSync(path.join(viteDir,'package.json'),'utf8')).bin.vite);

const output=[];
const child=spawn(process.execPath,[viteBin,'build'],{cwd:root,env:process.env,stdio:['ignore','pipe','pipe']});
for(const stream of [child.stdout,child.stderr])
 stream.setEncoding('utf8').on('data',chunk=>{output.push(chunk);process.stdout.write(chunk);});

const code=await new Promise((resolve,reject)=>{
 child.on('error',reject);
 child.on('close',resolve);
});
const log=output.join('');
if(code!==0){
 console.error('\nThe web build failed (vite exited '+code+').');
 process.exit(code||1);
}

const problems=[];

// 1. Vite's own warning: a Node module was replaced with an empty stub for the browser.
const externalized=[...log.matchAll(/^(.*(?:has been )?externalized for browser compatibility.*)$/gm)]
 .map(match=>match[1].trim());
if(externalized.length){
 problems.push(externalized.length+' module(s) were externalized for the browser (the browser '
  +'gets an empty stub, not the module):\n  '+externalized.join('\n  '));
}

// 2. The server-only packages must not be in the bundle at all.
const FORBIDDEN=['isolated-vm','node-gyp-build','esbuild'];
const dist=path.join(root,'dist');
const files=[];
const walk=(dir)=>{
 for(const item of fs.readdirSync(dir,{withFileTypes:true})){
  const full=path.join(dir,item.name);
  if(item.isDirectory())walk(full);
  else if(/\.(?:js|mjs|css|html)$/.test(item.name))files.push(full);
 }
};
walk(dist);
for(const file of files){
 const text=fs.readFileSync(file,'utf8');
 for(const name of FORBIDDEN){
  const at=text.indexOf(name);
  if(at<0)continue;
  const line=text.slice(0,at).split('\n').length;
  problems.push(path.relative(root,file)+':'+line+': the bundle contains "'+name+'"');
 }
}

if(problems.length){
 console.error('\nThe web bundle pulls in server-only code:\n- '+problems.join('\n- '));
 console.error('\nFix the import, do not silence this check: the browser has no Node built-ins, '
  +'so the app would crash at run time (e.g. "process is not defined").');
 process.exit(1);
}
console.log('Web bundle clean: no externalized module, no isolated-vm/esbuild/node-gyp-build.');
