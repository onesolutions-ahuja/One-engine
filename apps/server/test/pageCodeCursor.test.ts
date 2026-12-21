import assert from 'node:assert/strict';
import test from 'node:test';
import {ServerScope} from '../src/system-support/page-code-runtime.js';

// FOREACH over more than 100 rows: the next page must get a parsed cursor, not the encoded text.
test('page code list pages past 100 rows with a parsed cursor',async()=>{
 const all=Array.from({length:150},(_,i)=>({Id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0')}));
 const seen:unknown[]=[];
 const records={async list(_t:string,_u:string,_o:string,limit:number,_s:number,options:{cursor?:unknown}){
  seen.push(options.cursor);
  if(options.cursor!==undefined&&(typeof options.cursor!=='object'||options.cursor===null))
   throw new Error('Record cursor does not match the requested sort');
  const from=options.cursor?100:0;
  const page=all.slice(from,from+limit);
  const last=page.at(-1)!;
  return {records:page,total:all.length,
   ...(from+limit<all.length?{nextCursor:Buffer.from(JSON.stringify({field:null,direction:'asc',value:null,id:last.Id})).toString('base64url')}:{})};
 }};
 const scope=new ServerScope(records as never,{tenant_id:'t',user_id:'u'} as never,{} as never,null,null,null);
 const rows=await scope.list('Thing',[]);
 assert.equal((rows as unknown[]).length,150);
 assert.equal(typeof seen[1],'object');
});
