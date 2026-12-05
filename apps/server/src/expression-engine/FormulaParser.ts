import {hasExcelWildcardCriteria,matchesExcelWildcard} from './FormulaWildcard.js';
import type {Token} from './FormulaTokenizer.js';
export type Expression=
  |{kind:'literal';value:string|number|boolean|null}
  |{kind:'reference';value:string}
  |{kind:'unary';operator:string;value:Expression}
  |{kind:'binary';operator:string;left:Expression;right:Expression}
  |{kind:'call';name:string;args:Expression[]};

const MAX_EXPRESSION_DEPTH=64;

const precedence=(operator:string):number=>{
  switch(operator.toUpperCase()){
    case 'OR':return 1;
    case 'AND':return 2;
    case '=':case '==':case '!=':case '<>':case '<':case '<=':case '>':case '>=':return 3;
    case '&':return 4;
    case '+':case '-':return 5;
    case '*':case '/':case '%':return 6;
    case '^':return 7;
    default:return -1;
  }
};

export class Parser {
  private position=0;
  private nodeCount=0;
  constructor(private readonly tokens:Token[],private readonly maxNodes=512){}
  parse():Expression {
    if(this.tokens.length>this.maxNodes)
      throw new Error(`Formula exceeds the ${this.maxNodes}-token complexity limit`);
    // Excel-style leading '=' is an expression marker, not a binary operator.
    // Shared by Flow, field, validation and component formula contexts.
    if(this.tokens[0]?.kind==='operator'&&this.tokens[0].value==='=')this.position=1;
    const value=this.expression(0,0);
    if(this.position!==this.tokens.length)throw new Error('Invalid Flow formula syntax');
    return value;
  }
  private addNode<T extends Expression>(node:T):T {
    if(++this.nodeCount>this.maxNodes)
      throw new Error(`Formula exceeds the ${this.maxNodes}-node complexity limit`);
    return node;
  }
  private expression(minimum:number,depth:number):Expression {
    if(depth>MAX_EXPRESSION_DEPTH)
      throw new Error('Formula exceeds the 64-level nesting limit');
    let left=this.primary(depth);
    while(true){
      const token=this.tokens[this.position];
      if(token?.kind!=='operator')break;
      const level=precedence(token.value);
      if(level<minimum)break;
      this.position++;
      // Postfix percent (Excel): 10% is 0.1. A % with nothing after it, or before ) , or another operator.
      if(token.value==='%'){
        const after=this.tokens[this.position];
        if(!after||(after.kind==='punctuation'&&after.value!=='(')||after.kind==='operator'&&after.value!=='-'&&after.value!=='+'){
          left=this.addNode({kind:'binary',operator:'/',left,right:this.addNode({kind:'literal',value:100})});
          continue;
        }
      }
      // Every operator, ^ included, groups left to right as in Excel: 2^3^2 is (2^3)^2 = 64.
      const right=this.expression(level+1,depth+1);
      left=this.addNode({kind:'binary',operator:token.value.toUpperCase(),left,right});
    }
    return left;
  }
  private primary(depth:number):Expression {
    const token=this.tokens[this.position++];
    if(!token)throw new Error('Incomplete Flow formula');
    if(token.kind==='operator'&&(token.value==='-'||token.value==='+'||token.value.toUpperCase()==='NOT')){
      const operator=token.value.toUpperCase();
      // Excel: a leading minus binds tighter than ^, so -2^2 is (-2)^2 = 4.
      const operandPrecedence=operator==='NOT'?3:8;
      return this.addNode({kind:'unary',operator,value:this.expression(operandPrecedence,depth+1)});
    }
    if(token.value==='('&&token.kind==='punctuation'){
      const value=this.expression(0,depth+1);
      if(this.tokens[this.position++]?.value!==')')throw new Error('Unclosed Flow formula parenthesis');
      return value;
    }
    if(token.kind==='number'){
      const value=Number(token.value);
      if(!Number.isFinite(value))throw new Error('Formula numeric literals must be finite');
      return this.addNode({kind:'literal',value});
    }
    if(token.kind==='string')return this.addNode({kind:'literal',value:token.value});
    if(token.kind==='reference')return this.addNode({kind:'reference',value:token.value});
    if(token.kind==='identifier'){
      const name=token.value.toUpperCase();
      if(this.tokens[this.position]?.value==='('){
        this.position++;
        const args:Expression[]=[];
        if(this.tokens[this.position]?.value!==')'){
          do {
            // SCREEN(Page, popup, , 2): a blank argument is skipped (SCREEN only).
            const blank=name==='SCREEN'&&args.length>0&&[',',')'].includes(String(this.tokens[this.position]?.value));
            args.push(blank?this.addNode({kind:'literal',value:null}):this.expression(0,depth+1));
            if(this.tokens[this.position]?.value!==',')break;
            this.position++;
          }while(true);
        }
        if(this.tokens[this.position++]?.value!==')')throw new Error('Invalid Flow formula function call');
        return this.addNode({kind:'call',name,args});
      }
      if(name==='TRUE')return this.addNode({kind:'literal',value:true});
      if(name==='FALSE')return this.addNode({kind:'literal',value:false});
      if(name==='NULL')return this.addNode({kind:'literal',value:null});
      return this.addNode({kind:'reference',value:token.value});
    }
    throw new Error('Invalid Flow formula expression');
  }
}

const finite=(value:number):number=>{
  if(!Number.isFinite(value))throw new Error('Formula result must be finite');
  return value;
};
/** A blank value (empty field, empty text) counts as 0 in arithmetic, as in Excel:
 * Quantity * Cost with no Cost yet is 0, not an error. Text that is not a number still fails. */
