export type HomeLayout='Desktop'|'Tablet'|'Mobile'|'Custom';
/** Start page layout: the one asked for if published, else the page's default layout, else any
 * published one. No published layouts (older pages): the one asked for (it reads the base layout). */
export function pickHomeLayout(published:readonly string[],defaultLayout:string|null,wanted:HomeLayout):HomeLayout{
  const has=(v:string|null):v is HomeLayout=>Boolean(v)&&published.includes(v as string);
  if(has(wanted)||!published.length)return wanted;
  if(has(defaultLayout))return defaultLayout;
  return (['Desktop','Tablet','Mobile','Custom'] as const).find(v=>published.includes(v))??wanted;
}
