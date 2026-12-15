import test from 'node:test';
import assert from 'node:assert/strict';
import {DevicePresence,stampDeviceCarts,validDeviceKey,DEVICE_OFFLINE_AT,OFFLINE_GRACE_MS} from '../../server/src/system-support/device-presence-service';

const actor={tenant_id:'t',user_id:'u'};
const key='device-key-1234567890';

test('device presence stamps only this device\'s Open carts, in one save, and never throws',async()=>{
 const calls:unknown[]=[];
 const records={
  list:async(_t:string,_u:string,object:string,_l:number,_o:number,options:unknown)=>{calls.push(['list',object,options]);return {records:[{Id:'c1'},{Id:'c2'}],total:2};},
  updateMany:async(_t:string,_u:string,object:string,items:unknown)=>{calls.push(['updateMany',object,items]);}
 };
 await stampDeviceCarts(records as never,actor,key,DEVICE_OFFLINE_AT);
 assert.deepEqual(calls[0],['list','Cart',{filters:[{field:'DeviceKey',operator:'eq',value:key},{field:'Status',operator:'eq',value:'Open'}]}]);
 const values={DeviceOnlineAt:DEVICE_OFFLINE_AT,DeviceStatus:'Offline'};
 assert.deepEqual(calls.slice(1),[['updateMany','Cart',[{id:'c1',values},{id:'c2',values}]]]);
 // One cart that cannot be saved does not leave the others unstamped.
 const single:string[]=[];
 await stampDeviceCarts({list:records.list,updateMany:async()=>{throw Error('c1 is locked');},
  update:async(_t:string,_u:string,_o:string,id:string)=>{if(id==='c1')throw Error('c1 is locked');single.push(id);return {};}} as never,actor,key,'x');
 assert.deepEqual(single,['c2']);
 await stampDeviceCarts({list:async()=>{throw Error('down');},updateMany:async()=>undefined} as never,actor,key,'x');
 assert.equal(validDeviceKey('short'),false);
 assert.equal(validDeviceKey('0f3c2b1a-1111-2222-3333-444455556666'),true);
});

/** A fake device table and a clock the test moves by hand. */
function setup(){
 const stamps:string[]=[];
 let now=1000,seen=0;
 const waits:Array<{ms:number;go:()=>void}>=[];
 const presence=new DevicePresence({
  stamp:async(_actor,_key,online)=>{stamps.push(online?'Online':'Offline');seen=++now;return seen;},
  lastSeen:async()=>seen,
  wait:ms=>new Promise<void>(go=>waits.push({ms,go}))
 });
 const settle=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
 return {presence,stamps,waits,settle,seenElsewhere:()=>{seen=++now;},
  async pass(){waits.shift()!.go();await settle();}};
}

test('a page refresh never marks the sale in use Offline, even when the old line closes late',async()=>{
 const t=setup();
 const old=t.presence.connect(actor,key);await old.beat();
 const fresh=t.presence.connect(actor,key);await fresh.beat();
 void old.close();await t.settle();
 assert.equal(t.waits.length,0,'another connection is open: nothing is planned');
 assert.deepEqual(t.stamps,['Online','Online']);
});

test('the old line closing first is also safe: the device has a few seconds to come back',async()=>{
 const t=setup();
 const old=t.presence.connect(actor,key);await old.beat();
 void old.close();await t.settle();
 assert.equal(t.waits[0].ms,OFFLINE_GRACE_MS);
 const fresh=t.presence.connect(actor,key);await fresh.beat();
 await t.pass();
 assert.deepEqual(t.stamps,['Online','Online']);
});

test('a device that is really gone is marked Offline, once',async()=>{
 const t=setup();
 const line=t.presence.connect(actor,key);await line.beat();
 void line.close();void line.close();await t.settle();
 await t.pass();
 assert.deepEqual(t.stamps,['Online','Offline']);
});

test('a device connected to another server stays Online; one that only reported a sale does not',async()=>{
 const alive=setup();
 const a=alive.presence.connect(actor,key);await a.beat();
 alive.seenElsewhere();void a.close();await alive.settle();await alive.pass();
 alive.seenElsewhere();await alive.pass();
 assert.deepEqual(alive.stamps,['Online']);
 const gone=setup();
 const b=gone.presence.connect(actor,key);await b.beat();
 gone.seenElsewhere();void b.close();await gone.settle();await gone.pass();await gone.pass();
 assert.deepEqual(gone.stamps,['Online','Offline']);
});

test('a device that returns while Offline is being saved ends Online',async()=>{
 const stamps:string[]=[];let release:()=>void=()=>undefined;
 const presence=new DevicePresence({
  stamp:async(_actor,_key,online)=>{if(!online)await new Promise<void>(go=>{release=go;});stamps.push(online?'Online':'Offline');return 1;},
  lastSeen:async()=>1,wait:async()=>undefined
 });
 const line=presence.connect(actor,key);await line.beat();
 const closing=line.close();
 await new Promise(resolve=>setImmediate(resolve));
 const back=presence.connect(actor,key);await back.beat();
 release();await closing;
 assert.equal(stamps.at(-1),'Online');
});
