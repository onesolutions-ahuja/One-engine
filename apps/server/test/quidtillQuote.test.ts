import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type {AddressInfo} from 'node:net';
import {quoteEmail,QuoteError,registerQuidtillQuoteRoute} from '../src/system-support/quidtill-quote-routes.js';

test('quote email: one line per answer, wrong input refused in plain words',()=>{
 const mail=quoteEmail({name:'Asha\r\nBcc: x@y.com',business:'Corner Cafe',email:'asha@example.com',plan:'Complete',message:'Two tills\nplease'});
 assert.equal(mail.subject,'Quidtill quote: Corner Cafe');
 assert.match(mail.body,/Name: Asha Bcc: x@y\.com\n/);
 assert.match(mail.body,/Two tills\nplease/);
 assert.throws(()=>quoteEmail({email:'a@b.com'}),QuoteError);
 assert.throws(()=>quoteEmail({name:'A',email:'nope'}),QuoteError);
 assert.throws(()=>quoteEmail(null),QuoteError);
});

test('quote route: sends to the mailbox, ignores robots, limits, and never claims a failed mail was sent',async()=>{
 const app=express();app.use(express.json());
 const sent:string[][]=[];let down=false;
 registerQuidtillQuoteRoute(app,async(...mail)=>{if(down)throw Error('down');sent.push(mail);});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const post=(body:unknown)=>fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/public/quidtill/quote',
  {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const good={name:'Asha',email:'asha@example.com'};
 try{
  assert.equal((await post(good)).status,202);
  assert.equal(sent.length,1);assert.equal(sent[0][0],'enquiry@quidtill.co.uk');
  assert.equal((await post({...good,website:'spam'})).status,202);assert.equal(sent.length,1);
  assert.equal((await post({name:'x'})).status,400);
  down=true;const failed=await post(good);
  assert.equal(failed.status,503);assert.match((await failed.json() as {error:string}).error,/enquiry@quidtill/);
  down=false;for(let i=0;i<3;i++)await post(good);
  assert.equal((await post(good)).status,429);assert.equal(sent.length,4);
 }finally{server.close();}
});
