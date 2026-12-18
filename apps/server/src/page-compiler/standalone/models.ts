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
 // A formula field says what it returns: Formula(Number), Formula(Text), Formula(Boolean).
 formulanumber:'number',formulacurrency:'number',formulapercent:'number',
 formulatext:'string',formulaboolean:'boolean',formula:'string',
 // A picture, a file or an attachment is a URL or an id, written as text.
 image:'string',file:'string',attachment:'string',photo:'string',
 boolean:'boolean',checkbox:'boolean',switch:'boolean',
 date:'string',datetime:'string',time:'string',
 text:'string',string:'string',textarea:'string',longtext:'string',longtextarea:'string',
 richtext:'string',richtextarea:'string',email:'string',phone:'string',url:'string',
 picklist:'string',multipicklist:'string',picklistmultiselect:'string',multiselectpicklist:'string',
 // A lookup holds the related record the formula reads through (`row.Order.Name`).
 reference:'Ref',lookup:'Ref',masterdetail:'Ref',autonumber:'string',id:'string'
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
  // A field a row does not carry reads as undefined; the type says what it is when it is there.
  lines.push(label+'  '+fieldNameOf(name)+': '+type+';');
 }
 // Every record carries when it was made and last changed, whether or not the Object lists them.
 const own=fieldTypesOf(object);
 for(const system of ['CreatedAt','LastModifiedDate'])
  if(!(system in own))lines.push('  /** Set by the platform when the record is saved. */','  '+system+': string;');
 return lines;
}

/**
 * The app's Objects -> `models.ts` (`source`) and the index the page logic is given.
 * Every Object keeps its own interface, even when two Objects share a field name.
 */
/** The longest models.ts a person reads before the Objects are split by file. */
const MAX_MODELS=420;
/** What a lookup holds: the related record's id, and the fields a formula reads. */
const REF_LINES=['/** A related record, as a lookup holds it: its id, and the fields a formula reads. */',
 'export type Ref = string & { [field: string]: Ref };',''];
/** The index of a models file: every Object by the name its pages use. */
const indexLines=(items:Array<{apiName:string;typeName:string;map?:string}>):string[]=>[
 '/** Every Object of the app, by the name its pages use. */','export type Models = {',
 ...items.map(item=>'  '+JSON.stringify(item.apiName)+': '+(item.map??item.typeName)+';'),'};','',
 'export type ModelName = keyof Models;','',
 '/** The rows a page holds: an Object -> its rows (an Object the page does not read is absent). */',
 'export type ModelRows = { [K in ModelName]?: Models[K][] };','',
 '/** The rows of one Object of this page (empty when the page does not read it). */',
 'export function rowsOf<K extends ModelName>(rows: ModelRows, name: K): Models[K][] {',
 '  return rows[name] ?? [];','}'];

export function modelTypes(objects:readonly AppObject[]):{source:string;
 files:Array<{path:string;content:string}>;index:ModelIndex}{
 const index:ModelIndex=new Map();
 const used=new Set<string>();
 const items:Array<{apiName:string;typeName:string;text:string}>=[]; 
 for(const object of objects??[]){
  const apiName=String(object?.apiName??'').trim();
  if(!apiName||!/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(apiName)||index.has(apiName))continue;
  let typeName=typeNameOf(apiName);
  // Two Objects can spell the same type name ("Cart Line" and "cart_line"): the types
  // keep both, so a page cannot type one Object's rows as another's.
  for(let suffix=2;used.has(typeName);suffix++)typeName=typeNameOf(apiName)+String(suffix);
  used.add(typeName);
  const targets:Record<string,string>={},lookupFields:Record<string,string>={};
  for(const field of object.fields??[]){
   const target=field.relationship?.targetObject;
   if(typeof target!=='string'||!target)continue;
   targets[field.apiName]=target;
   const relation=field.relationship?.relationshipName;
   if(typeof relation==='string'&&relation&&relation!==field.apiName){
    targets[relation]=target;lookupFields[relation]=field.apiName;
   }
  }
  index.set(apiName,{typeName,fields:fieldTypesOf(object),
   ...(Object.keys(targets).length?{targets}:{}),
   ...(Object.keys(lookupFields).length?{lookupFields}:{})});
  // A type alias (not an interface): an Object's rows are a plain record, so a helper that
  // takes `Row[]` can be given `CartLine[]` without a cast.
  items.push({apiName,typeName,
   text:'export type '+typeName+' = {\n'+interfaceBody(object).join('\n')+'\n};'});
 }
 const tail:Array<{apiName:string;typeName:string;map?:string}>=items;
 if(!items.length)return {source:[MODELS_HEADER,'',
  '/** This app declares no Object: no page has rows of its own. */',
  'export type Models = Record<never, never>;',
  'export type ModelName = keyof Models;',
  'export type ModelRows = { [K in ModelName]?: Models[K][] };','',
  '/** The rows of one Object of this page (empty: the app declares no Object). */',
  'export function rowsOf<K extends ModelName>(rows: ModelRows, name: K): Models[K][] {',
  '  return rows[name] ?? [];','}',''].join('\n'),files:[],index};
 const lines=items.reduce((total,item)=>total+item.text.split('\n').length+1,0);
 if(lines<=MAX_MODELS)return {source:[MODELS_HEADER,'',...REF_LINES,
  '/** The rows of an Object the app reads and saves: typed from its own fields. */',
  ...items.flatMap(item=>[item.text,'']),
  ...indexLines(tail),''].join('\n'),files:[],index};
 // A long list of Objects is split by file: models.ts re-exports them and keeps the index.
 const chunks:Array<typeof items>=[];
 let current:typeof items=[],currentLines=0;
 for(const item of items){
  const size=item.text.split('\n').length+1;
  if(current.length&&currentLines+size>MAX_MODELS){chunks.push(current);current=[];currentLines=0;}
  current.push(item);currentLines+=size;
 }
 if(current.length)chunks.push(current);
 const files=chunks.map((chunk,at)=>({path:'models/model-'+(at+1)+'.ts',content:[
  MODELS_HEADER,'',
  ...(at===0?REF_LINES:["import type { Ref } from '"+'.'+"/model-1';",'']),
  ...chunk.flatMap(item=>[item.text,''])].join('\n')}));
 const map=items.map(item=>{
  const at=chunks.findIndex(chunk=>chunk.some(other=>other.typeName===item.typeName));
  return {...item,typeName:item.typeName,
   map:'import('+JSON.stringify('./models/model-'+(at+1))+').'+item.typeName};
 });
 return {source:[MODELS_HEADER,'',
  ...files.map(file=>'export * from '+JSON.stringify('./'+file.path.replace(/\.ts$/,''))+';'),'',
  ...indexLines(map),''].join('\n'),files,index};
}
