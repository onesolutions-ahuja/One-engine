/**
 * The app's Objects -> `models.ts`: one TypeScript interface per Object, typed from its
 * fields, and the row type a page uses instead of `Record<string, unknown>`.
 *
 *   export interface Cart { Id: string; Status?: string; Total?: number; }
 *   export type Models = { Cart: Cart; CartLine: CartLine };
 *   export type ModelRows = { [K in ModelName]?: Models[K][] };
 *
 * `Id` is required (every row has one, and keys are read from it); every other field is
 * optional, because the server sends the fields it has. A reference field is the Id of the
 * other Object.
 *
 * The same index (`ModelIndex`) is handed to the page logic, so a formula's row is typed too.
 */
import type {AppObject,ModelIndex} from './contract.js';

/** The header of the generated file: what it is, not who wrote it. */
export const MODELS_HEADER=['/**',' * The Objects of this app, as TypeScript types: the fields each one reads.',
 ' * These are the app\'s own models - change a field here and the pages that read it say so.',' */']
 .join('\n');

/** A field's data type -> its TypeScript type (the kinds the formula compiler knows). */
const FIELD_TYPE:Readonly<Record<string,string>>=Object.freeze({
 number:'number',currency:'number',percent:'number',integer:'number',decimal:'number',
 double:'number',float:'number',rollup:'number',rollupsummary:'number',summary:'number',
 boolean:'boolean',checkbox:'boolean',switch:'boolean',
 date:'string',datetime:'string',time:'string',
 text:'string',string:'string',textarea:'string',longtext:'string',longtextarea:'string',
 richtext:'string',richtextarea:'string',email:'string',phone:'string',url:'string',
 picklist:'string',multipicklist:'string',picklistmultiselect:'string',multiselectpicklist:'string',
 reference:'string',lookup:'string',masterdetail:'string',autonumber:'string',id:'string'
});

/** "Cart Line" / "cart_line" / "cartLine" -> "CartLine". */
export function typeNameOf(apiName:string):string{
 const words=String(apiName??'')
  .replace(/([a-z0-9])([A-Z])/g,'$1 $2')
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean);
 const name=words.map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join('');
 if(!name)return 'Row';
 return /^[A-Za-z]/.test(name)?name:'Row'+name;
}

/** A field name as TypeScript writes it: a plain name, or a quoted one when it is not. */
export function fieldNameOf(apiName:string):string{
 const text=String(apiName??'').trim();
 return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(text)?text:JSON.stringify(text);
}

/** One field's TypeScript type, from the data type the Object declares. */
export function fieldTypeOf(dataType:string|undefined):string{
 const key=String(dataType??'').toLowerCase().replace(/[^a-z]/g,'');
 return FIELD_TYPE[key]??'unknown';
}

/** Field name -> TypeScript type of one Object: what the page logic is told. */
export function fieldTypesOf(object:AppObject):Record<string,string>{
 const fields:Record<string,string>={'Id':'string'};
 for(const field of object.fields??[]){
  const name=String(field?.apiName??'').trim();
  if(!name||name in fields)continue;
  fields[name]=fieldTypeOf(field.dataType);
 }
 return fields;
}

/** The body of one Object's interface: `Id`, then every field with its label above it. */
function interfaceBody(object:AppObject):string[]{
 const lines:string[]=['  /** The Id every row is read and saved by. */','  Id: string;'];
 for(const [name,type] of Object.entries(fieldTypesOf(object))){
  if(name==='Id')continue;
  const declared=(object.fields??[]).find(field=>String(field?.apiName??'').trim()===name);
  const label=typeof declared?.label==='string'&&declared.label.trim()
   ?'  /** '+declared.label.trim().replace(/\*\//g,'')+' */\n':'';
  lines.push(label+'  '+fieldNameOf(name)+'?: '+type+';');
 }
 return lines;
}

/**
 * The app's Objects -> `models.ts` (`source`) and the index the page logic is given.
 * Every Object keeps its own interface, even when two Objects share a field name.
 */
export function modelTypes(objects:readonly AppObject[]):{source:string;index:ModelIndex}{
 const index:ModelIndex=new Map<string,{typeName:string;fields:Record<string,string>}>();
 const used=new Set<string>();
 const interfaces:string[]=[];
 const modelLines:string[]=[];
 for(const object of objects??[]){
  const apiName=String(object?.apiName??'').trim();
  if(!apiName||!/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(apiName)||index.has(apiName))continue;
  let typeName=typeNameOf(apiName);
  // Two Objects can spell the same type name ("Cart Line" and "cart_line"): the interfaces
  // keep both, so a page cannot type one Object's rows as another's.
  for(let suffix=2;used.has(typeName);suffix++)typeName=typeNameOf(apiName)+String(suffix);
  used.add(typeName);
  index.set(apiName,{typeName,fields:fieldTypesOf(object)});
  interfaces.push('export interface '+typeName+' {\n'+interfaceBody(object).join('\n')+'\n}');
  modelLines.push('  '+JSON.stringify(apiName)+': '+typeName+';');
 }
 if(!interfaces.length)return {source:[MODELS_HEADER,'',
  '/** This app declares no Object: no page has rows of its own. */',
  'export type Models = Record<never, never>;',
  'export type ModelName = keyof Models;',
  'export type ModelRows = { [K in ModelName]?: Models[K][] };','',
  '/** The rows of one Object of this page (empty: the app declares no Object). */',
  'export function rowsOf<K extends ModelName>(rows: ModelRows, name: K): Models[K][] {',
  '  return rows[name] ?? [];',
  '}',''].join('\n'),index};
 return {source:[MODELS_HEADER,'',
  '/** The rows of an Object the app reads and saves: typed from its own fields. */',
  ...interfaces.flatMap(text=>[text,'']),
  '/** Every Object of the app, by the name its pages use. */',
  'export type Models = {',
  ...modelLines,
  '};','',
  'export type ModelName = keyof Models;','',
  '/** The rows a page holds: an Object -> its rows (an Object the page does not read is absent). */',
  'export type ModelRows = { [K in ModelName]?: Models[K][] };','',
  '/** The rows of one Object of this page (empty when the page does not read it). */',
  'export function rowsOf<K extends ModelName>(rows: ModelRows, name: K): Models[K][] {',
  '  return rows[name] ?? [];',
  '}',''].join('\n'),index};
}
