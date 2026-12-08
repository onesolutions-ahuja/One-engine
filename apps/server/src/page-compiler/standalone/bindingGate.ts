/**
 * Every display formula and every action of a page reaches the app.
 *
 * `bindingKeys` lists what a builder component carries (a formula property, an action on an
 * event). `placeBindings` turns the logic's bindings into what the component takes: a formula
 * property becomes the prop its component has (`defaultValue` -> `value`), a visibility or a
 * filter becomes the condition the page draws the component under, and an event becomes the
 * handler prop of that component (`rowselect` -> `onRowSelect`). What is not placed is reported,
 * so a page can never lose a binding without a test saying so.
 */
import {componentId,propsOf} from '../source/generatePageCss.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {looksLikeFormula} from '../code/formulaTexts.js';
import {effectiveType} from './components/index.js';
import type {ComponentBindings} from './contract.js';
import type {ComponentDefinition} from './components/define.js';

export type BindingReport={page:string;variant:string;in:number;out:number;missing:string[]};

const baseOf=(component:PageComponentLike,effective=false):string=>
 String(effective?effectiveType(component):component.type??'').replace(/^[^:]*:/,'')
  .replace(/^smart_/,'').toLowerCase();

/**
 * The conditions a component is drawn under. A filterFormula is never one: in Une it picks the
 * records a component reads, it does not hide the component.
 */
const VISIBLE=new Set(['visibleFormula','tableShowWhen']);

/** A formula property the converter never draws: it is data the builder keeps, not a binding. */
const NOT_A_BINDING=new Set(['navigatorName','layoutParentId','pageLayer','actionFlows']);

/** The formula properties and the actions a builder component carries, as `key` and `@event`. */
export function bindingKeys(component:PageComponentLike):string[]{
 const props=propsOf(component);
 const keys:string[]=[];
 for(const [key,value] of Object.entries(props)){
  if(NOT_A_BINDING.has(key)||!looksLikeFormula(value))continue;
  // A saved yes/no is a setting, not a formula to work out; a condition is kept either way.
  if(/^(?:TRUE|FALSE|NULL)$/i.test(value.trim())&&!VISIBLE.has(key)&&key!=='disabledFormula')continue;
  keys.push(key);
 }
 const flows=props.actionFlows;
 if(flows&&typeof flows==='object'&&!Array.isArray(flows))
  for(const [event,flow] of Object.entries(flows as Record<string,unknown>)){
   const text=typeof flow==='string'?flow:String((flow as {formula?:unknown})?.formula??'');
   // An action that does nothing (`""`) has nothing to run.
   if(text.replace(/^\s*=/,'').replace(/^FORMULA\((.*)\)$/,'$1').trim().replace(/^(?:""|'')$/,''))
    keys.push('@'+event.toLowerCase());
  }
 return keys;
}

/** The tabs of a MultiPage: its children by tab id, each with the key the builder gives it. */
export function tabsOf(multiPageId:string,components:readonly PageComponentLike[]):
 Array<{id:number;key:string;label:string;icon:string}>{
 const tabs=components.filter(item=>String(propsOf(item).layoutParentId??'')===multiPageId)
  .map((item,at)=>{
   const props=propsOf(item);
   const given=Number(props.pageIndex);
   const label=String((item as {label?:unknown}).label??props.label??props.navigatorName??'Tab');
   const key=typeof props.pageKey==='string'&&props.pageKey.trim()?props.pageKey.trim():label;
   // A tab never shown under the name of its library (smart_container): its key is its name.
   return {id:Number.isInteger(given)&&given>=0?given:at,key,label:/^smart_/.test(label)?key:label,
    icon:String(props.pageIcon??'')};
  });
 return tabs.sort((left,right)=>left.id-right.id);
}

/** What `placeBindings` needs to know about a page. */
export type PlaceInput={
 components:readonly PageComponentLike[];
 /** What the logic and the hooks gave each component (by id): formulas by property name. */
 bindings:Map<string,ComponentBindings>;
 /** One entry per component event, with the action name the page calls (`actions.<key>`). */
 handlers:ReadonlyArray<{name:string;event:string;componentId:string}>;
 /** The formula properties a component's hook already reads. */
 consumed:ReadonlyMap<string,ReadonlySet<string>>;
 /** The hook variable of a component (`saleCart`), when it has one. */
 hookVariable(id:string):string|undefined;
 /** The page value a component keeps (`state.productSearchValue`), by component id. */
 valueOf(id:string):{read:string;set:string}|undefined;
 /**
  * The page values a list keeps about its tapped item (`StaffGrid.Id`, `StaffGrid.Name`): the
  * name formulas use for the list, each property, and the state read of its Id.
  */
 selectionOf?(id:string):{component:string;properties:string[];idRead?:string}|undefined;
 definitionOf(component:PageComponentLike):ComponentDefinition|undefined;
};

