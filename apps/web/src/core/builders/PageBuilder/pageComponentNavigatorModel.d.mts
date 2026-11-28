import type {PageComponentMetadata} from '../../metadata/Definitions/metadata';
export type PageNavigatorEntry = {
  id:string; type:string; baseName:string; name:string; path:string; depth:number;
  hidden:boolean; locked:boolean; customName:boolean; location:string;
  detail:string; searchText:string; searchable:string;
  /** A MultiPage tab (listed as a Page; renamed and deleted only in the MultiPage bar). */
  isTab?:boolean;
};
export function navigatorParentId(component:PageComponentMetadata):string|null;
export function navigatorType(type:string, labels?:Record<string,string>):string;
export function buildPageNavigatorEntries(components:PageComponentMetadata[], typeLabels?:Record<string,string>):PageNavigatorEntry[];
export function filterPageNavigatorEntries<T extends PageNavigatorEntry>(entries:T[], query?:string, type?:string):T[];
