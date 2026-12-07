/**
 * The converter's plain output: one React + TypeScript app, with no framework package.
 *
 *   package.json  index.html  main.tsx  App.tsx (router)  data.ts  models.ts  theme.css
 *   components/<Type>.tsx  server/runtime.ts
 *   pages/<page>/page.tsx  page.css  page.logic.ts  page.server.ts
 *
 * A page with more than one layout (Desktop, Tablet, Mobile, Custom) gets one folder per
 * layout and a page.tsx that picks the one that fits the screen width. A variant with no
 * components at all (login on Desktop/Mobile/Tablet, billing_mp on Desktop, customer_edit
 * on Desktop) is written from the page's Custom variant, or as a full page with a header
 * and no components: it is never skipped, so the app has every page of the app.
 *
 * The components and the layout (`components/index.ts`) and the page logic and the server
 * runtime (`pageLogic.ts`) are imported statically, so the build compiles and ships them with
 * this file: there is exactly one converter path and no fallback. Whatever writes a file, the
 * app is cleaned on the way out (appFiles.cleanGeneratedFiles): no builder header, no builder
 * vocabulary, no `data-library-component-id`.
 */
import type {PageCode} from '../code/pageCode.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {propsOf} from '../source/generatePageCss.js';
import {appFiles,cleanGeneratedFiles,type AppFile,type AppPage} from './appFiles.js';
import {renderWiredPage} from './pageFiles.js';
import {pageServerSource} from './serverActions.js';
import {componentNames,namedComponents} from './naming.js';
import {modelTypes} from './models.js';
import type {AppObject,StandaloneWiring} from './contract.js';
import {componentTemplates,renderComponent,layoutTree,absoluteRules,themeCss,componentClassName,pageLookCss}
 from './components/index.js';
import {pageLogicSource,sharedServerSource} from './pageLogic.js';
import {emitHooks,numbers} from './emit/hooks.js';
import {emitState} from './emit/state.js';
import {emitActions} from './emit/actions.js';
import {formulasLibrarySource} from './helpers.js';

/** `smart_till_till` -> `SmartTillTill`: the page part of its hook names. */
const pascalName=(name:string):string=>String(name??'')
 .replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>next?next.toUpperCase():'')
 .replace(/^([a-z])/,(letter)=>letter.toUpperCase());

export type StandalonePageInput={
 apiName:string;
 variant:string;
 page:{components:PageComponentLike[]}&Record<string,unknown>;
 pageCode:PageCode;
 /** What reading this screen back from its page code reported. */
 issues?:string[];
};
export type StandaloneApp={files:AppFile[];issues:string[];
 /** Pages written from another variant, with no components, or in several layouts. */
 notes:string[]};

const hasComponents=(page:StandalonePageInput['page']|undefined):boolean=>
 page!==undefined&&Array.isArray(page.components)&&page.components.length>0;
const labelOf=(page:StandalonePageInput['page']|undefined):string=>{
 const label=page?.label;
 return typeof label==='string'&&label.trim()?label.trim():'';
};
/** "Mobile" -> "mobile": the folder of one layout of a page. */
const slugOf=(variant:string):string=>
 String(variant??'').toLowerCase().replace(/[^a-z0-9_-]+/g,'_')||'screen';
const camel=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'');
 return /^[A-Za-z_]/.test(clean)?clean:'page'+clean;
};
/** The file a page keeps its folder under: its own API name, safe for a path. */
const folderOf=(apiName:string):string=>apiName.replace(/[^A-Za-z0-9_-]+/g,'_');

/** The width bands, each with the layouts it prefers (the first the page has wins). */
const BANDS:ReadonlyArray<{max:number;prefer:readonly string[]}>= [
 {max:768,prefer:['Mobile','Tablet','Custom','Desktop']},
 {max:1024,prefer:['Tablet','Desktop','Custom','Mobile']},
 {max:Number.POSITIVE_INFINITY,prefer:['Desktop','Custom','Tablet','Mobile']},
];

