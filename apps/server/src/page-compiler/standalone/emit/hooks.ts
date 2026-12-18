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
import {looksLikeFormula} from '../../code/formulaTexts.js';
import type {ComponentBindings, ModelIndex} from '../contract.js';

const q=(value:unknown)=>JSON.stringify(value);

/** One hook file, the calls a page makes, and the props it passes from them. */
export type HookCall={hook:string;variable:string;componentIds:string[];
 /** The hook reads the page's values, so the page passes its state. */
 usesState?:boolean;
 /** The prop each binding reads: `lines` -> `saleCart.lines`. */
 props:Record<string,string>};
export type HookEmission={
 /** The formula properties each component's hook reads (component id -> property names). */
 consumed:Map<string,Set<string>>;
 files:Array<{path:string;content:string}>;calls:HookCall[];
 bindings:Map<string,ComponentBindings>;issues:string[];
 /** The formula helpers the hooks import from lib/formulas. */
 helpers:Set<string>;
 /** The page values (`"ProductSearch.Value"`) these formulas read. */
 refs:Set<string>;
 /** The lookups the hooks read through: their records are read by Id (CartLine.Product). */
 links:Array<{object:string;field:string;target:string}>;
 /** The page's shared row selectors (one per source and filter), when any hook filters rows. */
 selectors:{path:string;content:string}|null};

