/**
 * A page -> its files, in plain React + TypeScript.
 *
 *   <PageName>Page.tsx   the layout only: it draws the areas of the page
 *   [a MultiPage]        one folder per tab: <TabName>Tab.tsx, <ContainerName>.tsx per top-level
 *                        container of the tab
 *   [no MultiPage]       one folder per top-level container: <ContainerName>.tsx
 *   [a small page]       nothing else: the page draws its own components
 *
 * Every file calls the hooks of the components it draws and the actions of its area, so a file
 * is read with its own folder: the page passes down only its values (`state`).
 */
import {componentId} from '../source/generatePageCss.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {componentNames} from './naming.js';
import {pascalOf,uniqueName} from './emit/areas.js';
import type {HookCall} from './emit/hooks.js';
import {DATA_FUNCTIONS} from './emit/actions.js';
import type {ComponentBindings,LayoutNode,StandaloneWiring} from './contract.js';

const q=(value:unknown)=>JSON.stringify(value);
/**
 * An import line of the generated page. It is written as text, so it is built here instead of
 * being typed into a string: a "from './x'" inside this file would read as an import of this repo.
 */
const importedModule=(names:string,path:string)=>'import '+names+' from '+q(path)+';';
const importedFile=(path:string)=>'import '+q(path)+';';
/** A path written for the page's own folder, as a file one folder down reads it. */
const down=(path:string):string=>path.startsWith('./')?'../'+path.slice(2):'../'+path;

/** A file longer than this is cut into parts; a part is at least this long to be worth a file. */
const MAX_BODY=240,MAX_SECTION=220,PART_MIN=70;

/** The area of a page a folder holds: what its hooks and actions are named by. */
export type AreaPlan={dir:string;name:string;actionsHook:string;kind:'page'|'tab'|'container'};
/** One file of a page, its path from the page's folder. */
export type WiredFile={path:string;content:string};
export type WiredPage={page:string;files:WiredFile[];areas:AreaPlan[];
 /** Component id -> the folder (from the page's) of the area it is drawn in. */
 dirOf:Map<string,string>};

const baseOf=(component:PageComponentLike):string=>
 String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();

type Piece={kind:'page'|'tab'|'container'|'part';dir:string;name:string;area:AreaPlan;
 lines:string[];ids:string[];children:Piece[];self?:LayoutNode;parent?:Piece};

/**
 * `<PageName>Page.tsx` and the files of its areas, once the components (A) and the page's own
 * files (state, hooks, actions) are wired in. A's layout tree decides the frame; A's
 * renderComponent writes each component with the props and handlers it is given.
 */
