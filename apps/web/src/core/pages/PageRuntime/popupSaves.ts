import type {PageMutationDetail} from './pageMutationScope';

/**
 * What a popup saved while it was open, so the page that opened it reads again only that when
 * it closes (it used to read every list again, even after a popup that saved nothing).
 *
 * Every save on a page is announced as 'metadrive:page-flow-mutated' with the Objects it wrote.
 * A notice without Objects (a Flow) means "anything may have changed": the whole page is read.
 */
type Target=Pick<Window,'addEventListener'|'removeEventListener'>;
export type PopupSaves={
 /** The notice for the opening page, or null when the popup saved nothing. */
 notice(liveConnected:boolean):Pick<PageMutationDetail,'objectApiNames'>|null;
 /** The popup closed. A save still on its way when it closed is handed over when it lands. */
 closed(late:(detail:Pick<PageMutationDetail,'objectApiNames'>)=>void):void;
 stop():void;
};
/** A tap's answer never takes longer than this. */
export const LATE_SAVE_MS=15_000;

export function watchPopupSaves(instance:string,target:Target=window):PopupSaves{
 const objects=new Set<string>();
 let unknown=false;
 let late:((detail:Pick<PageMutationDetail,'objectApiNames'>)=>void)|null=null;
 const onSaved=(event:Event)=>{
  const detail=(event as CustomEvent<PageMutationDetail|undefined>).detail;
  // Predictions are not saves: the real one follows.
  if(detail?.pageSessionKey!==instance||detail.optimistic)return;
  const names=detail.objectApiNames;
  // A tap that only read (or only changed values on the page) names no Object: nothing was saved.
  if(names&&!names.length)return;
  if(late){late(names?{objectApiNames:names}:{});return;}
  if(!names)unknown=true;
  else for(const name of names)objects.add(name);
 };
 target.addEventListener('metadrive:page-flow-mutated',onSaved);
 const stop=()=>target.removeEventListener('metadrive:page-flow-mutated',onSaved);
 return {
  // Without the live stream, changes made by others meanwhile are only seen by reading again.
  notice:liveConnected=>unknown||!liveConnected?{}:objects.size?{objectApiNames:[...objects]}:null,
  closed(next){late=next;setTimeout(stop,LATE_SAVE_MS);},
  stop
 };
}
