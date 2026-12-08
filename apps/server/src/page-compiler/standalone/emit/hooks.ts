/**
 * The data hooks of a page: one `use<Name>()` per component that draws records, built from the
 * properties the Builder saved for it.
 *
 * A hook reads its Object through data.ts (`useRows<CartLine>('CartLine')`) and returns the
 * props its component takes - `lines`, `columns`, the value it shows - so the page passes them
 * straight through:
 *
 *   const saleCart = useSaleCart();
 *   <Cart className="sale-cart" lines={saleCart.lines} … />
 *
 * A component that draws one value (a label over the day's sales), or a list of choices (a
 * select over the categories), gets a hook of its own the same way: what it shows is read
 * here, once, and handed to the component as a prop.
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
 bindings:Map<string,ComponentBindings>;issues:string[];
 /** The page values (`"ProductSearch.Value"`) these formulas read. */
 refs:Set<string>};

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
 /** The value a page reference (`"ProductSearch.Value"`) is kept in, once the state is written. */
 stateFor?(reference:string):string|undefined;
};

/**
 * A formula over the row it is given: the row's own properties (`row.UnitPrice`), never a
 * context, and the helpers it calls, which the hook imports from lib/formulas.
 */
let currentHelpers=new Set<string>();
let currentUsesSession=false;
let currentUsesState=false;
/** The formula reads the row of its own Object (`ctx.row.Name`). */
let currentUsesRow=false;
/** The page values a formula read (`ProductSearch.Value`), for the state the page keeps. */
let currentRefs=new Set<string>();
/** The value a page reference is kept in, once the state module is written. */
let currentStateFor:{stateFor?(reference:string):string|undefined}={};
/** The other Objects a row formula reads, by Object: their rows are read by the same hook. */
let currentReads=new Map<string,string>();

/** A page value, as the page keeps it: its own typed variable, or its name in the bag. */
const valueOf=(reference:string,fallback:string):string=>{
 currentUsesState=true;
 return currentStateFor.stateFor?.(reference)??fallback;
};
const rowPlain=(expr:string):string=>String(expr)
 // Who is signed in is the page's session, read once by the hook.
 .replace(/\bctx\.sessionId\b/g,()=>{currentUsesSession=true;return 'session.sessionId';})
 .replace(/\bctx\.company\b/g,()=>{currentUsesSession=true;return 'session.company';})
 .replace(/\bctx\.user\b/g,()=>{currentUsesSession=true;return 'session.user';})
 .replace(/\bctx\.tenantId\b/g,()=>{currentUsesSession=true;return 'session.tenantId';})
 .replace(/\bctx\.permissions\b/g,()=>{currentUsesSession=true;return 'session.permissions';})
 // A tenant or user field: the session's own record, read by the same helper.
 .replace(/\bfield\(ctx\.company,\s*/g,()=>{currentUsesSession=true;return 'field(session.company, ';})
 .replace(/\bfield\(ctx\.user,\s*/g,()=>{currentUsesSession=true;return 'field(session.user, ';})
 // The row is the one the component draws, not the page's selected record.
 // The row a list draws may have no rows yet (the first render, before the read lands):
 // every read of it is optional, so an empty list draws nothing instead of throwing.
 .replace(/\bctx\.row\??\./g,()=>{currentUsesRow=true;return 'row?.';})
 .replace(/\bctx\.row\b/g,()=>{currentUsesRow=true;return 'row';})
 .replace(/field\((\w+),\s*"([^"]+)"\)/g,(_match:string,name:string,field2:string)=>name+'?.'+field2)
 .replace(/lookup\((\w+),\s*"([^"]+)"\)/g,(_match:string,name:string,field2:string)=>name+'?.'+field2)
 // A page value a row formula reads is the page's typed state.
 .replace(/ctx\.page\.values\["([^"]+)"\]/g,(_match:string,reference:string)=>{
  currentRefs.add(reference);
  return valueOf(reference,'state.values['+JSON.stringify(reference)+']');
 })
 .replace(/value\(ctx\.page,\s*"([^"]+)"\)/g,(_match:string,reference:string)=>{
  currentRefs.add(reference);
  return valueOf(reference,'state.values['+JSON.stringify(reference)+']');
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

/** The component types this module draws a list of records for. */
const TYPES=new Set(['cart','table','line_items','card_grid','chart','ticket_board','tabs',
 'profile_grid','id_card','spacemap']);
/** A component that shows the rows of an Object as a list of choices. */
const OPTION_TYPES=new Set(['selector','lookup']);
/** A component that shows one value of its own. */
const TEXT_TYPES=new Set(['label','text']);
/** A component that shows a value it is given, not a list of rows. */
const VALUE_TYPES=new Set(['qr','image']);

