export type HomeLayout='Desktop'|'Tablet'|'Mobile'|'Custom';
const ORDER:readonly HomeLayout[]=['Desktop','Tablet','Mobile','Custom'];
/** A page's device ('Phone' in page settings) as its layout name ('Mobile'). */
const layoutOf=(device:string):HomeLayout|undefined=>
  device==='Phone'?'Mobile':ORDER.find(layout=>layout===device);
/** Start page layout, only among the layouts the page is built for (page settings > devices; a
 * Custom-only page has an empty Desktop layout): the one asked for, else the page's default
 * layout, else the first one it has. Published layouts win over unpublished ones. */
export function pickHomeLayout(published:readonly string[],defaultLayout:string|null,wanted:HomeLayout,
  devices:readonly string[]=[]):HomeLayout{
  const built=devices.map(layoutOf).filter((layout):layout is HomeLayout=>Boolean(layout));
  const pool=built.length?built:[...ORDER];
  const live=pool.filter(layout=>published.includes(layout));
  const usable=live.length?live:pool;
  if(usable.includes(wanted))return wanted;
  const fallback=defaultLayout?layoutOf(defaultLayout):undefined;
  if(fallback&&usable.includes(fallback))return fallback;
  return ORDER.find(layout=>usable.includes(layout))??wanted;
}