export type HooksInput={
 components:PageComponentLike[];
 models:ModelIndex;
 /** Where data.ts is from the page folder (hooks/ sits one deeper). */
 dataPath:string;
 names:Map<string,string>;
 classes:Map<PageComponentLike,string>;
 /**
  * The data source a component's rows come from: its name, and the part of its filter only the
  * browser can work out (the server filtered the rest before sending the rows).
  */
 sourceOf?(componentId:string):{id:string;browser:string}|undefined;
 /** Where the page's shared row selectors are written, from the hooks' folder. */
 selectorsPath?:string;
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
/** The formula properties the hook being written reads. */
let currentKeys=new Set<string>();
/** The Object of the hook being written, and the lookups its formulas read through. */
let currentObject='';
let currentLinks=new Map<string,string>();
/** How often what the hook shows changes by itself (NOW(), TODAY()), in ms; 0 when never. */
let currentTick=0;
let currentModels:ModelIndex=new Map();

/**
 * A lookup (`lookup(row, "Product.ImageUrl")`) reads the linked record by its Id: the hook keeps
 * the Object's rows by Id (`productById`) and the value is typed by the linked field.
 */
function linked(expr:string):string{
 const own=currentModels.get(currentObject);
 return expr.replace(/lookup\(([A-Za-z_$][\w$!.[\]]*),\s*"([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)"\)/g,
  (match:string,row:string,field:string,rest:string)=>{
   // A hook with no Object of its own that names one (@Cart.Total) reads that Object's record.
   if(!currentObject&&currentModels.has(field)&&row==='row'){
    const local=lowerFirst(camel(field));
    currentReads.set(field,local);
    return typed('lookup('+local+'[0], '+JSON.stringify(rest)+')',currentModels.get(field)!.fields[rest]);
   }
   const target=own?.targets?.[field];
   const model=target?currentModels.get(target):undefined;
   if(!target||!model)return match;
   // @Owner.Name reads the OwnerId field: the relationship name is not a field.
   const fieldApi=own?.lookupFields?.[field]??field;
   const local=lowerFirst(camel(fieldApi))+'ById';
   currentLinks.set(fieldApi,target);
   currentHelpers.add('lookup');
   const call='lookup('+row+', '+JSON.stringify(fieldApi+'.'+rest)+', { '+JSON.stringify(fieldApi)+': '+local+' })';
   return typed(call,model.fields[rest]);
  });
}
/** A value read through a lookup, as the type its field has (unknown stays unknown). */
function typed(call:string,type:string|undefined):string{
 if(type==='number'){currentHelpers.add('number');return 'number('+call+')';}
 if(type==='boolean')return '('+call+' === true)';
 if(type==='string'){currentHelpers.add('text');return 'text('+call+')';}
 return call;
}

/** NOW() and the time read every second; TODAY() every minute. */
function clockOf(expr:string,source:string):void{
 if(/\b(?:nowValue|timeNow)\(/.test(expr))currentTick=1000;
 else if(/\btoday\(/.test(expr)&&currentTick===0)currentTick=60000;
 void source;
}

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
 // The row may not have arrived yet (the first render of a list): every read of it is
 // optional, so an empty list draws nothing instead of throwing the whole page away.
 .replace(/\bctx\.row\??\./g,()=>{currentUsesRow=true;return 'row?.';})
 .replace(/\bctx\.row\b/g,()=>{currentUsesRow=true;return 'row';})
 .replace(/field\((\w+),\s*"([^"]+)"\)/g,(_match:string,name:string,field2:string)=>name+'?.'+field2)
 .replace(/lookup\((\w+),\s*"([^"]+)"\)/g,'lookup($1, "$2")')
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
 const given=String(source??'').trim();
 if(!looksLikeFormula(given))return '';
 const text=given.startsWith('=')?given:'='+given;
 const compiled=compileDisplayFormula(text,object);
 for(const helper of compiled.helpers)currentHelpers.add(helper);
 const usedRow=currentUsesRow;
 const expr=linked(numbers(rowPlain(compiled.expr)));
 // A row read through a lookup of another Object is that Object's record, not this row.
 if(!/\brow\b/.test(expr))currentUsesRow=usedRow;
 clockOf(expr,given);
 return expr;
}

/**
 * A page value the Builder adds up is a number in the code: `state.qtyValue - 1` became a
 * string subtraction. The value is read as a number where an arithmetic sign asks for one.
 */
export function numbers(text:string):string{
 return text.replace(/(?<![\w$.])(state\.[A-Za-z_$][\w$]*)/g,(match:string,expr:string,offset:number)=>{
  const before=text.slice(Math.max(0,offset-6),offset);
  const after=text.slice(offset+match.length,offset+match.length+8);
     // A comparison with a number is numeric too: `state.total > 0`.
   if(/[-+*/]\s*$/.test(before)||/^\s*[-+*/]/.test(after))return 'Number('+expr+')';
   if(/[<>]=?\s*$/.test(before)&&/^\s*\d/.test(after))return 'Number('+expr+')';
   if(/\d\s*$/.test(before)&&/^\s*[<>]=?/.test(after))return 'Number('+expr+')';
   if(/^\s*[<>]=?\s*\(*\s*-?\d/.test(after))return 'Number('+expr+')';
   return expr;
 });
}

/** The formula of one property of a component ('' when it has none). */
function formulaOf(component:PageComponentLike,object:string,key:string):string{
 const saved=propsOf(component)[key];
 const text=typeof saved==='string'&&saved.trim()?compile(saved,object):'';
 if(text)currentKeys.add(key);
 return text;
}

/** The first of a component's formula properties that is saved. */
function firstFormula(component:PageComponentLike,object:string,keys:string[]):string{
 for(const key of keys){
  const text=formulaOf(component,object,key);
  if(text)return text;
 }
 return '';
}

/** One saved property of a component. */
const saved_=(component:PageComponentLike,key:string):unknown=>propsOf(component)[key];

/** The compiler of one row formula: typed against the Object's model. */
function cellOf(input:HooksInput,component:PageComponentLike,object:string,given:string|string[],
 field:string):string{
 const keys=Array.isArray(given)?given:[given];
 const key=keys.find(name=>looksLikeFormula(propsOf(component)[name]))??keys[0]!;
 const saved=propsOf(component)[key];
 if(looksLikeFormula(saved)){currentKeys.add(key);return compile(saved,object);}
 // The row's own field, when the Object declares it: a field it has not is not read.
 const fields=input.models.get(object)?.fields??{};
 return field&&field in fields?'row.'+field:'undefined';
}

/** The hooks this page gets, for the component types this module covers. */
export function emitHooks(input:HooksInput):HookEmission{
 const files:HookEmission['files']=[],calls:HookCall[]=[],issues:string[]=[];
 const bindings=new Map<string,ComponentBindings>();
 const refs=new Set<string>();
 const consumed=new Map<string,Set<string>>();
 const helpers=new Set<string>();
 const links:HookEmission['links']=[];
 selectors=[];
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
  currentKeys=new Set<string>();
  currentObject=object;
  currentLinks=new Map<string,string>();
  currentTick=0;
  currentModels=input.models;
  const fields=model?.fields??{};
  const source=input.sourceOf?.(id);
  const where=source?', '+q(source.id):'';
  const returns:string[]=[];
  /** What the hook works out before it returns. */
  const pre:string[]=[];
  const keys:string[]=[];
  let title='';
  let readsRows=false;
  // The Builder's filter: the records this component shows, never every row of the Object.
  // The server already filtered what it could: only the rest is worked out here.
  const filterSaved=source?source.browser:saved.filterFormula;
  const filterExpr=typeof filterSaved==='string'&&filterSaved.trim()
   ?compile(filterSaved,object):'';
  if(filterExpr||(source&&typeof saved.filterFormula==='string'&&saved.filterFormula.trim()))
   currentKeys.add('filterFormula');
  // Hooks that show the same source through the same filter share ONE memoised selector.
  const selector=filterExpr&&source&&model&&!currentReads.size?selectorFor({source:source.id,
   object,typeName:model.typeName,filter:filterExpr,tick:currentTick,name}):undefined;
  if(textLike){
   // What the label shows: its own formula, over the row it is bound to and the page's values.
   const text=firstFormula(component,object,['label','text','textSource','caption']);
   if(!text)continue;
   readsRows=currentUsesRow;
   // A value an action gives the label (`@ThisPage.LockError.Value = "Wrong PIN"`) is shown
   // instead of its own words, as in Une's page runtime.
   const given=input.names.get(id)&&currentStateFor.stateFor?.(input.names.get(id)+'.Value')
    ?valueOf(input.names.get(id)+'.Value',''):'';
   // `text(...)`: a value the record does not have shows nothing, never the word "undefined".
   currentHelpers.add('text');
   returns.push('    text: text('+(given?given+' || ('+text+')':text)+'),');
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
    const label=cellOf(input,component,object,['column1Source','textSource'],'Name');
    const price=cellOf(input,component,object,'column2Source','UnitPrice');
    const quantity=cellOf(input,component,object,'column3Source','Quantity');
    const total=cellOf(input,component,object,'column4Source','LineTotal');
    const discount=cellOf(input,component,object,'column5Source','DiscountAmount');
    const picture=cellOf(input,component,object,'imageSource','');
    const supporting=cellOf(input,component,object,['rowSupportingSource'],'');
    // A cart line is drawn by its cells: one value per column, in the saved order.
    const amount=quantity==='undefined'?'0':'Number('+quantity+')';
    returns.push('    lines: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      label: '+str(label,'undefined')+',','      quantity: '+amount+',',
     ...(picture==='undefined'?[]:['      image: '+textValue(picture)+',']),
     ...(supporting==='undefined'?[]:['      supporting: '+textValue(supporting)+',']),
     '      cells: ['+[str(label,'undefined'),textValue(price),amount,textValue(total),
      textValue(discount)].join(', ')+'],',
     '    })),');
    // The headings above the five columns: a formula is read once, a saved word is kept.
    const headings=[1,2,3,4,5].map(at=>{
     const saved=saved_(component,'cartColumn'+String(at)+'Header');
     if(looksLikeFormula(saved)){currentKeys.add('cartColumn'+String(at)+'Header');
      return 'String('+compile(saved,object)+')';}
     return typeof saved==='string'&&saved.trim()?q(saved):'undefined';
    });
    if(headings.some(item=>item!=='undefined')){
     returns.push('    columns: ['+headings.map(item=>'{ label: '+item+' }').join(', ')+'],');
     keys.push('columns');
    }
    title='the lines this cart draws';
   }else if(base==='table'){
    // The columns: the listed fields in order, or every field of the Object. Column N's own
    // source, colour, header and alignment apply to the column at that place.
    const listed=(typeof saved.tableColumns==='string'?saved.tableColumns:'').split(',')
     .map(entry=>entry.trim()).filter(entry=>/^[A-Za-z][A-Za-z0-9_]*$/.test(entry)).slice(0,12);
    const slot=(at:number,part:string):unknown=>saved_(component,'column'+String(at+1)+part);
    const names=(listed.length?listed:Object.keys(fields).filter(entry=>entry!=='Id'
     &&!entry.startsWith('__'))).filter((entry,at)=>entry in fields||Boolean(slot(at,'Source')));
    const extras:string[]=[],columnLines:string[]=[];
    names.forEach((entry,at)=>{
     const source=listed.length||(at>0&&at<5)?slot(at,'Source'):undefined;
     const color=listed.length?slot(at,'Color'):undefined;
     // A column bound straight to a lookup field (or a source that is just
     // that lookup) shows the linked record's Name per row, never its Id.
     // The Name rides beside the row as <field>__name so the row keeps its Id.
     const model=input.models.get(object);
     const simple=typeof source==='string'
      ?/^=?\s*@(?:([A-Za-z][A-Za-z0-9_]*)\.)?([A-Za-z][A-Za-z0-9_]*)(?:\.Name)?$/.exec(source.trim()):null;
     const simpleField=simple&&(!simple[1]||simple[1]===object)
      ?(model?.lookupFields?.[simple[2]!]??simple[2]!)
      :simple&&simple[2]==='Name'&&simple[1]!==object
       ?(model?.lookupFields?.[simple[1]!]??simple[1]!):undefined;
     const lookupField=!looksLikeFormula(source)?entry
      :simpleField&&model?.targets?.[simpleField]?simpleField:undefined;
     const lookupTarget=lookupField?model?.targets?.[lookupField]:undefined;
     if(lookupField&&lookupTarget){
      if(looksLikeFormula(source))currentKeys.add('column'+String(at+1)+'Source');
      const local=lowerFirst(camel(lookupField))+'ById';
      currentLinks.set(lookupField,lookupTarget);
      currentHelpers.add('lookup');currentHelpers.add('text');
      extras.push(entry+'__name: text(lookup(row, '+q(lookupField+'.Name')
       +', { '+q(lookupField)+': '+local+' }))');
      // A column named by the relationship (Staff for StaffMember) is not a field of the
      // row: it carries the lookup's Id, so the column's key is one the row type has.
      if(!(entry in fields))extras.push(entry+': row['+q(lookupField)+']');
     }else if(looksLikeFormula(source)){
      currentKeys.add('column'+String(at+1)+'Source');
      extras.push(entry+': String('+compile(String(source),object)+')');
     }
     let colorKey='';
     if(typeof color==='string'&&color.trim()){
      colorKey='__color'+String(at+1);
      if(looksLikeFormula(color)){
       currentKeys.add('column'+String(at+1)+'Color');
       extras.push(colorKey+': String('+compile(color,object)+')');
      }else extras.push(colorKey+': '+q(color));
     }
     const header=slot(at,'Header');
     let label=typeof header==='string'&&header.trim()?q(header):q(entry);
     if(looksLikeFormula(header)){
      currentKeys.add('column'+String(at+1)+'Header');
      label='String('+compile(String(header),object)+')';
     }
     const align=slot(at,'Align');
     columnLines.push('      { key: '+q(entry)+', label: '+label
      +(align==='left'||align==='center'||align==='right'?', align: '+q(align):'')
      +(colorKey?', colorKey: '+q(colorKey):'')+' },');
    });
    // The text source is the row's own line of words: a first column the table draws.
    const words=saved_(component,'textSource');
    // TABLE(@Object, …) is where the rows come from (already read), not words to draw.
    if(looksLikeFormula(words)&&/^\s*=?\s*TABLE\s*\(/i.test(String(words)))currentKeys.add('textSource');
    else if(looksLikeFormula(words)){
     currentKeys.add('textSource');
     extras.unshift('__text: String('+compile(String(words),object)+')');
     columnLines.unshift('      { key: \'__text\', label: \'\' },');
    }
    let rowsOut=rowsExpr(filterExpr);
    if(extras.length){
     pre.push('  const tableRows = '+rowsOut+'.map((row) => ({ ...row, '+extras.join(', ')+' }));');
     rowsOut='tableRows';
    }
    // Show only some rows: "Status=Low|Out of stock", read once, over what each row shows.
    const showSaved=saved_(component,'tableShowWhen');
    if(typeof showSaved==='string'&&showSaved.trim()){
     let show=q(showSaved.trim());
     if(looksLikeFormula(showSaved)){currentKeys.add('tableShowWhen');
      show='String('+compile(showSaved,object)+' || \'\')';}
     pre.push('  const showWhen = '+show+'.trim();',
      '  const showMatch = /^([A-Za-z][A-Za-z0-9_]*)\\s*=\\s*(.+)$/.exec(showWhen);',
      '  const showValues = showMatch ? new Set(showMatch[2]!.split(\'|\').map((item) => item.trim().toLowerCase())) : null;',
      '  const shownRows = showMatch && showValues',
      '    ? '+rowsOut+'.filter((row) => showValues.has(String(Reflect.get(row, showMatch[1]!) ?? \'\').trim().toLowerCase()))',
      '    : '+rowsOut+';');
     rowsOut='shownRows';
    }
    // The saved order, "InStock asc": the rows are drawn in it (numbers as numbers).
    const sortSaved=saved_(component,'tableSort');
    const [sortKey,sortDir]=(typeof sortSaved==='string'&&!looksLikeFormula(sortSaved)?sortSaved:'')
     .trim().split(/\s+/);
    if(sortKey&&/^[A-Za-z][A-Za-z0-9_]*$/.test(sortKey)){
     const flip=/^desc/i.test(sortDir??'')?-1:1;
     pre.push('  const sortedRows = [...'+rowsOut+'].sort((left, right) => {',
      '    const a = Reflect.get(left, '+q(sortKey)+') as unknown;',
      '    const b = Reflect.get(right, '+q(sortKey)+') as unknown;',
      '    const order = typeof a === \'number\' && typeof b === \'number\' ? a - b',
      '      : String(a ?? \'\').localeCompare(String(b ?? \'\'), undefined, { numeric: true });',
      '    return order * '+String(flip)+';',
      '  });');
     rowsOut='sortedRows';
    }
    returns.push('    rows: '+rowsOut+',');
    if(columnLines.length&&(listed.length||extras.length))
     returns.push('    columns: [\n'+columnLines.join('\n')+'\n    ] as const,');
    title='the rows this table shows';
   }else if(base==='line_items'){
    // A line shows its words (the text source) and the figures beside them (column 2).
    const words=cellOf(input,component,object,'textSource','');
    const figure=cellOf(input,component,object,'column2Source','');
    const third=cellOf(input,component,object,'column3Source','');
    const shown=[['__text',words],['__figure',figure],['__third',third]].filter(([,expr])=>expr!=='undefined');
    if(shown.length){
     returns.push('    lines: '+rowsExpr(filterExpr)+'.map((row) => ({ ...row, '
      +shown.map(([name,expr])=>name+': String('+expr+')').join(', ')+' })),');
     returns.push('    columns: [\n'+shown.map(([name])=>'      { key: '+q(name)+', label: \'\''
      +(name==='__figure'?', align: \'right\'':'')+' },').join('\n')+'\n    ] as const,');
    }else{
     returns.push('    lines: '+rowsExpr(filterExpr)+',');
     const columns=columnsOf(saved.tableColumns);
     if(columns)returns.push(columns);
    }
    title='the lines this list draws';
   }else if(base==='card_grid'){
    const name2=cellOf(input,component,object,'textSource','Name');
    returns.push('    items: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      title: '+str(name2,'undefined')+',',
     '      description: '+textValue(cellOf(input,component,object,'cardDescription','Description'))+',',
     '      badge: '+textValue(cellOf(input,component,object,'badgeText','Badge'))+',',
     ...(looksLikeFormula(saved.imageSource)?['      image: '+textValue(cellOf(input,component,object,'imageSource',''))+',']:[]),
     ...(looksLikeFormula(saved.cardValue)?['      footer: '+textValue(cellOf(input,component,object,'cardValue',''))+',']:[]),
     '    })),');
    title='the cards this grid draws';
   }else if(base==='chart'){
    const label2=cellOf(input,component,object,'textSource','Name');
    const value=cellOf(input,component,object,'column2Source','Value');
    returns.push('    data: '+rowsExpr(filterExpr)+'.map((row) => ({',
     '      label: '+str(label2,'\'\'')+',',
     '      value: Number('+(value==='undefined'?'0':value)+'),','    })),');
    title='the points this chart draws';
   }else if(base==='ticket_board'){
    // The rows are grouped into tickets by the saved field; a ticket is its rows' lines.
    const groupField=typeof saved.ticketGroupField==='string'&&saved.ticketGroupField.trim()
     &&saved.ticketGroupField.trim() in fields?saved.ticketGroupField.trim():'Id';
    const part=(keyNames:string|string[],asRow='first')=>{
     const text=cellOf(input,component,object,keyNames,'');
     return text==='undefined'?"''":'String('+text.replace(/\brow\b/g,asRow)+')';
    };
    const lineShown=looksLikeFormula(saved.ticketLineVisible)
     ?(currentKeys.add('ticketLineVisible'),compile(String(saved.ticketLineVisible),object)):'';
    const lineText=part(['textSource']),lineQty=part('column2Source'),lineNote=part('rowSupportingSource');
    const lineState=part('column3Source'),lineTag=part('column4Source');
    const section=part('ticketSection');
    const time=looksLikeFormula(saved.ticketTime)
     ?(currentKeys.add('ticketTime'),compile(String(saved.ticketTime),object).replace(/\brow\b/g,'first')):'';
    const selected=looksLikeFormula(saved.ticketSelected)
     ?(currentKeys.add('ticketSelected'),compile(String(saved.ticketSelected),object).replace(/\brow\b/g,'rows[0]!')):'';
    pre.push('  const groups = new Map<string, typeof '+rowsExpr(filterExpr)+'>();',
     '  for (const row of '+rowsExpr(filterExpr)+') {',
     '    const key = String(row.'+groupField+" ?? '');",
     '    groups.set(key, [...(groups.get(key) ?? []), row]);',
     '  }');
    pre.push('  const ticketRows = [...groups.entries()];');
    const boardTitle=part(['ticketTitle','textSource']);
    returns.push('    tickets: ticketRows.map(([id, rows]) => {',
     '      const first = rows[0]!;',
     '      return {',
     '        id,',
     '        title: '+boardTitle+',',
     '        subtitle: '+part('cardDescription')+',',
     '        badge: '+part('badgeText')+',',
     ...(time?['        ageMinutes: minutesSince('+time+'),']:[]),
     '        lines: rows'+(lineShown?'.filter((row) => '+lineShown+')':'')+'.map((row) => [',
     '          '+lineQty.replace(/\bfirst\b/g,'row')+', '+lineText.replace(/\bfirst\b/g,'row')+', '
      +lineNote.replace(/\bfirst\b/g,'row')+', '+lineTag.replace(/\bfirst\b/g,'row')+',',
     '        ].filter(Boolean).join(\' \')),',
     '        section: '+section.replace(/\bfirst\b/g,'first')+',',
     '        status: '+lineState.replace(/\bfirst\b/g,'first')+',',
     '      };','    }),');
    if(selected)returns.push('    selectedId: ticketRows.find(([, rows]) => '+selected+')?.[0] ?? \'\',');
    if(time)currentHelpers.add('minutesSince');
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
    const fieldLines=[1,2,3,4,5,6,7,8,9,10].filter(at=>looksLikeFormula(saved_(component,'field'+String(at)+'Source')))
     .map(at=>'      { label: '+q(String(saved_(component,'field'+String(at)+'Label')??''))+', value: '
      +textValue(cellOf(input,component,object,'field'+String(at)+'Source',''))+' },');
    returns.push('    fields: '+rowsExpr(filterExpr)+'.flatMap((row) => ['+(fieldLines.length?'\n'+fieldLines.join('\n')+'\n    ':'')
     +']),');
    title='the fields this card shows';
   }else{
    const name2=cellOf(input,component,object,['labelField','textSource'],'Name');
    // A tile's place, size, turn, shape and words come from the fields the map names.
    const place=(key:string,as:'number'|'text'):string=>{
     const expr=cellOf(input,component,object,key,'');
     if(expr==='undefined')return '';
     // A field read may be empty; a formula's own result is already words.
     return as==='number'?'Number('+expr+')':/^row\.[A-Za-z0-9_]+$/.test(expr)?'String('+expr+' ?? \'\')':'String('+expr+')';
    };
    const tile=[['x','xField','number'],['y','yField','number'],['width','widthField','number'],
     ['height','heightField','number'],['rotation','rotationField','number'],['shape','shapeField','text'],
     ['subLabel','subLabelField','text'],['badge','badgeFormula','text'],['colour','colourFormula','text']]
     .map(([name,key,as])=>[name,place(key!,as as 'number'|'text')]).filter(([,expr])=>expr)
     .map(([name,expr])=>'      '+name+': '+expr+',');
    returns.push('    spaces: '+rowsExpr(filterExpr)+'.map((row) => ({','      id: '+rowId+',',
     '      name: '+str(name2,rowId)+',',...tile,'    })),');
    title='the spaces this map draws';
   }
   const keyOf:{[base:string]:string}={cart:'lines',table:'rows',line_items:'lines',
    card_grid:'items',chart:'data',ticket_board:'tickets',tabs:'items',profile_grid:'people',
    id_card:'fields',spacemap:'spaces'};
   keys.push(keyOf[base]??'rows');
   if(base==='ticket_board'&&returns.some(line=>line.includes('selectedId:')))keys.push('selectedId');
   // A table's columns are the second prop its hook returns.
   if(returns.some(line=>line.includes('columns:')))keys.push('columns');
   readsRows=true;
  }
  const modelNames=[...(typeName?[typeName]:[]),...[...currentReads.keys(),...currentLinks.values()]
   .map(other=>input.models.get(other)?.typeName)
   .filter((other):other is string=>Boolean(other)&&other!==typeName)];
  // The row a label draws is the first of its Object's rows: the page's record, read once.
  const readsAll=typeName!==''&&(readsRows||currentUsesRow);
  // A label with no Object of its own has no record to read: its row is empty.
  const rowLines=(textLike||valueLike)&&currentUsesRow
   ?readsAll?['  const row = all[0];']
    :['  // The label reads a record it has no Object for: nothing is selected, so its fields are empty.',
     '  const row: Row = {};']:[];
  const content=[
   '/**',
   ' * '+name+': '+title+', from the '+(object||'app')+' records of the page.',
   ' */',
   ...importLine([...((readsAll&&!(selector&&readsRows))||currentReads.size?['useRows']:[]),
    ...(currentLinks.size?['useRowsById']:[]),...(currentTick?['useClockTick']:[]),
    ...(currentUsesSession?['useSession']:[])],dataFromHooks),
   ...((textLike||valueLike)&&currentUsesRow&&!readsAll?['import type { Row } from '+q(dataFromHooks)+';']:[]),
   ...(selector&&readsRows?['import { '+selector.hook+' } from '+q(input.selectorsPath??'../selectors')+';']:[]),
   ...(modelNames.length?['import type { '+modelNames.join(', ')+' } from '
    +q(modelsFromHooks)+';']:[]),
   ...(currentHelpers.size?['import { '+[...currentHelpers].sort().join(', ')
    +' } from '+q(dataFromHooks.replace(/data$/,'lib/formulas'))+';']:[]),'',
   ...(currentUsesState&&input.statePath
    ?['import type { '+input.stateType+' } from '+q(input.statePath)+';']:[]),
   'export function '+hook+'('+(currentUsesState&&input.stateType
    ?'state: '+input.stateType:'')+') {',
   ...(currentUsesSession?['  const session = useSession();']:[]),
   ...(currentTick?['  useClockTick('+String(currentTick)+');']:[]),
   ...(readsAll&&!(selector&&readsRows)?['  const all = useRows<'+typeName+'>('+q(object)+where+');']:[]),
   ...[...currentLinks].map(([field,target])=>'  const '+lowerFirst(camel(field))+'ById = useRowsById<'
    +(input.models.get(target)?.typeName??'Row')+'>('+q(target)+');'),
   ...[...currentReads].map(([other,localName])=>{
    const otherModel=input.models.get(other);
    return otherModel?'  const '+localName+' = useRows<'+otherModel.typeName+'>('
     +q(other)+');':'';
   }).filter(Boolean),
   ...(readsRows&&filterExpr
    ?selector?['  // The rows this component shows: the page\'s shared selector of its source and filter.',
     '  const rows = '+selector.hook+'('+(selector.usesState?'state':'')+');',
     ...(currentUsesRow&&readsAll&&(textLike||valueLike)?['  const all = rows;']:[])]
     :['  // The rows this component shows, once its own filter has chosen them.',
     '  const rows = all.filter((row) => '+filterExpr+');']:[]),
   ...rowLines,
   ...pre,
   '',
   '  return {',
   ...returns,
   ...(readsRows&&typeName&&!textLike&&!valueLike
    ?['    /** The record behind a tapped card, line or row. */',
     base==='ticket_board'
      ?'    find: (id: string) => groups.get(id)?.[0],'
      :'    find: (id: string) => '+rowsExpr(filterExpr)+'.find((row) => String(row.Id ?? \'\') === id),']:[]),
   '  };',
   '}',''
  ].join('\n');
  for(const [field,target] of currentLinks)
   if(!links.some(link=>link.object===object&&link.field===field))links.push({object,field,target});
  const props:Record<string,string>={};
  for(const key of keys)props[key]=unique+'.'+key;
  consumed.set(id,new Set(currentKeys));
  files.push({path:'hooks/'+hook+'.ts',content});
  for(const reference of currentRefs)refs.add(reference);
  for(const helper of currentHelpers)helpers.add(helper);
  calls.push({hook,variable:unique,componentIds:[id],props,
   ...(currentUsesState&&input.stateType?{usesState:true}:{})});
  const binding=bindings.get(id)??{props:{},handlers:{}};
  Object.assign(binding.props,props);
  bindings.set(id,binding);
 }
 return {files,calls,bindings,issues,refs,helpers,consumed,links,selectors:selectorFile(input)};
}

/** One shared selector: a source's rows through one filter, memoised, for every hook that shows them. */
type Selector={hook:string;source:string;object:string;typeName:string;filter:string;tick:number;
 usesState:boolean;helpers:Set<string>;users:string[];
 /** The lookups its filter reads through: [local name, Object, type]. */
 links:Array<[string,string,string]>};
let selectors:Selector[]=[];

/** The selector of a source and a filter: the first hook that asks names it, the rest share it. */
function selectorFor(given:{source:string;object:string;typeName:string;filter:string;tick:number;
 name:string}):Selector{
 const found=selectors.find(item=>item.source===given.source&&item.filter===given.filter);
 if(found){found.users.push(given.name);return found;}
 let hook='use'+pascal(given.name)+'Rows',count=2;
 while(selectors.some(item=>item.hook===hook))hook='use'+pascal(given.name)+'Rows'+String(count++);
 const made:Selector={hook,source:given.source,object:given.object,typeName:given.typeName,
  filter:given.filter,tick:given.tick,usesState:/\bstate\./.test(given.filter),
  helpers:new Set([...currentHelpers].filter(helper=>new RegExp('\\b'+helper+'\\(').test(given.filter))),
  users:[given.name],
  links:[...currentLinks].map(([field,target]):[string,string,string]=>[lowerFirst(camel(field))+'ById',target,
   currentModels.get(target)?.typeName??'Row']).filter(([local])=>given.filter.includes(local+' '))};
 selectors.push(made);
 return made;
}

/** The page's selectors file: one memoised read per source and filter its hooks share. */
function selectorFile(input:HooksInput):{path:string;content:string}|null{
 const list=selectors;
 selectors=[];
 if(!list.length)return null;
 const dataFromHooks=input.dataPath.startsWith('.')?'../'+input.dataPath:input.dataPath;
 const types=[...new Set([...list.map(item=>item.typeName),...list.flatMap(item=>item.links.map(link=>link[2]))])].sort();
 const helpers=[...new Set(list.flatMap(item=>[...item.helpers]))].sort();
 const stateUsed=list.some(item=>item.usesState)&&input.statePath&&input.stateType;
 const lines=['/**',' * The rows this page\'s components show, by source and filter: each read once, memoised,',
  ' * and shared by every component that shows the same rows.',' */',
  "import { useMemo } from 'react';",
  'import { '+[...(list.some(item=>item.tick)?['useClockTick']:[]),'useRows',
   ...(list.some(item=>item.links.length)?['useRowsById']:[]),
   ...(list.some(item=>/\bsession\./.test(item.filter))?['useSession']:[])].join(', ')+' } from '+q(dataFromHooks)+';',
  'import type { '+types.join(', ')+' } from '+q(dataFromHooks.replace(/data$/,'models'))+';',
  ...(helpers.length?['import { '+helpers.join(', ')+' } from '+q(dataFromHooks.replace(/data$/,'lib/formulas'))+';']:[]),
  ...(stateUsed?['import type { '+input.stateType+' } from '+q(input.statePath!)+';']:[])];
 for(const item of list){
  const deps=[...new Set(item.filter.match(/\b(?:state|session)\.[A-Za-z_$][\w$]*/g)??[])].sort();
  const session=/\bsession\./.test(item.filter);
  lines.push('','/** The '+item.object+' rows '+item.users.join(', ')+' show'+(item.users.length>1?'':'s')+'. */',
   'export function '+item.hook+'('+(item.usesState?'state: '+input.stateType:'')+'): '+item.typeName+'[] {',
   ...(item.tick?['  const tick = useClockTick('+String(item.tick)+');']:[]),
   ...(session?['  const session = useSession();']:[]),
   '  const all = useRows<'+item.typeName+'>('+q(item.object)+', '+q(item.source)+');',
   ...item.links.map(([local,target,type])=>'  const '+local+' = useRowsById<'+type+'>('+q(target)+');'),
   '  return useMemo(',
   ...(item.tick?['    () => {','      // Read again on every tick: TODAY() and NOW() move on by themselves.','      void tick;',
    '      return all.filter((row) => '+item.filter+');','    },']
    :['    () => all.filter((row) => '+item.filter+'),']),
   '    ['+['all',...item.links.map(link=>link[0]),...(item.tick?['tick']:[]),...deps].join(', ')+'],',
   '  );','}');
 }
 return {path:'hooks/../selectors.ts',content:lines.join('\n')+'\n'};
}

/** An import of the names a hook uses from one module: none, no line. */
const importLine=(names:string[],from:string):string[]=>names.length
 ?['import { '+names.join(', ')+' } from '+q(from)+';']:[];

/** A required string of the item shape: the row's value, or nothing. */
// A blank field reads as '' (never the word "undefined", which a picture would fetch as a file).
const fieldRead=/^[A-Za-z_$][\w$]*\??\.[A-Za-z0-9_$]+$/;
const blankSafe=(expr:string):string=>fieldRead.test(expr)?'String('+expr+' ?? \'\')':'String('+expr+')';
const str=(expr:string,fallback:string):string=>expr==='undefined'?fallback:blankSafe(expr);
/** Any value as the text a prop shows. */
const textValue=(expr:string):string=>expr==='undefined'?"''":blankSafe(expr);
/** The rows a component draws: its own filter over the Object's rows, or all of them. */
const rowsExpr=(filter:string):string=>filter?'rows':'all';
