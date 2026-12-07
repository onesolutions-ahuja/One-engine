/**
 * The data hooks of a page: one `use<Name>()` per component that draws records, built from the
 * properties the Builder saved for it.
 *
 * A hook reads its Object through data.ts (`useRows<CartLine>('CartLine')`) and returns the
 * props its component takes - `lines`, `columns`, the values it shows - so the page passes
 * them straight through:
 *
 *   const saleCart = useSaleCart();
 *   <Cart className="sale-cart" lines={saleCart.lines} … />
 *
 * This module is the new path, written next to the old one: a component type is moved here
 * one at a time, and a type that is not here yet keeps the old emitter's bindings.
 */
import {componentId, propsOf} from '../../source/generatePageCss.js';
import type {PageComponentLike} from '../../source/generatePageSource.js';
import {compileDisplayFormula} from '../plainFormulas.js';
import type {ComponentBindings, ModelIndex} from '../contract.js';

const q=(value:unknown)=>JSON.stringify(value);

/** One hook file, the calls a page makes, and the props it passes from them. */
export type HookCall={hook:string;variable:string;componentIds:string[];
 /** The prop each binding reads: `lines` -> `saleCart.lines`. */
 props:Record<string,string>};
export type HookEmission={files:Array<{path:string;content:string}>;calls:HookCall[];
 bindings:Map<string,ComponentBindings>;issues:string[]};

export type HooksInput={
 components:PageComponentLike[];
 models:ModelIndex;
 /** Where data.ts is from the page folder (hooks/ sits one deeper). */
 dataPath:string;
 names:Map<string,string>;
 classes:Map<PageComponentLike,string>;
 /** The criteria of a record set the page knows, as `{field: value}`. */
 criteriaOf(object:string):Record<string,string>;
};

/** `field(row, "X")` -> `row.X`: a record's field is the row's own property. */
const rowPlain=(expr:string):string=>String(expr)
 .replace(/field\((\w+),\s*"([^"]+)"\)/g,'$1.$2')
 .replace(/lookup\((\w+),\s*"([^"]+)"\)/g,'$1.$2');

const camel=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>
  next?next.toUpperCase():'');
 return /^[A-Za-z_]/.test(clean)?clean:'row'+clean;
};
const lowerFirst=(name:string)=>name?name.charAt(0).toLowerCase()+name.slice(1):name;
const pascal=(name:string)=>name?name.charAt(0).toUpperCase()+name.slice(1):name;

/** The base type of a component: `Custom:smart_cart` -> `cart`. */
const baseOf=(component:PageComponentLike):string=>
 String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();

/** A hook's file: its imports, its rows and what it returns. */
type HookFile={name:string;object:string;
 imports:{data:string[];models:string[]};
 body:string[];returns:Array<[string,string]>};

/** The compiler of one row formula: typed against the Object's model. */
function cellOf(input:HooksInput,component:PageComponentLike,object:string,key:string,
 field:string):string{
 const saved=propsOf(component)[key];
 if(typeof saved==='string'&&saved.trim().startsWith('=')){
  const compiled=compileDisplayFormula(saved,object);
  return rowPlain(compiled.expr);
 }
 // The row's own field, when the Object declares it: a field it has not is not read.
 const fields=input.models.get(object)?.fields??{};
 return field&&field in fields?'row.'+field:'undefined';
}

/** The hooks this page gets, for the component types the new path covers. */
export function emitHooks(input:HooksInput):HookEmission{
 const files:HookEmission['files']=[],calls:HookCall[]=[],issues:string[]=[];
 const bindings=new Map<string,ComponentBindings>();
 const hookData=input.dataPath.replace(/data$/,'data');
 void hookData;
 // hooks/ is one folder deeper than the page.
 const dataFromHooks=input.dataPath.replace(/^\.\.\//,'../../');
 const modelsFromHooks=dataFromHooks.replace(/data$/,'models');
 const usedVariables=new Set<string>(['state','session','values','set','event','row','rows']);

 for(const component of input.components){
  const base=baseOf(component);
  if(base!=='cart'&&base!=='table')continue;
  const id=componentId(component);
  const object=String(propsOf(component).objectApiName??'');
  if(!id||!object)continue;
  // A page with no model for the Object has no typed rows: the old path keeps it.
  const model=input.models.get(object);
  if(!model)continue;
  const typeName=model.typeName;
  const name=input.names.get(id)??'SaleCart';
  const hook='use'+pascal(name);
  const variable=lowerFirst(name);
  let unique=variable,count=2;
  while(usedVariables.has(unique))unique=variable+String(count++);
  usedVariables.add(unique);
  const rows=lowerFirst(camel(object))||'rows';
  const fields=model.fields??{};
  const criteria=input.criteriaOf(object);
  const where=Object.keys(criteria).length?', { '+Object.entries(criteria)
   .map(([field,value])=>field+': '+q(value)).join(', ')+' }':'';
  const label=cellOf(input,component,object,'column1Source','Name');
  const price=cellOf(input,component,object,'column2Source','UnitPrice');
  const quantity=cellOf(input,component,object,'column3Source','Quantity');
  const total=cellOf(input,component,object,'column4Source','LineTotal');
  const discount=cellOf(input,component,object,'column5Source','DiscountAmount');
  const returns:string[]=[];
  if(base==='cart'){
   returns.push('    lines: '+rows+'.map((row) => ({','      id: String(row.Id ?? \'\'),',
    '      label: '+(label==='undefined'?'undefined':'String('+label+')')+',',
    '      price: '+price+',','      quantity: '+quantity+',','      total: '+total+',',
    '      discount: '+discount+',','    })),');
  }else{
   returns.push('    rows: '+rows+',');
   const saved=propsOf(component);
   const declared=typeof saved.tableColumns==='string'?saved.tableColumns:'';
   // Only the Object's own fields: a column is a key of the row's type.
   const keys=declared.split(',').map(entry=>entry.trim())
    .filter(entry=>entry&&entry in fields);
   if(keys.length)
    returns.push('    columns: [',...keys.map(key=>'      { key: '+q(key)+', label: '+q(key)+' },'),
     '    ],');
  }
  const content=[
   '/**',
   ' * '+name+': the '+(base==='cart'?'lines this cart draws':'rows this table shows')
    +', from the '+object+' records of the page.',
   ' */',
   'import { useRows } from '+q(dataFromHooks)+';',
   'import type { '+typeName+' } from '+q(modelsFromHooks)+';','',
   'export function '+hook+'() {',
   '  const '+rows+' = useRows<'+typeName+'>('+q(object)+where+');','',
   '  return {',
   ...returns,
   '  };',
   '}',''
  ].join('\n');
  files.push({path:'hooks/'+hook+'.ts',content});
  const props:Record<string,string>=base==='cart'?{lines:unique+'.lines'}
   :{rows:unique+'.rows',...(returns.some(line=>line.includes('columns:'))
    ?{columns:unique+'.columns'}:{})};
  calls.push({hook,variable:unique,componentIds:[id],props});
  const binding=bindings.get(id)??{props:{},handlers:{}};
  Object.assign(binding.props,props);
  bindings.set(id,binding);
 }
 return {files,calls,bindings,issues};
}
