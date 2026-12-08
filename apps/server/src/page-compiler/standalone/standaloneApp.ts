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
import {componentId,propsOf} from '../source/generatePageCss.js';
import {appFiles,cleanGeneratedFiles,type AppFile,type AppPage} from './appFiles.js';
import {renderWiredPage} from './pageFiles.js';
import {pageServerSource} from './serverActions.js';
import {componentNames,namedComponents} from './naming.js';
import {modelTypes} from './models.js';
import type {AppObject,StandaloneWiring} from './contract.js';
import {componentTemplates,definitionOfComponent,effectiveType,renderComponent,layoutTree,absoluteRules,themeCss,componentClassName,pageLookCss}
 from './components/index.js';
import {pageLogicSource,sharedServerSource} from './pageLogic.js';
import {emitHooks,numbers} from './emit/hooks.js';
import {placeBindings,type BindingReport} from './bindingGate.js';
import {emitPageData,mergeSources} from './emit/data.js';
import {pageKindOf,pageLocation,rerootImports,rootFrom,type PageLocation} from './emit/areas.js';
import {compilePage} from '../compilePage.js';
import {emitActions} from './emit/actions.js';
import {formulasLibrarySource} from './helpers.js';

const dirnameOf=(path:string):string=>path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';

export type StandalonePageInput={
 apiName:string;
 variant:string;
 page:{components:PageComponentLike[]}&Record<string,unknown>;
 pageCode:PageCode;
 /** What reading this screen back from its page code reported. */
 issues?:string[];
};
export type StandaloneApp={files:AppFile[];issues:string[];
 /** Per page: the bindings its builder components carry, and how many reached the output. */
 bindings:BindingReport[];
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
/** The file a page keeps its folder under: its own API name, safe for a path. */
const folderOf=(apiName:string):string=>apiName.replace(/[^A-Za-z0-9_-]+/g,'_');

/** The width bands, each with the layouts it prefers (the first the page has wins). */
const BANDS:ReadonlyArray<{max:number;prefer:readonly string[]}>= [
 {max:768,prefer:['Mobile','Tablet','Custom','Desktop']},
 {max:1024,prefer:['Tablet','Desktop','Custom','Mobile']},
 {max:Number.POSITIVE_INFINITY,prefer:['Desktop','Custom','Tablet','Mobile']},
];

/** The page's own file when it has several layouts: the screen that fits the window. */
function switcher(loc:PageLocation,title:string,screens:ReadonlyArray<{variant:string;slug:string}>):string{
 const picks=BANDS.map(band=>band.prefer.find(variant=>screens.some(screen=>screen.variant===variant))
  ??screens[0]!.variant);
 const from=loc.file.slice(0,loc.file.lastIndexOf('/'));
 const imports=[...new Set(picks)].map(variant=>{
  const screen=screens.find(item=>item.variant===variant)!;
  return "import "+variant+" from "+JSON.stringify('./'+(loc.dir===from?'':loc.dir.slice(from.length+1)+'/')+screen.slug+'/'+loc.component)+";";
 });
 const body:string[]=[];
 for(let index=0;index<picks.length-1;index++){
  if(picks[index]===picks[index+1])continue;
  body.push('  if (width < '+BANDS[index]!.max+') return <'+picks[index]!+' />;');
 }
 body.push('  return <'+picks.at(-1)!+' />;');
 return [...imports,'', '/** '+title.replace(/\*\//g,'')+': the screen that fits this width. */',
  'export default function '+loc.component+'() {',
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
 const reports:BindingReport[]=[];
 const pages:AppPage[]=[];
 let screenSwitcher=false;
 // A page that pairs a screen needs the pairing box mounted in App.tsx.
 let pairScreens=false;
 /**
  * One layout of one page: its files, each with its path from the app's root. `where.dir` is
  * the layout's own folder (one deeper when a page has several layouts).
  */
 const generate=(apiName:string,page:StandalonePageInput,where:{loc:PageLocation;dir:string})=>{
  const {loc,dir}=where;
  const rootPath=rootFrom(dir);
  const dataPath=rootPath+'data';
  const folder=folderOf(apiName);
   const raw=(Array.isArray(page.page?.components)?page.page.components:[])
   .filter((component):component is PageComponentLike=>Boolean(component)&&typeof component==='object');
  const components=namedComponents(raw);
  // One component file per type (Button, Table), however many components of it a page has.
  for(const component of components)usedTypes.add(effectiveType(component));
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
  // The page's values: `use<PageName>State.ts`, and the type its hook returns.
  const stateBase=String(logic.state?.path??'').replace(/\.ts$/,'');
  const stateType=stateBase?stateBase.replace(/^use/,''):'';
  const stateValues=logic.stateValues??[];
  // A page value a hook's formula reads is the typed value the state keeps, never a bag entry.
  const stateFor=(reference:string):string|undefined=>{
   const found=stateValues.find(value=>value.component+'.'+value.property===reference);
   return found?'state.'+found.variable:undefined;
  };
  // The hooks are written beside the area their component is drawn in; they are first written
  // one folder under the layout (hooks/) and moved there, their imports kept.
  const hooks=emitHooks({components,models:models.index,dataPath,names,classes,
   criteriaOf:()=>({}),stateFor,...(stateBase?{stateType,statePath:'../'+stateBase}:{})});
  for(const [id,extra] of hooks.bindings){
   const existing=logic.bindings.get(id);
   if(existing)Object.assign(existing.props,extra.props);
   else logic.bindings.set(id,extra);
  }
  // What the builder component carries (a formula, an action) becomes what its component takes.
  const hookVariable=new Map<string,string>();
  for(const call of hooks.calls)for(const id of call.componentIds)hookVariable.set(id,call.variable);
  const valueOfComponent=(id:string):{read:string;set:string}|undefined=>{
   const component=components.find(item=>componentId(item)===id);
   const reference=String(propsOf(component??{}).navigatorName??'').trim()||id;
   const found=(logic.stateValues??[]).find(value=>value.component===reference&&value.property==='Value');
   return found?{read:'state.'+found.variable,set:'state.'+found.setter}:undefined;
  };
  const selectionOfComponent=(id:string):{component:string;properties:string[];idRead?:string}|undefined=>{
   const component=components.find(item=>componentId(item)===id);
   const reference=String(propsOf(component??{}).navigatorName??'').trim()||id;
   const kept=(logic.stateValues??[]).filter(value=>value.component===reference&&value.property!=='Value');
   if(!kept.length)return undefined;
   const idValue=kept.find(value=>value.property==='Id');
   return {component:reference,properties:kept.map(value=>value.property),
    ...(idValue?{idRead:'state.'+idValue.variable}:{})};
  };
  const placement=placeBindings({components,bindings:logic.bindings,handlers:logic.handlers??[],
   consumed:hooks.consumed,hookVariable:id=>hookVariable.get(id),valueOf:valueOfComponent,
   selectionOf:selectionOfComponent,
   definitionOf:definitionOfComponent});
  reports.push({page:apiName,variant:page.variant,in:placement.in,out:placement.out,
   missing:placement.missing});
  // Every page value a binding names is the typed state of the page, never a bag entry.
  for(const item of stateValues){
   const key='ctx.page.values['+JSON.stringify(item.component+'.'+item.property)+']';
   for(const [id,binding] of logic.bindings)
    for(const [name,expr] of Object.entries(binding.props))
     logic.bindings.get(id)!.props[name]=String(expr).split(key).join('state.'+item.variable);
  }
  // A page value a formula adds up is read as a number where the arithmetic asks for one.
  for(const binding of logic.bindings.values())
   for(const name of Object.keys(binding.props))
    binding.props[name]=numbers(String(binding.props[name]));
  const handlers=logic.handlers??[];
  // The helpers of every page are the app's lib/formulas.ts, written once.
  for(const name of logic.helpers??[])helperNames.add(name);
  for(const name of hooks.helpers)helperNames.add(name);
  for(const name of placement.helpers)helperNames.add(name);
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
  const pageFileName=loc.component+'.tsx';
  const wiredPage=renderWiredPage({pageApi:folder,pageName:loc.pascal,componentName:loc.component,
   cssFile:loc.kebab+'.css',components,classes:classOf,wiring,bindings:logic.bindings,
   hooks:hooks.calls,helpers:[...(logic.helpers??[]),...placement.helpers],reads:pageReads,usesSession:pageUsesSession,
   dataPath,data:{hook:'usePageData',path:'./'+loc.kebab+'.data'},
   ...(stateBase?{state:{hook:stateBase,path:'./'+stateBase,type:stateType}}:{})});
  const out:Array<{path:string;content:string}>=[];
  const at=(areaDir:string,file:string)=>dir+(areaDir?'/'+areaDir:'')+'/'+file;
  out.push({path:at('',pageFileName),content:wiredPage.page});
  for(const file of wiredPage.files)out.push({path:dir+'/'+file.path,content:file.content});
  if(logic.state)out.push({path:at('',logic.state.path),content:logic.state.content});
  // A component's hook is written in the folder of the area it is drawn in.
  for(const file of hooks.files){
   const name=file.path.replace(/^hooks\//,'');
   const hook=hooks.calls.find(call=>call.hook+'.ts'===name);
   const areaDir=(hook?wiredPage.dirOf.get(hook.componentIds[0]??''):undefined)??'';
   out.push({path:at(areaDir,name),
    content:rerootImports(file.content,dir+'/hooks',dir+(areaDir?'/'+areaDir:''))});
  }
  // The actions of each area: what its components do when tapped, in the area's folder.
  const areaByDir=new Map(wiredPage.areas.map(area=>[area.dir,area]));
  for(const area of wiredPage.areas){
   const own=handlers.filter(handler=>(wiredPage.dirOf.get(handler.componentId)
    ??(areaByDir.has('')?'':area.dir))===area.dir);
   if(!own.length||!stateBase)continue;
   const areaRoot=rootFrom(dir+(area.dir?'/'+area.dir:''));
   const actions=emitActions({page:apiName,area:area.name,root:areaRoot,dataPath:areaRoot+'data',
    stateType,statePath:(area.dir?'../':'./')+stateBase,models:models.index,handlers:own,values:stateValues});
   if(actions)out.push({path:at(area.dir,actions.path),content:actions.content});
  }
  // What the page reads when it opens: its Objects, and the totals the server adds up.
  const compiled=(()=>{
   try{return compilePage(page.page as never,(input.objects??[]) as never);}catch{return null;}
  })();
  const read=new Set<string>();
  for(const file of out)
   for(const match of file.content.matchAll(/useRows<[^>]*>\(\s*"([^"]+)"/g))read.add(match[1]!);
  const sources=mergeSources(logic.sources??[],
   (compiled?.dataSources??[]).map(source=>({object:source.objectApiName})),
   [...read].sort().map(object=>({object})));
  out.push({path:at('',loc.kebab+'.data.ts'),content:emitPageData({page:apiName,dataPath,sources,
   totals:logic.totals??[],models:models.index})});
  const looks=wiring.pageLookCss(components,classes);
  // What floats on the page (a popup, a dock) keeps its own place, in its own class.
  const placed=absoluteRules(layoutTree(components),classes);
  const sheet=[layoutCss(folder),placed.join('\n'),looks].filter(text=>text.trim()).join('\n');
  // A long stylesheet is split by rule: the page's css imports the rest, so no file is a wall.
  const sheetLines=sheet.split('\n');
  if(sheetLines.length>MAX_CSS){
   const chunks:string[][]=[];
   for(let index=0;index<sheetLines.length;index+=MAX_CSS)
    chunks.push(sheetLines.slice(index,index+MAX_CSS));
   const rest=chunks.slice(1).map((_chunk,index)=>loc.kebab+'-look-'+(index+2)+'.css');
   out.push({path:at('',loc.kebab+'.css'),content:[...rest.map(file=>'@import "./'+file+'";'),
    ...chunks[0]!].join('\n')});
   rest.forEach((file,index)=>out.push({path:at('',file),content:chunks[index+1]!.join('\n')}));
  }else out.push({path:at('',loc.kebab+'.css'),content:sheet});
  return {files:out,issues:[...(logic.issues??[]),...hooks.issues],navigates:false,
   serverEntries:logic.serverActions};
 };
 const helperNames=new Set<string>();
 for(const [apiName,list] of byPage){
  const folder=folderOf(apiName);
  const layouts=list.filter(page=>hasComponents(page.page));
  const title=labelOf((layouts[0]??list[0])!.page)||apiName;
  const loc=pageLocation(pageKindOf((layouts[0]??list[0])!.page?.pageType),apiName);
  let navigates=false;
  // The page's data actions, from every layout, become its ONE <page-name>.server.ts.
  const serverEntries:Array<{key:string;code:string}>=[]; 
  const several=layouts.length>1;
  /** Puts a layout's files in the app: a print's own file sits beside its folder. */
  const place=(generated:{files:Array<{path:string;content:string}>},layoutDir:string):void=>{
   for(const file of generated.files){
    const lone=!several&&loc.kind==='print'&&file.path===layoutDir+'/'+loc.component+'.tsx';
    files.push(lone?{path:loc.file,content:rerootImports(file.content,layoutDir,dirnameOf(loc.file))}
     :file);
   }
  };
  for(const page of layouts){
   const layoutDir=several?loc.dir+'/'+slugOf(page.variant):loc.dir;
   const generated=generate(apiName,page,{loc,dir:layoutDir});
   serverEntries.push(...generated.serverEntries);
   for(const issue of page.issues??[])issues.push(apiName+' ('+page.variant+'): '+issue);
   place(generated,layoutDir);
   for(const issue of generated.issues)issues.push(apiName+' ('+page.variant+'): '+issue);
   navigates=navigates||generated.navigates;
   // PAIRDISPLAY and PAIRGUEST both open the same pairing box (pairScreens.tsx).
   pairScreens=pairScreens||generated.files.some(file=>file.content.includes('pairDisplay(')
    ||file.content.includes('pairGuest('));
  }
  if(!layouts.length){
   const chosen=list.find(page=>page.variant==='Custom')??list[0]!;
   notes.push(apiName+': '+chosen.variant+' has no components; written as a full empty page');
   const generated=generate(apiName,chosen,{loc,dir:loc.dir});
   serverEntries.push(...generated.serverEntries);
   for(const issue of chosen.issues??[])issues.push(apiName+' ('+chosen.variant+'): '+issue);
   place(generated,loc.dir);
   for(const issue of generated.issues)issues.push(apiName+' ('+chosen.variant+'): '+issue);
   navigates=navigates||generated.navigates;
  }
  // The page's server module: one call per data action, one transaction (no imports at all).
  if(serverEntries.length){
   const source=pageServerSource({pageApi:apiName,entries:serverEntries});
   if(source)files.push({path:loc.dir+'/'+loc.kebab+'.server.ts',content:source});
  }
  // A layout with no components is still read, so its formulas are checked too.
  for(const page of list){
   if(layouts.includes(page))continue;
   if(!layouts.length&&page===list[0])continue;
   for(const issue of page.issues??[])issues.push(apiName+' ('+page.variant+'): '+issue);
   for(const issue of generate(apiName,page,{loc,dir:loc.dir}).issues)
    issues.push(apiName+' ('+page.variant+'): '+issue);
  }
  if(several){
   screenSwitcher=true;
   files.push({path:loc.file,content:'/** The page\'s layouts: the width picks one. */\n'
    +'import { useScreenWidth } from '+JSON.stringify(rootFrom(dirnameOf(loc.file))+'useScreenWidth')+';\n'
    +switcher(loc,title,layouts.map(page=>({variant:page.variant,slug:slugOf(page.variant)})))});
   notes.push(apiName+': '+layouts.map(page=>page.variant).join(', ')
    +' written; the width picks the screen');
  }else if(layouts.length===1&&list.length>1){
   notes.push(apiName+': one layout ('+layouts[0]!.variant+'); '
    +list.filter(page=>page!==layouts[0]).map(page=>page.variant).join(', ')
    +' read for its formulas only');
  }
  pages.push({apiName,folder,title,navigates,module:loc.module});
 }
 // PRINT(template, …) names a page of the app: say so when the download has no such page.
 const printed=new Set<string>();
 for(const file of files){
  if(!/^(pages|popups|prints)\//.test(file.path))continue;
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
 return {files:cleanGeneratedFiles(files),issues,notes,bindings:reports};
}