const formulaNumber=(value:unknown):number=>{
  const result=typeof value==='number'?value:value===null||value===undefined?0
   :typeof value==='string'?(value.trim()?Number(value):0):NaN;
  return finite(result);
};
const formulaText=(value:unknown):string=>value===null||value===undefined?'':String(value);
/**
 * Money-safe result of + - * /: the binary floating-point noise is removed (20.10 - 20 is 0.1, not
 * 0.10000000000000142; 1.1 * 3 is 3.3). Ten decimal places are kept, far more than any amount needs.
 */
export const cleanFormulaNumber=(value:number):number=>
  Number.isFinite(value)&&!Number.isInteger(value)?Number.parseFloat(value.toFixed(10)):value;
const blankValue=(value:unknown):boolean=>value===null||value===undefined||value==='';
const numericText=(value:unknown):number|null=>{
  if(typeof value==='number')return Number.isFinite(value)?value:null;
  if(typeof value!=='string'||!value.trim())return null;
  const number=Number(value.trim());
  return Number.isFinite(number)?number:null;
};
/**
 * = and <> as in Excel (one rule for every page, flow and field formula):
 * blank equals blank, "" and 0 (and FALSE); a number equals the same number typed as text ("5" = 5);
 * text compares ignoring upper/lower case ("Bob" = "bob"); TRUE/FALSE equal "TRUE"/"FALSE".
 */
export function formulaEquals(left:unknown,right:unknown):boolean{
  if(left===right)return true;
  const leftBlank=blankValue(left),rightBlank=blankValue(right);
  if(leftBlank||rightBlank){
    const other=leftBlank?right:left;
    return blankValue(other)||other===0||other===false;
  }
  if(typeof left==='boolean'||typeof right==='boolean'){
    const text=(value:unknown)=>typeof value==='boolean'?(value?'TRUE':'FALSE'):String(value).trim().toUpperCase();
    return text(left)===text(right);
  }
  if(typeof left==='number'||typeof right==='number'){
    const a=numericText(left),b=numericText(right);
    return a!==null&&b!==null&&cleanFormulaNumber(a)===cleanFormulaNumber(b);
  }
  if(typeof left==='string'&&typeof right==='string')
    return left.localeCompare(right,undefined,{sensitivity:'accent'})===0;
  return false;
}
export const formulaTruth=(value:unknown):boolean=>value===true||value===1||value==='true';
/**
 * Page formula truth: ONE rule for IF / AND / OR / NOT, Show when and Disable when on a page.
 * FALSE, 0, blank, "FALSE" (any case), "0" and a formula error are false; anything else
 * (TRUE, 5, "Yes", a name) is true, so IF(@Product.Qty, ...) is true when Qty is 5.
 */
export const pageFormulaTruth=(value:unknown):boolean=>{
  if(value===true)return true;
  if(value===false||value===null||value===undefined)return false;
  if(typeof value==='number')return value!==0&&!Number.isNaN(value);
  const text=String(value).trim();
  return text!==''&&text!=='0'&&text.toUpperCase()!=='FALSE'&&text!=='FORMULAERROR';
};
const compareFormulaValues=(left:unknown,right:unknown):number|null=>{
  if(typeof left==='number'&&typeof right==='number'){
    finite(left);finite(right);
    return left===right?0:left<right?-1:1;
  }
  if(typeof left==='string'&&typeof right==='string')
    return left===right?0:left<right?-1:1;
  return null;
};
export function evaluateFormulaUnary(operator:string,value:unknown):unknown {
  switch(operator.toUpperCase()){
    case 'NOT':return !formulaTruth(value);
    case '+':return formulaNumber(value);
    case '-':return finite(-formulaNumber(value));
    default:throw new Error('Unsupported formula unary operator: '+operator);
  }
}
export function evaluateFormulaBinary(operator:string,left:unknown,right:unknown,wildcardCriterion=false):unknown {
 if(wildcardCriterion&&hasExcelWildcardCriteria(right)
   &&['=','==','!=','<>'].includes(operator)){
  const matched=matchesExcelWildcard(left,right);
  return operator==='='||operator==='=='?matched:!matched;
 }
  switch(operator.toUpperCase()){
    case 'AND':return formulaTruth(left)&&formulaTruth(right);
    case 'OR':return formulaTruth(left)||formulaTruth(right);
    case '&':return formulaText(left)+formulaText(right);
    case '=':case '==':return formulaEquals(left,right);
    case '!=':case '<>':return !formulaEquals(left,right);
    case '>':case '>=':case '<':case '<=':{
      const comparison=compareFormulaValues(left,right);
      if(comparison===null)return false;
      if(operator==='>')return comparison>0;
      if(operator==='>=')return comparison>=0;
      if(operator==='<')return comparison<0;
      return comparison<=0;
    }
    case '+':return cleanFormulaNumber(finite(formulaNumber(left)+formulaNumber(right)));
    case '-':return cleanFormulaNumber(finite(formulaNumber(left)-formulaNumber(right)));
    case '*':return cleanFormulaNumber(finite(formulaNumber(left)*formulaNumber(right)));
    case '/':{
      const divisor=formulaNumber(right);
      if(divisor===0)throw new Error('Division by zero');
      return cleanFormulaNumber(finite(formulaNumber(left)/divisor));
    }
    case '%':{
      const divisor=formulaNumber(right);
      if(divisor===0)throw new Error('Formula modulo by zero');
      // Excel MOD: the result has the divisor's sign (MOD(-3, 2) is 1).
      const value=formulaNumber(left);
      return cleanFormulaNumber(finite(value-divisor*Math.floor(value/divisor)));
    }
    case '^':return finite(formulaNumber(left)**formulaNumber(right));
    default:throw new Error('Unsupported formula binary operator: '+operator);
  }
}
