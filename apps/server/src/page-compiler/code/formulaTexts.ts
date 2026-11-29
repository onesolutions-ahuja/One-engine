/**
 * Which page texts are formulas, and the bare-field form of a row text. Shared by the
 * publish-time conversion (pageCode.ts: every formula text of a page is converted when it is
 * published) and the browser (formulaText.ts looks the converted function up by the same key).
 */
import {formulaEntry} from './formulaDictionary.js';
import type {Expression} from '../../expression-engine/FormulaParser.js';

/** Excel convention: "=" makes a formula; a bare @Object.Field or a formula-shaped text too. */
export function looksLikeFormula(text:unknown):text is string{
 if(typeof text!=='string')return false;
 const entered=text.trim();
 if(!entered)return false;
 if(entered.startsWith('='))return entered.length>1;
 // Asset URLs, e-mail addresses and plain dates are values.
 if(/^(?:https?:\/\/|asset:|data:image\/)/i.test(entered))return false;
 if(/^[^\s@=(),"&]+@[^\s@]+\.[^\s@]+$/.test(entered))return false;
 if(/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?$/.test(entered))return false;
 // COLLECTION(...) without "=" stays text in display properties (Excel rule).
 if(/^COLLECTION\s*\(/i.test(entered))return false;
 return /^(?:TRUE|FALSE|NULL)$/i.test(entered)||/@[A-Za-z]/.test(entered)
  ||Boolean(formulaEntry(/^([A-Z][A-Z0-9_]*)\s*\(/.exec(entered)?.[1]??''))
  ||/^(?:["(]|-?(?:\d+(?:\.\d*)?|\.\d+)\s*[+\-*/&<>=])/.test(entered);
}
/** Row Object name used for formulas over plain rows written with bare @Field. */
export const ROW_FIELDS='__Row';
/** `@Quantity + 1` over a plain row -> `@__Row.Quantity + 1` (quoted text is kept as written).
 * Run it with rowObject ROW_FIELDS: each bare @Field reads that row's own field. */
export function bareFieldsOnRow(text:string):string{
 const events=new Set(['recordId','value','index','label']);
 const rewrite=(code:string)=>code.replace(/@([A-Za-z][A-Za-z0-9_]*)(?![A-Za-z0-9_.])/g,
  (whole,name:string)=>events.has(name)||/^This(?:Page|Tenant)$/.test(name)?whole:'@'+ROW_FIELDS+'.'+name);
 let out='',current='';
 for(let i=0;i<text.length;i++){
  const char=text[i];
  if(char!=='"'&&char!=="'"){current+=char;continue;}
  out+=rewrite(current);current='';
  let literal=char;
  for(i++;i<text.length;i++){
   literal+=text[i];
   if(text[i]===char){if(text[i+1]===char){literal+=text[++i];continue;}break;}
  }
  out+=literal;
 }
 return out+rewrite(current);
}

/** The key a converted text is looked up by: the row Object and the text. */
export const pageTextKey=(rowObject:string,text:string)=>rowObject+'\u0000'+text.trim();
/** A parsed formula part written back as text (the key a part is converted under at publish). */
export function expressionSource(node:Expression):string{
 switch(node.kind){
  case 'literal':return typeof node.value==='string'?JSON.stringify(node.value):String(node.value);
  case 'reference':return '@'+node.value;
  case 'unary':return node.operator==='NOT'?'NOT('+expressionSource(node.value)+')':'('+node.operator+expressionSource(node.value)+')';
  case 'binary':return '('+expressionSource(node.left)+' '+node.operator+' '+expressionSource(node.right)+')';
  case 'call':return node.name+'('+node.args.map(expressionSource).join(', ')+')';
 }
 return '';
}
