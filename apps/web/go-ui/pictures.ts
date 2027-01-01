/**
 * The pictures and icons of pages built out of sight. A browser fetches and draws a hidden picture
 * only once it is shown, so a page that was ready still opened with empty places for a moment. Here
 * they are fetched and decoded while the page waits.
 */
const icons=new Map<string,HTMLImageElement>();
/** Icons are masks (background or mask pictures in the element's own style). */
export const iconsIn=(style:string):string[]=>[...style.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"']+))\s*\)/g)]
 .map(match=>match[1]??match[2]??match[3]).filter(address=>!address.startsWith('data:'));

function look():void{
 for(const image of document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')){
  if(image.getClientRects().length||!image.getAttribute('src'))continue;
  image.loading='eager';
  // Drawn together with the page, not a moment after it.
  image.decoding='sync';
  image.decode().catch(()=>undefined);
 }
 for(const part of document.querySelectorAll('[style*="url("]'))for(const address of iconsIn(part.getAttribute('style')??'')){
  if(icons.has(address)||icons.size>=300)continue;
  const icon=new Image();
  // As a style asks for a mask: any other way is another copy to the browser.
  icon.crossOrigin='anonymous';
  icon.src=address;
  icons.set(address,icon);
  icon.decode().catch(()=>undefined);
 }
}
/** Nobody touched the screen for this long: looking through all pages takes a moment (~30 ms on a till). */
const QUIET_MS=1_500;
/** Now, and again once something was built or changed, when nobody is tapping. */
export function readyPictures():void{
 look();
 const idle=typeof requestIdleCallback==='function'?requestIdleCallback:(run:()=>void)=>window.setTimeout(run,0);
 let changed=false,touched=0;
 for(const name of ['pointerdown','keydown','wheel','touchstart'])
  window.addEventListener(name,()=>{touched=Date.now();},{capture:true,passive:true});
 new MutationObserver(()=>{changed=true;}).observe(document.body,{subtree:true,childList:true});
 window.setInterval(()=>{
  if(!changed||document.visibilityState==='hidden'||Date.now()-touched<QUIET_MS)return;
  changed=false;idle(look);
 },2_000);
}
