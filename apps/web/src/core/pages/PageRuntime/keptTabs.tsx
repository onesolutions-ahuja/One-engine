import {createContext,useContext,useEffect,useLayoutEffect,useMemo,useRef,type CSSProperties,type ReactNode} from 'react';
import {CompiledRuntimeContext} from '../PageCompiler/compiledRuntimeContext';

/**
 * Tabs of a Smart MultiPage stay as they are when another tab opens, like the sheets of a
 * workbook: going back shows the tab at once instead of building it again (~0.5 s on a till).
 * While nobody looks at a tab its parts stand still: nothing is redrawn and its lists are not
 * read. What changed meanwhile is drawn, once, as the tab opens.
 */
export type TabGate={readonly paused:boolean;
 /** Called when the tab is hidden and when it opens again. */
 subscribe(listener:()=>void):()=>void};
const TabGateContext=createContext<TabGate|null>(null);
/** The tab this part of the page is on; null outside tabs. */
export const useTabGate=()=>useContext(TabGateContext);

type OwnGate=TabGate&{hide(hidden:boolean):void;follow():()=>void};
export function createTabGate(parent:TabGate|null,startsHidden=false):OwnGate{
 const listeners=new Set<()=>void>();
 let hidden=startsHidden,paused=hidden||Boolean(parent?.paused);
 const settle=()=>{
  const next=hidden||Boolean(parent?.paused);
  if(next===paused)return;
  paused=next;
  for(const listener of [...listeners])listener();
 };
 return {
  get paused(){return paused;},
  subscribe(listener){listeners.add(listener);return ()=>{listeners.delete(listener);};},
  hide(value){hidden=value;settle();},
  // A tab inside a tab: hidden with the one it is on.
  follow(){settle();return parent?.subscribe(settle)??(()=>{});}
 };
}

/** Subscribe through a gate: nothing is heard while the tab is hidden; as it opens, `listener`
 * runs once if something was missed. `leave`: really unsubscribe meanwhile (a list nobody looks
 * at is not read), then subscribe again and look. */
export function gatedSubscribe(gate:TabGate|null,subscribe:(listener:()=>void)=>()=>void,listener:()=>void,leave=false):()=>void{
 if(!gate)return subscribe(listener);
 let missed=false;
 const hear=()=>{if(gate.paused)missed=true;else listener();};
 let stop:(()=>void)|null=leave&&gate.paused?null:subscribe(hear);
 const off=gate.subscribe(()=>{
  if(gate.paused){if(leave){stop?.();stop=null;}return;}
  if(!stop){stop=subscribe(hear);missed=true;}
  if(missed){missed=false;listener();}
 });
 return ()=>{off();stop?.();};
}

/** One tab. Smart MultiPage reads the data-page-* names and sets data-page-hidden. */
export function TabPage({children,'data-page-hidden':hiddenMark,...names}:{children?:ReactNode;'data-page-hidden'?:string;[name:`data-page-${string}`]:string|undefined}){
 const hidden=hiddenMark==='true';
 const parent=useTabGate();
 // Built out of sight: what is on it knows from its first draw that nobody looks.
 const startsHidden=useRef(hidden);
 const gate=useMemo(()=>createTabGate(parent,startsHidden.current),[parent]);
 // Hidden: the same elements as before, so React has nothing to do under here.
 const kept=useRef(children);
 if(!hidden)kept.current=children;
 // The page moved on (another sale, another person): this tab is drawn with it when it opens.
 const runtime=useContext(CompiledRuntimeContext),drawnWith=useRef(runtime);
 if(!hidden||drawnWith.current===null)drawnWith.current=runtime;
 // Before the browser paints: the tab opens with what changed while it was hidden.
 useLayoutEffect(()=>{gate.hide(hidden);},[gate,hidden]);
 useEffect(()=>gate.follow(),[gate]);
 const style:CSSProperties={display:hidden?'none':'contents'};
 return <TabGateContext.Provider value={gate}><CompiledRuntimeContext.Provider value={drawnWith.current}>
  <div {...names} style={style}>{kept.current}</div></CompiledRuntimeContext.Provider></TabGateContext.Provider>;
}

/** Every Smart component stands still by itself while hidden, a new one too, except these: they use
 * a camera, play, or pair screens. A tab with one of them, or with a component of the tenant's own
 * making, is built again when it opens, as before. */
const LIVES_ON=new Set(['smart_scanner','smart_video','smart_paired_screens']);
export const standsStill=(type:string)=>type.startsWith('Custom:smart_')&&!LIVES_ON.has(type.slice('Custom:'.length));
