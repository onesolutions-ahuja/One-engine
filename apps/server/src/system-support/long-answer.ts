import type {Response} from 'express';

/** The web server in front of the API gives up on an answer after 60 s with no data (HTTP 504). */
export const START_MS=25_000,EVERY_MS=15_000;
/**
 * Answer a request that can take over a minute (a publish). After a while a space is sent now and
 * then, so the browser keeps waiting for the real result instead of being told it failed; spaces
 * before JSON are ignored. An error before the first space is a normal error answer; after it the
 * status (`statusOf`) is already sent as 200, so the connection is ended and the browser reports a failed request.
 */
export async function answerWhenReady<T>(res:Response,run:()=>Promise<T>,
 startMs=START_MS,everyMs=EVERY_MS,statusOf:(body:T)=>number=()=>200):Promise<void>{
 let begun=false;
 const beat=()=>{
  if(!begun){begun=true;res.setHeader('Content-Type','application/json; charset=utf-8');}
  res.write(' ');
  (res as Response&{flush?:()=>void}).flush?.();
  timer=setTimeout(beat,everyMs);
 };
 let timer=setTimeout(beat,startMs);
 try{
  const body=await run();
  clearTimeout(timer);
  if(begun)res.end(JSON.stringify(body));else res.status(statusOf(body)).json(body);
 }catch(error){
  clearTimeout(timer);
  if(!begun)throw error;
  console.error('long request failed',error);
  res.destroy();
 }
}
