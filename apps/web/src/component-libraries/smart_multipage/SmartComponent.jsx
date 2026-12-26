import {applyFillGradients} from "../smart/shared/fillGradient.mjs";
import {activePage,shownPages,tabBarLook} from "./multiPageModel.js";
import {smartIconPaint} from "../smart_icon/iconPaint.js";

/** Work for a moment nobody uses the screen: one piece at a time over the whole page, each after
 * three seconds without a tap or a key and with no popup open. */
const QUIET_MS=3000;
const waiting=[];
let quietTimer=0,lastUsed=0;
const useNow=()=>{lastUsed=Date.now();};
const runQuiet=()=>{
 quietTimer=0;
 if(!waiting.length)return;
 const left=QUIET_MS-(Date.now()-lastUsed);
 if(left>0||document.visibilityState==="hidden"||document.querySelector("dialog[open]")){quietTimer=setTimeout(runQuiet,Math.max(left,250));return;}
 const run=waiting.shift();
 const idle=typeof requestIdleCallback==="function"?requestIdleCallback:work=>setTimeout(work,0);
 idle(()=>{if(Date.now()-lastUsed<QUIET_MS)waiting.unshift(run);else run();quietTimer=quietTimer||setTimeout(runQuiet,300);},{timeout:1000});
};
function whenQuiet(run){
 if(!lastUsed){lastUsed=Date.now();for(const name of ["pointerdown","keydown"])window.addEventListener(name,useNow,{capture:true,passive:true});}
 waiting.push(run);
 quietTimer=quietTimer||setTimeout(runQuiet,300);
 return ()=>{const at=waiting.indexOf(run);if(at>=0)waiting.splice(at,1);};
}

/**
 * Smart MultiPage: a card with tabs, like the VBA MultiPage. Each direct child of this
 * component is one page (its own design area; usually a Smart Container). The page key
 * is the child's "Page key" property or, when blank, its name.
 *  - Visible tabs: formula giving the page keys to show, e.g. =@ThisPage.Mode1&","&@ThisPage.Mode2.
 *    Blank shows every page. A new package just adds a page; nothing else changes.
 *  - Active tab: formula giving the open page; a tapped tab wins until that formula changes.
 *  - Show tab bar off: pages switch only by formula.
 *  - Tab alignment / size / shape: Segmented is a compact macOS-style control (centred by
 *    default); Stretch keeps the old full-width bar.
 *  - Change event: runs with the tapped page key, e.g. @ThisPage.PayTab.Value = @Value.
 *  - Tab icons: each page's "Tab icon" (pageIcon); Tab icon colour / Selected tab icon colour
 *    on the MultiPage (blank: grey, and blue on the open tab).
 *  - SCREEN(page, MultiPage, n) opens tab n (the tab's id: data-page-requested on that page).
 *  - A tab the page can hold still (TabPage in keptTabs.tsx) stays as it is while another is open:
 *    it gets data-page-hidden and shows again at once. Any other tab is built when it opens.
 *  - Designer: click a tab to open and edit it, double-click to rename; tabs are added from the
 *    MultiPage bar under the canvas (the Page Builder handles these through data-multipage-*).
 */
