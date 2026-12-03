/**
 * Fields the signed-in user may not read. The server never sends their values; a display
 * formula that reads one shows MASKED_VALUE (never a blank or 0 that looks like real data).
 * The list comes with the session (fieldAccess) and is reloaded when permissions change.
 * Display only: actions are run and checked on the server.
 */
export const MASKED_VALUE='••••';
/** Thrown by a display formula that reads a field the user may not read. */
export class HiddenValue extends Error{
 readonly hidden=true;
 constructor(readonly field:string){super('No access to '+field);}
}
export const isHiddenValue=(error:unknown):boolean=>Boolean(error)&&typeof error==='object'&&(error as {hidden?:unknown}).hidden===true;

const identityKey=Symbol.for('une.authenticatedFormulaIdentity');
const hiddenMap=():Readonly<Record<string,true>>|undefined=>
 ((globalThis as Record<symbol,unknown>)[identityKey] as {hiddenFields?:Readonly<Record<string,true>>}|undefined)?.hiddenFields;

/** True when the user may not read Object.Field (unknown fields are not hidden). */
export function fieldHidden(object:string|undefined,field:string):boolean{
 if(!object||!field||field.includes('.'))return false;
 const hidden=hiddenMap();
 return Boolean(hidden&&hidden[object+'.'+field]);
}
/** A related value (@Product.ImageUrl on a cart line, path CartLine.Product.ImageUrl): hidden
 * when its last Object.Field is. */
export function relatedHidden(path:string):boolean{
 const parts=path.split('.');
 return parts.length>=2&&fieldHidden(parts[parts.length-2],parts[parts.length-1]);
}
