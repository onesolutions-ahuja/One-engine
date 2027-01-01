const idPattern=/^(?:asset:)?([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const types=new Set(["image/png","image/jpeg","image/webp","image/gif"]);
/** Widths the server makes smaller copies at (server media-resize.ts). */
const widths=[64,128,256,384,512,768,1024,1600];
const HIDDEN_WIDTH=256;
/** Drawn CSS width x screen density (capped at 1600), rounded UP to an allowed width.
 *  undefined = the original picture (nothing measured). */
export function tenantImageWidth(cssWidth,pixelRatio=1){
  const px=Number(cssWidth)*(Number(pixelRatio)>0?Number(pixelRatio):1);
  if(!Number.isFinite(px)||px<=0)return undefined;
  return widths.find(w=>w>=Math.min(px,1600));
}
/** The width to ask for: the width of the box the picture sits in (its parent), measured once
 *  on screen. The parent is used, not the <img>, because an <img> with no CSS width is drawn at
 *  the size of whatever copy it got. Use: const [ref,width]=useTenantImageWidth(); <img ref={ref}>.
 *  null = not measured yet (wait); undefined = original; grows only, so shrinking never refetches. */
const roomWidths=new WeakMap();
/** Pictures of one list sit in boxes of one size. Measuring each box of a page that was just drawn made
 * the browser lay the page out again and again (135 ms of a category change): the first is measured,
 * the others start from it and are checked once the browser has laid them out anyway. */
const roomOf=box=>{
  const list=box.closest?.("[data-compiled-component]");
  if(!list)return null;
  let held=roomWidths.get(list);
  if(!held){held=new Map();roomWidths.set(list,held);}
  const key=String(box.className)+"|"+(box.parentElement?.className??"");
  return {get:()=>held.get(key),set:width=>{held.set(key,width);}};
};
export function useTenantImageWidth(){
  const [node,setNode]=React.useState(null);
  const [width,setWidth]=React.useState(null);
  const box=node?.parentElement??null;
  const guessed=React.useRef(false);
  React.useEffect(()=>{
    if(!node)return;
    if(!box||typeof box.getBoundingClientRect!=="function"){setWidth(prev=>prev===null?undefined:prev);return;}
    const room=roomOf(box),watched=typeof ResizeObserver==="function";
    const measure=()=>{
      const ratio=typeof window!=="undefined"&&window.devicePixelRatio||1;
      // Built out of sight (a page or popup kept ready): nothing to measure yet, but the picture is
      // to be there when it opens. A usual size now, its own once it is on screen.
      if(typeof box.getClientRects==="function"&&!box.getClientRects().length){
        setWidth(prev=>{if(prev!==null)return prev;guessed.current=true;return HIDDEN_WIDTH;});
        return;
      }
      const next=tenantImageWidth(box.getBoundingClientRect().width,ratio);
      const first=guessed.current;
      guessed.current=false;
      if(next)room?.set(next);
      setWidth(prev=>prev===null||first&&next?next:next&&prev&&next>prev?next:prev);
    };
    const like=watched?room?.get():undefined;
    if(like)setWidth(prev=>prev===null?like:prev);
    else measure();
    if(!watched)return;
    const observer=new ResizeObserver(measure);
    observer.observe(box);
    return ()=>observer.disconnect();
  },[node,box]);
  return [setNode,width];
}
/** Tenant image bytes belong to this component instance, never a global cross-tenant cache.
 *  A new inline loadAsset callback on a parent render must NOT clear a stable picture. */
/*  `width` (optional): from useTenantImageWidth; null waits for it, undefined = original. */
export function useTenantImageSource(src,loadAsset,width) {
  const imageSource=typeof src==="string"?src.trim():"";
  // A picture this page already holds (a tab opened again) is there in the first paint.
  const [loaded,setLoaded]=React.useState(()=>{
    const id=imageSource.match(idPattern)?.[1],url=id&&typeof loadAsset?.held==="function"?loadAsset.held(id):"";
    return url?{src:imageSource,url}:{src:"",url:""};
  });
  const loader=React.useRef(loadAsset);
  loader.current=loadAsset;
  React.useEffect(()=>{
    let active=true;
    const match=imageSource.match(idPattern);
    if(!match||typeof loader.current!=="function"||width===null)return ()=>{active=false;};
    Promise.resolve().then(()=>width?loader.current(match[1],width):loader.current(match[1])).then(asset=>{
      // Bytes from /media-assets/:id/raw, held as a blob: URL by the host.
      if(active&&asset&&types.has(asset.contentType)&&typeof asset.url==="string"&&asset.url.startsWith("blob:")){
        setLoaded(prev=>prev.src===imageSource&&prev.url===asset.url?prev:{src:imageSource,url:asset.url});return;
      }
      if(!active||!asset||!types.has(asset.contentType)
        ||typeof asset.contentBase64!=="string"
        ||asset.contentBase64.length>7100000
        ||!/^[A-Za-z0-9+/]+={0,2}$/.test(asset.contentBase64))return;
      setLoaded({src:imageSource,url:"data:"+asset.contentType+";base64,"+asset.contentBase64});
    }).catch(()=>{if(active)setLoaded({src:imageSource,url:""});});
    return ()=>{active=false;};
  },[imageSource,width]);
  // HTTP(S) URLs and inline raster images need no tenant media request.
  const external=/^https?:\/\//i.test(imageSource)
   ||/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(imageSource);
  // Never flash a previous asset while a different image is being requested
  // (a sharper copy of the same image keeps showing the current one until it arrives).
  const source=external?imageSource:loaded.src===imageSource?loaded.url:"";
  return source;
}
export default function OneTenantImage({src,alt="",loadAsset,...props}){
  // Ask for a copy as wide as the box is drawn, not the full-size upload.
  const [ref,width]=useTenantImageWidth();
  const source=useTenantImageSource(src,loadAsset,width);
  // Off-screen pictures wait until scrolled near; decoding does not block the page.
  return source?<img ref={ref} loading="lazy" decoding="async" {...props} src={source} alt={alt}/>:
    <span ref={ref} className="one-empty" role="status">Image unavailable</span>;
}
