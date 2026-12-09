import {fillComponentDefaults} from './fillComponentDefaults';
import {resolveSmartValues,smartPropertyPlan}
  from '../../../../component-libraries/smart/shared/SmartResolvedProperties.mjs';
import type {LightningPageMetadata} from '../../../metadata/Definitions/metadata';
import type {SharedRibbonCatalog} from '../builderPropertyInventory';

type Components=LightningPageMetadata['components'];
type Component=Components[number];
type Library=Parameters<typeof fillComponentDefaults>[2];
type Position=Component['position'];

/** JSON with sorted keys: two property sets with the same values are equal whatever their key order. */
const stable=(value:unknown):string=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)
  ?Object.fromEntries(Object.entries(item as Record<string,unknown>).sort(([a],[b])=>a<b?-1:a>b?1:0)):item);

/** The final value of every property of one component, as plain values: typed values stay;
 * everything else gets the value the builder draws for it (catalog default, the Smart code's fallback,
 * the CSS default, or a value worked out from other properties and the position of this layout).
 * Every Save works all values out again. The builder draws from the same functions
 * (SmartResolvedProperties.mjs): a value equal to the default of an unset property draws the same
 * either way, so the look does not change. */
export function resolveComponentProperties(type:string,properties:Record<string,unknown>|undefined,
  position:Position,layout:string|undefined,libraryComponents:Library,
  ribbonCatalog?:SharedRibbonCatalog|null,previous?:Record<string,unknown>):Record<string,unknown>{
  const current=properties??{};
  if(!type.startsWith('Custom:'))return current;
  const api=type.slice('Custom:'.length);
  // Catalog defaults (card counts, gaps, sizes) come from the catalog: without it nothing is worked out.
  if(!ribbonCatalog||Object.keys(smartPropertyPlan(api)).length===0)
    return fillComponentDefaults(type,current,libraryComponents,ribbonCatalog);
  const base=fillComponentDefaults(type,current,libraryComponents,ribbonCatalog);
  const {values:next}=resolveSmartValues(api,base,position,layout,previous);
  return stable(next)===stable(current)?current:next;
}

/** Resolve every component of one layout of a page (Save and Publish). */
export function resolvePageComponentProperties(components:Components,layout:string|undefined,
  libraryComponents:Library,ribbonCatalog?:SharedRibbonCatalog|null):Components{
  return components.map(component=>{
    const properties=resolveComponentProperties(component.type,component.properties,component.position,
      layout,libraryComponents,ribbonCatalog);
    return properties===component.properties?component:{...component,properties};
  });
}
