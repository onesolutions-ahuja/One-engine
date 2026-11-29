/** Two tabs of one MultiPage with the same id make SCREEN(page, Pages, n) ambiguous: never store that. */
export function duplicateMultiPageTabId(components:unknown):string|null{
  if(!Array.isArray(components))return null;
  type Item={id?:unknown;type?:unknown;label?:unknown;properties?:Record<string,unknown>};
  const items=components as Item[];
  for(const multiPage of items.filter(item=>item?.type==='Custom:smart_multipage')){
    const seen=new Map<number,string>();
    for(const tab of items.filter(item=>item?.properties?.layoutParentId===multiPage.id)){
      const id=tab.properties?.pageIndex;
      if(typeof id!=='number'||!Number.isInteger(id))continue;
      const name=String(tab.label??tab.id);
      const other=seen.get(id);
      if(other!==undefined){
        const pages=String(multiPage.properties?.navigatorName||multiPage.label||multiPage.id);
        return `Tabs "${other}" and "${name}" of ${pages} both have id ${id}. Each tab needs its own id.`;
      }
      seen.set(id,name);
    }
  }
  return null;
}
