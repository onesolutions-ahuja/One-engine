import type {Express} from 'express';
import {sendPlatformRecoveryEmail} from './platform-recovery-mailer.js';

/** The quote form of quidtill.co.uk: POST /api/public/quidtill/quote -> an email to the enquiry mailbox. */
export const quoteMailbox=(env:NodeJS.ProcessEnv=process.env)=>
 (env.QUIDTILL_ENQUIRY_EMAIL??'enquiry@quidtill.co.uk').trim().toLowerCase();
const emailPattern=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const WINDOW_MS=10*60_000,PER_VISITOR=5,IN_ALL=60;
export class QuoteError extends Error{}

/** One line of the form: no line breaks or control characters, so nobody can fake another line. */
const line=(value:unknown,max:number)=>typeof value==='string'
 ?value.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max):'';

export function quoteEmail(input:unknown):{subject:string;body:string}{
 const form=(input&&typeof input==='object'&&!Array.isArray(input)?input:{}) as Record<string,unknown>;
 const name=line(form.name,100),business=line(form.business,120),email=line(form.email,254);
 const phone=line(form.phone,40),plan=line(form.plan,60),tills=line(form.tills,20),device=line(form.device,60);
 const message=typeof form.message==='string'
  ?form.message.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,' ').trim().slice(0,3000):'';
 if(!name)throw new QuoteError('Enter your name.');
 if(!emailPattern.test(email))throw new QuoteError('Enter a valid email address.');
 return {subject:'Quidtill quote: '+(business||name),
  body:['New quote request from quidtill.co.uk','','Name: '+name,'Business: '+(business||'-'),'Email: '+email,
   'Phone: '+(phone||'-'),'Device: '+(device||'-'),'Plan: '+(plan||'-'),'Tills: '+(tills||'-'),'','Message:',message||'-','',
   'Reply to '+email+' (this email itself is sent by the website).'].join('\n')};
}

export function registerQuidtillQuoteRoute(app:Express,
 send:(to:string,subject:string,body:string)=>Promise<unknown>=sendPlatformRecoveryEmail,now:()=>number=Date.now){
 let asked:{ip:string;at:number}[]=[];
 app.post('/api/public/quidtill/quote',(req,res)=>{void(async()=>{
  res.setHeader('Cache-Control','no-store');
  // A box people never see: only a robot fills it. It is told "sent", and nothing is.
  if(line(req.body?.website,200)){res.status(202).json({sent:true});return;}
  let mail:{subject:string;body:string};
  try{mail=quoteEmail(req.body);}
  catch(error){res.status(400).json({error:error instanceof QuoteError?error.message:'Check the form and try again.'});return;}
  const at=now(),ip=req.ip??'unknown';
  asked=asked.filter(item=>at-item.at<WINDOW_MS);
  if(asked.length>=IN_ALL||asked.filter(item=>item.ip===ip).length>=PER_VISITOR){
   res.status(429).json({error:'Too many requests just now. Please email '+quoteMailbox()+'.'});return;}
  asked.push({ip,at});
  try{await send(quoteMailbox(),mail.subject,mail.body);}
  catch(error){
   console.error('Quidtill quote email failed',error instanceof Error?error.name:'error');
   res.status(503).json({error:'Your request could not be sent. Please email '+quoteMailbox()+'.'});return;}
  res.status(202).json({sent:true});
 })();});
}
