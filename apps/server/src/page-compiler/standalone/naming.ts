/**
 * Every component of a page gets a name a person can use: `PayButton`, `CartList`,
 * `BasketTotal`. The name comes from what the page shows - the component's label, its text,
 * its role (a button, a table, a text box) and the Object it works on - never from the
 * builder's own id (`smartbutton59`) and never from its position on the canvas.
 *
 * The names are unique per page, they are valid TypeScript identifiers (a component file and
 * its function are named after them) and valid CSS classes (the page's .css uses the same
 * name, so the CSS and the .tsx cannot drift apart).
 *
 * `namedComponents()` hands the components back with that name as their `navigatorName`, so
 * the CSS generator - which names a class after `navigatorName` - writes exactly the same
 * names without knowing about this file.
 */
import {componentId,propsOf} from '../source/generatePageCss.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {baseType} from './tags.js';

/** The word a component type is called in a name: a table is a List, a card grid is Cards. */
const ROLE:Readonly<Record<string,string>>=Object.freeze({
 container:'Panel',button:'Button',text:'Text',label:'Label',image:'Image',icon:'Icon',
 textbox:'Input',toggle:'Toggle',selector:'Choices',lookup:'Lookup',search:'Search',tabs:'Tabs',
 multipage:'Pages',card_grid:'Cards',table:'List',chart:'Chart',video:'Video',qr:'Code',
 numpad:'Keypad',keyboard:'Keyboard',dock:'Dock',navigation:'Menu',calendar:'Calendar',
 cart:'Cart',line_items:'Lines',ticket_board:'Board',profile_grid:'Profiles',id_card:'Card',
 paired_screens:'Screens',spacemap:'Map'
});

/** The properties that hold the words the page shows, in the order they are worth reading. */
const TEXT_PROPERTIES=['navigatorName','label','caption','title','text','textSource',
 'placeholder','headerText','name','pageKey'] as const;
/** A word too vague to name a component after: the role is used instead. */
const VAGUE=new Set(['button','text','label','input','table','list','item','value','field','new',
 'click','tap','action','component','element','container','panel','div','span','none','true',
 'false','0','1']);
/** A name the Page Builder made up: a type and a number (`smartbutton59`, `text12`). */
const BUILDER_MADE=/^(?:smart|une|library)?[a-z_]{2,20}\d{1,4}$/i;

/** The words of a piece of text, without punctuation: "Pay now" -> Pay, now. */
export function wordsOf(text:unknown):string[]{
 if(typeof text!=='string')return [];
 return text
  // a formula is not a name: "=SUM(@Cart.Total)" says nothing a person can call the field
  .replace(/^[\s=]+/,'')
  .replace(/[=()[\]{}"'`$@]/g,' ')
  .replace(/([a-z0-9])([A-Z])/g,'$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2')
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean);
}

/** The Page Builder's own name for a component, when the developer gave it one. */
const givenName=(component:PageComponentLike):string=>{
 const value=propsOf(component).navigatorName;
 if(typeof value!=='string')return '';
 const text=value.trim();
 if(!text||BUILDER_MADE.test(text)||/^smart/i.test(text))return '';
 return text;
};

/** The words the page shows for this component: its label, else its text, else its Object. */
const purposeWords=(component:PageComponentLike):string[]=>{
 const props=propsOf(component);
 for(const property of TEXT_PROPERTIES){
  if(property==='navigatorName')continue;
  const value=props[property];
  // A formula is not a name: `=TABLE(Cart, …)` names the Cart, not the words of the call.
  if(typeof value==='string'&&/^\s*=/.test(value))continue;
  const words=wordsOf(value).filter(word=>!VAGUE.has(word.toLowerCase()));
  if(words.length)return words;
 }
 return wordsOf(props.objectApiName);
};


/** "pay now" -> "PayNow"; a word starting with a digit is kept inside the name. */
const pascal=(words:readonly string[]):string=>words
 .map(word=>word.charAt(0).toUpperCase()+word.slice(1))
 .join('')
 .replace(/[^A-Za-z0-9]/g,'');

/** The name of one component, before it is made unique: `PayButton`, `CartList`. */
export function componentNameOf(component:PageComponentLike):string{
 const type=baseType(String(component.type??''));
 const role=ROLE[type]??(pascal(wordsOf(type))||'Element');
 // The developer's own name wins, exactly as they wrote it (`payButton` stays `payButton`:
 // it names the component's action keys too); only a name that cannot be a class or an
 // identifier is rewritten.
 const given=givenName(component);
 if(given){
  const kept=/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(given)?given:pascal(wordsOf(given));
  if(kept)return kept;
 }
 const purpose=pascal(purposeWords(component));
 if(!purpose)return limit(role);
 // "Pay" + "Button"; a label that already says the role is not said twice.
 if(purpose.toLowerCase().endsWith(role.toLowerCase()))return limit(purpose);
 if(purpose.toLowerCase()===role.toLowerCase())return limit(purpose);
 return limit(purpose+role);
}

/** A CSS class and a TypeScript identifier: letters and digits, starting with a letter. */
function limit(name:string):string{
 const clean=name.replace(/[^A-Za-z0-9]/g,'').slice(0,40);
 if(!clean)return 'Element';
 const started=/^[A-Za-z]/.test(clean)?clean:'Element'+clean;
 return started.charAt(0).toUpperCase()+started.slice(1);
}

/**
 * Component id -> the name of that component on its page. Unique per page (a second
 * `PayButton` is `PayButton2`), and never a builder id. A component without an id cannot be
 * referred to by the page, so it is not named here.
 */
export function componentNames(components:readonly PageComponentLike[]):Map<string,string>{
 const used=new Set<string>(),names=new Map<string,string>();
 for(const component of components){
  if(!component||typeof component!=='object')continue;
  const id=componentId(component);
  if(!id||names.has(id))continue;
  const base=componentNameOf(component);
  let name=base,tries=1;
  while(used.has(name))name=base+String(++tries);
  used.add(name);
  names.set(id,name);
 }
 return names;
}

/**
 * The same components, each carrying its name as `navigatorName`: the CSS generator and the
 * page both read the name from there, so a class and a component file always agree.
 */
/** The name a renamed component had in the design: a formula (SCREEN(page, smartmultipage1, 4))
 *  still says it. */
export const designNames=new WeakMap<object,string>();

export function namedComponents(components:readonly PageComponentLike[]):PageComponentLike[]{
 const names=componentNames(components);
 return components.map(component=>{
  if(!component||typeof component!=='object')return component;
  const name=names.get(componentId(component));
  if(!name)return component;
  const props=propsOf(component);
  if(props.navigatorName===name)return component;
  const renamed={...component,properties:{...props,navigatorName:name}};
  if(typeof props.navigatorName==='string'&&props.navigatorName.trim())designNames.set(renamed,props.navigatorName.trim());
  return renamed;
 });
}
