import {componentFormula} from "./formulaCodeLookup.js";
import {pageFormulaTruth} from "../../../../server/src/expression-engine/FormulaParser.js";

/** "Show when" (visibleFormula) for renderers that do not go through SmartRuntime.
 * Blank always shows; FALSE, 0 or blank text hides at runtime. The builder always shows it. */
export function hiddenByShowWhen(p,row={}){
 const formula=p.visibleFormula;
 if(formula===undefined||formula===null||p.builderPreview||p.designMode)return false;
 // Page code may already have run it (a total such as COUNTIFS): then it is TRUE/FALSE/0.
 if(typeof formula!=="string")return !pageFormulaTruth(formula);
 if(!formula.trim())return false;
 let shown;
 try{
  // The page code function (page file, or converted by the host with the same converter).
  const run=componentFormula(p,formula);
  shown=run?run(row||{}):formula;
 }catch(error){
  // A total still loading: keep showing until it arrives.
  return error&&error.notHeld===true?false:true;
 }
 // One truth rule for IF, Show when and Disable when (pageFormulaTruth).
 return !pageFormulaTruth(shown);
}

export function disabledWhen(p,row={},key='disabledFormula'){
 const formula=p[key];
 if(p.builderPreview||p.designMode||formula==null||formula==='')return false;
 try{
  const value=typeof formula==='string'?(componentFormula(p,formula)?.(row)??formula):formula;
  // A total still loading (or a formula that fails) keeps it disabled: fail closed.
  return value==='FORMULAERROR'||pageFormulaTruth(value);
 }catch{return true;}
}