/** The base type of a component: `Custom:smart_cart` -> `cart`. */
const baseOf=(component:PageComponentLike):string=>
 String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();

/** A formula, compiled over the row it draws ('' when the property is not one). */
function compile(source:string,object:string):string{
 const text=String(source??'').trim().replace(/^@/,'=');
 if(!text.startsWith('='))return '';
 const compiled=compileDisplayFormula(text,object);
 for(const helper of compiled.helpers)currentHelpers.add(helper);
 return numbers(rowPlain(compiled.expr));
}

/**
 * A page value the Builder adds up is a number in the code: `state.qtyValue - 1` became a
 * string subtraction. The value is read as a number where an arithmetic sign asks for one.
 */
export function numbers(text:string):string{
 return text.replace(/(?<![\w$.])(state\.[A-Za-z_$][\w$]*)/g,(match:string,expr:string,offset:number)=>{
  const before=text.slice(Math.max(0,offset-6),offset);
  const after=text.slice(offset+match.length,offset+match.length+6);
     // A comparison with a number is numeric too: `state.total > 0`.
   if(/[-+*/]\s*$/.test(before)||/^\s*[-+*/]/.test(after))return 'Number('+expr+')';
   if(/[<>]=?\s*$/.test(before)&&/^\s*\d/.test(after))return 'Number('+expr+')';
   if(/\d\s*$/.test(before)&&/^\s*[<>]=?/.test(after))return 'Number('+expr+')';
   return expr;
 });
}

/** The formula of one property of a component ('' when it has none). */
function formulaOf(component:PageComponentLike,object:string,key:string):string{
 const saved=propsOf(component)[key];
 return typeof saved==='string'&&saved.trim()?compile(saved,object):'';
}

/** The first of a component's formula properties that is saved. */
function firstFormula(component:PageComponentLike,object:string,keys:string[]):string{
 for(const key of keys){
  const text=formulaOf(component,object,key);
  if(text)return text;
 }
 return '';
}

/** The compiler of one row formula: typed against the Object's model. */
function cellOf(input:HooksInput,component:PageComponentLike,object:string,key:string,
 field:string):string{
 const saved=propsOf(component)[key];
 if(typeof saved==='string'&&/^[=@]/.test(saved.trim()))return compile(saved,object);
 // The row's own field, when the Object declares it: a field it has not is not read.
 const fields=input.models.get(object)?.fields??{};
 return field&&field in fields?'row.'+field:'undefined';
}

