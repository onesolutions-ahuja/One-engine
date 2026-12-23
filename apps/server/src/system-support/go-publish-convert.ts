import type {bundleToConvertArgs,convertApp,ConvertAppResult,validateBundle,ValidateBundleResult} from '../go-converter/index.mjs';
import {uiGaps,type generate} from '../go-codegen/index.mjs';

export type GoConvertSteps={validateBundle:typeof validateBundle;bundleToConvertArgs:typeof bundleToConvertArgs;
 convertApp:typeof convertApp;generate:typeof generate};
export type GoConverted={check:ValidateBundleResult;result:ConvertAppResult|null;files:Map<string,string>;
 convertError:string|null;codegenBlocked:string|null};

/** Publish GO's thinking, with no database and no files: check the bundle, convert it, write its code. */
export function convertGoPackage(steps:GoConvertSteps,bundle:Record<string,unknown>,version:number):GoConverted{
 const check=steps.validateBundle(bundle,{real:true});
 const {input,options}=steps.bundleToConvertArgs(bundle);
 const answer:GoConverted={check,result:null,files:new Map(),convertError:null,codegenBlocked:null};
 // A blocked bundle is still converted, so one publish lists every problem.
 try{answer.result=steps.convertApp(input,{...options,memory:true,version});}
 catch(error){
  // A converter throw is a blocker like any other: report it in the
  // full list instead of hiding bundle blockers behind a bare 500.
  answer.convertError=(error as Error).message;
  return answer;
 }
 if(answer.result.status!=='ok'||check.blocked.length)return answer;
 // Codegen before storing. A component it cannot write is left out and named; the
 // generated Go code is only a check (the server runs the package itself), so a part
 // it cannot write is named too and the app is still published.
 const broken=new Set<string>();
 const drawing={onBroken:(reason:string)=>{broken.add('ERROR: '+reason);}};
 try{
  try{answer.files=steps.generate(answer.result.packages,drawing);}
  catch(error){
   answer.files=steps.generate(answer.result.packages,{...drawing,go:false});
   broken.add('ERROR: '+(error as Error).message);
  }
  // Saved settings GO does not draw yet: the publish goes through and names every one of them.
  answer.result.report.warnings=[...broken,...(answer.result.report.warnings??[]),
   ...uiGaps().map(gap=>`GO does not draw this setting yet: ${gap.key} (x${gap.count})`)];
 }
 catch(error){
  const text=(error as Error).message;
  answer.codegenBlocked=(error as Error).name==='CodegenError'?text:'codegen: '+text;
 }
 return answer;
}
