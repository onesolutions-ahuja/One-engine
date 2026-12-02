import {pageValueOwners,componentFormulaNames,savedKeysOf} from '../../../../../server/src/expression-engine/PageValueOwners';
type SourceComponent={id:string;type?:string;properties:Record<string,unknown>};
/** PageState: a value an action saves (key = stored key, owner = saving component).
 * CollectionState: what a component publishes when picked (key = Name.state.Field,
 * the stored filter key). Labels are the formula a builder writes. */
export type PageStateChoice={source:'PageState'|'CollectionState';key:string;label:string;owner?:string};
/** List metadata-declared page values, not arbitrary strings or object data.
 * Stable names survive component renames and are scoped to the current page. */
// Builder ribbons ask for this on every draw (several times per click) with the same
// components array: work it out once per array. One collator is much faster than localeCompare.
const cache=new WeakMap<readonly SourceComponent[],PageStateChoice[]>();
const collator=new Intl.Collator();
export function pageStateChoices(components:readonly SourceComponent[]):PageStateChoice[]{
 const cached=cache.get(components);
 if(cached)return cached;
 const result=buildPageStateChoices(components);
 cache.set(components,result);
 return result;
}
function buildPageStateChoices(components:readonly SourceComponent[]):PageStateChoice[]{
 const entries=new Map<string,PageStateChoice>();
 const add=(item:PageStateChoice)=>entries.set(item.source+':'+item.key,item);
 const owners=pageValueOwners(components);
 for(const component of components)
  for(const key of savedKeysOf(component.properties,true)){
   const owner=owners.get(key);
   if(owner)add({source:'PageState',key,owner,label:'@ThisPage.'+owner+'.'+key});
  }
 // What each component publishes when the user picks, types or toggles:
 // @ThisPage.CategoryTabs.Selected.Id / Value / Name / Text.
 const names=componentFormulaNames(components);
 for(const component of components){
  const name=names.get(component.id);
  if(name)for(const field of ['Id','Value','Name','Text'])
   add({source:'CollectionState',key:name+'.state.'+field,owner:name,label:'@ThisPage.'+name+'.Selected.'+field});
 }
 return [...entries.values()].sort((a,b)=>collator.compare(a.label,b.label));
}
