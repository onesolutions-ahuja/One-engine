import {joinServerFiles,serverModuleJs} from './serverActions.js';

/** One page's server actions, as its page.server.ts declares them. */
export type ServerModules=Record<string,string>;
/** The page API name a page.server.ts declares (the key its actions are called by). */
export const declaredPage=/export const pageApi = ["']([A-Za-z0-9_.-]{1,120})["']/;
export const pageServerFiles=async(files:ReadonlyArray<{path:string;content:string}>):Promise<ServerModules>=>{
 const modules:ServerModules={};
 for(const file of files){
  if(!/^(pages|popups|prints)\/[^/]+\/[^/]+\.server\.ts$/.test(file.path))continue;
  const declared=declaredPage.exec(file.content);
  if(!declared)continue;
  // A page's tab server files join its own: ONE module per page, as the server runs it.
  const folder=file.path.slice(0,file.path.lastIndexOf('/')+1);
  const joined=joinServerFiles(file.content,module=>files.find(other=>other.path===folder+module)?.content);
  // Stored as plain JavaScript (the types stripped): the endpoint loads it as it is.
  try{
   modules[declared[1]!]=await serverModuleJs(joined);
  }catch(error){
   // The page that failed, not only "Transform failed with 3 errors".
   throw new Error('page.server.ts of '+declared[1]+': '+failureDetail(error));
  }
 }
 return modules;
};

/**
 * esbuild's own failure, as one line: what is wrong, where, and how many more of the same.
 * A build used to say only "Transform failed with 3 errors:", which names neither the page nor
 * the line, so nobody could fix it from App Studio.
 */
export function failureDetail(error:unknown):string{
 const failures=error&&typeof error==='object'
  ?(error as {errors?:ReadonlyArray<{text?:unknown;
   location?:{file?:unknown;line?:unknown}}>}).errors
  :undefined;
 const first=Array.isArray(failures)?failures[0]:undefined;
 if(!first)return '';
 const text=typeof first.text==='string'&&first.text.trim()
  ?first.text.trim().replace(/\s+/g,' '):'the build failed';
 const file=typeof first.location?.file==='string'?first.location.file:'';
 const line=Number(first.location?.line);
 const where=file&&file!=='<stdin>'?' ('+file+(Number.isFinite(line)?':'+line:'')+')'
  :Number.isFinite(line)?' (line '+line+')':'';
 const others=Array.isArray(failures)&&failures.length>1
  ?' (+'+(failures.length-1)+' more)':'';
 return text+where+others;
}
