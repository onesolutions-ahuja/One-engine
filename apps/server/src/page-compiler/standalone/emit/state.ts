/**
 * A page's values, as a person would keep them: one typed `useState` each, and one `set` that
 * names a value the way a formula names it (`QtyBox.Value`, `recordId.Id`).
 *
 *   const [qtyBoxValue, setQtyBoxValue] = useState('1');
 *   const values = useMemo(() => ({ recordId, qtyBoxValue }), […]);
 *
 * The state module is what the hooks and the actions read: no context object, no
 * `values["X.Y"]`, no untyped bag.
 */
import {componentId, propsOf} from '../../source/generatePageCss.js';
import type {PageComponentLike} from '../../source/generatePageSource.js';
import {isIdentifier} from '../../source/pageCodeNames.js';
import {looksLikeFormula} from '../../code/formulaTexts.js';
import {isEditableText} from '../components/index.js';
import {tabsOf} from '../bindingGate.js';
import type {PageLogicInput} from '../contract.js';

const q=(value:unknown)=>JSON.stringify(value);

/** One value the page keeps. */
export type StateValue={variable:string;setter:string;type:string;component:string;property:string;
 /** The literal it starts from, when the component saved one. */
 initial:string};

export type StateEmission={file:{path:string;content:string}|null;values:StateValue[]};

const pascal=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>
  next?next.toUpperCase():'');
 const given=/^[A-Za-z_]/.test(clean)?clean:'Value'+clean;
 return given.charAt(0).toUpperCase()+given.slice(1);
};
const camel=(name:string):string=>{
 const given=pascal(name);
 return given.charAt(0).toLowerCase()+given.slice(1);
};

/** The values a page keeps: its own record, and every component's value property. */
const VALUE_PROPERTIES:Readonly<Record<string,{property:string;type:string}>>={
 textbox:{property:'Value',type:'string'},numpad:{property:'Value',type:'string'},
 calendar:{property:'Value',type:'string'},keyboard:{property:'Value',type:'string'},
 search:{property:'Value',type:'string'},selector:{property:'Value',type:'string'},
 lookup:{property:'Value',type:'string'},toggle:{property:'Value',type:'boolean'},
 tabs:{property:'Value',type:'string'},multipage:{property:'Value',type:'string'}
};

/** The value a component keeps in the page's state (a typed box, a switch, the open tab). */
export function valueKindOf(component:PageComponentLike):{property:string;type:string}|undefined{
 const base=String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
 if(base==='text')return isEditableText(component)?{property:'Value',type:'string'}:undefined;
 return VALUE_PROPERTIES[base];
}

/** The literal a component's value starts as. */
function initialOf(component:PageComponentLike,property:string,type:string):string{
 const props=propsOf(component);
 const given=props.defaultValue??props.Value??props.value;
 // A formula is the value shown while nothing is typed: it is read, never kept as the start.
 const saved=looksLikeFormula(given)?undefined:given;
 if(type==='boolean')return saved===true||saved==='true'?'true':'false';
 if(type==='number'){
  const number=Number(saved);
  return saved===undefined||saved===''||Number.isNaN(number)?'0':String(number);
 }
 return typeof saved==='string'||typeof saved==='number'?q(String(saved)):'\'\'';
}

