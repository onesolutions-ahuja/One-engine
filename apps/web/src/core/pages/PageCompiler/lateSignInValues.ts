/**
 * Two values arrive a moment after a page opens: the Company settings (@ThisTenant.Company.*) and
 * which Till this device is (@ThisPage.Till.*). After signing in on the login page both are there
 * already; after a refresh they are not. A list whose filter reads one waits for it, so it is read
 * once, with the value, instead of being asked without it and staying empty.
 * (Taps and Page Load: pageCodeRuntime.ts sends them to the server, which has both.)
 */
import {pageReferencesIn} from '../../../../../server/src/expression-engine/PageReferences.js';
import {deviceTillState,subscribeDeviceTill} from '../../authentication/TillDevice/deviceTill';
import {companySettingsKnown} from './formulaText';

type Filtered={id?:string;filterFormula?:unknown;filters?:unknown};
const kinds=new WeakMap<object,ReadonlySet<string>>();
/** The kinds of page value a list's filter reads (till, company, …). */
const filterReads=(source:Filtered):ReadonlySet<string>=>{
 let found=kinds.get(source);
 if(!found){
  const values=Array.isArray(source.filters)?source.filters.map(filter=>String((filter as {value?:unknown}|null)?.value??'')):[];
  found=new Set([String(source.filterFormula??''),...values].flatMap(text=>pageReferencesIn(text).map(item=>item.kind as string)));
  kinds.set(source,found);
 }
 return found;
};
export const readsTill=(source:Filtered):boolean=>filterReads(source).has('till');
const tillKnown=()=>['set','unset'].includes(deviceTillState().status);

/** What this list still waits for, or undefined when it can be read now. No answer (offline): the
 * list is read as before, without the value (empty), and its next refresh asks again. */
export function lateValuesReady(source:Filtered,ask:{till():Promise<unknown>;company():Promise<unknown>}):Promise<void>|undefined{
 const waits=[...(readsTill(source)&&!tillKnown()?[ask.till]:[]),
  ...(filterReads(source).has('company')&&!companySettingsKnown()?[ask.company]:[])];
 if(!waits.length)return undefined;
 return Promise.all(waits.map(wait=>wait().catch(()=>undefined))).then(()=>undefined);
}

/** This device became another Till while the page is open: the lists filtered by the Till are read
 * again. Its first answer is not a change (the lists waited for it). Returns stop. */
export function whenTillChanges(sources:readonly (Filtered&{id:string})[],reload:(id:string)=>void):()=>void{
 const lists=sources.filter(readsTill).map(source=>source.id);
 if(!lists.length)return ()=>undefined;
 const now=()=>JSON.stringify(deviceTillState().till);
 let known=tillKnown()?now():null;
 return subscribeDeviceTill(()=>{
  if(!tillKnown())return;
  const next=now(),changed=known!==null&&known!==next;
  known=next;
  if(changed)lists.forEach(reload);
 });
}