export default function SmartComponent(rawProps){const p=applyFillGradients(rawProps);
 const pages=React.Children.toArray(p.children)
  .filter(child=>child&&child.props&&child.props["data-page-key"]!=null)
  .map(child=>({key:String(child.props["data-page-key"]),label:String(child.props["data-page-label"]??child.props["data-page-key"]),
   icon:child.props["data-page-icon"]?String(child.props["data-page-icon"]):"",
   selected:child.props["data-page-selected"]==="true",
   requested:child.props["data-page-requested"]?String(child.props["data-page-requested"]):"",node:child}));
 const builder=p.builderPreview===true;
 const shown=shownPages(pages,p.multiPageVisible,builder);
 const formulaActive=String(p.multiPageActive??"").trim();
 // SCREEN(page, MultiPage, n) opens that tab; a later tap or a newer SCREEN wins.
 const requested=pages.find(page=>page.requested);
 const requestKey=requested?requested.requested+":"+requested.key:"";
 // Start on the asked-for tab in the first paint (no flash of tab 1).
 const [picked,setPicked]=React.useState(()=>requested&&!builder?requested.key:null);
 // A new Active tab value (e.g. the other split row tapped) takes over from a tapped tab; not on first paint.
 const mounted=React.useRef(false);
 React.useEffect(()=>{if(mounted.current)setPicked(null);},[formulaActive]);
 const firstRequest=React.useRef(requestKey);
 React.useEffect(()=>{
  if(!mounted.current){mounted.current=true;if(requestKey===firstRequest.current)return;}
  if(requested&&!builder)setPicked(requested.key);
 },[requestKey]);
 // The page was opened again (it was kept out of sight): on the tab asked for, else its first.
 const again=pages[0]?.node.props["data-page-again"];
 const lastAgain=React.useRef(again);
 React.useLayoutEffect(()=>{if(again!==lastAgain.current){lastAgain.current=again;setPicked(requested?requested.key:null);}},[again]);
 const selected=builder?shown.find(page=>page.selected)?.key:undefined;
 const open=activePage(shown,{picked,active:formulaActive,selected});
 const visited=React.useRef(new Set());
 if(open)visited.current.add(open.key);
 // An app published with Publish GO: its other tabs are built out of sight once the page is quiet,
 // so the first opening of each is instant too.
 const [,setReady]=React.useState(0);
 const unbuilt=builder||globalThis.__go?.keepsReady!==true||!open?[]
  :shown.filter(page=>typeof page.node.type!=="string"&&!visited.current.has(page.key)).map(page=>page.key);
 const nextUp=unbuilt[0];
 React.useEffect(()=>nextUp===undefined?undefined:whenQuiet(()=>{visited.current.add(nextUp);setReady(count=>count+1);}),[nextUp]);
 const drawn=shown.filter(page=>page===open||!builder&&typeof page.node.type!=="string"&&visited.current.has(page.key));
 const tabBar=p.multiPageTabBar!==false&&p.multiPageTabBar!=="false";
 const style=["Tabs","Pills","Segmented"].includes(p.multiPageTabStyle)?p.multiPageTabStyle:"Segmented";
 const look=tabBarLook(p);
 const choose=key=>{
  setPicked(key);
  if(!p.previewOnly&&!builder&&typeof p.onAction==="function")
   void Promise.resolve(p.onAction({event:"change",value:key})).catch(()=>{});
 };
 const radius=Number.isFinite(Number(p.radius))?Number(p.radius):12;
 // Many tabs: the strip scrolls sideways; arrows show only when tabs are hidden that side.
 const strip=React.useRef(null);
 const [more,setMore]=React.useState({left:false,right:false});
 const measure=React.useCallback(()=>{
  const el=strip.current;if(!el)return;
  const next={left:el.scrollLeft>1,right:el.scrollLeft+el.clientWidth<el.scrollWidth-1};
  setMore(old=>old.left===next.left&&old.right===next.right?old:next);
 },[]);
 React.useEffect(()=>{
  const el=strip.current;if(!el)return undefined;
  measure();
  const observer=typeof ResizeObserver==="function"?new ResizeObserver(measure):null;
  observer?.observe(el);
  return ()=>observer?.disconnect();
 },[measure,shown.length,tabBar]);
 // Keep the open tab in view (never scrolls the page itself).
 React.useEffect(()=>{
  const el=strip.current;const tab=el?.querySelector("button.active");
  if(!el||!tab)return;
  if(tab.offsetLeft<el.scrollLeft)el.scrollLeft=tab.offsetLeft;
  else if(tab.offsetLeft+tab.offsetWidth>el.scrollLeft+el.clientWidth)el.scrollLeft=tab.offsetLeft+tab.offsetWidth-el.clientWidth;
  measure();
 },[open?.key,measure]);
 const scrollTabs=dir=>{const el=strip.current;if(el)el.scrollBy({left:dir*Math.max(120,el.clientWidth*.7),behavior:"smooth"});};
 return <div className={"smart-multipage is-"+style.toLowerCase()+" align-"+look.align+" size-"+look.size+" shape-"+look.shape}
  data-builder-preview={builder?"true":undefined}
  style={{background:p.backgroundColor||undefined,borderRadius:radius,
   border:p.borderColor?"1px solid "+p.borderColor:undefined}}>
  {tabBar&&(shown.length>0||builder)&&<div className="smart-multipage-tabbar">
   {more.left&&<button type="button" className="smart-multipage-scroll is-left" aria-label="Show earlier tabs"
    data-multipage-scroll="-1" onClick={()=>scrollTabs(-1)}>‹</button>}
   <div className="smart-multipage-tabs" role="tablist" aria-label={p.label||"Pages"} ref={strip} onScroll={measure}>
    {shown.map(page=><button type="button" role="tab" key={page.key} aria-selected={open?.key===page.key}
     data-multipage-tab={page.key} title={builder?"Click to open this tab; double-click to rename":undefined}
     className={open?.key===page.key?"active":""} onClick={()=>choose(page.key)}>
     {page.icon&&<span className="smart-multipage-tab-icon" aria-hidden="true"
      style={smartIconPaint(page.icon,open?.key===page.key?(p.multiPageSelectedIconColor||"#007aff"):(p.multiPageIconColor||"#3a3a3c"))}/>}
     <span className="smart-multipage-tab-label">{page.label}</span></button>)}
   </div>
   {more.right&&<button type="button" className="smart-multipage-scroll is-right" aria-label="Show more tabs"
    data-multipage-scroll="1" onClick={()=>scrollTabs(1)}>›</button>}
  </div>}
  <div className="smart-multipage-page" role="tabpanel">
   {drawn.map(page=>page===open?page.node:React.cloneElement(page.node,{"data-page-hidden":"true"}))}
   {!open&&<span className="smart-multipage-empty">{String(p.multiPageEmptyText??"")||
    (builder?"Add a tab from the MultiPage bar below":"")}</span>}
  </div>
 </div>;
}
