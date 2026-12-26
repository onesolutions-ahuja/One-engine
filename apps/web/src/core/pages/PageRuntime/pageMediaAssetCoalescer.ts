/** Permission-scoped image data: share in-flight reads and reuse fresh data
 * across editor/preview remounts. Cache entries are bounded by count and bytes,
 * scoped to the authenticated token, and invalidated by media writes.
 */
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Asset={value:unknown;expiresAt:number;bytes:number};
const inFlight=new WeakMap<Request,Map<string,Promise<unknown>>>();
const settled=new WeakMap<Request,Map<string,Asset>>();
const validMediaId=/^[0-9a-f-]{36}$/i;
const mediaTtlMs=30_000,maxAssets=64,maxBytes=20*1024*1024;
let mediaGeneration=0;
/** Reads image bytes with the signed-in token (set by authClient). Without it: the JSON (base64) route. */
let blobReader:((path:string)=>Promise<Blob>)|null=null;
export function setPageMediaBlobReader(reader:((path:string)=>Promise<Blob>)|null){blobReader=reader;}
const IMAGE_TYPES=new Set(['image/png','image/jpeg','image/webp','image/gif']);
/** Widths the server makes smaller copies at (apps/server/src/system-support/media-resize.ts). */
export const MEDIA_WIDTHS=[64,128,256,384,512,768,1024,1600] as const;
/** The allowed width at or above `width` (e.g. CSS width x devicePixelRatio, capped at 1600);
 * undefined = the original picture. Snapping means small size changes do not refetch. */
export function mediaWidthStep(width:unknown):number|undefined{
 const n=Number(width);
 if(typeof width!=='number'||!Number.isFinite(n)||n<=0)return undefined;
 return MEDIA_WIDTHS.find(step=>step>=n)??MEDIA_WIDTHS[MEDIA_WIDTHS.length-1];
}
/** The image as a blob: URL (33% fewer bytes than base64, cached by the browser for a day). */
async function readAsBlobUrl(id:string,width?:number):Promise<{contentType:string;url:string;contentBase64:'';bytes:number}>{
 const blob=await blobReader!('/media-assets/'+id+'/raw'+(width?'?w='+width:''));
 const contentType=(blob.type||'').split(';')[0]!.trim().toLowerCase();
 if(!IMAGE_TYPES.has(contentType))throw Error('Media asset is not an image');
 return {contentType,url:URL.createObjectURL(blob),contentBase64:'',bytes:blob.size};
}
/** A cached blob: URL is let go a minute after it leaves the cache (pictures already drawn stay). */
const releaseLater=(value:unknown)=>{
 const url=(value as {url?:unknown})?.url;
 if(typeof url==='string'&&url.startsWith('blob:')&&typeof URL.revokeObjectURL==='function')
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
};
const blobTtlMs=10*60_000;
/** The picture as this page already holds it (any width): drawn at once, a sharper copy follows. */
export function heldPageMediaAsset(request:Request,id:string,authorizationIdentity:string):string{
 if(!authorizationIdentity)return '';
 const start=mediaGeneration+'|'+authorizationIdentity+'|'+id;
 let url='';
 for(const [key,asset] of settled.get(request)??[])
  if((key===start||key.startsWith(start+'|w'))&&asset.expiresAt>Date.now())url=String((asset.value as {url?:unknown}).url??'');
 return url;
}
export function invalidatePageMediaAssets():void {mediaGeneration++;}
/** `width` (optional): the drawn width in device pixels; the server sends a smaller copy. */
export function requestPageMediaAsset<T>(
 request:Request,id:string,authorizationIdentity:string,width?:number
):Promise<T>{
 if(!validMediaId.test(id))return Promise.reject(Error('Invalid media asset ID'));
 // An unauthenticated read is never cached.
 if(!authorizationIdentity)return request<T>('/media-assets/'+id);
 // Smaller copies come only from the raw (blob) route; the JSON route is always the original.
 const step=blobReader?mediaWidthStep(width):undefined;
 const key=mediaGeneration+'|'+authorizationIdentity+'|'+id+(step?'|w'+step:'');
 let cached=settled.get(request);
 if(!cached){cached=new Map();settled.set(request,cached);}
 const saved=cached.get(key);
 if(saved){
  if(saved.expiresAt>Date.now()){
   cached.delete(key);cached.set(key,saved);
   return Promise.resolve(saved.value as T);
  }
  cached.delete(key);releaseLater(saved.value);
 }
 let entries=inFlight.get(request);
 if(!entries){entries=new Map();inFlight.set(request,entries);}
 const found=entries.get(key);
 if(found)return found as Promise<T>;
 if(entries.size>=128)return request<T>('/media-assets/'+id);
 const pending=(blobReader?readAsBlobUrl(id,step):request<T>('/media-assets/'+id)) as Promise<T>;
 entries.set(key,pending);
 void pending.then(value=>{
  // Do not cache an answer whose permission context was invalidated during load.
  if(key.startsWith(mediaGeneration+'|')&&value&&typeof value==='object'&&
   typeof (value as {contentBase64?:unknown}).contentBase64==='string'){
   const blob=typeof (value as {url?:unknown}).url==='string';
   const bytes=blob?Number((value as {bytes?:unknown}).bytes)||0:(value as unknown as {contentBase64:string}).contentBase64.length;
   if(bytes<=maxBytes){
    cached!.delete(key);
    cached!.set(key,{value,bytes,expiresAt:Date.now()+(blob?blobTtlMs:mediaTtlMs)});
    let total=[...cached!.values()].reduce((sum,asset)=>sum+asset.bytes,0);
    while(cached!.size>maxAssets||total>maxBytes){
     const first=cached!.keys().next().value;
     if(first===undefined)break;
     total-=cached!.get(first)!.bytes;
     releaseLater(cached!.get(first)!.value);
     cached!.delete(first);
    }
   }
  }
  if(entries!.get(key)===pending)entries!.delete(key);
 },()=>{if(entries!.get(key)===pending)entries!.delete(key);});
 return pending;
}
