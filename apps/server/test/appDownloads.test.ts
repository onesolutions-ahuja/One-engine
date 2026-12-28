import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import express from 'express';
import {AppDownloads,registerAppDownloadOwnerRoutes,registerAppDownloadPublicRoutes} from '../src/system-support/app-download-routes.js';

const release={name:'Till app 1.0.61',assets:[
 {name:'quidtill.deb',size:123,updated_at:'2026-12-28T10:00:00Z',browser_download_url:'https://github.com/x/quidtill.deb',state:'uploaded'},
 {name:'Quidtill-Setup.exe',size:456,updated_at:'2026-12-28T10:00:00Z',browser_download_url:'https://github.com/x/Quidtill-Setup.exe',state:'uploaded'}]};

test('the download page: built apps by themselves, the rest put there by the owner only',async()=>{
 const root=await mkdtemp(join(tmpdir(),'downloads-'));
 let asked=0;
 const downloads=new AppDownloads(root,(async()=>{asked++;return Response.json(release);}) as typeof fetch);
 const app=express();
 registerAppDownloadPublicRoutes(app,downloads);
 app.use('/api',(req,res,next)=>{const who=req.get('authorization');if(!who){res.status(401).json({error:'Bearer access token required'});return;}
  (req as unknown as {actor:unknown}).actor={tenant_id:'t',user_id:who};next();},express.json());
 registerAppDownloadOwnerRoutes(app,downloads,{isPlatformAdministrator:async(_t,user)=>user==='owner',
  requirePlatform:async(_t,user)=>{if(user!=='owner')throw new Error('Permission denied');}});
 app.use((error:Error&{status?:number},_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  res.status(error.message==='Permission denied'?403:error.status??500).json({error:error.message});});
 const server=app.listen(0,'127.0.0.1');await new Promise(done=>server.once('listening',done));
 const at='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/downloads';
 const as=(who:string,extra:Record<string,string>={})=>({authorization:who,...extra});
 const list=async()=>Object.fromEntries(((await (await fetch(at)).json()) as {downloads:Array<{system:string;ready:boolean;kind?:string;version?:string;size?:number}>}).downloads.map(one=>[one.system,one]));
 const send=async(system:string,id:string,name:string,size:number,offset:number,piece:Buffer,who='owner')=>{
  const answer=await fetch(`${at}/${system}/file?`+new URLSearchParams({id,name,size:String(size),offset:String(offset)}),
   {method:'POST',headers:as(who,{'content-type':'application/octet-stream'}),body:new Uint8Array(piece)});
  return {status:answer.status,body:await answer.json() as {received?:number;done?:boolean;error?:string}};
 };
 try{
  let now=await list();
  assert.deepEqual([now.linux.kind,now.windows.kind,now.windows.version,now.android.ready,now.apple.ready],['build','build','1.0.61',false,false]);
  await list();assert.equal(asked,1);
  let answer=await fetch(at+'/windows/file',{redirect:'manual'});
  assert.deepEqual([answer.status,answer.headers.get('location')],[302,'https://github.com/x/Quidtill-Setup.exe']);
  assert.equal((await fetch(at+'/android/file')).status,404);
  assert.equal((await fetch(at+'/other/file')).status,404);

  // Only the owner puts files there.
  const apk=Buffer.concat([Buffer.from('504b0304','hex'),randomBytes(5_000_000)]),id=randomUUID(),half=3*1024*1024;
  assert.equal((await fetch(at+'/owner')).status,401);
  assert.deepEqual(await (await fetch(at+'/owner',{headers:as('somebody')})).json(),{owner:false});
  assert.deepEqual(await (await fetch(at+'/owner',{headers:as('owner')})).json(),{owner:true});
  assert.equal((await send('android',id,'Quidtill.apk',apk.length,0,apk.subarray(0,half),'somebody')).status,403);
  assert.equal((await fetch(at+'/android/link',{method:'POST',headers:as('somebody',{'content-type':'application/json'}),body:'{"link":"https://x.uk"}'})).status,403);
  assert.equal((await fetch(at+'/linux',{method:'DELETE',headers:as('somebody')})).status,403);

  // In pieces; one that came twice (its answer was lost) does no harm.
  assert.deepEqual((await send('android',id,'Quidtill.apk',apk.length,0,apk.subarray(0,half))).body,{received:half,done:false});
  assert.equal((await list()).android.ready,false);
  assert.deepEqual((await send('android',id,'Quidtill.apk',apk.length,half,apk.subarray(half))).body,{received:apk.length,done:true});
  answer=await fetch(at+'/android/file');
  assert.match(answer.headers.get('content-disposition')??'',/Quidtill\.apk/);
  assert.ok(Buffer.from(await answer.arrayBuffer()).equals(apk));
  const twice=randomUUID();
  await send('android',twice,'Two.apk',apk.length,0,apk.subarray(0,half));
  await send('android',twice,'Two.apk',apk.length,half,apk.subarray(half,half+10));
  assert.deepEqual((await send('android',twice,'Two.apk',apk.length,half,apk.subarray(half,half+10))).body,{received:half+10,done:false});

  // Wrong files say so.
  assert.match((await send('android',randomUUID(),'a.exe',9,0,Buffer.from('MZ1234567'))).body.error!,/ends with \.apk/);
  assert.match((await send('windows',randomUUID(),'a.exe',9,0,Buffer.from('<html>123'))).body.error!,/not a real \.exe/);
  assert.match((await send('apple',randomUUID(),'a.ipa',9,0,Buffer.from('PK1234567'))).body.error!,/App Store link/);
  assert.equal((await send('android','../../x','a.apk',9,0,apk.subarray(0,9))).status,400);
  assert.equal((await send('android',randomUUID(),'../a.apk',9,0,apk.subarray(0,9))).status,400);

  // A store link, and back.
  const link=(value:string)=>fetch(at+'/apple/link',{method:'POST',headers:as('owner',{'content-type':'application/json'}),body:JSON.stringify({link:value})});
  for(const bad of ['','javascript:alert(1)','http://x.uk','x'])assert.equal((await link(bad)).status,400,bad);
  assert.equal((await link('https://apps.apple.com/app/id1')).status,200);
  assert.equal((await fetch(at+'/apple/file',{redirect:'manual'})).headers.get('location'),'https://apps.apple.com/app/id1');

  // The owner's own Windows file goes first; removed, the built one is back.
  const exe=Buffer.from('MZ our own');
  await send('windows',randomUUID(),'Mine.exe',exe.length,0,exe);
  assert.equal((await list()).windows.kind,'file');
  await send('windows',randomUUID(),'Mine2.exe',exe.length,0,exe);
  assert.equal((await readdir(join(root,'downloads','windows'))).length,2); // the file and its card: the older file is gone
  assert.equal((await fetch(at+'/windows',{method:'DELETE',headers:as('owner')})).status,200);
  now=await list();assert.equal(now.windows.kind,'build');
 }finally{server.close();await rm(root,{recursive:true,force:true});}
});

test('the page still opens when GitHub does not answer, or there is no folder',async()=>{
 const none=new AppDownloads(null,(async()=>{throw new Error('no internet');}) as typeof fetch);
 assert.deepEqual((await none.list()).map(one=>one.ready),[false,false,false,false]);
 await assert.rejects(none.link('apple','https://x.uk'),/no folder/);
});
