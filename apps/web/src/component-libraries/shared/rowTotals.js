import {Parser} from '../../../../server/src/expression-engine/FormulaParser.js';
import {tokenize} from '../../../../server/src/expression-engine/FormulaTokenizer.js';

/**
 * SUM over the rows a list shows (a cart summary: SUM(@CartLine.Price * @CartLine.Quantity)).
 *
 * The page converter turns such a SUM into plain code that takes the list's rows
 * (generateCode.ts: SUM -> O.sumRows(rows, ...)); this only tells a list that a formula
 * needs its rows. Nothing here interprets or converts formulas.
 */
const rowRead=node=>node.kind==='reference'?!/^This(?:Page|Tenant)\./.test(node.value)&&node.value.includes('.')
 :node.kind==='unary'?rowRead(node.value):node.kind==='binary'?rowRead(node.left)||rowRead(node.right)
 :node.kind==='call'&&node.name!=='SUM'?node.args.some(rowRead):false;
const cache=new Map();
function parsed(formula){
 if(cache.has(formula))return cache.get(formula);
 let tree=null;
 try{tree=new Parser(tokenize(formula.trim().replace(/^=\s*/,''))).parse();}catch{tree=null;}
 if(cache.size>500)cache.clear();
 cache.set(formula,tree);
 return tree;
}
const hasRowSum=node=>node.kind==='call'?(node.name==='SUM'&&node.args.length===1&&rowRead(node.args[0]))||node.args.some(hasRowSum)
 :node.kind==='binary'?hasRowSum(node.left)||hasRowSum(node.right):node.kind==='unary'?hasRowSum(node.value):false;
export function hasRowTotals(formula){
 const tree=typeof formula==='string'&&/\bSUM\s*\(/i.test(formula)?parsed(formula):null;
 return Boolean(tree&&hasRowSum(tree));
}
