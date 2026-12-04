import {componentInstanceNames} from '../../../../../server/src/system-support/page-component-names';
import type {PageComponentMetadata} from '../../metadata/Definitions/metadata';

/**
 * Renaming a component renames it in the code too: every `@ThisPage.OldName` in the page's
 * actions, code, (General) code and formulas becomes `@ThisPage.NewName`. Its event Subs follow
 * by themselves (Pay_Click becomes NewName_Click: events are kept on the component, not by name).
 * VB6 left both broken; this does not.
 */
export function renameInText(text:string,from:string,to:string):string{
 if(!from||from.toLowerCase()===to.toLowerCase()&&from===to)return text;
 const escaped=from.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return text.replace(new RegExp('(@ThisPage\\.)'+escaped+'(?![A-Za-z0-9_])','gi'),'$1'+to);
}
function renameDeep(value:unknown,from:string,to:string):unknown{
 if(typeof value==='string')return renameInText(value,from,to);
 if(Array.isArray(value)){
  let changed=false;
  const next=value.map(item=>{const out=renameDeep(item,from,to);if(out!==item)changed=true;return out;});
  return changed?next:value;
 }
 if(value&&typeof value==='object'){
  let changed=false;
  const next:Record<string,unknown>={};
  for(const [key,item] of Object.entries(value as Record<string,unknown>)){
   const out=renameDeep(item,from,to);
   if(out!==item)changed=true;
   next[key]=out;
  }
  return changed?next:value;
 }
 return value;
}
/** The page's components with one renamed and every reference to its old name updated. */
export function renamePageComponent<T extends PageComponentMetadata>(components:readonly T[],id:string,name:string,
 /** The old name, when the components already carry the new one. */
 previous?:string):T[]{
 const from=previous??componentInstanceNames(components as never).get(id)??'';
 return components.map(component=>{
  const properties=renameDeep(component.properties,from,name) as T['properties'];
  if(component.id===id)return {...component,properties:{...properties,navigatorName:name}};
  return properties===component.properties?component:{...component,properties};
 });
}
