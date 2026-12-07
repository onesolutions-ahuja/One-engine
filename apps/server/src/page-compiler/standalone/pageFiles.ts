/**
 * A page -> the three files of the exported app, in plain React + TypeScript: page.tsx (the
 * shell: the page's state, its rows, its context and the router), page.css and page.logic.ts.
 * The components and the page logic are written by components/index.ts and pageLogic.ts.
 *
 * A long screen is drawn as blocks: each block of the layout is a section of its own
 * (`sections/Section1.tsx`), so page.tsx stays the shell a person would read - its values, its
 * hooks and the order of its blocks - and no single file becomes a wall of JSX.
 */
import {componentId} from '../source/generatePageCss.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {componentNames} from './naming.js';
import type {HookCall} from './emit/hooks.js';
import type {ComponentBindings,LayoutNode,StandaloneWiring} from './contract.js';

const q=(value:unknown)=>JSON.stringify(value);
/**
 * An import line of the generated page. It is written as text, so it is built here instead of
 * being typed into a string: a "from './x'" inside this file would read as an import of this repo.
 */
const importedModule=(names:string,path:string)=>'import '+names+' from '+q(path)+';';
const importedFile=(path:string)=>'import '+q(path)+';';

/** A name the page already has: its props/handlers are written in that scope. */
const PAGE_LOCALS=new Set(['ctx','go','page','rows','state','event','row','record','index',
 'value','values','props','children','key','style','className']);
/** The browser's and the language's own names: a handler may call them, nothing is imported. */
const GLOBALS=new Set(['String','Number','Boolean','Array','Object','JSON','Math','Date','Set','Map',
 'window','document','navigator','location','console','alert','confirm','prompt','parseInt',
 'parseFloat','isNaN','setTimeout','clearTimeout','encodeURIComponent','decodeURIComponent',
 'undefined','null','true','false','void','typeof','new','return','await','async','function',
 'if','else','for','while','switch','case','break','continue','try','catch','finally','throw',
 'const','let','var','this','instanceof','in','of','delete']);

