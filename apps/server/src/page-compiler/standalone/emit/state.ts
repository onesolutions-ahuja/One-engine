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
import {designNames} from '../naming.js';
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

/** The MultiPages the address can ask a tab of: their value, and the key of each tab id. */
function multiPagesOf(values:ReadonlyArray<StateValue>,components:ReadonlyArray<PageComponentLike>)
 :Array<{name:string;names:string[];setter:string;keys:Record<string,string>}>{
 return values.flatMap(value=>{
  const owner=components.find(item=>(String(propsOf(item).navigatorName??'').trim()
   ||String(componentId(item)??''))===value.component);
  if(!owner||String(owner.type??'').replace(/^[^:]*:/,'').toLowerCase()!=='smart_multipage'
   ||value.property!=='Value')return [];
  const keys:Record<string,string>={};
  for(const tab of tabsOf(String(componentId(owner)),components))keys[String(tab.id)]=tab.key;
  // The names a SCREEN may give it: the app's name, the design's own name and its id.
  const names=[...new Set([value.component,designNames.get(owner)??'',String(componentId(owner)??'')]
   .filter(Boolean).map(name=>name.toLowerCase()))];
  return [{name:value.component,names,setter:value.setter,keys}];
 });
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
 const multiPages=multiPagesOf(values,components);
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
   ...multiPages.flatMap(item=>['    if ('+item.names.map(name=>'name === '+q(name)).join(' || ')+') {',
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

const lower=(name:string)=>name.charAt(0).toLowerCase()+name.slice(1);

/** The most values one state hook keeps: more are grouped into a hook of their own. */
const MAX_VALUES=30;

/**
 * The page's values in groups: each tab's (or top-level area's) values in its own hook
 * (`<Tab>/use<Tab>State.ts`), at most 30 to a hook, and the page's own state composing them.
 * The page state's shape is the same as one flat hook's: `state.qtyBoxValue`, `state.set(…)`,
 * `state.page.values["QtyBox.Value"]`, so every hook and action reads it as before.
 */
export function groupedStateFiles(input:{page:string;values:ReadonlyArray<StateValue>;
 components:ReadonlyArray<PageComponentLike>;
 /** The area a value's component is drawn in (a tab's folder), or undefined for the page. */
 areaOf(value:StateValue):{dir:string;name:string}|undefined}):Array<{path:string;content:string}>|null{
 const pageName=pascal(String(input.page??'').replace(/[^A-Za-z0-9_.-]/g,'_')||'page');
 const values=[...input.values];
 const multiPages=multiPagesOf(values,input.components);
 // A MultiPage's own value stays with the page: the address opens one of its tabs.
 const pinned=new Set(multiPages.map(item=>item.setter));
 const groups=new Map<string,{dir:string;name:string;values:StateValue[]}>();
 const own:StateValue[]=[];
 for(const value of values){
  const area=pinned.has(value.setter)||value.component==='recordId'?undefined:input.areaOf(value);
  if(!area){own.push(value);continue;}
  const group=groups.get(area.dir)??{dir:area.dir,name:area.name,values:[]};
  group.values.push(value);
  groups.set(area.dir,group);
 }
 // Too many for one hook: the page's own overflow and each big tab are cut in groups of 30.
 const hooks:Array<{dir:string;hook:string;type:string;local:string;values:StateValue[]}>=[];
 const taken=new Set<string>();
 const add=(dir:string,name:string,list:StateValue[])=>{
  for(let at=0;at<list.length;at+=MAX_VALUES){
   let base=pascal(name)+(at?String(at/MAX_VALUES+1):''),count=2;
   while(taken.has(base))base=pascal(name)+String(count++);
   taken.add(base);
   hooks.push({dir,hook:'use'+base+'State',type:base+'State',local:base.charAt(0).toLowerCase()+base.slice(1)+'Values',
    values:list.slice(at,at+MAX_VALUES)});
  }
 };
 // The page's own file composes the rest, so it keeps few values itself (the multipages, its record).
 const ownLimit=Math.max(12,own.filter(value=>pinned.has(value.setter)||value.component==='recordId').length);
 const first=[...own.filter(value=>pinned.has(value.setter)||value.component==='recordId'),
  ...own.filter(value=>!pinned.has(value.setter)&&value.component!=='recordId')];
 const kept=first.slice(0,ownLimit);
 if(first.length>ownLimit)add('',pageName+'More',first.slice(ownLimit));
 for(const group of groups.values())add(group.dir,group.name||group.dir.split('/').pop()!,group.values);
 if(!hooks.length)return null;
 const castOf=(value:StateValue)=>value.type==='string'?'String(value ?? \'\')'
  :value.type==='boolean'?'value === true':'Number(value ?? 0)';
 const files:Array<{path:string;content:string}>=[];
 for(const hook of hooks){
  const vars=hook.values.map(value=>value.variable);
  files.push({path:(hook.dir?hook.dir+'/':'')+hook.hook+'.ts',content:['/**',
   ' * The values '+(hook.dir?'the '+hook.dir.split('/').pop()+' area':pageName)+' keeps: one typed useState each.',
   ' * The page\'s state hook composes them, so the page reads them all the same way.',' */',
   "import { useMemo, useState } from 'react';",'',
   '/** These values, by the name the page\'s code uses. */',
   'export type '+hook.type+'Values = {',...hook.values.map(value=>'  '+value.variable+': '+value.type+';'),'};','',
   '/** The same values, by the name a formula gives them ("QtyBox.Value"). */',
   'export type '+hook.type+'PageValues = {',
   ...hook.values.map(value=>'  '+q(value.component+'.'+value.property)+': '+value.type+';'),'};','',
   'export type '+hook.type+' = '+hook.type+'Values & {',
   ...hook.values.map(value=>'  '+value.setter+': (value: '+value.type+') => void;'),
   '  '+lower(hook.type)+'Values: '+hook.type+'Values;','  '+lower(hook.type)+'PageValues: '+hook.type+'PageValues;',
   '  /** Sets one of these values by the name its formula gives it; false when it is not one of them. */',
   '  '+lower(hook.type)+'Set: (key: string, value: unknown) => boolean;','};','',
   'export function '+hook.hook+'(): '+hook.type+' {',
   ...hook.values.map(value=>'  const ['+value.variable+', '+value.setter+'] = useState<'+value.type+'>('+value.initial+');'),
   '  return useMemo(() => {','    const values = { '+vars.join(', ')+' };',
   '    return {','      ...values,',
   '      '+hook.values.map(value=>value.setter).join(', ')+',',
   '      '+lower(hook.type)+'Values: values,',
   '      '+lower(hook.type)+'PageValues: { '+hook.values.map(value=>q(value.component+'.'+value.property)+': '+value.variable).join(', ')+' },',
   '      '+lower(hook.type)+'Set: (key: string, value: unknown): boolean => {','        switch (key) {',
   ...hook.values.flatMap(value=>['          case '+q(value.component+'.'+value.property)+':',
    '            '+value.setter+'('+castOf(value)+');','            return true;']),
   '          default:','            return false;','        }','      },',
   '    };','  }, ['+vars.join(', ')+']);','}',''].join('\n')});
 }
 const deps=[...kept.map(value=>value.variable),...hooks.map(hook=>hook.local)];
 const lines:string[]=['/**',
  ' * The values '+pageName+' keeps: its own, and each area\'s from that area\'s own state hook.',
  ' *',' * `set` names one the way a formula does; `page.values` reads them the same way.',' */',
  "import { useCallback, useEffect, useMemo, useState } from 'react';",
  ...(multiPages.length?["import { useSearchParams } from 'react-router-dom';"]:[]),
  ...hooks.map(hook=>'import { '+hook.hook+', type '+hook.type+' } from '+q('./'+(hook.dir?hook.dir+'/':'')+hook.hook)+';'),'',
  '/** Every value of the page, by the name its formulas use: its own, then each area\'s. */',
  'export type '+pageName+'Values = {',...kept.map(value=>'  '+value.variable+': '+value.type+';'),
  '}'+hooks.map(hook=>' & '+hook.type+'['+q(lower(hook.type)+'Values')+']').join('')+';','',
  '/** The same values, by the name a formula gives them ("QtyBox.Value"). */',
  'export type '+pageName+'PageValues = {','  recordId: string;',
  ...kept.filter(value=>value.component!=='recordId').map(value=>'  '+q(value.component+'.'+value.property)+': '+value.type+';'),
  '}'+hooks.map(hook=>' & '+hook.type+'['+q(lower(hook.type)+'PageValues')+']').join('')+';','',
  '/** The page state: the values, the setter by name, and one pair per value. */',
  'export type '+pageName+'State = {','  values: '+pageName+'Values;',
  '  set: (component: string, property: string, value: unknown) => void;',
  '  page: { values: '+pageName+'PageValues; set: (component: string, property: string, value: unknown) => void };',
  ...kept.flatMap(value=>['  '+value.variable+': '+value.type+';','  '+value.setter+': (value: '+value.type+') => void;']),
  '}'+hooks.map(hook=>' & '+hook.type).join('')+';','',
  'export function use'+pageName+'State(): '+pageName+'State {',
  ...kept.map(value=>'  const ['+value.variable+', '+value.setter+'] = useState<'+value.type+'>('+value.initial+');'),
  ...hooks.map(hook=>'  const '+hook.local+' = '+hook.hook+'();'),'',
  '  const values = useMemo(',
  '    () => ({ '+[...kept.map(value=>value.variable),...hooks.map(hook=>'...'+hook.local+'.'+lower(hook.type)+'Values')].join(', ')+' }),',
  '    ['+deps.join(', ')+'],','  );','',
  ...(multiPages.length?[
   '  // SCREEN(page, MultiPage, tab) opens that tab: the address says which (?tab=Pages:2).',
   '  const [search] = useSearchParams();','  const asked = search.get(\'tab\') ?? \'\';',
   '  useEffect(() => {','    const at = asked.lastIndexOf(\':\');','    if (at < 0) return;',
   '    const name = asked.slice(0, at).toLowerCase();','    const id = asked.slice(at + 1);',
   ...multiPages.flatMap(item=>['    if ('+item.names.map(name=>'name === '+q(name)).join(' || ')+') {',
    '      const keys: Record<string, string> = '+JSON.stringify(item.keys)+';',
    '      '+item.setter+'(keys[id] ?? \'\');','    }']),
   '  }, [asked]);','']:[]),
  '  const set = useCallback(','    (component: string, property: string, value: unknown) => {',
  '      const key = [component, property].join(\'.\');','      switch (key) {',
  ...kept.flatMap(value=>['        case '+q(value.component+'.'+value.property)+':',
   '          '+value.setter+'('+castOf(value)+');','          return;']),
  '        default:',
  '          for (const setOne of ['+hooks.map(hook=>hook.local+'.'+lower(hook.type)+'Set').join(', ')+'])',
  '            if (setOne(key, value)) return;',
  '      }','    },','    ['+hooks.map(hook=>hook.local).join(', ')+'],','  );','',
  '  const page = useMemo(','    () => ({',
  '      values: { recordId, '+[...kept.filter(value=>value.component!=='recordId')
   .map(value=>q(value.component+'.'+value.property)+': '+value.variable),
   ...hooks.map(hook=>'...'+hook.local+'.'+lower(hook.type)+'PageValues')].join(', ')+' },',
  '      set,','    }),','    [set, '+deps.join(', ')+'],','  );','',
  // Each area's values first: the page's own names (values, set, page) are the ones kept.
  '  return {',...hooks.map(hook=>'    ...'+hook.local+','),'    values,','    set,','    page,',
  ...kept.flatMap(value=>['    '+value.variable+',','    '+value.setter+',']),'  };','}',''];
 return [{path:'use'+pageName+'State.ts',content:lines.join('\n')},...files];
}
