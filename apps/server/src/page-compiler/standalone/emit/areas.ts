/**
 * Where a page's files sit: the file tree is decided by the page's own data, never by a name.
 *
 *   pages/<page-name>/            a page of the app
 *   popups/<page-name>/           an in-screen page (opened over another)
 *   prints/<TemplateName>.tsx     a print template (its companions in prints/<template-name>/)
 *
 * Inside a page, a MultiPage's tab is a folder, a top-level container is a file (or a folder
 * when the page has no MultiPage), and a component's data hook and actions sit in the folder
 * of the area it is drawn in.
 */
import {posix} from 'node:path';

/** `smart_till_bill_print` -> `SmartTillBillPrint`: a valid identifier, starting with a letter. */
export function pascalOf(name:string):string{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>
  next?next.toUpperCase():'');
 const given=/^[A-Za-z_]/.test(clean)?clean:'N'+clean;
 return (given.charAt(0).toUpperCase()+given.slice(1))||'Page';
}

/** `smart_till_bill_print` / `SmartTill` -> `smart-till-bill-print` / `smart-till`. */
export function kebabOf(name:string):string{
 const text=String(name??'').replace(/([a-z0-9])([A-Z])/g,'$1-$2').replace(/[^A-Za-z0-9]+/g,'-')
  .replace(/^-+|-+$/g,'').toLowerCase();
 return text||'page';
}

/** The first of `base`, `base2`, `base3`… that `used` does not hold; it is added to `used`. */
export function uniqueName(base:string,used:Set<string>):string{
 let name=base,count=2;
 while(used.has(name))name=base+String(count++);
 used.add(name);
 return name;
}

export type PageKind='page'|'popup'|'print';

/** What kind of page a builder page is, from its type alone. */
export function pageKindOf(pageType:unknown):PageKind{
 const type=String(pageType??'').toLowerCase();
 if(type.includes('print'))return 'print';
 if(type.includes('in-screen')||type.includes('popup'))return 'popup';
 return 'page';
}

/** The folder, the files and the names of one page. Every path is from the app's root. */
export type PageLocation={
 kind:PageKind;
 /** Where its companions sit (state, data, server, css, areas). */
 dir:string;
 /** The page's own file: `pages/<page-name>/<PageName>Page.tsx`, or `prints/<TemplateName>.tsx`. */
 file:string;
 /** The module a router imports (the file without its extension). */
 module:string;
 pascal:string;kebab:string;
 /** The page's function name (`SmartTillBillingMpPage`, or the template's own name). */
 component:string;
};

export function pageLocation(kind:PageKind,apiName:string):PageLocation{
 const pascal=pascalOf(apiName),kebab=kebabOf(apiName);
 if(kind==='print')
  return {kind,dir:'prints/'+kebab,file:'prints/'+pascal+'.tsx',module:'prints/'+pascal,pascal,
   kebab,component:pascal};
 const root=kind==='popup'?'popups':'pages';
 return {kind,dir:root+'/'+kebab,file:root+'/'+kebab+'/'+pascal+'Page.tsx',
  module:root+'/'+kebab+'/'+pascal+'Page',pascal,kebab,component:pascal+'Page'};
}

/**
 * A file moved from one folder to another keeps its imports pointing at the same files: every
 * relative specifier is resolved from where the file was written, and written again from
 * where it now sits. Both folders are from the app's root.
 */
export function rerootImports(content:string,fromDir:string,toDir:string):string{
 if(fromDir===toDir)return content;
 const move=(spec:string):string=>{
  if(!spec.startsWith('.'))return spec;
  const target=posix.normalize(posix.join(fromDir,spec));
  let next=posix.relative(toDir||'.',target);
  if(!next.startsWith('.'))next='./'+next;
  return next;
 };
 return content
  .replace(/(from\s+)(["'])([^"']+)\2/g,(_m,head:string,quote:string,spec:string)=>
   head+quote+move(spec)+quote)
  .replace(/(import\s+)(["'])([^"']+)\2/g,(_m,head:string,quote:string,spec:string)=>
   head+quote+move(spec)+quote);
}

/** How many folders a path from the app's root is down (`pages/a` -> 2). */
export const depthOf=(dir:string):number=>dir?dir.split('/').filter(Boolean).length:0;

/** The path from a folder to the app's root: `pages/a` -> `../../`. */
export const rootFrom=(dir:string):string=>'../'.repeat(depthOf(dir));
