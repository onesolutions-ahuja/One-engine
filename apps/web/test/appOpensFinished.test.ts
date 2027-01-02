/** A GO app is shown when it is finished, never half loaded, and never waited for without end. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {iconsIn} from '../go-ui/pictures';
import {finished,onItsWay,type Behind,type Waiting} from '../go-ui/cover';

const done:Behind={there:true,coming:false,building:false,changed:0};
const at=(steps:Array<[number,Partial<Behind>]>)=>{
 const waiting:Waiting={since:0,began:1_000,pageDone:0};
 return steps.map(([now,behind])=>{const over=finished({...done,...behind},waiting,1_000+now);return over?'show':waiting.pageDone?'build':'wait';});
};
test('first the page itself: there, with everything, standing still; then the others are built; then it is shown',()=>{
 assert.deepEqual(at([[100,{there:false}],[600,{coming:true}],[1000,{}],[1399,{}],[1400,{}],[1500,{building:true}],[3000,{building:true,coming:true}],[3100,{coming:true}],[3299,{coming:true}],[3300,{coming:true}]]),
  ['wait','wait','wait','wait','build','build','build','build','build','show']);
 assert.deepEqual(at([[1000,{}],[1400,{}],[5399,{building:true}],[5400,{building:true}]]),['wait','build','build','show'],'a slow computer: the rest is built behind the open app');
 assert.deepEqual(at([[1000,{}],[1300,{changed:2_300}],[1699,{changed:2_300}],[1700,{changed:2_300}]]),['wait','wait','wait','build'],'a change starts the wait again');
 assert.deepEqual(at([[1000,{}],[1300,{coming:true}],[1500,{}],[1899,{}],[1900,{}]]),['wait','wait','wait','wait','build']);
 assert.deepEqual(at([[14_999,{coming:true}],[15_000,{coming:true}]]),['wait','show'],'a slow line does not keep people out');
});
test('a refused call is over too, and the answer is passed on unchanged',async()=>{
 assert.equal(await onItsWay('/records/Product',Promise.resolve(7)),7);
 await assert.rejects(onItsWay('/records/Product',Promise.reject(Error('no'))),/no/);
});
test('lines that stay open all day do not keep the app covered',()=>{
 const open=new Promise<number>(()=>undefined);
 for(const path of ['/live-changes','/device-presence'])assert.equal(onItsWay(path,open),open);
 const code=readFileSync(new URL('../go-ui/cover.ts',import.meta.url),'utf8');
 assert.match(code,/live-changes\|device-presence/);
});
test('the cover is in the page itself, before any code',()=>{
 const html=readFileSync(new URL('../go-ui/index.html',import.meta.url),'utf8');
 assert.ok(html.indexOf('id="go-cover"')<html.indexOf('id="root"'));
});
test('a popup box stays away while its formula has no answer yet; other parts stay as they were',()=>{
 const code=readFileSync(new URL('../src/component-libraries/smart/shared/SmartRuntime.jsx',import.meta.url),'utf8');
 assert.match(code,/shownBefore=React\.useRef\(p\.layerPopup!==true\)/);
});
test('icons of a page out of sight are found in its styles',()=>{
 assert.deepEqual(iconsIn('mask: url("/a/lock.svg") center / contain no-repeat; background: url(b.png)'),['/a/lock.svg','b.png']);
 assert.deepEqual(iconsIn('background:url("data:image/png;base64,AA")'),[]);
});
