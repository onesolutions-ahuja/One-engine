/** Provisional Ids of predicted creates are valid UUIDs in a reserved range; the
 * real save replaces them (record sets drop this range when the save answers). */
const provisionalRange='ffffffff-ffff-4fff-8fff-';
export const optimisticIdPrefix=(batch:string)=>provisionalRange+batch;
export const isOptimisticId=(id:unknown)=>typeof id==='string'&&id.startsWith(provisionalRange);

/** A saved row keeps the place (and the key) of the provisional row it replaced: the screen
 * changes that line in place instead of removing one line and drawing another. */
const shownAs=new Map<string,string>();
const SHOWN_LIMIT=500;
export function noteSavedAs(savedId:string,provisionalId:string):void{
 shownAs.set(savedId,provisionalId);
 if(shownAs.size>SHOWN_LIMIT)shownAs.delete(shownAs.keys().next().value as string);
}
/** The provisional Id this saved row was first shown with in this window, if any. */
export const firstShownAs=(id:string):string|undefined=>shownAs.get(id);

/**
 * The saved Id of each row a tap made, once its save is answered. Shared by every screen of this
 * window: Pay, tapped before the sale itself was saved, opens with the provisional Id and goes on
 * with the saved one, instead of opening a second time over itself.
 */
const saved=new Map<string,string>();
const listeners=new Set<(from:string,to:string)=>void>();
const KEPT=500;
export const savedIdOf=(id:string):string=>saved.get(id)??id;
export function rememberSavedId(from:string,to:string):void{
 if(!isOptimisticId(from)||from===to)return;
 saved.set(from,to);
 if(saved.size>KEPT)saved.delete(saved.keys().next().value as string);
 for(const listener of [...listeners])listener(from,to);
}
export function onSavedId(listener:(from:string,to:string)=>void):()=>void{listeners.add(listener);return ()=>{listeners.delete(listener);};}
/** A request's text with the saved Ids known by now. */
export const withSavedIds=(text:string):string=>text.includes(provisionalRange)
 ?text.replace(new RegExp(provisionalRange+'[0-9a-f]{12}','g'),savedIdOf):text;
