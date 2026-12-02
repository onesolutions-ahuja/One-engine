/** Resize grips show the true component bounds within the visible editor only.
 * Unlike temporary proxy grips, every visible handle is on its real edge.
 * Scroll the page viewport to reach a component edge outside the viewport.
 */
export type OverlayRect={left:number;top:number;right:number;bottom:number;width:number;height:number};
export type OverlayEdge='n'|'ne'|'e'|'se'|'s'|'sw'|'w'|'nw';
const edges:OverlayEdge[]=['n','ne','e','se','s','sw','w','nw'];
const xRatio:Record<OverlayEdge,number>={n:.5,ne:1,e:1,se:1,s:.5,sw:0,w:0,nw:0};
const yRatio:Record<OverlayEdge,number>={n:0,ne:0,e:.5,se:1,s:1,sw:1,w:.5,nw:0};
export type OverlayPoint={edge:OverlayEdge;left:number;top:number;proxy:false};
export type OverlayGeometry={points:OverlayPoint[];clip:{left:number;top:number;right:number;bottom:number}};
const clamp=(value:number,low:number,high:number)=>Math.max(low,Math.min(value,high));
export function canvasResizeOverlayGeometry(
 box:OverlayRect,viewport:OverlayRect,screen:{width:number;height:number}
):OverlayGeometry {
 const clip={left:clamp(viewport.left,0,screen.width),top:clamp(viewport.top,0,screen.height),
  right:clamp(viewport.right,0,screen.width),bottom:clamp(viewport.bottom,0,screen.height)};
 const visible={left:Math.max(box.left,clip.left),top:Math.max(box.top,clip.top),
  right:Math.min(box.right,clip.right),bottom:Math.min(box.bottom,clip.bottom)};
 // Only hide grips when the item is fully out of view. A small item (short
 // label, low zoom) still needs them, or it can never be resized again.
 if(visible.right-visible.left<=0||visible.bottom-visible.top<=0)
  return {points:[],clip};
 // On a tiny box the middle grips would sit on top of the corners: drop them,
 // the corners still resize both ways.
 const tooShort=box.height<36,tooNarrow=box.width<36;
 const points:OverlayPoint[]=[];
 for(const edge of edges){
  if((tooShort&&(edge==='e'||edge==='w'))||(tooNarrow&&(edge==='n'||edge==='s')))continue;
  const x=box.left+box.width*xRatio[edge];
  const y=box.top+box.height*yRatio[edge];
  // A PowerPoint-style grip always represents the actual component edge.
  // Never relocate an off-screen edge into the middle of the component, but an edge
  // that sits right on the viewport edge (a full-page component) keeps its grip just inside.
  const near=30;
  if(x<clip.left-near||x>clip.right+near||y<clip.top-near||y>clip.bottom+near)continue;
  points.push({edge,left:clamp(x,clip.left+10,clip.right-10),top:clamp(y,clip.top+10,clip.bottom-10),proxy:false});
 }
 return {points,clip};
}
