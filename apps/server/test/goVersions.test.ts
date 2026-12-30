import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registerGoVersionRoutes} from '../src/system-support/go-version-routes.js';
import {GoAppFolder,goSources,markGoPublishing,type GoCurrent} from '../src/system-support/go-publish-folder.js';
import {appVersionTabs,type AppVersion,type GoAppVersion} from '../../web/src/core/builders/PageBuilder/editor/management/appVersions.js';

const root=mkdtempSync(join(tmpdir(),'go-versions-'));
test.after(()=>rmSync(root,{recursive:true,force:true}));

/** A GO app with these versions; the last one runs. `source`: the saved version it says it was made from. */
function goApp(tenant:string,versions:Array<{version:number;source?:number}>,current?:Partial<GoCurrent>):GoAppFolder{
 const folder=new GoAppFolder(root,tenant,'app_1');
 for(const {version,source} of versions){
  mkdirSync(join(folder.versionDir(version),'web'),{recursive:true});
  for(const name of ['manifest.json','ui.json','functions.json','data.json','permissions.json','live.json','web/index.html'])
   writeFileSync(join(folder.versionDir(version),name),'{}');
  if(source)writeFileSync(join(folder.versionDir(version),'source.json'),JSON.stringify({appVersion:source,pages:[],builtBy:'u'+source}));
 }
 writeFileSync(join(folder.dir,'current.json'),JSON.stringify({version:versions.at(-1)!.version,appApi:'TILL',tenantId:tenant,appId:'app_1',
  appVersion:versions.at(-1)!.source??null,builtAt:new Date().toISOString(),...current}));
 return folder;
}
function routes(deny?:string){
 const asked:string[]=[],handlers=new Map<string,(req:unknown,res:unknown,next:(error:Error)=>void)=>void>();
 const keep=(method:string)=>(path:string,handler:never)=>{handlers.set(method+' '+path,handler);};
 registerGoVersionRoutes({get:keep('GET'),post:keep('POST')} as never,{publishRoot:root,db:{query:async()=>({rows:[]})} as never,
  rbac:{require:async(tenant:string,user:string,resource:string,action:string)=>{
   asked.push([tenant,user,resource,action].join(' '));if(deny===resource)throw new Error('Permission denied');}} as never});
 const call=(key:string,tenant:string,params:Record<string,string>)=>new Promise<{body?:{versions:GoAppVersion[]};error?:Error&{status?:number}}>(done=>{
  const res={setHeader:()=>res,status:()=>res,json:(body:never)=>{done({body});return res;}};
  handlers.get(key)!({actor:{tenant_id:tenant,user_id:'usr_1'},params,body:{tenant_id:'tnt_other'}},res,error=>done({error}));
 });
 return {asked,list:(tenant:string)=>call('GET /api/metadata/apps/:apiName/go-versions',tenant,{apiName:'TILL'}),
  restore:(tenant:string,version:string|number)=>call('POST /api/metadata/apps/:apiName/go-versions/:version/restore',tenant,{apiName:'TILL',version:String(version)})};
}

test('the newest 7 GO versions are listed, and the running one when it is older',async()=>{
 goApp('tnt_list',[1,2,3,4,5,6,7,8,9,10].map(version=>({version,source:version})),{version:2});
 const {list,asked}=routes(),answer=await list('tnt_list');
 assert.deepEqual(answer.body?.versions.map(item=>[item.version,item.running,item.appVersion]),
  [[10,false,10],[9,false,9],[8,false,8],[7,false,7],[6,false,6],[5,false,5],[4,false,4],[2,true,2]]);
 assert.deepEqual(asked,['tnt_list usr_1 App:TILL read']);
 assert.deepEqual((await list('tnt_none')).body,{versions:[]});
 assert.deepEqual((await goSources(root,'tnt_list')).get('till')?.sort((a,b)=>a-b),[2,4,5,6,7,8,9,10],'and their saved versions are kept');
});

