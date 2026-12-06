/**
 * OneTill (../../onetill) is built into dist/onetill, so the server opens it at /onetill
 * on every tenant domain, with the same Une sign-in. Runs after build-web.mjs.
 */
import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const source=path.resolve(here,'../../onetill');
const out=path.join(here,'dist','onetill');
fs.rmSync(out,{recursive:true,force:true});
const result=await build({
 entryPoints:{app:path.join(source,'src','main.tsx')},
 // A new name for every version (index.html is never cached), so browsers never keep an old till.
 entryNames:'[name]-[hash]', metafile:true,
 outdir:out, bundle:true, splitting:true, format:'esm', minify:true, sourcemap:false,
 jsx:'automatic', target:'es2020', loader:{'.css':'css'},
 chunkNames:'chunks/[name]-[hash]',
 // React comes from the web app's own packages.
 nodePaths:[path.join(here,'node_modules'),path.resolve(here,'../../node_modules')],
 define:{'process.env.NODE_ENV':'"production"'},
 logLevel:'warning',
});
const outputs=Object.keys(result.metafile.outputs).map(file=>path.basename(file));
const js=outputs.find(file=>/^app-.*\.js$/.test(file)),css=outputs.find(file=>/^app-.*\.css$/.test(file));
if(!js)throw new Error('OneTill build made no app script');
fs.writeFileSync(path.join(out,'index.html'),`<!doctype html>
<html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">
<title>OneTill</title><base href="/onetill/">${css?`<link rel="stylesheet" href="${css}">`:''}</head>
<body><div id="root"></div><script type="module" src="${js}"></script></body></html>
`);
console.log('OneTill built: dist/onetill');
