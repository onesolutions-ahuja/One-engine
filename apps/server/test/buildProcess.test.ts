import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {buildProcessId,runBuildJob} from '../src/system-support/build-process.js';
import {answerWhenReady} from '../src/system-support/long-answer.js';
import {pageGroups} from '../src/page-compiler/standalone/standaloneStore.js';

/** The real till app (its own code export): the size that stopped every company for a minute. */
const fixture=JSON.parse(readFileSync(new URL('./fixtures/apps/smarttill-real.json',import.meta.url),'utf8'));
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

test('while one company publishes the real till app, the API keeps answering the others',async()=>{
 const app=express();
 app.get('/other-company',(_req,res)=>{res.json({ok:true});});
 const server=app.listen(0);
 const port=(server.address() as {port:number}).port;
 const ask=()=>new Promise<number>((resolve,reject)=>{
  const at=performance.now();
  http.get({port,path:'/other-company'},res=>{res.resume();res.on('end',()=>resolve(performance.now()-at));}).on('error',reject);
 });
 try{
  let building=true;
  const started=performance.now();
  const build=runBuildJob('standaloneApp',{appApi:fixture.appApi,objects:fixture.objects,pages:pageGroups(fixture.rows),
   leaveOut:true,server:true}).finally(()=>{building=false;});
  const answers:number[]=[];
  while(building){answers.push(await ask());await wait(25);}
  const result=await build,took=performance.now()-started;
  assert.ok(result&&result.files.length>50,'the whole app is built');
  assert.ok(Object.keys(result!.server).length>0,'with its server actions');
  const slowest=Math.max(...answers);
  console.log('build '+Math.round(took)+' ms, slowest answer to another company '+Math.round(slowest)+' ms');
  assert.ok(slowest<1000,'another company waited '+Math.round(slowest)+' ms');
 }finally{server.close();}
});

test('a page that cannot be read is named and the others are built; a failed job is told',async()=>{
 const pages=pageGroups(fixture.rows).slice(0,1);
 const bad={pageApi:'broken',variant:'Desktop',files:{'manifest.json':'{'}};
 const screens=await runBuildJob('screens',{objects:fixture.objects,screens:[{key:'broken.Desktop',...bad}]});
 assert.equal(screens.length,1);
 await assert.rejects(runBuildJob('standaloneApp',{appApi:'X',objects:[],pages,home:'nowhere',leaveOut:true,server:false}),
  /Home page nowhere is not in the build/);
});

test('a build process that is killed is started again, and one that hangs is stopped',async()=>{
 const job=runBuildJob('standaloneApp',{appApi:fixture.appApi,objects:fixture.objects,pages:pageGroups(fixture.rows),leaveOut:true,server:false});
 await wait(300);
 process.kill(buildProcessId()!,'SIGKILL');
 assert.ok((await job)?.files.length);
 await assert.rejects(runBuildJob('standaloneApp',{appApi:fixture.appApi,objects:fixture.objects,
  pages:pageGroups(fixture.rows),leaveOut:true,server:false},{timeoutMs:200}),/took too long/);
 assert.deepEqual(await runBuildJob('screens',{objects:[],screens:[]}),[],'the next build still runs');
});

test('a long publish keeps the browser waiting, and its answer is still plain JSON',async()=>{
 const app=express();
 app.get('/slow',(_req,res,next)=>{answerWhenReady(res,async()=>{await wait(120);return {done:true};},20,20).catch(next);});
 app.get('/early',(_req,res)=>{answerWhenReady(res,async()=>{throw Error('no');},50).catch(()=>res.status(400).json({error:'no'}));});
 app.get('/late',(_req,res,next)=>{answerWhenReady(res,async()=>{await wait(60);throw Error('no');},20).catch(next);});
 const server=app.listen(0),base='http://127.0.0.1:'+(server.address() as {port:number}).port;
 try{
  const slow=await fetch(base+'/slow'),text=await slow.text();
  assert.match(text,/^ +\{"done":true\}$/);assert.deepEqual(JSON.parse(text),{done:true});
  assert.equal((await fetch(base+'/early')).status,400);
  await assert.rejects(fetch(base+'/late').then(res=>res.json()),'a late failure is never read as published');
 }finally{server.closeAllConnections();server.close();}
});

test('Publish GO converts in the build process, with the same result',async()=>{
 const {convertGoPackage}=await import('../src/system-support/go-publish-convert.js');
 const go=await import('../src/go-converter/index.mjs'),{generate}=await import('../src/go-codegen/index.mjs');
 const bundle=(over:Record<string,unknown>={})=>({kind:'go-publish-input-bundle',schemaVersion:1,tenantId:'tnt_1',appId:'app_1',version:3,
  tenant:{id:'tnt_1',slug:'demo',name:'Demo'},app:{apiName:'TILL',label:'Till',homePages:{desktop:'home'}},
  pages:{'home.Desktop':{apiName:'home',variant:'Desktop',label:'Home',components:[
   {id:'root',type:'smart_container',label:'Root',visible:true,region:'main',properties:{gap:12}},
   {id:'title',type:'smart_label',label:'Title',visible:true,parentId:'root',properties:{}}]}},
  schema:{objects:{Product:{label:'Product',fields:[{apiName:'Name',dataType:'text'}]}}},
  permissions:{roles:[{name:'Manager',objects:{Product:{read:true,fields:{Name:{read:true}}}},
   appAccess:{read:true,manage:true},customPermissions:[]}],customPermissions:[],assignments:[]},
  assets:[],flows:[],codeModules:[],...over});
 const here=convertGoPackage({...go,generate},bundle(),4);
 const there=await runBuildJob('goPackage',{bundle:bundle(),version:4});
 assert.equal(there.result?.status,'ok');
 assert.equal(there.result?.version,4);
 assert.equal(there.codegenBlocked,here.codegenBlocked);assert.equal(there.convertError,null);
 assert.ok(there.files.size>0,'the Go and Dart code comes back');
 assert.deepEqual([...there.files],[...here.files]);
 assert.deepEqual(there.result?.packages.ui,here.result?.packages.ui);
 const blocked=await runBuildJob('goPackage',{bundle:bundle({tenantId:''}),version:4});
 assert.ok(blocked.check.blocked.length,'a blocked app is told, not thrown');
 assert.equal(blocked.files.size,0);
});
