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
