import {existsSync} from 'node:fs';
import {mkdir,readFile,readdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';

/**
 * Where Publish GO keeps apps. Files only; nothing of an app is in the database:
 *
 *   <GO_PUBLISH_ROOT>/tenants/<tenant>/apps/<app>/current.json        the live version
 *   <GO_PUBLISH_ROOT>/tenants/<tenant>/apps/<app>/versions/<n>/       one whole app
 *       ui/functions/data/permissions/manifest.json     what the Go server runs
 *       live/, live.json   the pages, as the live UI asks for them
 *       assets/   pictures     web/   what the browser opens (the live UI)
 *       source.json   the app version and the page versions it was made from
 *
 * A version is made in versions/.building-<n> and renamed when it is complete, so the Go server
 * never sees half an app and a failed build leaves nothing behind.
 */
export const GO_KEEP_VERSIONS=7;
const SAFE_ID=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const BUILDING=/^\.building-(\d+)$/;
/** A build that never finished (the server stopped) is cleared after this. */
const ABANDONED_MS=60*60_000;

export function goPublishRoot(env:NodeJS.ProcessEnv=process.env):string|null{
 const configured=String(env.GO_PUBLISH_ROOT??'').trim();
 if(!configured)return null;
 return isAbsolute(configured)?configured:resolve(configured);
}

export type GoCurrent={version:number;appApi:string;tenantId:string;appId:string;appVersion:number|null;builtAt:string;builtBy?:string;
 /** Set when an earlier version was put back. */
 restoredAt?:string;restoredBy?:string};

/** What a version was made from; versions published before this was recorded have none. */
export type GoSource={appVersion:number|null;pages:Array<{page:string;layout:string;version:number}>;builtBy?:string};
export const GO_SOURCE_FILE='source.json';
/** Versions of a GO app that was uninstalled (see stop). */
const UNINSTALLED='uninstalled';

export class GoAppFolder{
 readonly dir:string;
 constructor(root:string,tenantId:string,appId:string){
  if(!SAFE_ID.test(tenantId)||!SAFE_ID.test(appId))throw new Error('The tenant or app id cannot be a folder name');
  this.dir=join(root,'tenants',tenantId,'apps',appId);
 }
 versionDir(version:number):string{return join(this.dir,'versions',String(version));}
 private buildingDir(version:number):string{return join(this.dir,'versions','.building-'+version);}

 private async entries():Promise<string[]>{
  return readdir(join(this.dir,'versions')).catch(error=>{
   if((error as {code?:string}).code==='ENOENT')return [];
   throw error;
  });
 }
 /** Finished versions, oldest first. */
 async versions():Promise<number[]>{
  return (await this.entries()).filter(name=>/^[1-9]\d*$/.test(name)).map(Number).sort((a,b)=>a-b);
 }
 async current():Promise<GoCurrent|null>{
  try{return JSON.parse(await readFile(join(this.dir,'current.json'),'utf8')) as GoCurrent;}
  catch{return null;}
 }
 /**
  * The next version's own folder. It is the published app version when that is ahead of every
  * version here, else one more than the newest: a version is never written twice, also not by two
  * publishes at once (making the folder fails for the second, which takes the next number).
  */
 async reserve(appVersion?:number):Promise<number>{
  await mkdir(join(this.dir,'versions'),{recursive:true});
  for(let attempt=0;attempt<20;attempt++){
   const taken=[(await this.current())?.version??0];
   for(const name of await this.entries()){
    const building=BUILDING.exec(name);
    if(building){
     const at=join(this.dir,'versions',name);
     const age=Date.now()-await stat(at).then(info=>info.mtimeMs,()=>Date.now());
     if(age>ABANDONED_MS){await rm(at,{recursive:true,force:true});continue;}
    }
    const number=Number(building?.[1]??name);
    if(Number.isInteger(number))taken.push(number);
   }
   for(const name of await readdir(join(this.dir,UNINSTALLED)).catch(missing)??[])
    if(/^[1-9]\d*$/.test(name))taken.push(Number(name));
   const version=Math.max(appVersion??1,Math.max(...taken)+1);
   try{await mkdir(this.buildingDir(version));return version;}
   catch(error){if((error as {code?:string}).code!=='EEXIST')throw error;}
  }
  throw new Error('Another publish of this app is running. Try again in a minute.');
 }
 /** Write one file of a version that is being made; its path never leaves that folder. */
 async write(version:number,path:string,content:string|Buffer):Promise<void>{
  const root=this.buildingDir(version),target=resolve(root,path);
  if(!target.startsWith(root+sep))throw new Error('Unsafe file path in the app: '+path);
  await mkdir(dirname(target),{recursive:true});
  await writeFile(target,content);
 }
 building(version:number,...path:string[]):string{return join(this.buildingDir(version),...path);}
 async discard(version:number):Promise<void>{await rm(this.buildingDir(version),{recursive:true,force:true});}

 /** The version is complete: it gets its place, goes live, and only the newest 7 stay. */
 async finish(version:number,current:GoCurrent):Promise<number[]>{
  await rename(this.buildingDir(version),this.versionDir(version));
  await this.run(current);
  const old=(await this.versions()).slice(0,-GO_KEEP_VERSIONS).filter(item=>item!==version);
  for(const item of old)await rm(this.versionDir(item),{recursive:true,force:true});
  return old;
 }
 /** From now on the Go server runs this version. */
 private async run(next:GoCurrent):Promise<void>{
  // The version it takes the place of may be known by current.json alone: that is written down first.
  const last=await this.current();
  if(last&&last.version!==next.version)try{
   const file=join(this.versionDir(last.version),GO_SOURCE_FILE),source=existsSync(file)?null:await this.source(last.version,last);
   if(source)await writeFile(file,JSON.stringify(source));
  }catch(error){console.error('The source of GO version '+last.version+' could not be kept',error);}
  const pointer=join(this.dir,'current.json');
  await writeFile(pointer+'.tmp',JSON.stringify(next));
  await rename(pointer+'.tmp',pointer);
 }
 /** The versions people can go back to, newest first: the newest 7, and the running one if it is older. */
 async listed(current:GoCurrent):Promise<number[]>{
  const all=(await this.versions()).reverse();
  return all.filter((version,index)=>index<GO_KEEP_VERSIONS||version===current.version);
 }
 /** What a version was made from, or null when that cannot be said for certain. Never guesses. */
 async source(version:number,current:GoCurrent):Promise<GoSource|null>{
  const source=await json<GoSource>(join(this.versionDir(version),GO_SOURCE_FILE));
  if(source||version!==current.version||!Number.isInteger(current.appVersion))return source;
  // An older version: current.json names its source, unless it was edited to an earlier version since.
  const finished=await this.finishedAt(version);
  return finished&&Math.abs(Date.parse(current.builtAt)-finished.getTime())<60_000
   ?{appVersion:current.appVersion,pages:[],...(current.builtBy?{builtBy:current.builtBy}:{})}:null;
 }
 async finishedAt(version:number):Promise<Date|null>{
  return stat(join(this.versionDir(version),'live.json')).then(info=>info.mtime,missing);
 }
 /** Make a version that is still here the running one again. Nothing is converted. */
 async restore(version:number,userId:string):Promise<GoCurrent>{
  const current=await this.current();
  if(!current||!(await this.listed(current)).includes(version))throw new Error('GO version not found');
  if(current.version===version)return current;
  for(const name of ['manifest.json','ui.json','functions.json','data.json','permissions.json','live.json','web/index.html'])
   if(!existsSync(join(this.versionDir(version),name)))throw new Error('GO version '+version+' is not complete and cannot be restored');
  const source=await this.source(version,current),finished=await this.finishedAt(version);
  const next:GoCurrent={version,appApi:current.appApi,tenantId:current.tenantId,appId:current.appId,
   appVersion:source?.appVersion??null,builtAt:(finished??new Date()).toISOString(),
   ...(source?.builtBy?{builtBy:source.builtBy}:{}),restoredAt:new Date().toISOString(),restoredBy:userId};
  await this.run(next);
  return next;
 }
 /** Uninstalled while the company keeps the app's TS version: the Go server stops running it. Its files
  * are set aside, so a later install never gives a version number twice. */
 async stop():Promise<void>{
  if(!existsSync(this.dir))return;
  const aside=join(this.dir,UNINSTALLED);
  await mkdir(aside,{recursive:true});
  for(const version of await this.versions()){
   await rm(join(aside,String(version)),{recursive:true,force:true});
   await rename(this.versionDir(version),join(aside,String(version)));
  }
  // The Go server looks again when the pointer goes, and finds no versions.
  await rm(join(this.dir,'versions'),{recursive:true,force:true});
  await rm(join(this.dir,'current.json'),{force:true});
  // Only the newest is needed: it keeps the count.
  for(const name of (await readdir(aside)).map(Number).sort((a,b)=>b-a).slice(1))await rm(join(aside,String(name)),{recursive:true,force:true});
 }
 pathOf(root:string,version:number):string{return relative(root,this.versionDir(version));}
}

/** Apps being published in this process, from before their pages are read until they are live. */
const publishing=new Map<string,number>();
export function markGoPublishing(tenantId:string,appApi:string):()=>void{
 const key=tenantId+'|'+appApi.toLowerCase();let open=true;
 publishing.set(key,(publishing.get(key)??0)+1);
 return ()=>{
  if(!open)return;
  open=false;const left=(publishing.get(key)??1)-1;
  if(left)publishing.set(key,left);else publishing.delete(key);
 };
}
const missing=(error:unknown)=>{if((error as {code?:string}).code==='ENOENT')return null;throw error;};
const json=async<T>(path:string)=>{
 const text=await readFile(path,'utf8').catch(missing);
 return text===null?null:JSON.parse(text) as T;
};
export const isGoPublishing=(tenantId:string,appApi:string)=>publishing.has(tenantId+'|'+appApi.toLowerCase());
/**
 * The app versions the listed GO versions of a tenant's apps were made from, by app name. `null` for
 * an app: that of the running one cannot be said for certain (its files cannot be read, it is being
 * published right now, or it was published before versions named their source and put back since).
 */
export async function goSources(root:string,tenantId:string):Promise<Map<string,number[]|null>>{
 const found=new Map<string,number[]|null>();
 for(const key of publishing.keys())if(key.startsWith(tenantId+'|'))found.set(key.slice(tenantId.length+1),null);
 if(!SAFE_ID.test(tenantId))return found;
 const dir=join(root,'tenants',tenantId,'apps');
 for(const appId of (await readdir(dir).catch(missing)??[]).filter(name=>SAFE_ID.test(name))){
  const folder=new GoAppFolder(root,tenantId,appId),current=await json<GoCurrent>(join(folder.dir,'current.json'));
  if(!current)continue;
  const app=String(current.appApi).toLowerCase(),made:number[]=[];
  let known=found.get(app)!==null;
  for(const name of await readdir(join(folder.dir,'versions')))if(BUILDING.test(name)){
   const age=Date.now()-await stat(join(folder.dir,'versions',name)).then(info=>info.mtimeMs,()=>0);
   if(age<ABANDONED_MS)known=false;
  }
  for(const version of new Set([current.version,...await folder.listed(current)])){
   const from=(await folder.source(version,current))?.appVersion;
   if(Number.isInteger(from))made.push(from as number);
   else if(version===current.version)known=false;
  }
  found.set(app,known?[...new Set([...found.get(app)??[],...made])]:null);
 }
 return found;
}

/** The live app with this API name of one tenant, or null. */
export async function findGoApp(root:string,tenantId:string,appApi:string):
 Promise<{folder:GoAppFolder;current:GoCurrent}|null>{
 for(const app of await goApps(root,tenantId))if(app.current.appApi===appApi)return app;
 return null;
}
export async function goApps(root:string,tenantId:string):Promise<Array<{folder:GoAppFolder;current:GoCurrent}>>{
 if(!SAFE_ID.test(tenantId))return [];
 const dir=join(root,'tenants',tenantId,'apps');
 if(!existsSync(dir))return [];
 const apps:Array<{folder:GoAppFolder;current:GoCurrent}>=[];
 for(const appId of (await readdir(dir)).filter(name=>SAFE_ID.test(name)).sort()){
  const folder=new GoAppFolder(root,tenantId,appId),current=await folder.current();
  if(current?.appApi)apps.push({folder,current});
 }
 return apps;
}
