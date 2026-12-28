import express,{type Express} from 'express';
import {appendFile,mkdir,open,readFile,readdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {authenticated,wrap,type AuthenticatedRequest} from '../api/ApiAuthenticationGuard.js';
import {goPublishRoot} from './go-publish-folder.js';
import {UserActionError} from './screen-pairing-service.js';

/**
 * The apps people download at /download: one per system. Linux and Windows come by themselves
 * from the newest till build that passed its checks (a GitHub release the till-app check fills).
 * A platform administrator can put a file or a store link for any system, which then goes first.
 * The files are in a folder beside the Publish GO apps, never in the database.
 */
export const DOWNLOAD_SYSTEMS=['linux','windows','android','apple'] as const;
export type DownloadSystem=typeof DOWNLOAD_SYSTEMS[number];
export type AppDownload={system:DownloadSystem;ready:boolean;kind?:'file'|'link'|'build';name?:string;size?:number;version?:string;updatedAt?:string};

const RELEASE='https://api.github.com/repos/onesolutions-ahuja/One-engine/releases/tags/till-app';
const BUILT:Partial<Record<DownloadSystem,string>>={linux:'quidtill.deb',windows:'Quidtill-Setup.exe'};
/** What a file must end with, and how it begins: a wrong file is told at once, not by a customer. */
const FILES:Record<DownloadSystem,Record<string,string>>={
 linux:{'.deb':'213c617263683e','.rpm':'edabeedb','.appimage':'7f454c46'},
 windows:{'.exe':'4d5a','.msi':'d0cf11e0'},
 android:{'.apk':'504b'},
 apple:{'.dmg':'','.pkg':'78617221'}
};
const MOST=500*1024*1024,PIECE=4*1024*1024,FRESH_MS=10*60_000,ABANDONED_MS=24*60*60_000;

type Kept={kind:'file'|'link';name:string;size?:number;file?:string;link?:string;updatedAt:string};
type Built={version:string;files:Map<string,{url:string;size:number;updatedAt:string}>};
type Deps={platform:{isPlatformAdministrator:(tenant:string,user:string)=>Promise<boolean>;requirePlatform:(tenant:string,user:string)=>Promise<void>};
 /** Tests: another folder, another way to read the release. */
 root?:string;fetch?:typeof fetch};

const systemOf=(value:unknown):DownloadSystem=>{
 const found=DOWNLOAD_SYSTEMS.find(system=>system===value);
 if(!found)throw new UserActionError('There is no such system',404);
 return found;
};

export class AppDownloads{
 private built:{at:number;value:Built|null}={at:0,value:null};
 private asking:Promise<void>|undefined;
 constructor(private root:string|null,private ask:typeof fetch=fetch){}

 private folder():string{
  if(!this.root)throw new UserActionError('This server has no folder for app files (GO_PUBLISH_ROOT is not set)',503);
  return join(this.root,'downloads');
 }
 private async kept(system:DownloadSystem):Promise<Kept|null>{
  if(!this.root)return null;
  return readFile(join(this.folder(),system,'current.json'),'utf8').then(text=>JSON.parse(text) as Kept,()=>null);
 }
 /** The newest till build, asked for at most every ten minutes; the last answer stands when GitHub does not answer. */
 private async newest():Promise<Built|null>{
  if(Date.now()-this.built.at>FRESH_MS){
   this.asking??=(async()=>{
    try{
     const answer=await this.ask(RELEASE,{headers:{Accept:'application/vnd.github+json','User-Agent':'one-engine'},signal:AbortSignal.timeout(5000)});
     if(answer.ok){
      const release=await answer.json() as {name?:string;assets?:Array<{name:string;size:number;updated_at:string;browser_download_url:string;state?:string}>};
      this.built.value={version:/\d+(\.\d+)+/.exec(release.name??'')?.[0]??'',files:new Map((release.assets??[])
       .filter(asset=>(asset.state??'uploaded')==='uploaded')
       .map(asset=>[asset.name,{url:asset.browser_download_url,size:asset.size,updatedAt:asset.updated_at}]))};
     }else if(answer.status===404)this.built.value=null;
    }catch{/* asked again later */}
    this.built.at=Date.now();
   })().finally(()=>{this.asking=undefined;});
   await this.asking;
  }
  return this.built.value;
 }
 async list():Promise<AppDownload[]>{
  return Promise.all(DOWNLOAD_SYSTEMS.map(async(system):Promise<AppDownload>=>{
   const own=await this.kept(system);
   if(own)return {system,ready:true,kind:own.kind,name:own.name,size:own.size,updatedAt:own.updatedAt};
   const name=BUILT[system],build=name?await this.newest():null,file=name?build?.files.get(name):undefined;
   return file?{system,ready:true,kind:'build',name,size:file.size,version:build?.version,updatedAt:file.updatedAt}:{system,ready:false};
  }));
 }
 async open(system:DownloadSystem):Promise<{path:string;name:string}|{address:string}|null>{
  const own=await this.kept(system);
  if(own?.kind==='link')return {address:own.link!};
  if(own)return {path:join(this.folder(),system,own.file!),name:own.name};
  const name=BUILT[system],file=name?(await this.newest())?.files.get(name):undefined;
  return file?{address:file.url}:null;
 }

 /** One piece of a file; the last one puts it in place. A lost piece is sent again from `received`. */
 async receive(system:DownloadSystem,id:string,name:string,size:number,offset:number,piece:Buffer):Promise<{received:number;done:boolean}>{
  if(!/^[0-9a-f-]{36}$/.test(id)||!Number.isSafeInteger(size)||!Number.isSafeInteger(offset)||offset<0)throw new UserActionError('Not a file upload');
  if(!/^[^\\/\0-\x1f"]{1,120}$/.test(name)||name.startsWith('.'))throw new UserActionError('Give the file a simple name');
  const ending=Object.keys(FILES[system]).find(end=>name.toLowerCase().endsWith(end));
  if(!ending)throw new UserActionError(system==='apple'&&/\.ipa$/i.test(name)
   ?'An iPhone app cannot be installed from a website. Put its App Store link instead.'
   :'This needs a file that ends with '+Object.keys(FILES[system]).join(' or '));
  if(size<1||size>MOST)throw new UserActionError('The file may be up to 500 MB',413);
  const uploads=join(this.folder(),'.uploads'),part=join(uploads,id);
  await mkdir(uploads,{recursive:true});
  if(offset===0){
   await this.clear(uploads);
   if(!piece.subarray(0,16).toString('hex').startsWith(FILES[system][ending]))throw new UserActionError('This is not a real '+ending+' file');
   await writeFile(part,'');
  }
  const held=await stat(part).then(found=>found.size,()=>-1);
  if(held<0)throw new UserActionError('The upload was lost. Start again.',409);
  if(held!==offset)return {received:held,done:false};
  if(!piece.length||held+piece.length>size)throw new UserActionError('The file changed while it was sent. Start again.');
  await appendFile(part,piece);
  if(held+piece.length<size)return {received:held+piece.length,done:false};
  const disk=await open(part,'r+');
  try{await disk.sync();}finally{await disk.close();}
  const file=randomUUID()+ending;
  await mkdir(join(this.folder(),system),{recursive:true});
  await rename(part,join(this.folder(),system,file));
  await this.put(system,{kind:'file',name,size,file,updatedAt:new Date().toISOString()});
  return {received:size,done:true};
 }
 async link(system:DownloadSystem,address:unknown):Promise<void>{
  let url:URL|undefined;
  try{url=new URL(String(address??'').trim());}catch{/* told below */}
  if(!url||url.protocol!=='https:'||url.username||url.password||url.href.length>1000)throw new UserActionError('Put a full link that starts with https://');
  await this.put(system,{kind:'link',name:url.hostname,link:url.href,updatedAt:new Date().toISOString()});
 }
 async remove(system:DownloadSystem):Promise<void>{
  await rm(join(this.folder(),system),{recursive:true,force:true});
 }
 private async put(system:DownloadSystem,next:Kept):Promise<void>{
  const folder=join(this.folder(),system),before=await this.kept(system);
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'next.json'),JSON.stringify(next));
  await rename(join(folder,'next.json'),join(folder,'current.json'));
  // Who is downloading the old file now keeps it: it is gone from the folder only.
  if(before?.file)await rm(join(folder,before.file),{force:true});
 }
 private async clear(uploads:string):Promise<void>{
  for(const name of await readdir(uploads)){
   const old=await stat(join(uploads,name)).catch(()=>null);
   if(old&&Date.now()-old.mtimeMs>ABANDONED_MS)await rm(join(uploads,name),{force:true});
  }
 }
}

export const appDownloads=(deps:Pick<Deps,'root'|'fetch'>={})=>new AppDownloads(deps.root??goPublishRoot(),deps.fetch);

/** Anybody may see the list and download: call before the sign-in check. */
export function registerAppDownloadPublicRoutes(app:Express,downloads:AppDownloads):void{
 app.get('/api/downloads',wrap(async(_req,res)=>{
  res.set('Cache-Control','no-cache');
  res.json({downloads:await downloads.list()});
 }));
 app.get('/api/downloads/:system/file',wrap(async(req,res)=>{
  const found=await downloads.open(systemOf(req.params.system));
  res.set('Cache-Control','no-store');
  if(!found){res.status(404).json({error:'This app is not here yet'});return;}
  if('address' in found){res.redirect(302,found.address);return;}
  await new Promise<void>((done,failed)=>res.download(found.path,found.name,{cacheControl:false},error=>{
   if(error&&!res.headersSent)failed(error);else done(); // begun and stopped: the person closed it
  }));
 }));
}

/** Putting files there: platform administrators only. Call after the sign-in check. */
export function registerAppDownloadOwnerRoutes(app:Express,downloads:AppDownloads,platform:Deps['platform']):void{
 const owner=async(req:AuthenticatedRequest)=>{const actor=authenticated(req);await platform.requirePlatform(actor.tenant_id,actor.user_id);};
 app.get('/api/downloads/owner',wrap(async(req,res)=>{
  const actor=authenticated(req);
  res.json({owner:await platform.isPlatformAdministrator(actor.tenant_id,actor.user_id)});
 }));
 app.post('/api/downloads/:system/file',(req,_res,next)=>{owner(req as AuthenticatedRequest).then(()=>next(),next);},express.raw({type:'application/octet-stream',limit:PIECE}),wrap(async(req,res)=>{
  if(!Buffer.isBuffer(req.body))throw new UserActionError('Not a file upload');
  const {id,name,size,offset}=req.query;
  res.json(await downloads.receive(systemOf(req.params.system),String(id),String(name),Number(size),Number(offset),req.body));
 }));
 app.post('/api/downloads/:system/link',wrap(async(req,res)=>{
  await owner(req);
  await downloads.link(systemOf(req.params.system),(req.body as {link?:unknown}|undefined)?.link);
  res.json({ok:true});
 }));
 app.delete('/api/downloads/:system',wrap(async(req,res)=>{
  await owner(req);
  await downloads.remove(systemOf(req.params.system));
  res.json({ok:true});
 }));
}