/** The hooks this page gets, for the component types this module covers. */
export function emitHooks(input:HooksInput):HookEmission{
 const files:HookEmission['files']=[],calls:HookCall[]=[],issues:string[]=[];
 const bindings=new Map<string,ComponentBindings>();
 const refs=new Set<string>();
 // A hook sits one folder deeper than its page: `../../data` is `../../../data` from here.
 const dataFromHooks=input.dataPath.startsWith('.')?'../'+input.dataPath:input.dataPath;
 const modelsFromHooks=dataFromHooks.replace(/data$/,'models');
 const usedVariables=new Set<string>(['state','session','values','set','event','row','rows']);
 currentStateFor={...(input.stateFor?{stateFor:input.stateFor}:{})};

 for(const component of input.components){
  const base=baseOf(component);
  const textLike=TEXT_TYPES.has(base);
  const optionsLike=OPTION_TYPES.has(base);
  const valueLike=VALUE_TYPES.has(base);
  if(!TYPES.has(base)&&!textLike&&!optionsLike&&!valueLike)continue;
  const id=componentId(component);
  if(!id)continue;
  const saved=propsOf(component);
  const object=String(saved.objectApiName??'');
  const model=object?input.models.get(object):undefined;
  // A list or a set of choices needs its Object; a label reads what its own formula names.
  if(!textLike&&!valueLike&&(!object||!model))continue;
  const typeName=model?.typeName??'';
  const name=input.names.get(id)??'SaleCart';
  const hook='use'+pascal(name);
  const variable=lowerFirst(name);
  let unique=variable,count=2;
  while(usedVariables.has(unique))unique=variable+String(count++);
  usedVariables.add(unique);
  currentHelpers=new Set<string>();
  currentUsesSession=false;
  currentUsesState=false;
  currentUsesRow=false;
  currentRefs=new Set<string>();
  currentReads=new Map<string,string>();
  const fields=model?.fields??{};
  const criteria=input.criteriaOf(object);
  const where=Object.keys(criteria).length?', { '+Object.entries(criteria)
   .map(([field,value])=>field+': '+q(value)).join(', ')+' }':'';
  const returns:string[]=[];
  const keys:string[]=[];
  let title='';
  let readsRows=false;
  // The Builder's filter: the records this component shows, never every row of the Object.
  const filterSaved=saved.filterFormula;
  const filterExpr=typeof filterSaved==='string'&&filterSaved.trim()
   ?compile(filterSaved,object):'';
  if(textLike){
   // What the label shows: its own formula, over the row it is bound to and the page's values.
   const words=firstFormula(component,object,['label','text','textSource','caption']);
   if(!words)continue;
   readsRows=currentUsesRow;
   // `text(...)`: a value the record does not have shows nothing, never the word "undefined".
   currentHelpers.add('text');
   returns.push('    text: text('+words+'),');
   keys.push('text');
   title='the words this label shows';
  }else if(valueLike&&base==='qr'){
   // The words the code stands for: its own formula, over the page's values.
   const value=firstFormula(component,object,['textSource','value','qrValue']);
   if(!value)continue;
   readsRows=currentUsesRow;
   currentHelpers.add('text');
   returns.push('    value: text('+value+'),');
   keys.push('value');
   title='the words this code stands for';
  }else if(valueLike){
   // A picture: the tenant's logo and name, when the Builder bound them.
   const src=firstFormula(component,object,['imageSource','src']);
   const caption=firstFormula(component,object,['textSource','title','caption']);
   if(!src)continue;
   // A picture with no source draws nothing: `undefined` is not a file name.
   currentHelpers.add('text');
   returns.push('    images: [{ src: text('+src+'), alt: '
    +(caption?textValue(caption):"''")+' }],');
   keys.push('images');
   title='the picture this image shows';
  }else if(optionsLike){
   // The choices: the rows the Builder shows, as the value a select needs.
   const label=cellOf(input,component,object,'textSource','Name');
   returns.push('    options: '+rowsExpr(filterExpr)+'.map((row) => ({',
    '      value: String(row.Id ?? \'\'),',
    '      label: String('+(label==='undefined'?'row.Id':label)+'),','    })),');
   keys.push('options');
   readsRows=true;
   title='the choices this '+base+' offers';
  }else{
   const label=cellOf(input,component,object,'column1Source','Name');
   const price=cellOf(input,component,object,'column2Source','UnitPrice');
   const quantity=cellOf(input,component,object,'column3Source','Quantity');
   const total=cellOf(input,component,object,'column4Source','LineTotal');
   const discount=cellOf(input,component,object,'column5Source','DiscountAmount');
   const rowId='String(row.Id ?? \'\')';
   const columnsOf=(declared:unknown):string=>{
    // Only the Object's own fields: a column is a key of the row's type.
    const declaredKeys=(typeof declared==='string'?declared:'').split(',')
     .map(entry=>entry.trim()).filter(entry=>entry&&entry in fields);
    if(!declaredKeys.length)return '';
    // `as const`: the keys are the row's own fields, which the table checks.
    return '    columns: [\n'+declaredKeys.map(column=>'      { key: '+q(column)+', label: '
     +q(column)+' },')
     .join('\n')+'\n    ] as const,';
   };
   if(base==='cart'){
    // A cart line is drawn by its cells: one value per column, in the saved order.
    const amount=quantity==='undefined'?'0':'Number(('+quantity+') ?? 0)';
    returns.push('    lines: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      label: '+str(label,'undefined')+',','      quantity: '+amount+',',
     '      cells: ['+[str(label,'undefined'),textValue(price),amount,textValue(total),
      textValue(discount)].join(', ')+'],',
     '    })),');
    title='the lines this cart draws';
   }else if(base==='table'){
    returns.push('    rows: '+rowsExpr(filterExpr)+',');
    const columns=columnsOf(saved.tableColumns);
    if(columns)returns.push(columns);
    title='the rows this table shows';
   }else if(base==='line_items'){
    returns.push('    lines: '+rowsExpr(filterExpr)+',');
    const columns=columnsOf(saved.tableColumns);
    if(columns)returns.push(columns);
    title='the lines this list draws';
   }else if(base==='card_grid'){
    const name2=cellOf(input,component,object,'textSource','Name');
    returns.push('    items: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      title: '+str(name2,'undefined')+',',
     '      description: '+textValue(cellOf(input,component,object,'cardDescription','Description'))+',',
     '      badge: '+textValue(cellOf(input,component,object,'badgeText','Badge'))+',','    })),');
    title='the cards this grid draws';
   }else if(base==='chart'){
    const label2=cellOf(input,component,object,'textSource','Name');
    const value=cellOf(input,component,object,'column2Source','Value');
    returns.push('    data: '+rowsExpr(filterExpr)+'.map((row) => ({',
     '      label: '+str(label2,'\'\'')+',',
     '      value: Number('+(value==='undefined'?'0':value)+'),','    })),');
    title='the points this chart draws';
   }else if(base==='ticket_board'){
    const title2=cellOf(input,component,object,'ticketTitle','Name');
    returns.push('    tickets: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      title: '+str(title2,rowId)+',',
     '      subtitle: '+textValue(cellOf(input,component,object,'textSource','Description'))+',',
     '      status: '+textValue(cellOf(input,component,object,'column3Source','Status'))+',','    })),');
    title='the tickets this board draws';
   }else if(base==='tabs'){
    const label2=cellOf(input,component,object,'textSource','Name');
    returns.push('    items: '+rowsExpr(filterExpr)+'.map((row) => ({','      key: '+rowId+',',
     '      label: '+str(label2,rowId)+',','    })),');
    title='the tabs this set shows';
   }else if(base==='profile_grid'){
    const name2=cellOf(input,component,object,'textSource','Name');
    returns.push('    people: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      name: '+str(name2,rowId)+',',
     '      role: '+textValue(cellOf(input,component,object,'column2Source','Role'))+',','    })),');
    title='the people this grid draws';
   }else if(base==='id_card'){
    const name2=cellOf(input,component,object,'textSource','Name');
    returns.push('    fields: '+rowsExpr(filterExpr)+'.map((row) => ({',
     '      label: \'Name\',','      value: '+str(name2,rowId)+',','    })),');
    title='the fields this card shows';
   }else{
    const name2=cellOf(input,component,object,'textSource','Name');
    returns.push('    spaces: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      name: '+str(name2,rowId)+',','    })),');
    title='the spaces this map draws';
   }
   const keyOf:{[base:string]:string}={cart:'lines',table:'rows',line_items:'lines',
    card_grid:'items',chart:'data',ticket_board:'tickets',tabs:'items',profile_grid:'people',
    id_card:'fields',spacemap:'spaces'};
   keys.push(keyOf[base]??'rows');
   // A table's columns are the second prop its hook returns.
   if(returns.some(line=>line.includes('columns:')))keys.push('columns');
   readsRows=true;
  }
  const modelNames=[...(typeName?[typeName]:[]),...[...currentReads.keys()]
   .map(other=>input.models.get(other)?.typeName)
   .filter((other):other is string=>Boolean(other)&&other!==typeName)];
  // The row a label draws is the first of its Object's rows: the page's record, read once.
  const rowLines=(textLike||valueLike)&&currentUsesRow?['  const row = all[0];']:[];
  const readsAll=typeName!==''&&(readsRows||currentUsesRow);
  const content=[
   '/**',
   ' * '+name+': '+title+', from the '+(object||'app')+' records of the page.',
   ' */',
   'import { '+(currentUsesSession?'useRows, useSession':'useRows')+' } from '+q(dataFromHooks)
    +';',
   ...(modelNames.length?['import type { '+modelNames.join(', ')+' } from '
    +q(modelsFromHooks)+';']:[]),
   ...(currentHelpers.size?['import { '+[...currentHelpers].sort().join(', ')
    +" } from '../../../lib/formulas';"]:[]),'',
   ...(currentUsesState&&input.statePath
    ?['import type { '+input.stateType+' } from '+q(input.statePath)+';']:[]),
   'export function '+hook+'('+(currentUsesState&&input.stateType
    ?'state: '+input.stateType:'')+') {',
   ...(currentUsesSession?['  const session = useSession();']:[]),
   ...(readsAll?['  const all = useRows<'+typeName+'>('+q(object)+where+');']:[]),
   ...[...currentReads].map(([other,localName])=>{
    const otherModel=input.models.get(other);
    return otherModel?'  const '+localName+' = useRows<'+otherModel.typeName+'>('
     +q(other)+');':'';
   }).filter(Boolean),
   ...(readsRows&&filterExpr
    ?['  // The rows this component shows, once its own filter has chosen them.',
     '  const rows = all.filter((row) => '+filterExpr+');']:[]),
   ...rowLines,
   '',
   '  return {',
   ...returns,
   '  };',
   '}',''
  ].join('\n');
  const props:Record<string,string>={};
  for(const key of keys)props[key]=unique+'.'+key;
  files.push({path:'hooks/'+hook+'.ts',content});
  for(const reference of currentRefs)refs.add(reference);
  calls.push({hook,variable:unique,componentIds:[id],props,
   ...(currentUsesState&&input.stateType?{usesState:true}:{})});
  const binding=bindings.get(id)??{props:{},handlers:{}};
  Object.assign(binding.props,props);
  bindings.set(id,binding);
 }
 return {files,calls,bindings,issues,refs};
}

/** A required string of the item shape: the row's value, or nothing. */
const str=(expr:string,fallback:string):string=>expr==='undefined'?fallback:'String('+expr+')';
/** Any value as the text a prop shows. */
const textValue=(expr:string):string=>expr==='undefined'?"''":'String('+expr+')';
/** The rows a component draws: its own filter over the Object's rows, or all of them. */
const rowsExpr=(filter:string):string=>filter?'rows':'all';
