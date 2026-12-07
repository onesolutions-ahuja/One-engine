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
 lookup:{property:'Value',type:'string'},toggle:{property:'Value',type:'boolean'}
};

/** The literal a component's value starts as. */
function initialOf(component:PageComponentLike,property:string,type:string):string{
 const props=propsOf(component);
 const saved=props.defaultValue??props.Value??props.value;
 if(type==='boolean')return saved===true||saved==='true'?'true':'false';
 if(type==='number'){
  const number=Number(saved);
  return saved===undefined||saved===''||Number.isNaN(number)?'0':String(number);
 }
 return typeof saved==='string'||typeof saved==='number'?q(String(saved)):'\'\'';
}

export function emitState(input:PageLogicInput):StateEmission{
 const page=String(input.page??'').replace(/[^A-Za-z0-9_.-]/g,'_')||'page';
 const pageName=pascal(page);
 const components=(Array.isArray(input.components)?input.components:[]).filter(Boolean);
 const taken=new Set(['state','values','set','page','session','row','event']);
 const values:StateValue[]=[];
 const add=(component:string,property:string,type:string,initial:string):void=>{
  const base=camel(component)+pascal(property);
  let variable=base,count=2;
  while(taken.has(variable)||!isIdentifier(variable))variable=base+String(count++);
  taken.add(variable);
  values.push({variable,setter:'set'+pascal(variable),type,component,property,initial});
 };
 // The page's own record: what `@recordId` reads.
 add('recordId','Id','string','\'\'');
 for(const component of components){
  const props=propsOf(component);
  const base=String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
  const value=VALUE_PROPERTIES[base];
  if(!value)continue;
  const reference=String(props.navigatorName??'').trim()||String(componentId(component)??'');
  if(!reference)continue;
  const object=String(props.objectApiName??'');
  const fromModel=object&&input.models?input.models.get(object)?.fields?.[value.property]:undefined;
  const type=fromModel==='number'||fromModel==='boolean'?fromModel:value.type;
  if(values.some(item=>item.component===reference&&item.property===value.property))continue;
  add(reference,value.property,type,initialOf(component,value.property,type));
 }
 if(!values.length)return {file:null,values};
 const lines:string[]=['/**',
  ' * The values '+pageName+' keeps: what its components show, and what its actions read.',
  ' *',
  ' * Each is a typed useState, and `set` names one the way a formula does.',
  ' */',
  "import { useCallback, useMemo, useState } from 'react';",'',
  '/** Every value of the page, by the name its formulas use. */',
  'export type '+pageName+'Values = {'];
 for(const value of values)lines.push('  '+value.variable+': '+value.type+';');
 lines.push('};','',
  '/** The page state: the values, the setter by name, and one pair per value. */',
  'export type '+pageName+'State = {'),
  lines.push('  /** Every value, by name. */','  values: '+pageName+'Values;',
  '  /** Sets one value by the component and property its formula names. */',
  '  set: (component: string, property: string, value: unknown) => void;');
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
  '  return {',
  '    values,','    set,');
 for(const value of values)lines.push('    '+value.variable+',','    '+value.setter+',');
 lines.push('  };','}','');
 return {file:{path:page+'.state.ts',content:lines.join('\n')},values};
}