/** pages/<page>/page.tsx: the screen that fits the window, kept up to date on resize. */
function switcher(apiName:string,title:string,screens:ReadonlyArray<{variant:string;slug:string}>):string{
 const picks=BANDS.map(band=>band.prefer.find(variant=>screens.some(screen=>screen.variant===variant))
  ??screens[0]!.variant);
 const imports=[...new Set(picks)].map(variant=>{
  const screen=screens.find(item=>item.variant===variant)!;
  return "import "+variant+" from './"+screen.slug+"/page';";
 });
 const body:string[]=[];
 for(let index=0;index<picks.length-1;index++){
  if(picks[index]===picks[index+1])continue;
  body.push('  if (width < '+BANDS[index]!.max+') return <'+picks[index]!+' />;');
 }
 body.push('  return <'+picks.at(-1)!+' />;');
 return [...imports,'', '/** '+title.replace(/\*\//g,'')+': the screen that fits this width. */',
  'export default function '+camel(apiName).charAt(0).toUpperCase()+camel(apiName).slice(1)+'Page() {',
  '  const width = useScreenWidth();',
  ...body,
  '}',''].join('\n');
}

/** The converter's two halves, wired in by static import: components and page logic. */
const wiring:StandaloneWiring={componentTemplates,renderComponent,layoutTree,themeCss,
 componentClassName,pageLookCss,pageLogicSource,sharedServerSource};

/** The longest stylesheet a page writes before it is split by rule. */
const MAX_CSS=400;

/** page.css of a page A laid out: the frame only, the components bring their own look. */
const layoutCss=(pageClass:string):string=>['/* The frame of this screen: a column of rows, a row of columns. */',
 '/* Only what sits on top of the page (an overlay) is absolutely placed. */',
 '.'+'page-'+pageClass+' { display: flex; flex-direction: column; gap: 8px; padding: 12px; }',
 '.layout-row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }',
 '.layout-column { display: flex; flex-direction: column; gap: 8px; }',
 '.layout-overlay { position: absolute; inset: 0; pointer-events: none; }',
 '.layout-overlay > * { pointer-events: auto; }',''].join('\n');

export function generateStandaloneApp(input:{appApi:string;title?:string;pages:StandalonePageInput[];
 /** The Objects' fields, so a number stays a number in the plain code. */
 objects?:ReadonlyArray<AppObject>;
 /** The tenant's brand, for theme.css (A decides the variables). */
 tenantBrand?:Record<string,string>;
}):StandaloneApp{
 const issues:string[]=[],notes:string[]=[];
 // One page per folder: every layout it has, never twice.
 const byPage=new Map<string,StandalonePageInput[]>();
 for(const page of input.pages){
  const apiName=String(page.apiName??'').trim();
  if(!apiName)continue;
  const list=byPage.get(apiName)??[];
  if(!list.some(item=>item.variant===page.variant))list.push({...page,apiName});
  byPage.set(apiName,list);
 }
 // The app's models once (models.ts): every page's rows are typed by them.
 const models=modelTypes(input.objects??[]);
 // The component types the pages use: one component file each, however many pages use it.
 const usedTypes=new Set<string>();
 const files:AppFile[]=[];
 const pages:AppPage[]=[];
 let screenSwitcher=false;
 // A page that pairs a screen needs the pairing box mounted in App.tsx.
 let pairScreens=false;
 /** One layout of one page: its files, from the components and the page logic. Its folder is one deeper when a page has several layouts. */
 const generate=(apiName:string,page:StandalonePageInput,deeper=false)=>{
  const dataPath=deeper?'../../../data':'../../data';
  const folder=folderOf(apiName);
   const raw=(Array.isArray(page.page?.components)?page.page.components:[])
   .filter((component):component is PageComponentLike=>Boolean(component)&&typeof component==='object');
  const components=namedComponents(raw);
  // One component file per type (Button, Table), however many components of it a page has.
  for(const component of components)usedTypes.add(String(component.type??''));
  // B is given the same names the page and its classes use: one name per component.
  const names=componentNames(components);
  // The class a component is drawn with is the design's own name (the CSS the page came with
  // selects it), and the name the converter gave it only when the design gave none.
  const saved=new Map<string,string>();
  for(const component of raw){
   const value=propsOf(component).navigatorName;
   if(typeof value==='string'&&value.trim()&&!saved.has(String((component as {id?:unknown}).id??'')))
    saved.set(String((component as {id?:unknown}).id??''),value.trim());
  }
  const classes=new Map<PageComponentLike,string>(),classOf=new Map<string,string>();
  for(const component of components){
   const id=String((component as {id?:unknown}).id??'');
   const name=saved.get(id)||names.get(id)||'';
   const className=wiring.componentClassName(name);
   classes.set(component,className);
   classOf.set(id,className);
  }
  const logic=wiring.pageLogicSource({page:apiName,components,pageCode:page.pageCode,names,
   models:models.index,objects:input.objects,dataPath});
  // The new path: one hook per component that draws records (a type at a time).
  const logicStateName=String(logic.state?.path??'').split('/').pop()?.replace(/\.ts$/,'')??'';
  const stateValues=logic.stateValues??[];
  // A page value a hook's formula reads is the typed value the state keeps, never a bag entry.
  const stateFor=(reference:string):string|undefined=>{
   const found=stateValues.find(value=>value.component+'.'+value.property===reference);
   return found?'state.'+found.variable:undefined;
  };
  const hooks=emitHooks({components,models:models.index,dataPath,names,classes,
   criteriaOf:()=>({}),stateFor,...(logicStateName?{stateType:pascalName(logicStateName.replace(/\.state$/,''))
    +'State',statePath:'../'+logicStateName}:{})});
  for(const [id,extra] of hooks.bindings){
   const existing=logic.bindings.get(id);
   if(existing)Object.assign(existing.props,extra.props);
   else logic.bindings.set(id,extra);
  }
  // The new path: the values the page keeps, as typed state.
  const state={file:logic.state?{path:logic.state.path,content:logic.state.content}:null,
   values:stateValues};
  // Every page value a binding names is the typed state of the page, never a bag entry.
  for(const item of state.values){
   const key='ctx.page.values['+JSON.stringify(item.component+'.'+item.property)+']';
   for(const [id,binding] of logic.bindings)
    for(const [name,expr] of Object.entries(binding.props))
     logic.bindings.get(id)!.props[name]=String(expr).split(key).join('state.'+item.variable);
  }
  // A page value a formula adds up is read as a number where the arithmetic asks for one.
  for(const binding of logic.bindings.values())
   for(const name of Object.keys(binding.props))
    binding.props[name]=numbers(String(binding.props[name]));
  const fileName=String(state.file?.path??'').replace(/\.ts$/,'');
  const baseName=(fileName.split('/').pop()??'').split('.')[0]??'';
  const stateHook=fileName?{hook:'use'+pascalName(baseName)+'Values',
   path:'./'+fileName}:undefined;
  // The new path: the actions, one function per event, over the page's state.
  const actions=emitActions({page:apiName,dataPath,
   stateType:pascalName(baseName)+'State',statePath:'./'+baseName+'.state',
   models:models.index,handlers:logic.handlers??[]});
  if(actions){
   for(const handler of logic.handlers??[]){
    const key=handler.name.replace(/^handle/,'')||handler.name;
    // The page calls the action, not a handler that takes the page's context.
    for(const binding of logic.bindings.values())
     for(const [name,expr] of Object.entries(binding.handlers)){
      const called=String(expr).split('handle'+key+'(ctx, go)').join('actions.'+key+'()');
      binding.handlers[name]=called;
     }
   }
  }
  // The helpers of every page are the app's lib/formulas.ts, written once.
  for(const name of logic.helpers??[])helperNames.add(name);
  // A value the page draws once (a total over the page's own rows, a label over its record)
  // reads the page's rows, not a context: the page keeps them in a typed read of its own.
  const readObjects=new Set<string>(logic.reads??[]);
  const readLocal=(object:string):string=>{
   const clean=String(object).replace(/[^A-Za-z0-9]+(.)?/g,
    (_match,next:string|undefined)=>next?next.toUpperCase():'');
   const given=/^[A-Za-z_]/.test(clean)?clean:'rows';
   return given.charAt(0).toLowerCase()+given.slice(1);
  };
  let pageUsesSession=false;
  for(const binding of logic.bindings.values())
   for(const [name,expr] of Object.entries(binding.props)){
    let text=String(expr);
    text=text.replace(/\(?(?:ctx\.)?rows\["([^"]+)"\](?:\s*\?\?\s*\[\])?\)?/g,
     (_match:string,object:string)=>{readObjects.add(object);return readLocal(object);});
    if(/ctx\.|\brows\[/.test(text)){
     if(/ctx\.(sessionId|user|company|tenantId|permissions)/.test(text))pageUsesSession=true;
     text=text.replace(/ctx\.(sessionId|user|company|tenantId|permissions)/g,'session.$1');
    }
    binding.props[name]=text;
   }
  const pageReads=[...readObjects].map(object=>({local:readLocal(object),type:'Row',
   object}));
  // Every value, row read and handler the page draws now lives in its own files.
  const keepLogic=false;
  const wired:Array<{path:string;content:string}>=[]; 
  const wiredPage=renderWiredPage({pageApi:apiName,pageClass:folder,
   components,classes:classOf,wiring,bindings:logic.bindings,logic:keepLogic?logic.logic:'',hooks:hooks.calls,
   helpers:logic.helpers??[],reads:pageReads,usesSession:pageUsesSession,state:stateHook,...(actions?{actions:{hook:'use'+pascalName(baseName)+'Actions',
    path:'./'+baseName+'.actions'}}:{}),dataPath});
  wired.push({path:'page.tsx',content:wiredPage.page});
  // A long screen's blocks, each in its own file next to page.tsx.
  for(const file of wiredPage.files)wired.push(file);
  if(state.file)wired.push(state.file);
  if(actions)wired.push({path:actions.path,content:actions.content});
  if(keepLogic)wired.push({path:'page.logic.ts',content:logic.logic});
  for(const file of hooks.files)wired.push(file);
  const looks=wiring.pageLookCss(components,classes);
  // What floats on the page (a popup, a dock) keeps its own place, in its own class.
  const placed=absoluteRules(layoutTree(components),classes);
  const sheet=[layoutCss(folder),placed.join('\n'),looks].filter(text=>text.trim()).join('\n');
  // A long stylesheet is split by rule: page.css imports the rest, so no file is a wall.
  const sheetLines=sheet.split('\n');
  if(sheetLines.length>MAX_CSS){
   const chunks:string[][]=[];
   for(let index=0;index<sheetLines.length;index+=MAX_CSS)
    chunks.push(sheetLines.slice(index,index+MAX_CSS));
   const rest=chunks.slice(1).map((_chunk,index)=>'page-look-'+(index+2)+'.css');
   wired.push({path:'page.css',content:[...rest.map(file=>'@import "./'+file+'";'),
    ...chunks[0]!].join('\n')});
   rest.forEach((file,index)=>wired.push({path:file,content:chunks[index+1]!.join('\n')}));
  }else wired.push({path:'page.css',content:sheet});
  return {files:wired,issues:[...(logic.issues??[]),...hooks.issues],navigates:false,
   serverEntries:logic.serverActions};
 };
 const helperNames=new Set<string>();
 for(const [apiName,list] of byPage){
  const folder=folderOf(apiName);
  const layouts=list.filter(page=>hasComponents(page.page));
  const title=labelOf((layouts[0]??list[0])!.page)||apiName;
  let navigates=false;
  // The page's data actions, from every layout, become its ONE page.server.ts.
  const serverEntries:Array<{key:string;code:string}>=[]; 
  for(const page of layouts){
   const generated=generate(apiName,page,layouts.length>1);
   serverEntries.push(...generated.serverEntries);
   for(const issue of page.issues??[])issues.push(apiName+' ('+page.variant+'): '+issue);
   if(layouts.length>1){
    const base='pages/'+folder+'/'+slugOf(page.variant)+'/';
    for(const file of generated.files)files.push({path:base+file.path,content:file.content});
   }else{
    for(const file of generated.files)files.push({path:'pages/'+folder+'/'+file.path,content:file.content});
   }
   for(const issue of generated.issues)issues.push(apiName+' ('+page.variant+'): '+issue);
   navigates=navigates||generated.navigates;
   // PAIRDISPLAY and PAIRGUEST both open the same pairing box (pairScreens.tsx).
   pairScreens=pairScreens||generated.files.some(file=>file.content.includes('pairDisplay(')
    ||file.content.includes('pairGuest('));
  }
  if(!layouts.length){
   const chosen=list.find(page=>page.variant==='Custom')??list[0]!;
   notes.push(apiName+': '+chosen.variant+' has no components; written as a full empty page');
   const generated=generate(apiName,chosen);
   serverEntries.push(...generated.serverEntries);
   for(const issue of chosen.issues??[])issues.push(apiName+' ('+chosen.variant+'): '+issue);
   for(const file of generated.files)files.push({path:'pages/'+folder+'/'+file.path,content:file.content});
   for(const issue of generated.issues)issues.push(apiName+' ('+chosen.variant+'): '+issue);
   navigates=navigates||generated.navigates;
  }
  // The page's server module: one call per data action, one transaction (no imports at all).
  if(serverEntries.length){
   const source=pageServerSource({pageApi:apiName,entries:serverEntries});
   if(source)files.push({path:'pages/'+folder+'/page.server.ts',content:source});
  }
  // A layout with no components is still read, so its formulas are checked too.
  for(const page of list){
   if(layouts.includes(page))continue;
   if(!layouts.length&&page===list[0])continue;
   for(const issue of page.issues??[])issues.push(apiName+' ('+page.variant+'): '+issue);
   for(const issue of generate(apiName,page).issues)issues.push(apiName+' ('+page.variant+'): '+issue);
  }
  if(layouts.length>1){
   screenSwitcher=true;
   files.push({path:'pages/'+folder+'/page.tsx',content:'/** The page\'s layouts: the width picks one. */\n'
    +'import { useScreenWidth } from '+JSON.stringify('../../useScreenWidth')+';\n'
    +switcher(apiName,title,layouts.map(page=>({variant:page.variant,slug:slugOf(page.variant)})))});
   notes.push(apiName+': '+layouts.map(page=>page.variant).join(', ')
    +' written; the width picks the screen');
  }else if(layouts.length===1&&list.length>1){
   notes.push(apiName+': one layout ('+layouts[0]!.variant+'); '
    +list.filter(page=>page!==layouts[0]).map(page=>page.variant).join(', ')
    +' read for its formulas only');
  }
  pages.push({apiName,folder,title,navigates});
 }
 // PRINT(template, …) names a page of the app: say so when the download has no such page.
 const printed=new Set<string>();
 for(const file of files){
  if(!file.path.startsWith('pages/'))continue;
  for(const match of file.content.matchAll(/printTemplate\(\s*(["'])([^"']+)\1/g))printed.add(match[2]!);
 }
 for(const name of [...printed].sort())
  if(!byPage.has(name))
   issues.push('PRINT '+name+': no page of that name is in the file, so it cannot print');
 if(printed.size)notes.push('print pages used: '+[...printed].sort().join(', '));
 // A and B's own files: the components once, the theme once, the server runtime once.
 const components=usedTypes.size?wiring.componentTemplates(usedTypes):[];
 const theme=wiring.themeCss(input.tenantBrand??{});
 files.unshift(...components);
 files.push({path:'models.ts',content:models.source});
 // The Objects' types, in their own files when there are many of them.
 for(const file of models.files)files.push(file);
 if(helperNames.size)files.push({path:'lib/formulas.ts',
  content:formulasLibrarySource(helperNames)});
 files.push({path:'server/runtime.ts',content:wiring.sharedServerSource()});
 files.unshift(...appFiles({appApi:input.appApi,title:input.title??input.appApi,pages,
  screenSwitcher,pairScreens,...(theme?{themeCss:theme}:{})}));
 if(components.length)notes.push('components written once, by type: '+components.length);
 return {files:cleanGeneratedFiles(files),issues,notes};
}
