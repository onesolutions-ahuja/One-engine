import {resolve} from 'node:path';
import type {Plugin,UserConfig} from 'vite';
import live from './vite.config';

/**
 * The live UI built once more, for apps on the Go server (Publish GO). The same source files; only
 * its first file, its calls' address and how it reads its own address differ (src/go). The live
 * build (vite.config.ts) is not changed by this one.
 */
const config=live as UserConfig;

/** The places the lines in `define` cannot reach. When one changes, this build says so. */
const EDITS:Array<{file:string;from:string;to:string;times:number}>=[
 // A second window that is already open is moved by its own address, not through this window's.
 {file:'/PageRuntime/screenFormula.ts',from:'new URL(path,window.location.origin)',
  to:'new URL(window.__go.address(path),window.location.origin)',times:2},
 // The app's files are at its own address; the addresses it writes are the live app's.
 {file:'/Navigation/appRouting.ts',from:'import.meta.env?.BASE_URL',to:"'/'",times:2},
 // Pages and rows kept on the device: this app's own, never those the live app kept.
 {file:'/PageCompiler/localCopy.ts',from:"const DB='une-local-copy'",to:"const DB='une-local-copy-go'",times:1}
];
const edits:Plugin={name:'go-edits',enforce:'pre',
 transform(code,id){
  const edit=EDITS.find(item=>id.endsWith(item.file));
  if(!edit)return null;
  const parts=code.split(edit.from);
  if(parts.length!==edit.times+1)this.error(edit.file+' no longer has '+edit.times+' times '+edit.from+': update vite.go.config.ts');
  return parts.join(edit.to);
 }};

export default {
 ...config,
 root:resolve(import.meta.dirname,'go-ui'),
 // Relative: one build serves every app, each at its own address.
 base:'./',
 publicDir:false,
 plugins:[edits,...(config.plugins??[])],
 define:{...config.define,
  'import.meta.env.BASE_URL':'window.__go.files',
  'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api/go/ui'),
  'window.location.pathname':'window.__go.path',
  'window.location.assign':'window.__go.assign',
  'window.location.replace':'window.__go.replace'},
 build:{outDir:resolve(import.meta.dirname,'dist/go-ui'),emptyOutDir:true}
} satisfies UserConfig;