/** The components that draw the rows of an Object: a filter chooses their rows, not their look. */
const LISTS=new Set(['cart','table','line_items','card_grid','chart','ticket_board','tabs',
 'profile_grid','id_card','spacemap','selector','lookup']);

/** The prop a formula property fills, where the property's own name is not the prop's. */
const PROP_OF:Readonly<Record<string,string>>={
 disabledFormula:'disabled',multiPageActive:'active',multiPageVisible:'shown',defaultValue:'value',textSource:'text',
 label:'text',caption:'text',selectorOptionsFormula:'options',collectionFormula:'items',
 imageSource:'src',cardValue:'supporting',cardDescription:'supporting',badgeText:'badge'};

/** The prop a component tells the page its new value by, and the value it hands over. */
const CHANGE_PROP:Readonly<Record<string,string>>={textbox:'onChange',search:'onChange',selector:'onChange',
 lookup:'onChange',toggle:'onChange',tabs:'onChange',multipage:'onChange',calendar:'onSelect'};
const change_arg=(base:string):string=>base==='toggle'?'checked':base==='calendar'?'date':'value';

/** Lists whose tapped item the builder kept as the list's own values (`StaffGrid.Id`). */
const SELECTS=new Set(['card_grid','profile_grid','spacemap']);

/**
 * The builder kept a tapped card's record on its list (`StaffGrid.Id`, `StaffGrid.Name`): the
 * page writes those values before the tap's action runs, so later actions can read them.
 */
function rememberTapped(selection:{component:string;properties:string[]},hookVar:string|undefined):string{
 const component=JSON.stringify(selection.component);
 return selection.properties.map(property=>{
  const value=property==='Id'?'id'
   :hookVar?'String('+hookVar+'.find(id)?.['+JSON.stringify(property)+'] ?? \'\')':'';
  return value?'state.set('+component+', '+JSON.stringify(property)+', '+value+'); ':'';
 }).join('');
}

/** Which prop of a component an event is, and the function it is given. */
function eventSlot(base:string,event:string,call:(arg:string)=>string,find:string,
 value:{read:string;set:string}|undefined,remember=''):{prop:string;expr:string;key?:string}|undefined{
 const custom=/^custombutton(\d)$/.exec(event)??(event==='cardbutton'?['','']:null);
 const customKey=event==='cardbutton'?'cardButton':'customButton'+(custom?.[1]??'');
 const record=find?find+'(id)':'undefined';
 const set=(arg:string)=>value?value.set+'('+arg+'); ':'';
 // The builder's Start event: runs once when the part first shows.
 if(event==='start')return {prop:'onStart',expr:'() => '+call('')};
 switch(base){
  case 'button':
   return event==='click'||event==='tap'?{prop:'onClick',expr:'() => '+call('')}:undefined;
  case 'textbox':
   if(event==='change'||event==='input')
    return {prop:'onChange',expr:'(value: string) => { '+set('value')+call('{ value }')+'; }'};
   return event==='enter'?{prop:'onEnter',expr:'() => '+call('')}:undefined;
  case 'search':
   if(event==='change'||event==='input')
    return {prop:'onChange',expr:'(value: string) => { '+set('value')+call('{ value }')+'; }'};
   return event==='enter'||event==='submit'?{prop:'onSubmit',expr:'() => '+call('')}:undefined;
  case 'selector':case 'lookup':
   return event==='change'||event==='select'||event==='input'
    ?{prop:'onChange',expr:'(value: string) => { '+set('value')+call('{ value }')+'; }'}:undefined;
  case 'toggle':
   return event==='change'||event==='click'
    ?{prop:'onChange',expr:'(checked: boolean) => { '+set('checked')+call('{ value: checked }')+'; }'}:undefined;
  case 'tabs':case 'multipage':
   return event==='change'||event==='select'||event==='click'
    ?{prop:'onChange',expr:'(key: string) => { '+set('key')+call('{ value: key }')+'; }'}:undefined;
  case 'calendar':
   return event==='change'||event==='select'||event==='click'
    ?{prop:'onSelect',expr:'(date: string) => { '+set('date')+call('{ value: date }')+'; }'}:undefined;
  case 'table':
   if(custom)return {prop:'onRowAction',key:customKey,
    expr:call('{ record: row, recordId: String(row.Id ?? \'\') }')};
   return event==='rowselect'||event==='click'||event==='select'
    // The row is the table's own type: its fields are read as they are, its Id when it has one.
    ?{prop:'onRowSelect',expr:'(row) => '+call('{ record: { ...row }, recordId: \'Id\' in row ? String(row.Id ?? \'\') : \'\' }')}:undefined;
  case 'card_grid':case 'cart':case 'ticket_board':case 'profile_grid':case 'spacemap':
   if(custom)return {prop:'onAction',key:customKey,
    expr:call('{ recordId: id, record: '+record+' }')};
   if(base==='cart'&&(event==='qtyincrease'||event==='qtydecrease'))
    return {prop:'onQuantity',key:event==='qtyincrease'?'up':'down',
     expr:call('{ recordId: id, record: '+record+' }')};
   if(base==='ticket_board'&&event==='change')
    return {prop:'onChange',expr:'(id: string, value: string) => '+call('{ recordId: id, value, record: '+record+' }')};
   if(base==='ticket_board'&&event==='longpress')
    return {prop:'onLongPress',expr:'(id: string) => '+call('{ recordId: id, record: '+record+' }')};
   return event==='click'||event==='select'||event==='rowselect'||event==='tap'
    ?{prop:base==='ticket_board'?'onOpen':'onSelect',
     expr:remember
      ?'(id: string) => { '+remember+call('{ recordId: id, record: '+record+' }')+'; }'
      :'(id: string) => '+call('{ recordId: id, record: '+record+' }')}:undefined;
  case 'id_card':
   return event==='click'?{prop:'onAction',expr:'(label: string) => '+call('{ label }')}:undefined;
  case 'image':
   return event==='click'?{prop:'onSelect',expr:'() => '+call('')}:undefined;
  default:
   return undefined;
 }
}

