/** Smaller copies of tenant images for `GET /api/media-assets/:id/raw?w=<width>`, so a 5 MB
 * product photo is not sent to a 120 px card. Widths snap UP to fixed steps (cache friendly).
 * Output is WebP. GIFs, images already narrow enough, and any failure return the original bytes.
 * `sharp` is loaded on first use; without it the server still starts and serves originals.
 */
export const MEDIA_WIDTHS=[64,128,256,384,512,768,1024,1600] as const;
/** The allowed width at or above `requested`; undefined = original (no/invalid width). */
export function mediaWidthStep(requested:unknown):number|undefined{
  const n=typeof requested==='number'?requested:typeof requested==='string'&&requested.trim()?Number(requested):NaN;
  if(!Number.isFinite(n)||n<=0)return undefined;
  return MEDIA_WIDTHS.find(width=>width>=n)??MEDIA_WIDTHS[MEDIA_WIDTHS.length-1];
}
export type MediaImage={contentType:string;content:Buffer};
type SharpFactory=(input:Buffer,options?:Record<string,unknown>)=>{
  rotate():any;timeout(options:{seconds:number}):any;metadata():Promise<{width?:number;height?:number;orientation?:number}>;
};
let sharpLoad:Promise<SharpFactory|null>|null=null;
let warned=false;
const warnOnce=(message:string,error?:unknown)=>{
  if(warned)return;warned=true;
  console.warn('[media-resize] '+message+'; serving original images',error instanceof Error?error.message:error??'');
};
export function loadSharp():Promise<SharpFactory|null>{
  sharpLoad??=import('sharp' as string).then(mod=>(mod.default??mod) as SharpFactory)
    .catch(error=>{warnOnce('sharp is not available',error);return null;});
  return sharpLoad;
}
const maxEntries=200,maxBytes=64*1024*1024;
const cache=new Map<string,MediaImage>();
let cachedBytes=0;
function remember(key:string,value:MediaImage){
  if(value.content.length>maxBytes)return;
  const old=cache.get(key);
  if(old){cache.delete(key);cachedBytes-=old.content.length;}
  cache.set(key,value);cachedBytes+=value.content.length;
  while(cache.size>maxEntries||cachedBytes>maxBytes){
    const first=cache.keys().next().value;
    if(first===undefined)break;
    cachedBytes-=cache.get(first)!.content.length;cache.delete(first);
  }
}
export function clearMediaResizeCache(){cache.clear();cachedBytes=0;}
const RESIZABLE=new Set(['image/png','image/jpeg','image/webp']);
/** The image at `width` (already a step), or the original. Never throws. */
export async function resizeMediaImage(
  key:{tenantId:string;id:string;checksum:string},image:MediaImage,width:number|undefined
):Promise<MediaImage>{
  if(!width||!RESIZABLE.has(image.contentType))return image;
  const cacheKey=key.tenantId+'|'+key.id+'|'+key.checksum+'|'+width;
  const hit=cache.get(cacheKey);
  if(hit){cache.delete(cacheKey);cache.set(cacheKey,hit);return hit;}
  const sharp=await loadSharp();
  if(!sharp)return image;
  try{
    const meta=await sharp(image.content).metadata();
    // Width as displayed: EXIF orientations 5-8 swap width and height.
    const shownWidth=(meta.orientation??1)>=5?meta.height:meta.width;
    if(!shownWidth||shownWidth<=width)return image;
    const content:Buffer=await sharp(image.content).rotate()
      .resize({width,withoutEnlargement:true,fit:'inside'}).webp({quality:80}).toBuffer();
    // Keep the original when re-encoding would not make it smaller.
    const result=content.length<image.content.length?{contentType:'image/webp',content}:image;
    remember(cacheKey,result);
    return result;
  }catch(error){
    warnOnce('resize failed',error);
    return image;
  }
}
