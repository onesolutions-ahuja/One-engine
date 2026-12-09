import {fillComponentDefaults} from './fillComponentDefaults';
import {resolveSmartValues,smartPropertyPlan,typedProperties}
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

/** The final value of every property of one component, as plain values: typed values stay,
 * catalog defaults, the values the Smart code has always used, and values worked out from other
 * properties, the position and the layout are written. Values the resolver wrote itself are
 * listed in `derivedProperties`, so the next Save works them out again (a changed card width
 * changes the image width) while a value typed in the builder is never replaced.
 * The Page Builder draws from the same functions (SmartResolvedProperties.mjs). */
export function resolveComponentProperties(type:string,properties:Record<string,unknown>|undefined,
  position:Position,layout:string|undefined,libraryComponents:Library,
  ribbonCatalog?:SharedRibbonCatalog|null):Record<string,unknown>{
  const current=properties??{};
  if(!type.startsWith('Custom:'))return current;
  const api=type.slice('Custom:'.length);
  if(Object.keys(smartPropertyPlan(api)).length===0)
    return fillComponentDefaults(type,current,libraryComponents,ribbonCatalog);
  const base=fillComponentDefaults(type,typedProperties(current),libraryComponents,ribbonCatalog);
  const {values,written}=resolveSmartValues(api,base,position,layout);
  const next:Record<string,unknown>={...values};
  delete next.derivedProperties;
  if(Object.keys(written).length)next.derivedProperties=written;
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
