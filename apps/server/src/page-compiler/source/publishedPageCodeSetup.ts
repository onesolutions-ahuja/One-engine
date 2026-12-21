
import type {ObjectDefinitionService} from '../../system-files/object-definition.js';
import type {CompilerObject} from '../compilePage.js';
import {runBuildJob} from '../../system-support/build-process.js';
import {setPublishedCodeBuilder,setPublishFormulaCheck} from './publishedPageCode.js';

/** Registers the existing page converter (the same one the page script uses) for publish-to-code.
 * Called once from registerPageScriptRoutes. Nothing is cached, so the page script cache is untouched. */
export function registerPublishedCodeBuilder(definitions:Pick<ObjectDefinitionService,'list'>):void{
 setPublishedCodeBuilder(async(tenantId,page)=>{
  const objects=await definitions.list(tenantId) as unknown as CompilerObject[];
  // In the build process: a publish never holds up the other companies.
  return runBuildJob('pageCode',{page,objects});
 });
 // The publish gate: the same full check as CI (convert + field names + runtime texts).
 setPublishFormulaCheck(async(tenantId,page)=>{
  const objects=await definitions.list(tenantId) as unknown as CompilerObject[];
  const components=new Map(((page as {components?:Array<{id?:string;label?:string;properties?:Record<string,unknown>}>}).components??[])
   .map(item=>[String(item.id??''),String(item.properties?.navigatorName||item.label||item.id||'')]));
  return (await runBuildJob('checkPage',{page,objects}))
   .map(issue=>(components.get(issue.componentId)||issue.componentId||'Page')+' › '+issue.where+': '+issue.error);
 });
}
