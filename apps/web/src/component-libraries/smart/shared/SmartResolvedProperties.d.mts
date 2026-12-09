export const SMART_BLUE:string;
export const GRID_KINDS:string[];
export const gridCardFootprint:Record<string,[number,number]>;
export const SMART_CONSTANTS:Record<string,Record<string,unknown>>;
export const SMART_DERIVED:Record<string,(ctx:{p:Record<string,unknown>;kind:string;position?:{x:number;y:number;width:number;height:number};layout?:string})=>unknown>;
export function isTyped(value:unknown):boolean;
export function gridCardWidth(p:Record<string,unknown>,kind:string):number;
export function gridCardHeight(p:Record<string,unknown>,kind:string):number;
export function smartPropertyPlan(kind:string):Record<string,'catalog'|'constant'|'derived'|'unset'>;
export function smartRenderProperties<T extends Record<string,unknown>>(p:T):T;
export function typedProperties(properties:Record<string,unknown>|undefined):Record<string,unknown>;
export function resolveSmartValues(kind:string,base:Record<string,unknown>,
  position:{x:number;y:number;width:number;height:number}|undefined,layout:string|undefined):
  {values:Record<string,unknown>;written:Record<string,unknown>};
