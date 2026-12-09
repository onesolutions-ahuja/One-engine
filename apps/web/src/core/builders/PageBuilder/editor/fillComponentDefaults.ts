import {commonProperties} from '../../../../component-libraries/common-properties.mjs';
import {findRegisteredComponent} from '../../../components/Registry/componentRegistryLookup';
import {resolveComponentSettings,mergeComponentSettings,type ComponentSettingDefinition}
  from '../../../components/Properties/componentSettingDefinitions';
import {builderDefaults,isBuilderApi,type SharedRibbonCatalog} from '../builderPropertyInventory';
import type {LightningPageMetadata} from '../../../metadata/Definitions/metadata';

type Components=LightningPageMetadata['components'];
type Library=Parameters<typeof findRegisteredComponent>[0];

/** Every property of a component with its effective value. Values already set are never changed;
 * undefined defaults are skipped; empty-string defaults are kept. Non-custom types are returned as they are. */
export function fillComponentDefaults(type:string,properties:Record<string,unknown>|undefined,
  libraryComponents:Library,ribbonCatalog?:SharedRibbonCatalog|null):Record<string,unknown>{
  const current=properties??{};
  if(!type.startsWith('Custom:'))return current;
  const api=type.slice('Custom:'.length);
  const definition=findRegisteredComponent(libraryComponents,api,'page');
  const defaults=resolveComponentSettings(
    mergeComponentSettings(commonProperties as unknown as ComponentSettingDefinition[],
      (definition?.propertyDefinitions??[]) as unknown as ComponentSettingDefinition[]),{});
  const builder=ribbonCatalog&&isBuilderApi(api,ribbonCatalog.components)?builderDefaults(api,ribbonCatalog.properties):{};
  const merged:Record<string,unknown>={...defaults,...builder};
  let next=current;
  for(const [key,value] of Object.entries(merged)){
    if(value===undefined||Object.prototype.hasOwnProperty.call(current,key))continue;
    if(next===current)next={...current};
    next[key]=structuredClone(value);
  }
  return next;
}

/** Fill every component of a page (used when saving, so older pages become complete). */
export function fillPageComponentDefaults(components:Components,libraryComponents:Library,
  ribbonCatalog?:SharedRibbonCatalog|null):Components{
  return components.map(component=>{
    const properties=fillComponentDefaults(component.type,component.properties,libraryComponents,ribbonCatalog);
    return properties===component.properties?component:{...component,properties};
  });
}
