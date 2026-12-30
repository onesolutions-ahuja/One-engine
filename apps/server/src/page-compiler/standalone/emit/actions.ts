/**
 * An area's actions: one function per component event, in one file, over the page's state.
 *
 *   export function useTillActions(state: TillState) {
 *     const go = useGo();
 *     return {
 *       payButtonClick: (event?: PageEvent) =>
 *         runAction(actionInput(state.page, 'till', event), 'till', 'payButton.click', 'Cart', go),
 *       searchClick: (event?: PageEvent) =>
 *         actionWrites(async () => {
 *           state.set('Search', 'Value', '');
 *         }),
 *     };
 *   }
 *
 * An action that saves runs on the server, in one transaction; the page only says what was
 * tapped. An action that is the screen's own (clearing a box, opening a drawer) runs here.
 */
import {hasHelper} from '../helpers.js';
import type {ModelIndex} from '../contract.js';
import {numbers} from './hooks.js';

const q=(value:unknown)=>JSON.stringify(value);
const camel=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>
  next?next.toUpperCase():'');
 return /^[A-Za-z_]/.test(clean)?clean:'x'+clean;
};
const lowerFirst=(name:string)=>name?name.charAt(0).toLowerCase()+name.slice(1):name;

/** One handler the page's components call. */
export type ActionHandler={name:string;key:string;event:string;object:string;server:boolean;
 /** The steps a screen-only action runs, already compiled to JavaScript. */
 lines?:string[]};

export type ActionsInput={
 /** The page's api name, as the server names it (`till`). */
 page:string;
 /** The area these taps belong to (the page, a tab, a container): the hook is named by it. */
 area:string;
 /** The path from the actions file's folder to the app's root (`../../`). */
 root:string;
 dataPath:string;
 /** The state hook's type, and where it is written. */
 stateType:string;
 statePath:string;
 models:ModelIndex;
 handlers:ReadonlyArray<ActionHandler>;
 /** The page's values: the variable each `Component.Property` is kept in. */
 values?:ReadonlyArray<{component:string;property:string;variable:string}>;
};

/** What one file needs to know while it is written. */
type Scope={names:ReadonlyMap<string,string>;rows:Map<string,string>;helpers:Set<string>;usesRow:boolean;usesSession:boolean};

/** A page value as the page keeps it: its own typed variable, never an entry of a bag. */
const valueOf=(reference:string,scope:Scope):string=>{
 const name=scope.names.get(reference);
 return name?'state.'+name:'state.page.values['+q(reference)+']';
};

/** `ctx.…` rewritten to the state, the typed rows and the tap the action is given. */
function line(line:string,scope:Scope):string{
 return numbers(String(line)
  .replace(/ctx\.page\.values\["([^"]+)"\]/g,(_m:string,ref:string)=>valueOf(ref,scope))
  .replace(/ctx\.page\.set\(/g,'state.set(')
  .replace(/\bctx\.rows\["([^"]+)"\](?:\s*\?\?\s*\[\])?/g,(_m:string,object:string)=>{
   const found=scope.rows.get(object);
   if(found)return found;
   const name=lowerFirst(camel(object))||'rowsOf';
   scope.rows.set(object,name);
   return name;
  })
  .replace(/\bctx\.sessionId\b/g,()=>{scope.usesSession=true;return 'session.sessionId';})
  .replace(/\bctx\.(user|company|tenantId|permissions)\b/g,(_m:string,field:string)=>{
   scope.usesSession=true;
   return 'session.'+field;
  })
  .replace(/value\(ctx\.page,\s*"([^"]+)"\)/g,(_m:string,ref:string)=>valueOf(ref,scope))
  .replace(/\bctx\b/g,'state')
  .replace(/\bctx\.event\?\./g,'event?.')
  .replace(/\bctx\.event\b/g,'event')
  .replace(/\bctx\.row\b/g,()=>{scope.usesRow=true;return 'row';}));
}

/** The data.ts functions a screen-only action calls. */
export const DATA_FUNCTIONS=['totalsNow','getRecord','list','create','update','remove','queueCreate','queueUpdate',
 'queueRemove','signIn','lockScreen','whereIAm','pageRecordId','createPdf','printTemplate',
 'pairDisplay','pairGuest','guestLink','sendEmail','sendWhatsApp','sendSms','callout','pageValue',
 'runOnPage','showOnDisplays','deviceCommand','runFlow','waitFor','isConnected','verifyPin','pinStatus','changePin','tenantValue',
 'openPopup','closeScreen','showInfo','askConfirm'];

