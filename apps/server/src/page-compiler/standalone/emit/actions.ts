/**
 * A page's actions: one function per component event, in one file, over the page's state.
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
 dataPath:string;
 /** The state hook's type, and where it is written. */
 stateType:string;
 statePath:string;
 models:ModelIndex;
 handlers:ReadonlyArray<ActionHandler>;
};

/** What one file needs to know while it is written. */
type Scope={rows:Map<string,string>;helpers:Set<string>;usesRow:boolean;usesSession:boolean};

/** `ctx.…` rewritten to the state, the typed rows and the tap the action is given. */
function line(line:string,scope:Scope):string{
 return String(line)
  .replace(/ctx\.page\.values\["([^"]+)"\]/g,(_m:string,ref:string)=>
   'state.values['+q(ref)+']')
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
  .replace(/value\(ctx\.page,\s*"([^"]+)"\)/g,(_m:string,ref:string)=>
   'state.values['+q(ref)+']')
  .replace(/\bctx\b/g,'state')
  .replace(/\bctx\.event\?\./g,'event?.')
  .replace(/\bctx\.event\b/g,'event')
  .replace(/\bctx\.row\b/g,()=>{scope.usesRow=true;return 'row';});
}

/** The data.ts functions a screen-only action calls. */
const DATA_FUNCTIONS=['getRecord','list','create','update','remove','queueCreate','queueUpdate',
 'queueRemove','signIn','lockScreen','whereIAm','pageRecordId','createPdf','printTemplate',
 'pairDisplay','pairGuest','guestLink','sendEmail','sendWhatsApp','sendSms','callout','pageValue',
 'runOnPage','deviceCommand','runFlow','waitFor','isConnected','verifyPin','tenantValue'];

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

/**
 * Splitting one `<page>.actions.ts` into `actions/<Name>.ts`, with the page's own file as the
 * index that re-exports them.
 *
 * A page of 160 taps used to be one file of 1600 lines: impossible to review, and a merge
 * conflict on every tap. Each chunk is the same hook over the same state, holding the taps of
 * one part of the screen; the index calls them and merges what they return. Nothing else in
 * the app changes: the page still imports one hook from `<page>.actions`.
 */
const LIMIT=500;
const SPLIT_BUDGET=290;

/** The taps of one property, as the file writes them: its comment and its lines. */
type Entry={key:string;lines:string[]};

/** The event a tap's name ends with: `PayButtonClick` -> `PayButton`. */
const COMPONENT_OF=/(?:Click|Change|Selected|Selection|Submit|Tap|DoubleClick|LongPress|Toggle|Checked|Unchecked|Opened|Closed|Loaded|Input|Value|Press|Release|Focus|Blur|Scan|Search|Saved|Cancelled|Cancel|Deleted|Added|Removed|Moved|Next|Back|Done|Ok)$/;
const chunkName=(key:string,used:Set<string>):string=>{
 const base=key.replace(COMPONENT_OF,'')||key;
 const clean=base.replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>next?next.toUpperCase():'')||'Actions';
 let name=clean.charAt(0).toUpperCase()+clean.slice(1),count=2;
 while(used.has(name))name=clean.charAt(0).toUpperCase()+clean.slice(1)+String(count++);
 used.add(name);
 return name;
};

