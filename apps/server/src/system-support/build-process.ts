import {fork,type ChildProcess} from 'node:child_process';
import {setPriority} from 'node:os';
import {fileURLToPath} from 'node:url';
import type {BuildJobs} from './build-jobs.js';

/**
 * Publishing converts and formats a whole app: about a minute of work. Every company shares
 * one API process, so doing it there stopped every till of every company until it finished.
 * That work runs here instead: one separate, low-priority process, one build at a time.
 *
 * The caller still waits for its own result, so "published" keeps meaning "live".
 */
const JOB_TIMEOUT_MS=5*60_000;
/** The process is kept between the jobs of a publish, then stopped so it holds no memory. */
const IDLE_MS=30_000;
/** Shorter than the database's limit for an open transaction with no work (60 s by default). */
const KEEP_ALIVE_MS=10_000;

type Reply={id:number;value?:unknown;error?:string};
/** The build process ended before it answered (killed, out of memory). */
class BuildProcessEnded extends Error{}

let child:ChildProcess|null=null;
let idle:NodeJS.Timeout|undefined;
let nextId=0;
let queue:Promise<unknown>=Promise.resolve();

function start():ChildProcess{
 if(child&&child.connected)return child;
 // Same folder and extension as this file: .js on the server, .ts in development and tests.
 const self=fileURLToPath(import.meta.url);
 // It converts pages only: it is given no database address, key or other secret.
 const env:NodeJS.ProcessEnv={};
 for(const name of ['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot','NODE_ENV','TSX_TSCONFIG_PATH'])
  if(process.env[name]!==undefined)env[name]=process.env[name];
 const started=fork(self.replace(/build-process(\.[jt]s)$/,'build-process-entry$1'),[],
  {env,serialization:'advanced',stdio:['ignore','inherit','inherit','ipc']});
 // Tills come first when the server is busy.
 try{if(started.pid)setPriority(started.pid,10);}catch{/* not allowed here: normal priority */}
 started.on('exit',()=>{if(child===started)child=null;});
 child=started;
 return started;
}

function stop(target:ChildProcess):void{
 if(child===target)child=null;
 target.kill('SIGKILL');
}

function runOnce(job:string,input:unknown,timeoutMs:number):Promise<unknown>{
 clearTimeout(idle);
 const target=start(),id=++nextId;
 target.ref();target.channel?.ref();
 return new Promise((resolve,reject)=>{
  const done=(finish:()=>void)=>{
   clearTimeout(timer);
   target.off('message',onMessage);target.off('exit',onExit);target.off('error',onError);
   // Waiting for the next job never keeps the API (or a test) from stopping.
   target.unref();target.channel?.unref();
   if(child===target){idle=setTimeout(()=>stop(target),IDLE_MS);idle.unref();}
   finish();
  };
  const onMessage=(reply:Reply)=>{
   if(reply.id!==id)return;
   done(()=>reply.error===undefined?resolve(reply.value):reject(new Error(reply.error)));
  };
  const onExit=()=>done(()=>reject(new BuildProcessEnded('The build process stopped before it finished')));
  const onError=(error:Error)=>{stop(target);done(()=>reject(new BuildProcessEnded(error.message)));};
  const timer=setTimeout(()=>{stop(target);done(()=>reject(new Error('The build took too long and was stopped')));},timeoutMs);
  target.on('message',onMessage);target.on('exit',onExit);target.on('error',onError);
  target.send({id,job,input},error=>{if(error)onError(error);});
 });
}

/**
 * Run one heavy step in the build process and wait for its answer.
 * `keepAlive`: a small query on the caller's open transaction, so the database does not end it
 * as abandoned while the build runs.
 */
export async function runBuildJob<K extends keyof BuildJobs>(job:K,input:Parameters<BuildJobs[K]>[0],
 options:{keepAlive?:()=>Promise<unknown>;timeoutMs?:number}={}):Promise<Awaited<ReturnType<BuildJobs[K]>>>{
 let ping:Promise<unknown>=Promise.resolve();
 const alive=options.keepAlive?setInterval(()=>{ping=ping.then(options.keepAlive).catch(()=>undefined);},KEEP_ALIVE_MS):undefined;
 const mine=queue.then(async()=>{
  const timeout=options.timeoutMs??JOB_TIMEOUT_MS;
  try{return await runOnce(job,input,timeout);}
  catch(error){
   // Once more in a fresh process: a job changes nothing, so running it again is safe.
   if(error instanceof BuildProcessEnded)return runOnce(job,input,timeout);
   throw error;
  }
 });
 queue=mine.catch(()=>undefined);
 try{return await mine as Awaited<ReturnType<BuildJobs[K]>>;}
 finally{clearInterval(alive);await ping;}
}
/** The build process's id while it is running (tests). */
export const buildProcessId=():number|undefined=>child?.pid;