/**
 * Gives every component the props and handlers its definition takes, from what the logic and
 * the hooks bound to it. Returns how many bindings the builder component carried and how
 * many of them reached the output.
 */
export function placeBindings(input:PlaceInput):{in:number;out:number;missing:string[];
 helpers:Set<string>}{
 let total=0,placed=0;
 const helpers=new Set<string>();
 const missing:string[]=[];
 const bump=(id:string,key:string,ok:boolean,base:string)=>{
  total++;
  if(ok)placed++;
  else missing.push(base+'.'+key+' ('+id.slice(0,12)+')');
 };
 for(const component of input.components){
  const id=componentId(component);
  if(!id)continue;
  const keys=bindingKeys(component);
  const base=baseOf(component,true);
  const definition=input.definitionOf(component);
  const binding=input.bindings.get(id)??{props:{},handlers:{}};
  input.bindings.set(id,binding);
  const hook=input.consumed.get(id)??new Set<string>();
  const raw={...binding.props};
  const conditions:string[]=[];
  const handlerProps=new Map<string,{key?:string;expr:string}[]>();
  const call=(name:string)=>(arg:string)=>'void actions.'+name.replace(/^handle/,'')+'('+arg+')';
  const saved=propsOf(component);
  const dockVisible:string[]=[];
  for(const key of keys){
   // A dock item: its tap and its Visible formula belong to the item named by its label.
   const dockItem=base==='dock'?/^@dockitem(\d+)$/.exec(key):null;
   if(dockItem){
    const label=String(saved['dockItem'+dockItem[1]+'Label']??'');
    const found=input.handlers.filter(handler=>handler.componentId===id
     &&handler.event.toLowerCase()==='dockitem'+dockItem[1]);
    if(!label||!found.length){bump(id,key+' no-slot',false,base);continue;}
    const list=handlerProps.get('onSelect')??[];
    for(const handler of found)list.push({key:label,expr:call(handler.name)('')});
    handlerProps.set('onSelect',list);
    bump(id,key,true,base);
    continue;
   }
   const dockShown=base==='dock'?/^dockItem(\d+)Visible$/.exec(key):null;
   if(dockShown&&raw[key]!==undefined){
    const label=String(saved['dockItem'+dockShown[1]+'Label']??'');
    if(label){dockVisible.push(JSON.stringify(label)+': '+raw[key]);delete binding.props[key];bump(id,key,true,base);continue;}
   }
   if(key.startsWith('@')){
    const event=key.slice(1);
    const found=input.handlers.filter(handler=>handler.componentId===id
     &&handler.event.toLowerCase()===event);
    if(!found.length){bump(id,key+' no-handler',false,base);continue;}
    const hookVar=input.hookVariable(id);
    let ok=false;
    for(const handler of found){
     const selection=SELECTS.has(base)?input.selectionOf?.(id):undefined;
     const slot=eventSlot(base,event,call(handler.name),hookVar?hookVar+'.find':'',input.valueOf(id),
      selection?rememberTapped(selection,hookVar):undefined);
     if(!slot||(definition&&definition.props[slot.prop]!=='handler'))continue;
     const list=handlerProps.get(slot.prop)??[];
     list.push(slot.key===undefined?{expr:slot.expr}:{key:slot.key,expr:slot.expr});
     handlerProps.set(slot.prop,list);
     ok=true;
    }
    bump(id,ok?key:key+' no-slot',ok,base);
    continue;
   }
   if(hook.has(key)){bump(id,key,true,base);continue;}
   const expr=raw[key];
   if(expr===undefined){bump(id,key,false,base);continue;}
   if(key==='defaultValue'&&definition){
    // What a box, a switch or a choice shows until the person first changes it.
    if(definition.props.defaultValue){
     binding.props.defaultValue='String('+expr+' ?? \'\')';
     bump(id,key,true,base);
     continue;
    }
    if(definition.props.defaultChecked){
     binding.props.defaultChecked='Boolean('+expr+')';
     bump(id,key,true,base);
     continue;
    }
    if(definition.props.active){
     const given=binding.props.active;
     binding.props.active=given&&given!==expr?'('+given+') || ('+expr+')':expr;
     bump(id,key,true,base);
     continue;
    }
   }
   // A record filter on a box that shows one value (an input, a label): the box is always drawn.
   if(key==='filterFormula'&&!LISTS.has(base)){delete binding.props[key];bump(id,key,true,base);continue;}
   if(VISIBLE.has(key)){
    conditions.push(expr);
    delete binding.props[key];
    bump(id,key,true,base);
    continue;
   }
   const target=definition?.props[key]?key:definition?.alias?.[key]??PROP_OF[key]??key;
   if(definition&&definition.props[target]&&key!=='filterFormula'){
    const prop=target;
    const kind=definition.props[prop];
    // A set of choices is a list of words: the page reads the items of the collection.
    if(key==='selectorOptionsFormula'||key==='collectionFormula'){
     helpers.add('collectionItems');
     binding.props[prop]=base==='tabs'||base==='multipage'
      ?'collectionItems('+expr+').map((item) => ({ key: String(item), label: String(item) }))'
      :'collectionItems('+expr+').map((item) => String(item))';
     if(prop!==key)delete binding.props[key];
     bump(id,key,true,base);
     continue;
    }
    // The page's own value stays when the formula only says what to show while it is empty.
    // The prop is the kind of value its component takes: words, a number, or a yes/no.
    binding.props[prop]=kind==='text'?'String('+expr+')':kind==='number'?'Number('+expr+')':expr;
    if(kind==='boolean')binding.props[prop]='Boolean('+expr+')';
    if(prop!==key)delete binding.props[key];
    bump(id,key,true,base);
    continue;
   }
   bump(id,key,false,base);
  }
  for(const [prop,list] of handlerProps){
   if(list.length===1&&list[0]!.key===undefined){binding.handlers[prop]=list[0]!.expr;continue;}
   // Several taps share one prop: the one that was tapped is chosen by its key.
   const arg=prop==='onQuantity'?'(id, delta)':prop==='onRowAction'?'(key, row)'
    :base==='dock'&&prop==='onSelect'?'(key)':'(key, id)';
   binding.handlers[prop]=prop==='onQuantity'
    ?arg+' => { '+list.map(item=>'if (delta '+(item.key==='up'?'>':'<')+' 0) '+item.expr+'; ').join('')+'}'
    :arg+' => { '+list.map(item=>'if (key === '+JSON.stringify(item.key)+') '+item.expr+'; ').join('')+'}';
  }
  // A MultiPage draws its tabs one at a time: it is told their keys, labels and icons.
  if(base==='multipage'){
   const tabs=tabsOf(id,input.components);
   binding.props.pages=JSON.stringify(tabs.map(tab=>({key:tab.key,label:tab.label,
    ...(tab.icon?{icon:tab.icon}:{})})));
   const bar=propsOf(component).multiPageTabBar;
   if(bar===false||String(bar).toLowerCase()==='false')binding.props.tabBar='false';
  }
  // A box, a switch or a tab strip keeps its value in the page whatever else it does.
  // A list shows the card its page remembers as tapped.
  const selection=SELECTS.has(base)?input.selectionOf?.(id):undefined;
  if(selection?.idRead&&definition?.props.selectedId&&binding.props.selectedId===undefined)
   binding.props.selectedId=selection.idRead;
  const own=input.valueOf(id);
  const change=CHANGE_PROP[base];
  if(own&&change&&definition?.props[change]==='handler'&&!binding.handlers[change])
   binding.handlers[change]='('+change_arg(base)+') => '+own.set+'('+change_arg(base)+')';
  if(dockVisible.length)binding.props.itemsVisible='{ '+dockVisible.join(', ')+' }';
  if(conditions.length)
   binding.props.visible=conditions.map(text=>'('+text+')').join(' && ');
 }
 return {in:total,out:placed,missing,helpers};
}
