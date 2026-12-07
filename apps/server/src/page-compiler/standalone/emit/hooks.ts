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
 /** The hook reads the page's values, so the page passes its state. */
 usesState?:boolean;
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
 /** The page's state type, and where it is written: a hook that reads values takes it. */
 stateType?:string;
 statePath?:string;
};

/**
 * A formula over the row it is given: the row's own properties (`row.UnitPrice`), never a
 * context, and the helpers it calls, which the hook imports from lib/formulas.
 */
let currentHelpers=new Set<string>();
let currentUsesSession=false;
let currentUsesState=false;
/** The other Objects a row formula reads, by Object: their rows are read by the same hook. */
let currentReads=new Map<string,string>();
const rowPlain=(expr:string):string=>String(expr)
 // Who is signed in is the page's session, read once by the hook.
 .replace(/\bctx\.sessionId\b/g,()=>{currentUsesSession=true;return 'session.sessionId';})
 .replace(/\bctx\.company\b/g,'session.company')
 .replace(/\bctx\.user\b/g,'session.user')
 .replace(/\bctx\.tenantId\b/g,'session.tenantId')
 .replace(/\bctx\.permissions\b/g,'session.permissions')
 // The row is the one the component draws, not the page's selected record.
 .replace(/\bctx\.row\??\./g,'row.')
 .replace(/\bctx\.row\b/g,'row')
 .replace(/field\((\w+),\s*"([^"]+)"\)/g,'$1.$2')
 .replace(/lookup\((\w+),\s*"([^"]+)"\)/g,'$1.$2')
 // A page value a row formula reads is the page's typed state.
 .replace(/ctx\.page\.values\["([^"]+)"\]/g,(_match:string,reference:string)=>{
  currentUsesState=true;
  return 'state.values['+JSON.stringify(reference)+']';
 })
 .replace(/value\(ctx\.page,\s*"([^"]+)"\)/g,(_match:string,reference:string)=>{
  currentUsesState=true;
  return 'state.values['+JSON.stringify(reference)+']';
 })
 // Another Object's rows: the hook reads them too, by their own name.
 .replace(/\(?(?:ctx\.)?rows\["([^"]+)"\](?:\s*\?\?\s*\[\])?\)?/g,(_match:string,object:string)=>{
  const name=lowerFirst(camel(object))||'rowsOf';
  currentReads.set(object,name);
  return name;
 });

const camel=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>
  next?next.toUpperCase():'');
 return /^[A-Za-z_]/.test(clean)?clean:'row'+clean;
};
const lowerFirst=(name:string)=>name?name.charAt(0).toLowerCase()+name.slice(1):name;
const pascal=(name:string)=>name?name.charAt(0).toUpperCase()+name.slice(1):name;

