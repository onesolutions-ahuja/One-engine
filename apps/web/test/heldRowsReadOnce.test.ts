/**
 * A page that opens asks for its held rows several times in a second. They are read one at a time, and
 * what is asked meanwhile is one more read. The timed list refresh rests while the live stream is up.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPageCodeRuntime,type PageCode} from '../src/core/pages/PageCompiler/pageCodeRuntime';
import {LIVE_FALLBACK_MS,timedReadDue} from '../src/core/pages/PageCompiler/mirrorLiveRefresh';

const KEY='Cart|SessionKey=$.sessionId';
function page(){
 let session='s1',value=0;
 const asked:Array<{session:string;answer:(rows:Array<Record<string,unknown>>)=>void;fail:()=>void}>=[];
 const code={version:2,formulas:{},sources:{},texts:{},actions:{},recordSets:[{key:KEY,object:'Cart',
  criteria:($:{sessionId:string})=>({SessionKey:$.sessionId})}]} as unknown as PageCode;
 const rt=createPageCodeRuntime(code,{endpoint:'/apps/X',build:{buildId:'b'},sessionId:()=>session,state:()=>({value}),
  request:(async(_path:string,init:{body:string})=>new Promise((resolve,reject)=>{
   asked.push({session:JSON.parse(init.body).request.sessionId,answer:rows=>resolve({ok:true,sets:{[KEY]:{rows,complete:true}}}),fail:()=>reject(Error('offline'))});
  })) as never});
 return {rt,asked,rows:()=>rt.setsFor(KEY)?.rows??[],move:(next:string)=>{session=next;},set:(next:number)=>{value=next;}};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,2));

test('five requests while a page opens are two reads, and the last one has what changed meanwhile',async()=>{
 const {rt,asked,rows}=page();
 const all=[1,2,3,4,5].map(()=>rt.loadSets());
 await tick();assert.equal(asked.length,1);
 asked[0]!.answer([{Id:'a',Total:1}]);await tick();
 assert.equal(asked.length,2,'one more read, started after the first');
 let done=false;void Promise.all(all).then(()=>{done=true;});await tick();
 assert.equal(done,false,'whoever asked meanwhile waits for the read that has their change');
 asked[1]!.answer([{Id:'a',Total:2}]);await tick();
 assert.equal(done,true);assert.deepEqual(rows(),[{Id:'a',Total:2}]);
 assert.equal(asked.length,2);
 // Later, a new request is a new read.
 void rt.loadSets();await tick();assert.equal(asked.length,3);asked[2]!.answer([]);
});

test('a failed read does not stop the next one',async()=>{
 const {rt,asked,rows}=page();
 const first=rt.loadSets().catch(()=>'failed');const second=rt.loadSets();
 await tick();asked[0]!.fail();
 assert.equal(await first,'failed');await tick();
 asked[1]!.answer([{Id:'b'}]);await second;
 assert.deepEqual(rows(),[{Id:'b'}]);
 void rt.loadSets();await tick();assert.equal(asked.length,3);
});

test('a new sale is read at once, and a late answer of the old sale never replaces it',async()=>{
 const {rt,asked,rows,move}=page();
 void rt.loadSets();await tick();
 move('s2');const next=rt.loadSets();await tick();
 assert.deepEqual(asked.map(item=>item.session),['s1','s2'],'it does not wait for the old sale');
 asked[1]!.answer([{Id:'new',SessionKey:'s2'}]);await next;
 asked[0]!.answer([{Id:'old',SessionKey:'s1'}]);await tick();
 assert.deepEqual(rows(),[{Id:'new',SessionKey:'s2'}]);
});

test('the timed refresh reads every time without the live stream, and every 30 s with it',()=>{
 const now=1_000_000;
 assert.equal(timedReadDue(now-5000,false,now),true);
 assert.equal(timedReadDue(now-5000,true,now),false);
 assert.equal(timedReadDue(now-LIVE_FALLBACK_MS,true,now),true);
});
