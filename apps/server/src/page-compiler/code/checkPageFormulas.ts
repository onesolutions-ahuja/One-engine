/**
 * Every formula on a page must convert to page code: there is no other formula engine.
 *
 * Checks one saved page the way the server converts it (compilePage + buildPageCode),
 * plus the display texts a component may hold as a mention without "=" (`@Invoice.Total`,
 * `"£" & @Product.Price`), which the browser converts with the same converter at run time.
 * Used by scripts/check-page-formulas.mjs (every page of a site) and the CI test.
 */
import {compilePage,type CompilerObject,type CompilerPage} from '../compilePage.js';
import {buildPageCode} from './pageCode.js';
import {compileDisplayFormula,parseFormula} from './generateCode.js';
import type {Expression} from '../../expression-engine/FormulaParser.js';
import {modernizeFormula} from '../../expression-engine/PageReferences.js';

export type PageFormulaIssue={page:string;componentId:string;where:string;source:string;error:string};

/** Display texts converted at run time when they are not "=" formulas (labels, row values). */
const RUNTIME_TEXT=/^(?:textSource|label|imageSource|badgeText|placeholder|column\d*Source|visibleFormula|disabledFormula)$/;
const isFormulaShaped=(text:string)=>/@[A-Za-z]/.test(text)&&!/^\s*=/.test(text)
 // A bare @Object (a data source) is not a display value.
 &&!/^\s*@[A-Za-z][A-Za-z0-9_]*\s*$/.test(text)
 // Plain e-mail addresses are values.
 &&!/^\s*[^\s@=(),"&]+@[^\s@]+\.[^\s@]+\s*$/.test(text);

export function checkPageFormulas(page:CompilerPage,objects:readonly CompilerObject[]):PageFormulaIssue[]{
 const name=String((page as {apiName?:unknown}).apiName??'');
 const issues:PageFormulaIssue[]=[];
 let compiled:ReturnType<typeof compilePage>;
 try{compiled=compilePage(page,objects,{strictLegacy:true});}
 catch(error){return [{page:name,componentId:'',where:'page',source:'',error:error instanceof Error?error.message:String(error)}];}
 const code=buildPageCode(compiled);
 for(const issue of code.issues)issues.push({page:name,...issue});
 for(const component of compiled.components){
  const properties=((page as {components?:Array<{id?:string;properties?:Record<string,unknown>}>}).components??[])
   .find(item=>item.id===component.id)?.properties??{};
  for(const [key,value] of Object.entries(properties)){
   if(!RUNTIME_TEXT.test(key)||typeof value!=='string'||!isFormulaShaped(value))continue;
   try{compileDisplayFormula(modernizeFormula('='+value.trim()),component.objectApiName??'');}
   catch(error){issues.push({page:name,componentId:component.id,where:key,source:value,
    error:error instanceof Error?error.message:String(error)});}
  }
 }
 for(const component of compiled.components){
  const sources=[...component.formulas.map(item=>({where:item.property,source:item.source})),
   ...component.actions.map(item=>({where:'actionFlows.'+item.event,source:item.formula??''}))];
  for(const {where,source} of sources){
   if(!source.trim())continue;
   for(const error of fieldNameErrors(source,objects))
    if(!issues.some(issue=>issue.componentId===component.id&&issue.where===where&&issue.error===error))
     issues.push({page:name,componentId:component.id,where,source,error});
  }
 }
 return issues;
}

/* ---------- Field names, checked at Save/Publish (else they fail only when the button runs) ---------- */
const SYSTEM_FIELDS=new Set(['id','name','createddate','lastmodifieddate','createdbyid','lastmodifiedbyid','ownerid','createdby','lastmodifiedby','owner','recordtypeid']);
/** Which arguments are field names, for each record function (0 = the Object). */
function fieldPositions(name:string,count:number):number[]{
 const pairs=(from:number)=>{const out:number[]=[];for(let i=from;i<count;i+=2)out.push(i);return out;};
 switch(name){
  case 'CREATERECORD':return pairs(1);
  case 'UPDATERECORD':return pairs(2);
  case 'GETRECORD':case 'FOREACH':case 'COUNTIFS':return pairs(1);
  case 'SUMIFS':case 'AVERAGEIFS':case 'MINIFS':case 'MAXIFS':return [1,...pairs(2)];
  default:return [];
 }
}
const RECORD_FUNCTIONS=new Set(['CREATERECORD','UPDATERECORD','GETRECORD','FOREACH','COUNTIFS','SUMIFS','AVERAGEIFS','MINIFS','MAXIFS']);
const plainName=(node:Expression|undefined)=>node&&(node.kind==='reference'||node.kind==='literal')&&typeof node.value==='string'
 &&/^[A-Za-z][A-Za-z0-9_.]*$/.test(node.value)?node.value:null;
/** "Unknown field Nme on Cart" for each field name that the Object does not have. */
export function fieldNameErrors(source:string,objects:readonly CompilerObject[]):string[]{
 let tree:Expression;
 try{tree=parseFormula(source.replace(/^\s*=/,''));}catch{return [];}
 const byName=new Map(objects.map(item=>[item.apiName.toLowerCase(),item]));
 const errors:string[]=[];
 const visit=(node:Expression)=>{
  if(node.kind==='unary')return visit(node.value);
  if(node.kind==='binary'){visit(node.left);visit(node.right);return;}
  if(node.kind!=='call')return;
  node.args.forEach(visit);
  if(!RECORD_FUNCTIONS.has(node.name))return;
  const objectName=plainName(node.args[0]);
  if(!objectName||objectName.includes('.'))return;
  const object=byName.get(objectName.toLowerCase());
  if(!object){errors.push('Unknown object '+objectName+' in '+node.name);return;}
  // Fields not loaded for this Object: nothing to compare with.
  if(!object.fields?.length)return;
  const fields=new Set(object.fields.map(field=>field.apiName.toLowerCase()));
  // Arguments end at AS(x) (and the step after it in FOREACH).
  const end=node.args.findIndex(arg=>arg.kind==='call'&&arg.name==='AS');
  const count=end<0?node.args.length:end;
  for(const position of fieldPositions(node.name,count)){
   const field=plainName(node.args[position]);
   if(!field)continue;
   const head=field.split('.')[0]!;
   if(SYSTEM_FIELDS.has(head.toLowerCase())||fields.has(head.toLowerCase()))continue;
   errors.push('Unknown field '+head+' on '+object.apiName+' in '+node.name);
  }
 };
 visit(tree);
 return [...new Set(errors)];
}