test('restore runs that version again: only current.json changes',async()=>{
 const folder=goApp('tnt_back',[{version:3,source:11},{version:4,source:12},{version:5,source:13}]);
 const files=()=>(readdirSync(folder.dir,{recursive:true}) as string[]).sort();
 const before=files(),{restore,asked}=routes();
 const answer=await restore('tnt_back',3);
 assert.deepEqual(answer.body?.versions.filter(item=>item.running).map(item=>item.version),[3]);
 assert.deepEqual(asked.slice(0,2),['tnt_back usr_1 PageDefinition manage','tnt_back usr_1 App:TILL manage']);
 assert.deepEqual(files(),before);
 const current=await folder.current();
 assert.deepEqual([current?.version,current?.appVersion,current?.builtBy,current?.restoredBy,current?.appApi],[3,11,'u11','usr_1','TILL']);
 assert.equal(await folder.reserve(4),6,'the next publish takes a number never used before');
 await folder.discard(6);
 assert.deepEqual((await goSources(root,'tnt_back')).get('till')?.sort(),[11,12,13]);
});

test('an older version that never named its source: what current.json said is written down before it is replaced',async()=>{
 const folder=goApp('tnt_old',[{version:1},{version:2}],{appVersion:9,builtBy:'u9'});
 assert.deepEqual((await goSources(root,'tnt_old')).get('till'),[9]);
 const {restore,list}=routes();
 assert.deepEqual((await list('tnt_old')).body?.versions.map(item=>[item.version,item.appVersion,item.canEdit]),[[2,9,false],[1,null,false]]);
 await restore('tnt_old',1);
 assert.equal(JSON.parse(readFileSync(join(folder.versionDir(2),'source.json'),'utf8')).appVersion,9);
 assert.equal(existsSync(join(folder.versionDir(1),'source.json')),false,'nothing is guessed');
 assert.equal((await goSources(root,'tnt_old')).get('till'),null,'and while version 1 runs no saved version is cleared away');
 await restore('tnt_old',2);
 assert.deepEqual((await goSources(root,'tnt_old')).get('till'),[9]);
});

test('restore is refused: no right, another company, a version that is not there or not complete, during a publish',async()=>{
 const folder=goApp('tnt_no',[{version:1,source:1},{version:2,source:2}]);
 const still=async()=>assert.equal((await folder.current())?.version,2);
 for(const right of ['PageDefinition','App:TILL']){
  assert.match(String((await routes(right).restore('tnt_no',1)).error?.message),/Permission denied/);await still();
 }
 const {restore}=routes();
 assert.equal((await restore('tnt_other',1)).error?.status,404);
 for(const version of ['99','0','-1','1.5','../1','x']){assert.ok((await restore('tnt_no',version)).error,version);await still();}
 const done=markGoPublishing('tnt_no','TILL');
 assert.equal((await restore('tnt_no',1)).error?.status,409);await still();done();
 rmSync(join(folder.versionDir(1),'data.json'));
 assert.match(String((await restore('tnt_no',1)).error?.message),/not complete/);await still();
 assert.equal((await restore('tnt_no',2)).error,undefined,'and the app can be published and restored after that');
});

test('every kept version is in one of the tabs; the tab of the running app opens first',()=>{
 const saved=(version:number,more:Partial<AppVersion>={})=>({version,published:false,tsPublished:false,...more} as AppVersion);
 const go=(version:number,appVersion:number|null,running=false)=>({version,appVersion,running} as GoAppVersion);
 const show=(versions:AppVersion[],made:GoAppVersion[])=>{const {ts,saved:rest,first}=appVersionTabs(versions,made);
  return [ts.map(item=>item.version),rest.map(item=>item.version),first];};
 assert.deepEqual(show([],[]),[[],[],'saved']);
 const nine=[9,8,7,6,5,4,3,2,1].map(version=>saved(version));
 assert.deepEqual(show(nine,[go(3,9,true)]),[[],[9,8,7,6,5,4,3,2,1],'go'],'published as GO only: no TS versions');
 assert.deepEqual(show(nine,[go(3,3,true),go(2,2)])[1],[9,8,7,6,5,4,3,1],'saves behind older GO versions are in the GO tab');
 const published=Array.from({length:12},(_,index)=>saved(12-index,{tsPublished:true,published:12-index===2}));
 assert.deepEqual(show(published,[]),[[12,11,10,9,8,7,6,2],[12,11,10,9,8,7,6,5,4,3,1],'ts']);
 assert.deepEqual(show([saved(5,{published:true}),saved(4)],[go(1,5,true)]),[[],[5,4],'go'],'an app from AppExchange runs as GO');
});
