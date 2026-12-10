import type {fillComponentDefaults} from './fillComponentDefaults';
import type {LightningPageMetadata} from '../../../metadata/Definitions/metadata';
import type {SharedRibbonCatalog} from '../builderPropertyInventory';

type Components=LightningPageMetadata['components'];
type Component=Components[number];
type Library=Parameters<typeof fillComponentDefaults>[2];
type Position=Component['position'];

/** Save, Publish and edits keep a component's properties exactly as they are: only what was typed
 * is stored. Nothing is filled in: a property that is not set is drawn with the component's own
 * default, the same as Preview. (Filling defaults on save added shadows, black dock keys and other
 * looks the builder never showed.) */
export function resolveComponentProperties(_type:string,properties:Record<string,unknown>|undefined,
  _position:Position,_layout:string|undefined,_libraryComponents:Library,
  _ribbonCatalog?:SharedRibbonCatalog|null,_previous?:Record<string,unknown>):Record<string,unknown>{
  return properties??{};
}

/** Every component of one layout of a page, unchanged (Save and Publish). */
export function resolvePageComponentProperties(components:Components,_layout:string|undefined,
  _libraryComponents:Library,_ribbonCatalog?:SharedRibbonCatalog|null):Components{
  return components;
}
