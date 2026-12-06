import {resolve,extname,sep} from 'node:path';
import {existsSync,statSync} from 'node:fs';
import {isIP} from 'node:net';
import express,{type Express} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {browserSecurityHeaders,readSessionPolicy} from './session-policy-service.js';
export function configureTrustedProxy(app:Express,raw:string|undefined){
 if(!raw)return;
 const networks=raw.split(',').map(v=>v.trim());
 if(networks.some(n=>{const [ip,prefix,...extra]=n.split('/');const family=isIP(ip);
  return !family||extra.length>0||(prefix!==undefined&&(!/^\d{1,3}$/.test(prefix)||Number(prefix)>(family===4?32:128)));}))
  throw Error('Invalid trusted proxy IP/CIDR configuration');
 app.set('trust proxy',networks);
}
/** Optional same-origin production host applies tenant SQL security headers to HTML, not just API JSON. */
export function registerSecurityWebHost(app:Express,db:SqlPersistence,folder:string|undefined){
 if(!folder)return;
 const configuredRoot=resolve(folder);
 // The API can outlive a staged release. Prefer the current independently
 // deployed frontend when its index exists, falling back to the configured root.
 const liveRoot='/var/www/metadrive-frontend/current';
 const root=()=>existsSync(resolve(liveRoot,'index.html'))?liveRoot:configuredRoot;
 // The domain's tenant and its security headers, kept 60 s: every file request used to read SQL first.
 const domains=new Map<string,{at:number;headers:Promise<Record<string,string>|null>}>();
 const headersFor=(host:string)=>{
  const held=domains.get(host);
  if(held&&Date.now()-held.at<60_000)return held.headers;
  const headers=db.query<{tenant_id:string}>('SELECT tenant_id FROM md_tenant_domains WHERE domain=$1',[host])
   .then(async domain=>domain.rows[0]?browserSecurityHeaders(await readSessionPolicy(db,domain.rows[0].tenant_id)) as Record<string,string>:null);
  domains.set(host,{at:Date.now(),headers});
  headers.catch(()=>domains.delete(host));
  if(domains.size>500)domains.delete(domains.keys().next().value!);
  return headers;
 };
 app.use(async(req,res,next)=>{
  if(req.method!=='GET'||req.path.startsWith('/api/')||req.path.startsWith('/services/')){next();return;}
  try{
   const headers=await headersFor(req.hostname.toLowerCase());
   if(!headers){res.status(404).end();return;}
   res.set(headers);
   next();
  }catch(error){next(error);}
 });
 // PERFORMANCE FIX: files whose name contains a content hash never change, so browsers may keep
 // them for a year. Everything else (index, catalog-index.json, old-style component files) is
 // still re-checked with its ETag on each visit.
 const hashedFile=/\/(?:assets\/.+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+|component-library\/components\/[A-Za-z][A-Za-z0-9_]*\.[0-9a-f]{16}\.(?:json|js))$/;
 // The build writes .br/.gz copies next to the component files: send those as they are
 // (no compressing again on each first request).
 const TYPES:Record<string,string>={'.json':'application/json; charset=utf-8','.js':'text/javascript; charset=utf-8'};
 app.use((req,res,next)=>{
  if(req.method!=='GET'||!req.path.startsWith('/component-library/')||req.path.includes('..')){next();return;}
  const type=TYPES[extname(req.path)];
  if(!type){next();return;}
  const accepts=String(req.get('accept-encoding')??'');
  const base=resolve(root(),'.'+req.path);
  if(!base.startsWith(resolve(root())+sep)){next();return;}
  for(const [encoding,suffix] of [['br','.br'],['gzip','.gz']] as const){
   if(!new RegExp('\\b'+encoding+'\\b').test(accepts))continue;
   const file=base+suffix;
   try{if(!statSync(file).isFile())continue;}catch{continue;}
   res.setHeader('Content-Encoding',encoding);
   res.setHeader('Vary','Accept-Encoding');
   res.setHeader('Content-Type',type);
   res.setHeader('Cache-Control',hashedFile.test(req.path)?'public, max-age=31536000, immutable':'no-cache');
   res.sendFile(file,{headers:{'Content-Type':type}},error=>{if(error)next(error);});
   return;
  }
  next();
 });
 app.use((req,res,next)=>express.static(root(),{index:false,redirect:false,
  setHeaders:(response,filePath)=>{
   if(hashedFile.test(filePath.replace(/\\/g,'/')))
    response.setHeader('Cache-Control','public, max-age=31536000, immutable');
  }})(req,res,next));
 // OneTill (the till app built into onetill/): its own page, signed in with the same Une session.
 app.get(['/onetill','/onetill/*'],(req,res,next)=>{
  if(req.path==='/onetill'){res.redirect(302,'/onetill/');return;}
  const page=resolve(root(),'onetill','index.html');
  if(!existsSync(page)){next();return;}
  res.setHeader('Cache-Control','no-store');
  res.sendFile(page);
 });
 app.get('*',(req,res,next)=>{
  if(req.path.startsWith('/api/')||req.path.startsWith('/services/')){next();return;}
  res.setHeader('Cache-Control','no-store');
  // Lets the page profile itself (JS Self-Profiling API) for the speed test;
  // grants no access to other pages, data or permissions.
  res.setHeader('Document-Policy','js-profiling');
  res.sendFile(resolve(root(),'index.html'));
 });
}
