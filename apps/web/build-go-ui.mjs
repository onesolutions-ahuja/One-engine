import {copyFile,link,mkdir,readdir,readFile,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';
import {build} from 'vite';

/**
 * dist/go-ui: the live UI for apps on the Go server (vite.go.config.ts), with the files it reads
 * from the site (component renderers, icons, fonts), so a published version has all it needs.
 * It comes last. When it fails on a deploy the live site still goes out: only Publish GO then says
 * that it has no UI. On a pull request (or with --strict) it fails the build.
 */
const root=path.dirname(fileURLToPath(import.meta.url)),dist=path.join(root,'dist'),out=path.join(dist,'go-ui');
try{
 await build({configFile:path.join(root,'vite.go.config.ts'),logLevel:'warn'});
 /** The same file on the disk, not a second one. */
 const add=async name=>{
  const from=path.join(dist,name),to=path.join(out,name),info=await stat(from).catch(()=>null);
  if(!info)return;
  if(info.isDirectory()){for(const item of await readdir(from))await add(path.join(name,item));return;}
  await mkdir(path.dirname(to),{recursive:true});
  await link(from,to).catch(()=>copyFile(from,to));
 };
 for(const name of ['component-library','smart-icons','fonts','icon-180.png','icon-192.png','icon-512.png','icon-512-maskable.png',
  'manifest.webmanifest','metadrive-sw.js','une-solutions-logo.webp','une-solutions-animated.webp','component-sandbox.js'])await add(name);
 const zip=promisify(gzip);
 for(const item of await readdir(out,{withFileTypes:true,recursive:true})){
  if(!item.isFile()||!/\.(?:js|css|json|svg)$/.test(item.name))continue;
  const file=path.join(item.parentPath,item.name),content=await readFile(file);
  if(content.length>1400)await writeFile(file+'.gz',await zip(content,{level:9}));
 }
 console.log('GO app UI: dist/go-ui');
}catch(error){
 console.error('The GO app UI was not built; the live site is not affected.\n',error);
 if(process.argv.includes('--strict')||process.env.GITHUB_EVENT_NAME==='pull_request')process.exit(1);
}
