import type {bundleToConvertArgs,convertApp,ConvertAppResult,validateBundle,ValidateBundleResult} from '../go-converter/index.mjs';

export type GoConvertSteps={validateBundle:typeof validateBundle;bundleToConvertArgs:typeof bundleToConvertArgs;
 convertApp:typeof convertApp};
export type GoConverted={check:ValidateBundleResult;result:ConvertAppResult|null;convertError:string|null};

/** Publish GO's thinking, with no database and no files: check the bundle and convert it for the Go server. */
export function convertGoPackage(steps:GoConvertSteps,bundle:Record<string,unknown>,version:number):GoConverted{
 const check=steps.validateBundle(bundle,{real:true});
 const {input,options}=steps.bundleToConvertArgs(bundle);
 // A blocked bundle is still converted, so one publish lists every problem.
 try{
  const result=steps.convertApp(input,{...options,memory:true,version});
  const pages=(result.packages?.ui as {pages?:Array<{pageType?:unknown}>}|null)?.pages;
  if(result.status==='ok'&&!pages?.some(page=>page.pageType!=='Print Template'))
   return {check:{...check,blocked:[...check.blocked,'this app version has no page to open (print templates only)']},result,convertError:null};
  return {check,result,convertError:null};
 }
 catch(error){
  // A converter throw is a blocker like any other: report it in the
  // full list instead of hiding bundle blockers behind a bare 500.
  return {check,result:null,convertError:(error as Error).message};
 }
}
