type Position={x:number;y:number;width:number;height:number};
export const SMART_BLUE:string;
export const GRID_KINDS:string[];
export const POSITION_KEYS:Set<string>;
export const gridCardFootprint:Record<string,[number,number]>;
export const SMART_CONSTANTS:Record<string,Record<string,unknown>>;
export function isTyped(value:unknown):boolean;
export function gridCardWidth(p:Record<string,unknown>,kind:string):number;
export function gridCardHeight(p:Record<string,unknown>,kind:string):number;
export function smartDefault(kind:string,key:string,ctx:{p:Record<string,unknown>;kind:string;position?:Partial<Position>}):unknown;
/** key -> [class ('catalog' has a catalog default, 'open' had none), control kind ('data' = formula or binding)]. */
export function smartPropertyPlan(kind:string):Record<string,['catalog'|'open',string]>;
export function smartRenderProperties<T extends Record<string,unknown>>(p:T):T;
export function resolveSmartValues(kind:string,base:Record<string,unknown>,position:Position|undefined,layout:string|undefined,previous?:Record<string,unknown>):{values:Record<string,unknown>};
export function readableText(fill:unknown,preferred?:unknown):string|undefined;
export function selectedTabText(fill:unknown,explicit?:unknown):string;
