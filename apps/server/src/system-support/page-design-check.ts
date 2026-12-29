import type {PoolClient} from 'pg';
import {isReservedComponentName} from '../expression-engine/PageReferences.js';
import {componentContractIssues} from './component-contract-store.js';
import {componentInstanceNames,ensureComponentInstanceNames} from './page-component-names.js';
import {requirePagePropertyContract} from './page-property-contract.js';
import type {PropertyDevice} from './component-property-contract.js';

/**
 * The one rule for a page's problems: Save keeps the work and only warns; Publish (a page, an app,
 * AppExchange) refuses while any is left. So a published page has none, and installing it does not
 * check its design again.
 */
type Component={id?:unknown;type?:unknown;properties?:unknown};
type Named={id:string;type:string;properties:Record<string,unknown>};
const formulaName=(name:string)=>name.trim().toLocaleLowerCase('en').replace(/[ -]+/g,'_');

/**
 * Two components with one name: the first keeps it, the other gets the next free name of its type
 * (smartlabel2), which is the name the running app already gives it. Same list back when all is well.
 */
export function uniqueComponentNames<T>(components:readonly T[]):T[]{
 const list=components as unknown as readonly Named[];
 const seen=new Set<string>(),again=new Set<number>();
 for(const [index,item] of list.entries()){
  const name=item?.properties?.navigatorName;
  if(typeof name!=='string'||!name.trim())continue;
  // Formulas read My Box and My_Box as one name.
  const key=formulaName(name);
  if(seen.has(key))again.add(index);else seen.add(key);
 }
 if(!again.size)return [...components];
 const named=ensureComponentInstanceNames(list.map((item,index)=>{
  const {navigatorName,...rest}=item.properties??{};
  return again.has(index)||navigatorName===undefined?{...item,properties:rest}:item;
 }));
 return components.map((item,index)=>again.has(index)?named[index] as unknown as T:item);
}

/** Everything wrong with a page's components, each line starting with the component's name. */
export async function pageDesignIssues(client:Pick<PoolClient,'query'>,tenant:string,
 components:readonly Component[],device?:PropertyDevice):Promise<string[]>{
 const names=componentInstanceNames(components as readonly Named[]);
 const nameOf=(item:Component)=>names.get(String(item.id))??String(item.id);
 const issues:string[]=[];
 for(const item of components){
  const name=(item.properties as Record<string,unknown>|undefined)?.navigatorName;
  if(typeof name==='string'&&name.trim()){
   // eslint-disable-next-line no-control-regex
   if(name.trim().length>110||/[\u0000-\u001f\u007f]/.test(name))issues.push(nameOf(item)+': invalid component name');
   else if(isReservedComponentName(name.trim()))
    issues.push(name.trim()+' is a reserved formula name; choose another component name');
  }
  try{requirePagePropertyContract(String(item.type),item.properties);}
  catch(error){issues.push(nameOf(item)+': '+(error instanceof Error?error.message:String(error)).replace(/^Invalid Page properties: /,''));}
 }
 for(const issue of await componentContractIssues(client,tenant,components,device))
  issues.push(nameOf(components[issue.index])+': '+issue.message);
 return [...new Set(issues)];
}