/** The identifiers an expression calls (never a property after a dot, never a quoted word). */
function calledIn(text:string):string[]{
 const bare=String(text??'').replace(/(["'])(?:\.|(?!\1).)*\1/g,'""');
 const found=new Set<string>();
 for(const match of bare.matchAll(/(^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)){
  const name=match[2]!;
  if(!GLOBALS.has(name))found.add(name);
 }
 return [...found];
}

/** The names an expression reads (for a prop that is a plain variable, like a typed value). */
function readIn(text:string):string[]{
 const bare=String(text??'').replace(/(["'])(?:\.|(?!\1).)*\1/g,'""');
 const found=new Set<string>();
 for(const match of bare.matchAll(/(^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)(?![\w$(])/g)){
  const name=match[2]!;
  if(!GLOBALS.has(name))found.add(name);
 }
 return [...found];
}

/** The state a page keeps, as its logic declares it: the hook, and the names it returns. */
function pageState(input:{logic:string;pageClass:string}):{hook:string;fields:string[]}{
 const text=input.logic;
 // The page's own hook (useBillingState) when it has one, else the plain usePageState.
 const own='use'+input.pageClass.replace(/[^A-Za-z0-9]/g,'')
  .replace(/^./,letter=>letter.toUpperCase())+'State';
 const hook=text.includes('export function '+own+'(')?own
  :text.includes('export function usePageState(')?'usePageState':'';
 if(!hook)return {hook:'',fields:[]};
 const body=text.slice(text.indexOf('export function '+hook+'('));
 const returned=/return \{([\s\S]*?)\};/.exec(body)?.[1]??'';
 const fields=[...returned.matchAll(/(^|,)\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?=[,}]|$)/g)]
  .map(match=>match[2]!).filter(name=>name!=='page');
 // `page` first: it is what the page context is built from.
 return {hook,fields:[...new Set(fields)]};
}

/** One section of a long screen: its file, and the props it is given. */
export type SectionFile={path:string;content:string};
export type WiredPage={page:string;files:SectionFile[]};

/**
 * `pages/<page>/page.tsx` once A (components) and B (page logic) are wired in: A's layout
 * tree decides the frame (rows, columns and overlays read from the design's positions, no
 * canvas scaling), A's renderComponent writes each component with B's bindings, and this file
 * is only the shell - the page's state, its rows, its context and the router.
 *
 * The bindings are JSX expressions B writes, so everything they name is in this scope: `ctx`,
 * `go`, `page`, `rows`, the page's own state (`use<Page>State`: a typed value and its setter)
 * and the page's handlers and formula functions, imported from ./page.logic.
 */
export function renderWiredPage(input:{
 pageApi:string;
 pageClass:string;
 components:PageComponentLike[];
 /** Component id -> the class the design gave it (`smarttabs8`), so its own CSS still applies. */
 classes?:ReadonlyMap<string,string>;
 wiring:StandaloneWiring;
 /** Component id -> the props and handlers B gave that component. */
 bindings:Map<string,ComponentBindings>;
 /** The logic B wrote for this page: its state hook and the names it exports. */
 logic:string;
 /** The page's data hooks (one per component that draws records), called by the page. */
 hooks?:HookCall[];
 /** The page's values hook: what its components show, as typed state. */
 state?:{hook:string;path:string};
 /** The page's actions hook: what each tap does. */
 actions?:{hook:string;path:string};
 /** The formula helpers this page's JSX calls: imported from the app's lib/formulas.ts. */
 helpers?:string[];
 /** The Objects the page reads itself, for a value it draws once: typed rows. */
 reads?:Array<{local:string;type:string;object:string}>;
 /** Whether the page reads who is signed in (a total filtered by this session). */
 usesSession?:boolean;
 dataPath?:string;
}):WiredPage{
 const componentsPath=(input.dataPath??'../../data').replace(/data$/,'components');
 const names=componentNames(input.components);
 const empty:ComponentBindings={props:{},handlers:{}};
 /** Every component file this page imports, by name: one per component type. */
 const imported=new Map<string,string>();
 /** The names the bindings call or read: only those are imported (nothing unused). */
 const referenced=new Set<string>();
 const pad=(text:string,indent:string):string[]=>
  text.split('\n').map(line=>line.trim()?indent+line:line);
 const render=(node:LayoutNode,indent:string):string[]=>{
  if(node.kind==='component'){
   const id=componentId(node.component);
   // The instance's own name (PayButton): it is the class the page's CSS positions, and it
   // tells two buttons of the same type apart. A writes the tag, which names the file.
   const name=input.classes?.get(id)||node.name||names.get(id)||'';
   const bindings=input.bindings.get(id)??empty;
   for(const text of [...Object.values(bindings.props),...Object.values(bindings.handlers)])
    for(const called of calledIn(text))referenced.add(called);
   for(const text of Object.values(bindings.props))
    for(const read of readIn(text))referenced.add(read);
   const jsx=name?input.wiring.renderComponent(node.component,name,
    node.children.flatMap(child=>render(child,indent+'  ')).join('\n'),bindings):'';
   // A component A cannot render yet is left out, never written as broken JSX.
   const tag=/^\s*<([A-Za-z][A-Za-z0-9_]*)/.exec(jsx)?.[1]??'';
   if(!jsx.trim()||!tag)return [];
   // ONE file per type: every Button on the page imports the same components/Button.tsx.
   imported.set(tag,componentsPath+'/'+tag);
   return pad(jsx,indent);
  }
  // A MultiPage draws one of its panels: its children are the panels themselves, in tab order,
  // so they are written as they are (no wrapper, and never on top of each other).
  if(node.kind==='panels')return node.children.flatMap(child=>render(child,indent));
  const children=node.children.flatMap(child=>render(child,
   node.kind==='overlay'?indent+'    ':indent+'  '));
  if(!children.length)return [];
  // Absolute only for what sits on top of the page: an overlay, never a flow element.
  if(node.kind==='overlay')
   return [indent+'<div className="layout-overlay">',...children,indent+'</div>'];
  const gap=node.gap===undefined?'':' style={{ gap: '+String(node.gap)+' }}';
  return [indent+'<div className="layout-'+(node.kind==='row'?'row':'column')+'"'+gap+'>',
   ...children,indent+'</div>'];
 };
 const trees=input.wiring.layoutTree(input.components);
 const body=trees.flatMap(node=>render(node,'      '));
 // What the written JSX actually names: only that is imported, so a page imports nothing unused.
 const bodyText=body.join('\n');
 const written=(name:string):boolean=>
  new RegExp('(^|[^.\\w$])'+name.replace(/[$]/g,'\\$&')+'([^\\w$]|$)').test(bodyText);
 const pageName=input.pageClass.replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'');
 const state=pageState({logic:input.logic,pageClass:pageName||input.pageApi});
 // What the page keeps: `page` (its values) and the typed state the bindings name.
 const fields=state.fields.filter(field=>referenced.has(field));
 const setters=state.fields.filter(field=>field.startsWith('set')
  &&referenced.has(field)&&!fields.includes(field));
 const locals=new Set([...PAGE_LOCALS,...state.fields]);
 // The handlers and formula functions B exports: everything the bindings name that is not
 // the page's own scope, imported by name from ./page.logic.
 // Only what ./page.logic really exports: a field name in an object literal ({Id: …}) is not one.
 const logicExports=new Set([...input.logic.matchAll(
  /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)]
  .map(match=>match[1]!));
 const named=new Set([...referenced,...[...bodyText.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\b/g)]
  .map(match=>match[1]!)]);
 // A data hook is declared in the page itself, so its variable is never imported.
 const hookVariables=new Set((input.hooks??[]).map(hook=>hook.variable));
 const importedNames=[...named].filter(name=>!locals.has(name)&&!GLOBALS.has(name)
  &&!hookVariables.has(name)
  &&/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)&&written(name)&&logicExports.has(name));
 const fromLogic=[...new Set(['loadedObjects','usePageContext','usePageRows',
  ...(state.hook?[state.hook]:[]),...importedNames])].sort();
 // `page` is the first name: it is what the page context is built from.
 const destructure=[...(state.hook?['page']:[]),...fields,...setters];
 const todayPage=pageName.charAt(0).toUpperCase()+pageName.slice(1)||'Page';
 // The formula helpers this page's JSX calls, imported by name from the app's lib/formulas.
 const helperImports=(input.helpers??[])
  .filter(name=>new RegExp('(?<![\\w$.])'+name+'\\s*\\(').test(bodyText));
 // A screen is drawn as blocks: when the tree is long, each block is a section of its own,
 // so page.tsx stays the shell (its values, its hooks and the order of its blocks).
 const MAX_BODY=240,MAX_SECTION=220;
 const dataFile=input.dataPath??'../../data';
 const sections:Array<{name:string;content:string[]}>=[],sectionFiles:SectionFile[]=[];
 let sectionCount=0;
 /** The lines of a block, with its own indentation removed and the file's put back. */
 const dedent=(lines:string[]):string[]=>{
  const indents=lines.filter(line=>line.trim()).map(line=>/^ */.exec(line)![0].length);
  const least=indents.length?Math.min(...indents):0;
  return lines.map(line=>line.trim()?'      '+line.slice(least):line);
 };
 /**
  * The page's own tree: a block that fits one file becomes a section, and a block too long for
  * one is drawn where it is, with the blocks it holds placed in their turn. A section is always
  * a whole block, so it is given its props by the page and never forwards any.
  */
 const place=(node:LayoutNode,indent:string,out:string[]):void=>{
  const lines=render(node,indent);
  const small=lines.length<=MAX_SECTION||!node.children.length;
  if(small){
   if(lines.length>2){
    const name='Section'+(++sectionCount);
    sections.push({name,content:dedent(lines)});
    out.push(indent+'<'+name+' @@'+name+'@@ />');
   }else out.push(...lines);
   return;
  }
  // Too long for one block: its own tag stays here, what it holds is placed inside it.
  out.push(lines[0]!);
  const inner=indent+(node.kind==='overlay'?'    ':'  ');
  for(const child of node.children)place(child,inner,out);
  out.push(lines[lines.length-1]!);
 };
 // The page's own tree stays where it is; only a long screen's blocks become sections.
 const pageBody:string[]=[];
 if(body.length>MAX_BODY)for(const tree of trees)place(tree,'      ',pageBody);
 else pageBody.push(...body);
 // What a section reads: the page's values (typed by the hook that makes them), the formula
 // helpers it calls and the components it draws.
 const propTypes=new Map<string,string>(),propSource=new Map<string,{name:string;path:string}>();
 // A section sits one folder deeper than its page: every page-relative path gains a `../`.
 const fromSection=(path:string)=>path.startsWith('.')?'../'+path.replace(/^\.\//,''):path;
 if(input.state){propTypes.set('state','ReturnType<typeof '+input.state.hook+'>');
  propSource.set('state',{name:input.state.hook,path:fromSection(input.state.path)});}
 if(input.actions){propTypes.set('actions','ReturnType<typeof '+input.actions.hook+'>');
  propSource.set('actions',{name:input.actions.hook,path:fromSection(input.actions.path)});}
 if(input.usesSession){propTypes.set('session','ReturnType<typeof useSession>');
  propSource.set('session',{name:'useSession',path:fromSection(dataFile)});}
 for(const read of input.reads??[]){propTypes.set(read.local,read.type+'[]');
  propSource.set(read.local,{name:read.type,path:fromSection(dataFile)});}
 for(const hook of input.hooks??[]){propTypes.set(hook.variable,'ReturnType<typeof '+hook.hook+'>');
  propSource.set(hook.variable,{name:hook.hook,path:fromSection('./hooks/'+hook.hook)});}
 const readsName=(text:string,name:string):boolean=>
  new RegExp('(?<![\\w$.])'+name.replace(/[$]/g,'\\$&')+'(?![\\w$])').test(text);
 const fills=new Map<string,string>();
 const parts=new Map<string,{used:string[];helpers:string[];tags:string[];blocks:string[]}>();
 for(const section of sections){
  const text=section.content.join('\n');
  const used=[...propTypes.keys()].filter(name=>readsName(text,name));
  const helpers=helperImports.filter(name=>readsName(text,name));
  const tags=[...imported.keys()].filter(tag=>new RegExp('<'+tag+'[\\s/>]').test(text));
  // A block can hold other blocks: it imports them from its own folder.
  const blocks=sections.map(other=>other.name)
   .filter(name=>name!==section.name&&new RegExp('<'+name+'[\\s/>]').test(text));
  parts.set(section.name,{used,helpers,tags,blocks});
  fills.set(section.name,used.map(name=>name+'={'+name+'}').join(' '));
 }
 // A block can hold blocks of its own: every reference is filled once all of them are known.
 const fillLine=(line:string):string=>line.replace(/@@(Section\d+)@@/,
  (_match:string,name:string)=>fills.get(name)??'');
 for(const section of sections)section.content=section.content.map(fillLine);
 for(const section of sections){
  const {used,helpers,tags,blocks}=parts.get(section.name)!;
  const typeImports=[...new Set(used.map(name=>{
   const source=propSource.get(name)!;
   return 'import type {'+source.name+'} from '+q(source.path)+';';}))];
  sectionFiles.push({path:'sections/'+section.name+'.tsx',content:[
   ...typeImports,
   ...(helpers.length?['import { '+helpers.join(', ')+' } from '
    +q('../'+dataFile.replace(/data$/,'lib/formulas'))+';']:[]),
   ...tags.map(tag=>importedModule(tag,'../'+(imported.get(tag)??''))),
   ...blocks.map(block=>importedModule(block,'./'+block)),'',
   ...(used.length?['type Props = {',...used.map(name=>'  '+name+': '+propTypes.get(name)+';'),
    '};','']:[]),
   'export default function '+section.name+'('
    +(used.length?'{'+used.join(', ')+'}: Props':'')+') {',
   '  return (','    <>',...section.content,'    </>','  );','}',''].join('\n')});
 }
 const pageLines=pageBody.map(fillLine);
 const page=['/**',
  ' * This screen: the layout comes from the design, the components from ../components.',
  input.logic?' * Its state and its rows come from ./page.logic, its look from ./page.css.'
   :' * Its values, its rows and its actions come from its own files; its look from ./page.css.',
  ' */','',
  ...(input.logic?["import { useNavigate } from 'react-router-dom';",
   importedModule('{ '+fromLogic.join(', ')+', type Ctx, type Go }','./page.logic')]:[]),
  ...(input.hooks??[]).map(hook=>importedModule('{ '+hook.hook+' }','./hooks/'+hook.hook)),
  ...(input.state?[importedModule('{ '+input.state.hook+' }',input.state.path)]:[]),
  ...(input.actions?[importedModule('{ '+input.actions.hook+' }',input.actions.path)]:[]),
  ...(helperImports.length?['import { '+helperImports.join(', ')+' } from '
   +q(dataFile.replace(/data$/,'lib/formulas'))+';']:[]),
  ...((input.reads??[]).length?[
   'import { '+(input.usesSession?'useRows, useSession':'useRows')+' } from '
    +q(dataFile)+';',
   'import type { '+[...new Set((input.reads??[]).map(read=>read.type))].join(', ')
    +' } from '+q(dataFile)+';']:[]),
  ...[...imported.entries()].map(([component,path])=>importedModule(component,path)),
  ...sections.map(section=>importedModule(section.name,'./sections/'+section.name)),
  importedFile('./page.css'),
  '',
  'export default function '+todayPage+'Page() {',
  ...(input.state?['  const state = '+input.state.hook+'();']
   :(destructure.length?['  const { '+destructure.join(', ')+' } = '+state.hook+'();']
    :['  const page = usePageState();'])),
  ...(input.actions?['  const actions = '+input.actions.hook+'(state);']:[]),
  ...(input.usesSession?['  const session = useSession();']:[]),
  ...(input.reads??[]).map(read=>'  const '+read.local+' = useRows<'+read.type+'>('
   +q(read.object)+');'),
  ...(input.logic?[
   '  const rows = usePageRows(loadedObjects);',
   '  const navigate = useNavigate();',
   "  const go: Go = (to) => { if (typeof to === 'number') navigate(to); else navigate(to); };",
   '  const ctx: Ctx = usePageContext('+(input.state?'state.page':'page')
    +', rows, '+q(input.pageClass)+');']:[]),
  ...(input.hooks??[]).map(hook=>'  const '+hook.variable+' = '+hook.hook+'('
   +(hook.usesState?'state':'')+');'),
  '  return (',
  '    <div className='+q('page-'+input.pageClass)+'>',
  ...pageLines,
  '    </div>',
  '  );',
  '}',''].join('\n');
 return {page,files:sectionFiles};
}
