/** Card Grid "Overlay" image placement: the photo fills the card and the text box
 * (title + details) floats on it. The box uses the Card Body colour; Frosted makes
 * that colour see-through with a blur of the photo behind it.
 * Nothing here applies unless imagePlacement is "overlay", so existing cards are unchanged. */

const isTrue=value=>value===true||value==="true";

/** The colour, made see-through. Hex becomes rgba(); any other CSS colour uses color-mix. */
export function smartColorWithAlpha(color,alpha){
 const raw=String(color??"").trim()||"#ffffff";
 const match=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
 if(match){
  const hex=match[1].length===3?match[1].split("").map(c=>c+c).join(""):match[1];
  const n=parseInt(hex,16);
  return "rgba("+(n>>16&255)+","+(n>>8&255)+","+(n&255)+","+alpha+")";
 }
 return "color-mix(in srgb, "+raw+" "+Math.round(alpha*100)+"%, transparent)";
}

/** Style of the floating text box. `color` is the Card Body colour (or the selected-card colour). */
export function smartOverlayBoxStyle(p,{color,inset,radius}){
 const solid=color||"#ffffff";
 const frosted=isTrue(p?.overlayFrosted);
 const rawBlur=Number(p?.overlayBlur);
 const blur=Number.isFinite(rawBlur)?Math.max(0,Math.min(60,Math.round(rawBlur))):12;
 const filter=frosted?"blur("+blur+"px) saturate(160%)":undefined;
 return {
  position:"absolute",left:inset,right:inset,bottom:inset,zIndex:1,
  display:"flex",flexDirection:"column",minWidth:0,
  maxHeight:"calc(100% - "+(inset*2)+"px)",overflowY:"auto",scrollbarWidth:"none",
  borderRadius:Math.max(0,radius-Math.round(inset/2)),
  background:frosted?smartColorWithAlpha(solid,0.6):solid,
  backdropFilter:filter,WebkitBackdropFilter:filter,
  border:frosted?"1px solid rgba(255,255,255,.35)":undefined,
  boxShadow:frosted?undefined:"0 4px 14px #0002",
  // Used by smart.css when the device asks for less transparency.
  "--smart-overlay-solid":solid
 };
}

/** Details (description, value, buttons) show always, or only on the selected card. */
export function smartDetailsHidden(p,selected){
 return p?.detailsReveal==="selected"&&p?.builderPreview!==true&&!selected;
}
