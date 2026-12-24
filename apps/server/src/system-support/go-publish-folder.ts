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
 *
 * A version is made in versions/.building-<n> and renamed when it is complete, so the Go server
 * never sees half an app and a failed build leaves nothing behind.
 */
export const GO_KEEP_VERSIONS=10;
const SAFE_ID=/^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const BUILDING=/^\.building-(\d+)$/;
/** A build that never finished (the server stopped) is cleared after this. */
const ABANDONED_MS=60*60_000;

export function goPublishRoot(env:NodeJS.ProcessEnv=process.env):string|null{
 const configured=String(env.GO_PUBLISH_ROOT??'').trim();
 if(!configured)return null;
 return isAbsolute(configured)?configured:resolve(configured);
}

export type GoCurrent={version:number;appApi:string;tenantId:string;appId:string;appVersion:number|null;builtAt:string;builtBy?:string};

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

 /** The version is complete: it gets its place, goes live, and only the newest 10 stay. */
 async finish(version:number,current:GoCurrent):Promise<number[]>{
  await rename(this.buildingDir(version),this.versionDir(version));
  const pointer=join(this.dir,'current.json');
  await writeFile(pointer+'.tmp',JSON.stringify(current));
  await rename(pointer+'.tmp',pointer);
  const old=(await this.versions()).slice(0,-GO_KEEP_VERSIONS).filter(item=>item!==version);
  for(const item of old)await rm(this.versionDir(item),{recursive:true,force:true});
  return old;
 }
 pathOf(root:string,version:number):string{return relative(root,this.versionDir(version));}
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