/** The component types this module draws: a component type per key. */
const TYPES=new Set(['cart','table','line_items','card_grid','chart','ticket_board','tabs',
 'profile_grid','id_card','spacemap']);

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
  for(const helper of compiled.helpers)currentHelpers.add(helper);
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
  if(!TYPES.has(base))continue;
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
  // The formula of one value of this hook is over the row it draws; what it calls, it imports.
  currentHelpers=new Set<string>();
  currentUsesSession=false;
  currentUsesState=false;
  currentReads=new Map<string,string>();
  // The rows the hook draws, once its filter has chosen them.
  const rows='rows';
  const fields=model.fields??{};
  const criteria=input.criteriaOf(object);
  const where=Object.keys(criteria).length?', { '+Object.entries(criteria)
   .map(([field,value])=>field+': '+q(value)).join(', ')+' }':'';
  const label=cellOf(input,component,object,'column1Source','Name');
  const price=cellOf(input,component,object,'column2Source','UnitPrice');
  const quantity=cellOf(input,component,object,'column3Source','Quantity');
  const total=cellOf(input,component,object,'column4Source','LineTotal');
  const discount=cellOf(input,component,object,'column5Source','DiscountAmount');
  // The Builder's filter: the records this component shows, never every row of the Object.
  const filterSaved=propsOf(component).filterFormula;
  const filterExpr=typeof filterSaved==='string'&&filterSaved.trim()
   ?rowPlain((()=>{const compiled=compileDisplayFormula(filterSaved,object);
     for(const helper of compiled.helpers)currentHelpers.add(helper);
     return compiled.expr;})())
   :'';
  const returns:string[]=[];
  /** A required string of the item shape: the row's value, or nothing. */
  const str=(expr:string,fallback:string):string=>
   expr==='undefined'?fallback:'String('+expr+')';
  const rowId='String(row.Id ?? \'\')';
  const saved=propsOf(component);
  const columnsOf=(declared:unknown):string=>{
   // Only the Object's own fields: a column is a key of the row's type.
   const keys=(typeof declared==='string'?declared:'').split(',').map(entry=>entry.trim())
    .filter(entry=>entry&&entry in fields);
   if(!keys.length)return '';
   return '    columns: [\n'+keys.map(key=>'      { key: '+q(key)+', label: '+q(key)+' },')
    .join('\n')+'\n    ],';
  };
  let title='';
  if(base==='cart'){
   returns.push('    lines: '+rows+'.map((row) => ({','      id: '+rowId+',',
    '      label: '+str(label,'undefined')+',','      price: '+price+',',
    '      quantity: '+quantity+',','      total: '+total+',',
    '      discount: '+discount+',','    })),');
   title='the lines this cart draws';
  }else if(base==='table'){
   returns.push('    rows: '+rows+',');
   const columns=columnsOf(saved.tableColumns);
   if(columns)returns.push(columns);
   title='the rows this table shows';
  }else if(base==='line_items'){
   returns.push('    lines: '+rows+',');
   const columns=columnsOf(saved.tableColumns);
   if(columns)returns.push(columns);
   title='the lines this list draws';
  }else if(base==='card_grid'){
   const name2=cellOf(input,component,object,'textSource','Name');
   returns.push('    items: '+rows+'.map((row) => ({','      id: '+rowId+',',
    '      title: '+str(name2,'undefined')+',',
    '      description: '+cellOf(input,component,object,'cardDescription','Description')+',',
    '      badge: '+cellOf(input,component,object,'badgeText','Badge')+',','    })),');
   title='the cards this grid draws';
  }else if(base==='chart'){
   const label2=cellOf(input,component,object,'textSource','Name');
   const value=cellOf(input,component,object,'column2Source','Value');
   returns.push('    data: '+rows+'.map((row) => ({',
    '      label: '+str(label2,'\'\'')+',',
    '      value: Number('+(value==='undefined'?'0':value)+'),','    })),');
   title='the points this chart draws';
  }else if(base==='ticket_board'){
   const title2=cellOf(input,component,object,'ticketTitle','Name');
   returns.push('    tickets: '+rows+'.map((row) => ({','      id: '+rowId+',',
    '      title: '+str(title2,rowId)+',',
    '      subtitle: '+cellOf(input,component,object,'textSource','Description')+',',
    '      status: '+cellOf(input,component,object,'column3Source','Status')+',',
    '    })),');
   title='the tickets this board draws';
  }else if(base==='tabs'){
   const label2=cellOf(input,component,object,'textSource','Name');
   returns.push('    items: '+rows+'.map((row) => ({','      key: '+rowId+',',
    '      label: '+str(label2,rowId)+',','    })),');
   title='the tabs this set shows';
  }else if(base==='profile_grid'){
   const name2=cellOf(input,component,object,'textSource','Name');
   returns.push('    people: '+rows+'.map((row) => ({','      id: '+rowId+',',
    '      name: '+str(name2,rowId)+',',
    '      role: '+cellOf(input,component,object,'column2Source','Role')+',','    })),');
   title='the people this grid draws';
  }else if(base==='id_card'){
   const name2=cellOf(input,component,object,'textSource','Name');
   returns.push('    fields: '+rows+'.map((row) => ({',
    '      label: \'Name\',','      value: '+str(name2,rowId)+',','    })),');
   title='the fields this card shows';
  }else{
   const name2=cellOf(input,component,object,'textSource','Name');
   returns.push('    spaces: '+rows+'.map((row) => ({','      id: '+rowId+',',
    '      name: '+str(name2,rowId)+',','    })),');
   title='the spaces this map draws';
  }
  const content=[
   '/**',
   ' * '+name+': '+title+', from the '+object+' records of the page.',
   ' */',
   'import { '+(currentUsesSession?'useRows, useSession':'useRows')+' } from '+q(dataFromHooks)
    +';',
   'import type { '+(typeName.length?typeName:'never')+', '
    +[...currentReads.keys()].map(object=>input.models.get(object)?.typeName)
     .filter((name):name is string=>Boolean(name)&&name!==typeName).join(', ')+' } from '
    +q(modelsFromHooks)+';',
   ...(currentHelpers.size?['import { '+[...currentHelpers].sort().join(', ')
    +" } from '../../../lib/formulas';"]:[]),'',
   ...(currentUsesSession?[]:[]),
   ...(currentUsesState&&input.statePath
    ?['import type { '+input.stateType+' } from '+q(input.statePath)+';']:[]),
   'export function '+hook+'('+(currentUsesState&&input.stateType
    ?'state: '+input.stateType:'')+') {',
   ...(currentUsesSession?['  const session = useSession();']:[]),
   '  const all = useRows<'+typeName+'>('+q(object)+where+');',
   ...[...currentReads].map(([other,name])=>{
    const model=input.models.get(other);
    return model?'  const '+name+' = useRows<'+model.typeName+'>('+q(other)+');':'';
   }).filter(Boolean),
   ...(filterExpr?['  // What the Builder shows is what passes its filter (filterFormula).',
    '  const rows = all.filter((row) => '+filterExpr+');']:['  const rows = all;']),'',
   '  return {',
   ...returns,
   '  };',
   '}',''
  ].join('\n');
  files.push({path:'hooks/'+hook+'.ts',content});
  const KEY:Readonly<Record<string,string>>={cart:'lines',table:'rows',line_items:'lines',
   card_grid:'items',chart:'data',ticket_board:'tickets',tabs:'items',profile_grid:'people',
   id_card:'fields',spacemap:'spaces'};
  const key=KEY[base]??'rows';
  const props:Record<string,string>={[key]:unique+'.'+key,
   ...(returns.some(line=>line.includes('columns:'))?{columns:unique+'.columns'}:{})};
  calls.push({hook,variable:unique,componentIds:[id],props,
   ...(currentUsesState&&input.stateType?{usesState:true}:{})});
  const binding=bindings.get(id)??{props:{},handlers:{}};
  Object.assign(binding.props,props);
  bindings.set(id,binding);
 }
 return {files,calls,bindings,issues};
}