/** The data.ts functions a line calls. */
function dataCalledIn(text:string):string[]{
 return DATA_FUNCTIONS.filter(name=>new RegExp('(?<![\\w$.])'+name+'\\s*\\(').test(text));
}

/** The helpers a line calls, from the app's lib/formulas. */
function helpersIn(text:string):string[]{
 const found=new Set<string>();
 for(const match of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)){
  const name=match[1]!;
  if(hasHelper(name))found.add(name);
 }
 return [...found].sort();
}

/** The actions file of a page: the server actions, and the steps the screen runs itself. */
export function emitActions(input:ActionsInput):{path:string;content:string}|null{
 if(!input.handlers.length)return null;
 const page=input.page;
 const name=input.area;
 const modelsFromActions=input.root+'models';
 const helpersFromActions=input.root+'lib/formulas';
 const server=input.handlers.filter(handler=>handler.server);
 const screen=input.handlers.filter(handler=>!handler.server);
 const scope:Scope={names:new Map((input.values??[]).map(item=>[item.component+'.'+item.property,item.variable])),rows:new Map(),helpers:new Set(),usesRow:false,usesSession:false};
 const bodies=screen.map(handler=>{
  const inner=(handler.lines??[]).map(step=>'        '+line(step,scope));
  if(scope.usesRow)inner.unshift('        const row = event?.record;');
  return {
   key:handler.name.replace(/^handle/,'')||handler.name,
   // A tap that fails shows its own error in the app's dialog: it never fails silently.
   text:[
    '    /** '+handler.name+': the steps this screen runs; its writes are saved together, or not at all. */',
    '    '+(handler.name.replace(/^handle/,'')||handler.name)+': async (event?: PageEvent) =>',
    '      writeAction(async () => {',
    ...inner,
    '      }),'
   ].join('\n')
  };
 });
 const usedHelpers=new Set<string>();
 for(const handler of screen)
  for(const helper of helpersIn((handler.lines??[]).join('\n')))usedHelpers.add(helper);
 const typeOf=(object:string):string|undefined=>input.models.get(object)?.typeName;
 const rowLines=[...scope.rows].map(([object,local])=>{
  const type=typeOf(object);
  return type?'  const '+local+' = useRows<'+type+'>('+q(object)+');':'';
 }).filter(Boolean);
 const rowTypes=[...scope.rows.keys()].map(typeOf)
  .filter((type):type is string=>Boolean(type));
 const dataCalls=new Set<string>();
 for(const handler of screen)
  for(const name of dataCalledIn((handler.lines??[]).join('\n')))dataCalls.add(name);
 const imports=[
  "import { useNavigate } from 'react-router-dom';",
  ...(dataCalls.size?['import { '+[...dataCalls].sort().join(', ')+' } from '
   +q(input.dataPath)+';']:[]),
  'import { '+('actionFailed, writeAction, ')
   +'actionInput, runAction, softGo, useRows'+(scope.usesSession?', useSession':'')
   +', type PageEvent } from '+q(input.dataPath)+';',
  ...(rowTypes.length?['import type { '+[...new Set(rowTypes)].join(', ')+' } from '
   +q(modelsFromActions)+';']:[]),
  ...(usedHelpers.size?['import { '+[...usedHelpers].join(', ')+' } from '
   +q(helpersFromActions)+';']:[]),
  'import type { '+input.stateType+' } from '+q(input.statePath)+';'
 ];
 const lines=[
  '/**',
  ' * The actions of this screen: what each tap does. A save runs on the server, in one',
  ' * transaction; the screen only says which record was tapped, and where to go after.',
  ' */','',
  ...imports,'',
  'export function use'+name+'Actions(state: '+input.stateType+') {',
  '  const navigate = useNavigate();',
  '  const go = (to: string | number): void => {',
  "    if (typeof to === 'number') navigate(to);",
  '    // The next screen fades in over the old one: no white flash between screens.',
  '    else softGo(() => navigate(to));',
  '  };',
  ...(scope.usesSession?['  const session = useSession();']:[]),
  ...rowLines,'',
  '  return {',
  ...server.map(handler=>{
   const key=handler.name.replace(/^handle/,'')||handler.name;
   return [
    '    /** '+key+': one server call, one transaction, then its effects in order. */',
    '    '+key+': (event?: PageEvent) =>',
    '      runAction(',
    '        actionInput(state.page, '+q(page)+', event),',
    '        '+q(page)+',',
    '        '+q(handler.key)+',',
    '        '+q(handler.object)+',',
    '        go,',
    '      ).catch(actionFailed),'].join('\n');
  }),
  ...bodies.map(body=>body.text),
  '  };','}',''
 ];
 return {path:'use'+name+'Actions.ts',content:lines.join('\n')};
}
