/**
 * Is a device's open sale still being worked on? While the app is open on a device (any
 * page, e.g. Reports), it keeps one connection here. The server stamps the device's Open
 * carts with DeviceOnlineAt every minute; when the device's LAST connection closes (tab closed,
 * device off, network gone) and none opens again within a few seconds, it stamps a time long
 * ago. A page refresh closes one connection and opens another: the old one is often noticed
 * closed seconds after the new one opened, and must never mark the sale in use as Offline
 * (another till could then resume it). A cart whose DeviceOnlineAt is older than
 * two minutes belongs to a device that is gone (this also covers a server restart), so the
 * Held sales window lists it under "Open on other tills" to resume. DeviceStatus says the
 * same as text (Online / Offline), which any list filter can use.
 */
import type {RecordEngine} from '../system-files/record-engine.js';

type Actor={tenant_id:string;user_id:string};
export const DEVICE_OFFLINE_AT='2000-01-01T00:00:00.000Z';
const devicePattern=/^[A-Za-z0-9_-]{16,128}$/;
export const validDeviceKey=(key:unknown):key is string=>typeof key==='string'&&devicePattern.test(key);

/** Stamp the device's Open carts in ONE save, so other screens get one notice, not one per
 * cart (one per device, a few at most). Never throws. */
export async function stampDeviceCarts(records:Pick<RecordEngine,'list'|'update'|'updateMany'>,actor:Actor,deviceKey:string,at:string){
 try{
  const page=await records.list(actor.tenant_id,actor.user_id,'Cart',20,0,{filters:[
   {field:'DeviceKey',operator:'eq',value:deviceKey},{field:'Status',operator:'eq',value:'Open'}]}) as {records:Array<Record<string,unknown>>};
  if(!page.records.length)return;
  const values={DeviceOnlineAt:at,DeviceStatus:at===DEVICE_OFFLINE_AT?'Offline':'Online'};
  const ids=page.records.map(cart=>String(cart.Id));
  try{await records.updateMany(actor.tenant_id,actor.user_id,'Cart',ids.map(id=>({id,values})));}
  // One cart that cannot be saved must not leave the others unstamped.
  catch{for(const id of ids)await records.update(actor.tenant_id,actor.user_id,'Cart',id,values).catch(()=>undefined);}
 }catch{/* presence is a hint; never break the app */}
}

/** How long a device may be without a connection before its sales count as left behind
 * (a refresh, a short network drop). */
export const OFFLINE_GRACE_MS=15_000;
/** Longer than the minute stamp: tells a device connected to another server from one that is gone. */
export const OTHER_SERVER_WAIT_MS=60_000;
export type PresenceHost={
 /** Stamps the device Online or Offline; answers when the device was last seen (database time, ms). */
 stamp(actor:Actor,deviceKey:string,online:boolean):Promise<number|undefined>;
 /** When any server last saw the device (database time, ms). */
 lastSeen(actor:Actor,deviceKey:string):Promise<number|undefined>;
 wait?(ms:number):Promise<void>;
};
/** Counts each device's open connections, so only the last one to close marks it Offline. */
export class DevicePresence{
 private readonly open=new Map<string,number>();
 /** Our own newest stamp per device: a later one in the database was made by another server. */
 private readonly stamped=new Map<string,number>();
 private readonly wait:(ms:number)=>Promise<void>;
 constructor(private readonly host:PresenceHost){
  this.wait=host.wait??(ms=>new Promise(resolve=>{setTimeout(resolve,ms).unref?.();}));
 }
 connect(actor:Actor,deviceKey:string):{beat():Promise<void>;close():Promise<void>}{
  const key=actor.tenant_id+'|'+deviceKey;
  this.open.set(key,(this.open.get(key)??0)+1);
  let closed=false;
  return {
   beat:async()=>{if(!closed)await this.online(actor,deviceKey,key);},
   close:async()=>{
    if(closed)return;
    closed=true;
    const left=(this.open.get(key)??1)-1;
    if(left>0){this.open.set(key,left);return;}
    this.open.delete(key);
    await this.leave(actor,deviceKey,key);
   }
  };
 }
 private async online(actor:Actor,deviceKey:string,key:string):Promise<void>{
  const seen=await this.host.stamp(actor,deviceKey,true);
  if(seen!==undefined)this.stamped.set(key,Math.max(seen,this.stamped.get(key)??0));
 }
 private async leave(actor:Actor,deviceKey:string,key:string):Promise<void>{
  await this.wait(OFFLINE_GRACE_MS);
  if(this.open.has(key))return;
  const seen=await this.host.lastSeen(actor,deviceKey);
  if(seen!==undefined&&seen>(this.stamped.get(key)??0)){
   // Seen after our last stamp: it may be connected to another server, which stamps it every minute.
   await this.wait(OTHER_SERVER_WAIT_MS);
   if(this.open.has(key))return;
   const later=await this.host.lastSeen(actor,deviceKey);
   if(later!==undefined&&later>seen){this.stamped.delete(key);return;}
  }
  if(this.open.has(key))return;
  this.stamped.delete(key);
  await this.host.stamp(actor,deviceKey,false);
  // It came back while the Offline stamp was being saved: Online has the last word.
  if(this.open.has(key))await this.online(actor,deviceKey,key);
 }
}
