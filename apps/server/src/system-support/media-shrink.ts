/** Makes a new picture smaller before it is stored, with no difference the eye can see.
 * The file type stays the same. GIFs, moving pictures, CMYK and 16-bit pictures are left alone, and the
 * original is kept when the result is not smaller or anything goes wrong.
 * The till does the same in apps/go-runtime/engine/pictureshrink.go: change both together.
 */
import {loadSharp} from './media-resize.js';

/** Longest side kept: the full width of an A4 page at 300 dots per inch is 2480, and screens are sent 1600 at most. */
export const LONGEST_SIDE=2560;
/** Below this there is nothing worth gaining. */
const smallest=50*1024;
const seconds=20;
const types=new Set(['image/jpeg','image/png','image/webp']);

/** One picture at a time, so a batch of uploads cannot use up the server's memory. */
let last:Promise<unknown>=Promise.resolve();
export function shrinkPicture(contentType:string,content:Buffer):Promise<Buffer>{
  if(!types.has(contentType)||content.length<smallest)return Promise.resolve(content);
  const result=last.then(()=>shrink(contentType,content)).catch(error=>{
    console.warn('[media-shrink] kept the original picture:',error instanceof Error?error.message:error);
    return content;
  });
  last=result;
  return result;
}

async function shrink(contentType:string,content:Buffer):Promise<Buffer>{
  const sharp=await loadSharp();
  if(!sharp)return content;
  const meta=await sharp(content).metadata() as {width?:number;height?:number;format?:string;pages?:number;depth?:string;
    space?:string;chromaSubsampling?:string};
  if(!meta.width||!meta.height||'image/'+meta.format!==contentType||(meta.pages??1)>1||meta.depth!=='uchar'
    ||!['srgb','b-w'].includes(meta.space??'')
    ||contentType==='image/png'&&content.includes('acTL'))return content;
  const smaller=Math.max(meta.width,meta.height)>LONGEST_SIDE;
  let work=sharp(content).timeout({seconds}).rotate();
  if(smaller)work=work.resize({width:LONGEST_SIDE,height:LONGEST_SIDE,fit:'inside',withoutEnlargement:true});
  work=work.keepIccProfile();
  // A drawing saved without loss stays without loss.
  const lossless=contentType==='image/png'
    ||contentType==='image/webp'&&content.toString('ascii',0,512).includes('VP8L');
  if(contentType==='image/jpeg')
    work=work.jpeg({quality:88,mozjpeg:true,chromaSubsampling:meta.chromaSubsampling?.startsWith('4:4:4')?'4:4:4':'4:2:0'});
  else if(contentType==='image/png')work=work.png({compressionLevel:9,adaptiveFiltering:true,palette:false});
  else work=work.webp(lossless?{lossless:true}:{quality:90,alphaQuality:100});
  const result:Buffer=await work.toBuffer();
  // Saving a photo again costs a trace of quality each time, so only for a real gain.
  return result.length<content.length*(lossless||smaller?1:0.9)?result:content;
}
