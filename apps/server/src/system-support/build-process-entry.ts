import {buildJobs} from './build-jobs.js';

/** The build process (started by build-process.ts): one job at a time, answered by its id. */
process.on('message',async(message:{id:number;job:keyof typeof buildJobs;input:never})=>{
 try{
  const value=await (buildJobs[message.job] as (input:never)=>unknown)(message.input);
  process.send!({id:message.id,value});
 }catch(error){
  process.send!({id:message.id,error:error instanceof Error?error.message:String(error)});
 }
});
// The API stopped: nothing is waiting for this build any more.
process.on('disconnect',()=>process.exit(0));
