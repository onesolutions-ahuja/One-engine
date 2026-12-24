import type {Expression} from './FormulaParser.js';

/**
 * Names in action formulas (a page, Print Template, Flow, Named Credential, app or
 * 'Connector.Operation') may be typed or come from a value, like every other input:
 *   PRINT(Receipt, id)                                   the template called Receipt
 *   PRINT(@ThisTenant.Company.ReceiptTemplate, id)       the one chosen in the app settings
 *   CALLOUT(m.Connector & ".StartPayment", ...)          nesting, as in Excel
 *   LET(t, "Receipt"), PRINT(t, id)                      a variable of this action
 */
export function isNameValue(node:Expression|undefined,isVariable:(name:string)=>boolean):boolean{
 if(!node)return false;
 if(node.kind==='call'||node.kind==='binary')return true;
 if(node.kind!=='reference')return false;
 const path=node.value.replace(/^@/,'');
 const root=path.split('.')[0];
 // An unquoted Connector.Operation (two parts) is a typed name; @This..., longer paths and variables are values.
 return isVariable(root)||/^This(?:Page|Tenant)$/i.test(root)||path.split('.').length>2;
}
export const literalText=(value:string):Expression=>({kind:'literal',value});
/** a & "." & b, for steps that keep their names in one text. */
export const joinNames=(parts:readonly Expression[]):Expression=>parts.reduce((left,right)=>({kind:'binary',operator:'&',
 left:{kind:'binary',operator:'&',left,right:literalText('.')},right} as Expression));