/** One level deeper (the chunk sits in actions/): a relative import keeps its target. */
const deeper=(line:string):string=>line.replace(/from (["'])([^"']+)\1/,(_match,quote:string,spec:string)=>{
 if(!spec.startsWith('.'))return _match;
 return 'from '+quote+'../'+(spec.startsWith('./')?spec.slice(2):spec)+quote;
});

/** The imports a chunk keeps: only the names it uses, and the state its hook takes. */
function importsFor(lines:string[],body:string):string[]{
 const kept:string[]=[];
 for(const line of lines){
  const names=[...line.matchAll(/(?:^|[{,\s])(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?=[,}]|$)/g)]
   .map(match=>match[1]!).filter(name=>name!=='from');
  const source=/from\s+(["'])([^"']+)\1/.exec(line)?.[2]??'';
  // The state type is what the hook's parameter is declared with.
  if(/\.state$/.test(source)){kept.push(line);continue;}
  if(!names.length)continue;
  if(names.some(name=>new RegExp('(?<![\\w$.])'+name+'\\b').test(body)))kept.push(line);
 }
 return kept;
}

export type ActionsSplit={files:Array<{path:string;content:string}>;index:{path:string;content:string}};

/**
 * One page's actions file -> its chunks and its index. Null when it is already short enough or
 * is not the file this splitter knows (nothing changes then).
 */
export function splitActionsFile(file:{path:string;content:string},budget=SPLIT_BUDGET):ActionsSplit|null{
 const lines=file.content.split('\n');
 if(lines.length<=LIMIT)return null;
 const exportAt=lines.findIndex(line=>/^export function use([A-Za-z0-9_$]+)Actions\(state: ([A-Za-z0-9_$]+)\) \{$/.test(line));
 if(exportAt<0)return null;
 const opening=/^export function use([A-Za-z0-9_$]+)Actions\(state: ([A-Za-z0-9_$]+)\) \{$/
  .exec(lines[exportAt]!)!;
 const hookName=opening[1]!,stateType=opening[2]!;
 const returnAt=lines.findIndex((line,index)=>index>exportAt&&line.trim()==='return {');
 if(returnAt<0)return null;
 const endAt=lines.findIndex((line,index)=>index>returnAt&&line==='  };');
 if(endAt<0)return null;
 // The file's own comment, and the imports the hooks need.
 const commentAt=lines.findIndex((line,index)=>index<exportAt&&line.startsWith('export '));
 // An import is a statement, not a line: the emitter and Prettier both spread a long one over
 // several lines, so the header is read as a whole statement at a time.
 const importLines:string[]=[],banner:string[]=[];
 const ends=/from\s+["'][^"']+["'];?$/;
 let statement:string[]|null=null;
 for(const line of lines.slice(0,commentAt<0?exportAt:commentAt).map(item=>item.trimEnd())){
  if(statement){
   statement.push(line);
   if(ends.test(line)){importLines.push(statement.join('\n'));statement=null;}
   continue;
  }
  if(/^import\s/.test(line)){
   if(ends.test(line))importLines.push(line);
   else statement=[line];
   continue;
  }
  banner.push(line);
 }
 if(statement)banner.push(...statement);
 const prelude=lines.slice(exportAt+1,returnAt).filter(line=>line.trim());
 // One entry per tap: its own comment and its own body.
 const entries:Entry[]=[];
 for(const line of lines.slice(returnAt+1,endAt)){
  if(/^    \/\*\* /.test(line))
   entries.push({key:/^    \/\*\* ([A-Za-z_$][\w$]*): /.exec(line)?.[1]??'',lines:[line]});
  else if(entries.length)entries.at(-1)!.lines.push(line);
 }
 const real=entries.filter(entry=>entry.key);
 if(!real.length)return null;
 const used=new Set<string>();
 // A prelude line keeps only what the chunk's taps use: an unused row read is a warning.
 const preludeFor=(body:string):string[]=>prelude.filter(line=>{
  const declared=/^\s*const ([A-Za-z_$][\w$]*)/.exec(line)?.[1];
  if(!declared)return true;
  if(declared==='navigate')return /\bgo\b/.test(body);
  return new RegExp('(?<![\\w$.])'+declared+'\\b').test(body);
 });
 const chunks:Array<{name:string;entries:Entry[]}> =[];
 let current:{name:string;entries:Entry[]}|null=null,size=0;
 for(const entry of real){
  // A chunk is written formatted, and the app's Prettier settings spread long lines: a budget
  // well under the limit is what keeps the file on disk under it.
  if(!current||size+entry.lines.length>budget){
   current={name:chunkName(entry.key,used),entries:[]};
   chunks.push(current);
   size=0;
  }
  current.entries.push(entry);
  size+=entry.lines.length;
 }
 const hookFor=(name:string)=>'use'+hookName+name+'Actions';
 const files=chunks.map(chunk=>{
  const body=chunk.entries.flatMap(entry=>entry.lines).join('\n');
  const scope=preludeFor(body);
  return {path:file.path.slice(0,file.path.lastIndexOf('/'))+'/actions/'+chunk.name+'.ts',
   content:[...banner,
    // actions/ is one folder deeper: the page's files are one level up.
    ...importsFor(importLines,scope.join('\n')+'\n'+body).map(deeper),
    'export function '+hookFor(chunk.name)+'(state: '+stateType+') {',
    ...scope,'', '  return {', ...chunk.entries.flatMap(entry=>entry.lines),'  };','}',
   ''].join('\n')};
 });
 const index={path:file.path,content:[...banner,
  ...importsFor(importLines,chunks.map(chunk=>hookFor(chunk.name)+'(state)').join('\n')),
  ...chunks.map(chunk=>'import { '+hookFor(chunk.name)+" } from './actions/"+chunk.name+"';"),
  'export function use'+hookName+'Actions(state: '+stateType+') {','  return {',
  ...chunks.map(chunk=>'    ...'+hookFor(chunk.name)+'(state),'),'  };','}',''].join('\n')};
 return {files,index};
}

/** The actions file of a page: the server actions, and the steps the screen runs itself. */
export function emitActions(input:ActionsInput):{path:string;content:string}|null{
 if(!input.handlers.length)return null;
 const page=input.page;
 // `stock_list` -> `StockList`: the same name the page's state hook uses.
 const name=page.replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'').replace(/^([a-z])/,(letter)=>letter.toUpperCase());
 const modelsFromActions='../../models';
 const helpersFromActions='../../lib/formulas';
 const server=input.handlers.filter(handler=>handler.server);
 const screen=input.handlers.filter(handler=>!handler.server);
 const scope:Scope={rows:new Map(),helpers:new Set(),usesRow:false,usesSession:false};
 const bodies=screen.map(handler=>{
  const inner=(handler.lines??[]).map(step=>'        '+line(step,scope));
  if(scope.usesRow)inner.unshift('        const row = event?.record;');
  return {
   key:handler.name.replace(/^handle/,'')||handler.name,
   text:[
    '    /** '+handler.name+': the steps this screen runs; its writes are saved together, or not at all. */',
    '    '+(handler.name.replace(/^handle/,'')||handler.name)+': async (event?: PageEvent) =>',
    '      actionWrites(async () => {',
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
  'import { '+(screen.length?'actionWrites, ':'')
   +'actionInput, runAction, useRows'+(scope.usesSession?', useSession':'')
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
  '    else navigate(to);',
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
    '      ),'].join('\n');
  }),
  ...bodies.map(body=>body.text),
  '  };','}',''
 ];
 return {path:page+'.actions.ts',content:lines.join('\n')};
}