export function renderWiredPage(input:{
 pageApi:string;
 /** `SmartTillBillingMp`: the name the page's hooks and files are made from. */
 pageName:string;
 /** The page's own function, and its stylesheet. */
 componentName:string;
 cssFile:string;
 components:PageComponentLike[];
 /** Component id -> the class the design gave it (`smarttabs8`), so its own CSS still applies. */
 classes?:ReadonlyMap<string,string>;
 wiring:StandaloneWiring;
 /** Component id -> the props and handlers B gave that component. */
 bindings:Map<string,ComponentBindings>;
 /** The page's data hooks (one per component that draws records). */
 hooks?:HookCall[];
 /** The page's values hook, its type, and where it is (from the page's folder). */
 state?:{hook:string;path:string;type:string};
 /** The page's data module: loads what the page reads when it opens. */
 data?:{hook:string;path:string};
 /** The formula helpers this page's JSX calls: imported from the app's lib/formulas.ts. */
 helpers?:string[];
 /** The Objects the page reads itself, for a value it draws once: typed rows. */
 reads?:Array<{local:string;type:string;object:string}>;
 /** Whether the page reads who is signed in (a total filtered by this session). */
 usesSession?:boolean;
 dataPath?:string;
 /** The width the page was designed at: a designed page keeps every box at its place. */
 designWidth?:number;
}):WiredPage{
 const dataFile=input.dataPath??'../../data';
 const componentsPath=dataFile.replace(/data$/,'components');
 const names=componentNames(input.components);
 const empty:ComponentBindings={props:{},handlers:{}};
 const pad=(text:string,indent:string):string[]=>
  text.split('\n').map(line=>line.trim()?indent+line:line);
 const trees=input.wiring.layoutTree(input.components,input.designWidth??0);

 // How the page is cut into areas: by the tabs of a MultiPage, else by its top-level containers.
 const hasPanels=(node:LayoutNode):boolean=>node.kind==='panels'||node.children.some(hasPanels);
 const rootContainers=(nodes:LayoutNode[]):number=>{
  let count=0;
  const walk=(node:LayoutNode):void=>{
   if(node.kind==='component'){if(baseOf(node.component)==='container')count++;return;}
   node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return count;
 };
 const mode:'tabs'|'containers'|'none'=trees.some(hasPanels)?'tabs'
  :rootContainers(trees)>0?'containers':'none';

 /** The name a tab, or a container, is given: from its own name in the design. */
 const nameOf=(component:PageComponentLike):string=>{
  const id=componentId(component);
  return pascalOf(input.classes?.get(id)||names.get(id)||'Area');
 };
 const tabLabel=(component:PageComponentLike):string=>{
  const full=nameOf(component);
  const noPrefix=full.replace(/^Tab(?=[A-Z0-9])/,'');
  const noSuffix=noPrefix.replace(/Tab$/,'');
  return noSuffix||noPrefix||full;
 };

 type Build={pieces:Piece[];dirOf:Map<string,string>;areas:AreaPlan[];imported:Map<string,string>};
 /** One full pass over the page; `split` names the pieces that are cut into parts. */
 const build=(split:ReadonlySet<string>):Build=>{
  const used=new Set<string>([input.componentName]);
  const imported=new Map<string,string>();
  const pieces:Piece[]=[];
  const dirOf=new Map<string,string>();
  const areas:AreaPlan[]=[];
  const pageArea:AreaPlan={dir:'',name:input.pageName,actionsHook:'use'+input.pageName+'Actions',kind:'page'};
  areas.push(pageArea);
  const root:Piece={kind:'page',dir:'',name:input.componentName,area:pageArea,lines:[],ids:[],children:[]};
  pieces.push(root);
  const newArea=(name:string,kind:'tab'|'container'):AreaPlan=>{
   const area:AreaPlan={dir:name,name,actionsHook:'use'+name+'Actions',kind};
   areas.push(area);
   return area;
  };
  const newPiece=(kind:Piece['kind'],name:string,area:AreaPlan,parent:Piece,self?:LayoutNode):Piece=>{
   const piece:Piece={kind,dir:area.dir,name,area,lines:[],ids:[],children:[],parent,
    ...(self?{self}:{})};
   pieces.push(piece);
   parent.children.push(piece);
   return piece;
  };
  const tag=(piece:Piece,node:LayoutNode,indent:string,depth:number,own:Piece):string[]=>{
   void piece;void node;void indent;void depth;void own;
   return [];
  };
  void tag;
  /** One node as lines, drawn into `piece`. `depth` is how many components hold it in this file. */
  const render=(node:LayoutNode,indent:string,piece:Piece,depth:number):string[]=>{
   const before=piece.ids.length;
   const lines=draw(node,indent,piece,depth);
   // A long file is cut where a block is big enough to be a file of its own.
   if(split.has(piece.name)&&node!==piece.self&&lines.length>=PART_MIN&&lines.length<=MAX_SECTION
    &&node.kind!=='panels'){
    const base=piece.kind==='part'?piece.name.replace(/Part\d+$/,''):piece.name;
    const part=newPiece('part',uniqueName(base+'Part',used),piece.area,piece);
    part.ids=piece.ids.splice(before);
    part.lines=dedent(lines);
    return [indent+'<'+part.name+' @@'+part.name+'@@ />'];
   }
   return lines;
  };
  const dedent=(lines:string[]):string[]=>{
   const indents=lines.filter(line=>line.trim()).map(line=>/^ */.exec(line)![0].length);
   const least=indents.length?Math.min(...indents):0;
   return lines.map(line=>line.trim()?'      '+line.slice(least):line);
  };
  const draw=(node:LayoutNode,indent:string,piece:Piece,depth:number):string[]=>{
   if(node.kind==='component'){
    const id=componentId(node.component);
    const base=baseOf(node.component);
    const isSelf=piece.self===node;
    // A top-level container (no MultiPage), or a container directly in a tab, is a file.
    if(!isSelf&&base==='container'
     &&((mode==='containers'&&piece.kind==='page'&&depth===0)||(piece.kind==='tab'&&depth===1))){
     const label=nameOf(node.component);
     if(piece.kind==='page'){
      const name=uniqueName(label,used);
      const child=newPiece('container',name,newArea(name,'container'),piece,node);
      return [indent+'<'+child.name+' @@'+child.name+'@@ />'];
     }
     const child=newPiece('container',uniqueName(label,used),piece.area,piece,node);
     return [indent+'<'+child.name+' @@'+child.name+'@@ />'];
    }
    const name=input.classes?.get(id)||node.name||names.get(id)||'';
    const bindings=input.bindings.get(id)??empty;
    const jsx=name?input.wiring.renderComponent(node.component,name,
     node.children.flatMap(child=>render(child,indent+'  ',piece,depth+1)).join('\n'),bindings):'';
    // A component A cannot render yet is left out, never written as broken JSX.
    const tagName=/^\s*<([A-Za-z][A-Za-z0-9_]*)/.exec(jsx)?.[1]??'';
    if(!jsx.trim()||!tagName)return [];
    // A component with a visibility or filter formula is drawn only while it holds.
    const condition=bindings.props.visible;
    // ONE file per type: every Button on the page imports the same components/Button.tsx.
    imported.set(tagName,componentsPath+'/'+tagName);
    piece.ids.push(id);
    if(condition)return pad('{('+condition+') && (\n'+jsx.split('\n').map(line=>'  '+line).join('\n')+'\n)}',indent);
    return pad(jsx,indent);
   }
   if(node.kind==='panels'){
    // The tabs of a MultiPage: each is a folder of its own, drawn one at a time.
    if(mode==='tabs'&&piece.kind==='page'){
     return node.children.flatMap(child=>{
      if(child.kind!=='component')return render(child,indent,piece,depth);
      const label=uniqueName(tabLabel(child.component),used);
      const area=newArea(label,'tab');
      const tab=newPiece('tab',label+'Tab',area,piece,child);
      used.add(tab.name);
      return [indent+'<'+tab.name+' @@'+tab.name+'@@ />'];
     });
    }
    return node.children.flatMap(child=>render(child,indent,piece,depth));
   }
   // The designed canvas: its boxes keep their own place, with no wrapper between them.
   if(node.kind==='canvas')return node.children.flatMap(child=>render(child,indent,piece,depth));
   const children=node.children.flatMap(child=>render(child,
    node.kind==='overlay'?indent+'    ':indent+'  ',piece,depth));
   if(!children.length)return [];
   // Absolute only for what sits on top of the page: an overlay, never a flow element.
   if(node.kind==='overlay')
    return [indent+'<div className="layout-overlay">',...children,indent+'</div>'];
   const gap=node.gap===undefined?'':' style={{ gap: '+String(node.gap)+' }}';
   return [indent+'<div className="layout-'+(node.kind==='row'?'row':'column')+'"'+gap+'>',
    ...children,indent+'</div>'];
  };
  // The page's own tree first; the pieces it delegates are drawn after, each in its own file.
  root.lines=trees.flatMap(node=>render(node,'      ',root,0));
  for(let at=1;at<pieces.length;at++){
   const piece=pieces[at]!;
   if(piece.lines.length)continue;
   piece.lines=piece.self?render(piece.self,'      ',piece,0):[];
  }
  for(const piece of pieces)for(const id of piece.ids)dirOf.set(id,piece.dir);
  return {pieces,dirOf,areas,imported};
 };

 let split=new Set<string>();
 let built=build(split);
 for(let pass=0;pass<4;pass++){
  const long=built.pieces.filter(piece=>piece.lines.length>MAX_BODY&&!split.has(piece.name));
  if(!long.length)break;
  split=new Set([...split,...long.map(piece=>piece.name)]);
  built=build(split);
 }
 const {pieces,imported,dirOf,areas}=built;

 /* ---------- one file per piece ---------- */
 const hooks=input.hooks??[];
 const readsName=(text:string,name:string):boolean=>
  new RegExp('(?<![\\w$.])'+name.replace(/[$]/g,'\\$&')+'(?![\\w$])').test(text);
 const fills=new Map<string,string>();
 const needsState=new Map<string,boolean>();
 const files:WiredFile[]=[];
 const fileOf=(piece:Piece):string=>(piece.dir?piece.dir+'/':'')+(piece.kind==='page'?
  input.componentName:piece.name)+'.tsx';
 const stateType=input.state?.type;
 const finalize=(piece:Piece):void=>{
  for(const child of piece.children)finalize(child);
  // A server total a prop reads (SUMIFS over a whole Object) is the app's current totals.
  const lines=piece.lines.map(line=>line.replace(/ @@([A-Za-z0-9_]+)@@/g,
   (_m:string,name:string)=>fills.get(name)?' '+fills.get(name):'').replace(/\btotalAt\(ctx\.totals,\s*(\d+)\)/g,'Number(totalAt(totalsNow(), $1))')
   .replace(/\bctx\.totals\b/g,'totalsNow()'));
  const text=lines.join('\n');
  const own=new Set(piece.ids);
  const myHooks=hooks.filter(hook=>hook.componentIds.some(id=>own.has(id)));
  const usesActions=/(?<![\w$.])actions\./.test(text);
  // A tab reads its own data when it is opened: its sources are read then, never at page open.
  const usesTabData=piece.kind==='tab'&&Boolean(input.data)&&Boolean(stateType);
  const usesState=piece.kind==='page'?Boolean(input.state)
   :readsName(text,'state')||usesActions||usesTabData||myHooks.some(hook=>hook.usesState);
  const usesSession=/(?<![\w$.])session\./.test(text);
  const reads=(input.reads??[]).filter(read=>readsName(text,read.local));
  needsState.set(piece.name,usesState);
  fills.set(piece.name,usesState?'state={state}':'');
  const helperImports=(input.helpers??[])
   .filter(name=>new RegExp('(?<![\\w$.])'+name+'\\s*\\(').test(text));
  const tags=[...imported.keys()].filter(item=>new RegExp('<'+item+'[\\s/>]').test(text));
  // A path written for the page's folder, read from this piece's.
  const here=(path:string):string=>piece.dir?down(path):path;
  const dataHere=piece.dir?down(dataFile):dataFile;
  const libHere=piece.dir?down(dataFile.replace(/data$/,'lib/formulas')):dataFile.replace(/data$/,'lib/formulas');
  // The app's own data functions a formula calls (is a connection made, who is signed in).
  const dataCalls=DATA_FUNCTIONS.filter(name=>new RegExp('(?<![\\w$.])'+name+'\\s*\\(').test(text));
  const dataNames=[...(reads.length?['useRows']:[]),...(usesSession?['useSession']:[]),...dataCalls];
  const pathOf=(child:typeof piece.children[number])=>'./'+(child.dir!==piece.dir&&child.dir.startsWith(piece.dir)
   ?child.dir.slice(piece.dir.length).replace(/^\//,'')+'/':'')+child.name;
  // A MultiPage draws only its open tab, so each tab is its own file, loaded when it is
  // first opened (and quietly a moment after the page, so a tap never waits for it).
  const tabs=piece.kind==='page'?piece.children.filter(child=>child.kind==='tab'):[];
  const childImports=[
   ...piece.children.filter(child=>!tabs.includes(child)).map(child=>importedModule(child.name,pathOf(child))),
   ...(tabs.length?["import { lazy } from 'react';",'',
    '/** Each tab\'s file: loaded when the tab first opens, or soon after this page. */',
    'const tabFiles = [',...tabs.map(child=>'  () => import('+q(pathOf(child))+'),'),'];',
    ...tabs.map((child,index)=>'const '+child.name+' = lazy(tabFiles['+index+']!);'),
    'window.setTimeout(() => { for (const load of tabFiles) void load().catch(() => {}); }, 2000);']:[])];
  const header=[
   '/**',
   piece.kind==='page'?' * This screen: the layout comes from the design, the components from ../components.'
    :piece.kind==='tab'?' * One tab of this screen: its layout, and the files of its areas next to it.'
    :piece.kind==='container'?' * One area of this screen: its layout, with its hooks and actions next to it.'
    :' * One block of this screen, in a file of its own.',
   ' * Its values, its rows and its actions come from its own files.',
   ' */',''];
  const imports:string[]=[];
  if(piece.kind==='page'){
   if(input.state)imports.push(importedModule('{ '+input.state.hook+' }',input.state.path));
   if(input.data)imports.push(importedModule('{ '+input.data.hook+' }',input.data.path));
  }else if(usesState&&stateType&&input.state){
   imports.push('import type { '+stateType+' } from '+q(here(input.state.path))+';');
  }
  if(usesActions)imports.push(importedModule('{ '+piece.area.actionsHook+' }',
   './'+piece.area.actionsHook));
  if(usesTabData&&input.data)imports.push(importedModule('{ useTabData }',here(input.data.path)));
  for(const hook of myHooks)imports.push(importedModule('{ '+hook.hook+' }','./'+hook.hook));
  if(helperImports.length)imports.push('import { '+helperImports.join(', ')+' } from '+q(libHere)+';');
  if(dataNames.length)imports.push('import { '+[...new Set(dataNames)].join(', ')
   +' } from '+q(dataHere)+';');
  if(reads.length)imports.push('import type { '+[...new Set(reads.map(read=>read.type))].join(', ')+' } from '+q(dataHere)+';');
  for(const item of tags)imports.push(importedModule(item,piece.dir?down(imported.get(item)!):imported.get(item)!));
  imports.push(...childImports);
  if(piece.kind==='page')imports.push(importedFile('./'+input.cssFile));
  const props=piece.kind!=='page'&&usesState&&stateType?'{ state }: { state: '+stateType+' }':'';
  const body:string[]=[];
  if(piece.kind==='page'&&input.state)body.push('  const state = '+input.state.hook+'();');
  // The page's values go to its reads: a source filtered on one is read again when it changes.
  if(piece.kind==='page'&&input.data)body.push('  const data = '+input.data.hook+'('
   +(input.state?'state.page.values':'')+');');
  // A tab's own reads: made when the tab is opened, not when the page is.
  if(usesTabData)body.push('  const tabData = useTabData('+q(piece.dir)+', state.page.values);');
  if(usesActions)body.push('  const actions = '+piece.area.actionsHook+'(state);');
  if(usesSession)body.push('  const session = useSession();');
  for(const read of reads)body.push('  const '+read.local+' = useRows<'+read.type+'>('+q(read.object)+');');
  for(const hook of myHooks)body.push('  const '+hook.variable+' = '+hook.hook+'('
   +(hook.usesState?'state':'')+');');
  const content=[...header,...imports,'',
   'export default function '+piece.name+'('+props+') {',...body,
   '  return (',
   piece.kind==='page'?'    <div className='+q('page-'+input.pageApi.replace(/[^A-Za-z0-9_-]+/g,'_'))+'>':'    <>',
   // A failed read is shown where it happened; the rest of the page still draws.
   ...(piece.kind==='page'?['      {data.error ? (',
    '        <p className="page-data-error" role="alert">{data.error}</p>',
    '      ) : null}']:[]),
   ...(usesTabData?['      {tabData.error ? (',
    '        <p className="page-data-error" role="alert">{tabData.error}</p>',
    '      ) : null}']:[]),
   ...lines,
   piece.kind==='page'?'    </div>':'    </>',
   '  );','}',''].join('\n');
  files.push({path:fileOf(piece),content});
 };
 finalize(pieces[0]!);
 const page=files.find(file=>file.path===fileOf(pieces[0]!))!;
 return {page:page.content,files:files.filter(file=>file!==page),areas,dirOf};
}
