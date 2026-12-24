/**
 * Which page values the SERVER owns (system-support/page-session-values.ts), worked out once per
 * page build from the saved page and its code.
 *
 *  typed  components a person can type into or pick from: shown in the design (or made visible
 *         by an action) and not a display-only type. Their value comes from the device, as
 *         typing does; everything else is never typed.
 *  owned  components page code writes that are not typed: the server reads only its own copy
 *         (blank until a server action wrote one), so a value put in by devtools is ignored.
 *
 * An action that writes an owned value, a page state key or PAGEVALUE is marked `server`: the device
 * still shows its change at once, and always sends it, so the server's copy is never behind.
 */
import type {CompilerPage} from '../compilePage.js';
import type {PageCode} from './pageCode.js';

export type PageValueRules={page:string;typed:string[];owned:string[]};

/** Components that only show things: nobody types into or picks from them. */
const DISPLAY_ONLY=new Set(['smart_label','smart_button','smart_icon','smart_image','smart_qr',
 'smart_container','smart_dock','smart_chart','smart_spacer','smart_divider']);

const names=(component:{id:string;label?:string;properties?:Record<string,unknown>})=>
 [component.id,component.label,component.properties?.navigatorName]
  .filter((name):name is string=>typeof name==='string'&&name!=='').map(name=>name.toLowerCase());
const written=(js:string,pattern:RegExp)=>[...js.matchAll(pattern)].map(match=>JSON.parse('"'+match[1]+'"') as string);

export function pageValueRules(page:CompilerPage,code:PageCode):PageValueRules{
 const madeVisible=new Set(code.actions.flatMap(action=>
  written(action.js,/\$\.setProperty\("((?:[^"\\]|\\.)*)", "Visible"/g)).map(name=>name.toLowerCase()));
 const typed=new Set<string>();
 for(const component of page.components??[]){
  const kind=String(component.properties?.libraryComponentId??component.type??'').replace(/^Custom:/,'').toLowerCase();
  const shown=(component as {visible?:unknown}).visible!==false;
  const own=names(component);
  if(!DISPLAY_ONLY.has(kind)&&(shown||own.some(name=>madeVisible.has(name))))for(const name of own)typed.add(name);
 }
 const owned=new Set<string>();
 for(const action of code.actions)
  for(const name of written(action.js,/\$\.setValue\("((?:[^"\\]|\\.)*)"/g))
   if(!typed.has(name.toLowerCase()))owned.add(name.toLowerCase());
 return {page:page.apiName,typed:[...typed],owned:[...owned]};
}

/** Mark the actions whose writes the server must see (see above). */
export function markServerActions(code:PageCode,rules:PageValueRules):void{
 const owned=new Set(rules.owned);
 for(const action of code.actions){
  // A live component value ($.component) is read only in the browser: such an action stays there.
  if(/\$\.component\(/.test(action.js))continue;
  const writesOwned=written(action.js,/\$\.setValue\("((?:[^"\\]|\\.)*)"/g).some(name=>owned.has(name.toLowerCase()));
  if(writesOwned||/\$\.setState\(/.test(action.js)||/\$\.ui\("PAGEVALUE"/.test(action.js))action.server=true;
 }
}