export function emitState(input:PageLogicInput&{refs?:ReadonlyArray<string>}):StateEmission{
 const page=String(input.page??'').replace(/[^A-Za-z0-9_.-]/g,'_')||'page';
 const pageName=pascal(page);
 const components=(Array.isArray(input.components)?input.components:[]).filter(Boolean);
 const taken=new Set(['state','values','set','page','session','row','event']);
 const values:StateValue[]=[];
 const add=(component:string,property:string,type:string,initial:string,given?:string):void=>{
  const base=given??camel(component)+pascal(property);
  let variable=base,count=2;
  while(taken.has(variable)||!isIdentifier(variable))variable=base+String(count++);
  taken.add(variable);
  values.push({variable,setter:'set'+pascal(variable),type,component,property,initial});
 };
 // The page's own record: what `@recordId` reads.
 add('recordId','Id','string','\'\'','recordId');
 for(const component of components){
  const props=propsOf(component);
  const value=valueKindOf(component);
  if(!value)continue;
  const reference=String(props.navigatorName??'').trim()||String(componentId(component)??'');
  if(!reference)continue;
  const object=String(props.objectApiName??'');
  const fromModel=object&&input.models?input.models.get(object)?.fields?.[value.property]:undefined;
  const type=fromModel==='number'||fromModel==='boolean'?fromModel:value.type;
  if(values.some(item=>item.component===reference&&item.property===value.property))continue;
  add(reference,value.property,type,initialOf(component,value.property,type));
 }
 // Every value a binding or a formula names is a value the page keeps.
 const byReference=new Map<string,PageComponentLike>();
 for(const component of components){
  const props=propsOf(component);
  const reference=String(props.navigatorName??'').trim()||String(componentId(component)??'');
  if(reference)byReference.set(reference,component);
 }
 for(const reference of input.refs??[]){
  const dot=reference.indexOf('.');
  if(dot<=0)continue;
  const component=reference.slice(0,dot),property=reference.slice(dot+1);
  if(!isIdentifier(component)||!isIdentifier(property))continue;
  const known=values.find(value=>value.component===component&&value.property===property);
  if(known)continue;
  const found=byReference.get(component);
  const object=found?String(propsOf(found).objectApiName??''):'';
  const fromModel=object&&input.models?input.models.get(object)?.fields?.[property]:undefined;
  const type=fromModel==='number'||fromModel==='boolean'?fromModel
   :property==='Value'&&String(found?.type??'').includes('toggle')?'boolean'
   :property==='Checked'||property==='Disabled'?'boolean':'string';
  add(component,property,type,type==='boolean'?'false':type==='number'?'0':'\'\'');
 }
 if(!values.length)return {file:null,values};
 // The MultiPages the address can ask a tab of: their value, and the key of each tab id.
 const multiPages=values.flatMap(value=>{
  const owner=components.find(item=>(String(propsOf(item).navigatorName??'').trim()
   ||String(componentId(item)??''))===value.component);
  if(!owner||String(owner.type??'').replace(/^[^:]*:/,'').toLowerCase()!=='smart_multipage'
   ||value.property!=='Value')return [];
  const keys:Record<string,string>={};
  for(const tab of tabsOf(String(componentId(owner)),components))keys[String(tab.id)]=tab.key;
  return [{name:value.component,setter:value.setter,keys}];
 });
 const lines:string[]=['/**',
  ' * The values '+pageName+' keeps: what its components show, and what its actions read.',
  ' *',
  ' * Each is a typed useState, and `set` names one the way a formula does.',
  ' */',
  "import { useCallback, useEffect, useMemo, useState } from 'react';",
  ...(multiPages.length?["import { useSearchParams } from 'react-router-dom';"]:[]),'',
  '/** Every value of the page, by the name its formulas use. */',
  'export type '+pageName+'Values = {'];
 for(const value of values)lines.push('  '+value.variable+': '+value.type+';');
 lines.push('};','',
  '/** The same values, by the name a formula gives them ("QtyBox.Value"). */',
  'export type '+pageName+'PageValues = {',
  '  recordId: string;',
  ...values.filter(value=>value.component!=='recordId')
   .map(value=>'  '+q(value.component+'.'+value.property)+': '+value.type+';'),
  '};','',
  '/** The page state: the values, the setter by name, and one pair per value. */',
  'export type '+pageName+'State = {'),
  lines.push('  /** Every value, by name. */','  values: '+pageName+'Values;',
  '  /** Sets one value by the component and property its formula names. */',
  '  set: (component: string, property: string, value: unknown) => void;',
  '  /** The values a formula reads, and the one way to set them. */',
  '  page: { values: '+pageName+'PageValues; set: (component: string, property: string, value: unknown) => void };');
 for(const value of values){
  lines.push('  '+value.variable+': '+value.type+';',
   '  '+value.setter+': (value: '+value.type+') => void;');
 }
 lines.push('};','','export function use'+pageName+'State(): '+pageName+'State {');
 for(const value of values)
  lines.push('  const ['+value.variable+', '+value.setter+'] = useState<'+value.type+'>('
   +value.initial+');');
 lines.push('', '  const values = useMemo(',
  '    () => ({ '+values.map(value=>value.variable).join(', ')+' }),',
  '    ['+values.map(value=>value.variable).join(', ')+'],','  );','',
  ...(multiPages.length?[
   '  // SCREEN(page, MultiPage, tab) opens that tab: the address says which (?tab=Pages:2).',
   '  const [search] = useSearchParams();',
   '  const asked = search.get(\'tab\') ?? \'\';',
   '  useEffect(() => {',
   '    const at = asked.lastIndexOf(\':\');',
   '    if (at < 0) return;',
   '    const name = asked.slice(0, at).toLowerCase();',
   '    const id = asked.slice(at + 1);',
   ...multiPages.flatMap(item=>['    if (name === '+q(item.name.toLowerCase())+') {',
    '      const keys: Record<string, string> = '+JSON.stringify(item.keys)+';',
    '      '+item.setter+'(keys[id] ?? \'\');','    }']),
   '  }, [asked]);',''
  ]:[]),
  '  const set = useCallback((component: string, property: string, value: unknown) => {',
  '    const key = [component, property].join(\'.\');',
  '    switch (key) {');
 for(const value of values){
  const cast=value.type==='string'?'String(value ?? \'\')'
   :value.type==='boolean'?'value === true':'Number(value ?? 0)';
  lines.push('      case '+q(value.component+'.'+value.property)+':',
   '        '+value.setter+'('+cast+');','        break;');
 }
 lines.push('      default:','        break;','    }','  }, []);','',
  '  const page = useMemo(',
  '    () => ({',
  '      values: { recordId, '
   +values.filter(value=>value.component!=='recordId')
    .map(value=>q(value.component+'.'+value.property)+': '+value.variable)
    .join(', ')+' },');
 lines.push('      set,','    }),','    [recordId, set, '
  +values.filter(value=>value.component!=='recordId').map(value=>value.variable).join(', ')
  +'],','  );','',
  '  return {',
  '    values,','    set,','    page,');
 for(const value of values)lines.push('    '+value.variable+',','    '+value.setter+',');
 lines.push('  };','}','');
 return {file:{path:'use'+pageName+'State.ts',content:lines.join('\n')},values};
}
