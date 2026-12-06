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
 * Two halves of the converter land separately: A writes the components and the layout
 * (`standalone/components/index.ts`), B the page logic and the server runtime
 * (`standalone/pageLogic.ts`). `loadStandaloneWiring()` reads them when they are in the tree
 * and an app is written from both; until they are, a page is written by pageFiles.ts alone,
 * so an app can never be exported with one half missing. Whatever writes a file, the app is
 * cleaned on the way out (appFiles.cleanGeneratedFiles): no builder header, no builder
 * vocabulary, no `data-library-component-id`.
 */
import type {PageCode} from '../code/pageCode.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {appFiles,cleanGeneratedFiles,type AppFile,type AppPage} from './appFiles.js';
import {generateStandalonePage,renderWiredPage,type StandalonePage} from './pageFiles.js';
import {pageServerSource} from './serverActions.js';
import {componentNames,namedComponents} from './naming.js';
import {modelTypes} from './models.js';
import type {AppObject,StandaloneWiring} from './contract.js';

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
 return ['', '/** '+title.replace(/\*\//g,'')+': the screen that fits this width. */',
  'export default function '+camel(apiName).charAt(0).toUpperCase()+camel(apiName).slice(1)+'Page() {',
  '  const width = useScreenWidth();',
  ...body,
  '}',''].join('\n');
}

/**
 * The app's components, written once each (components/<Type>.tsx + .css) and imported by the
 * page that uses them. A half that is not in the tree writes no components: a page keeps the
 * markup pageFiles.ts writes for it. Nothing is returned when the half is missing.
 */
function componentFiles(wiring:StandaloneWiring|null,usedTypes:Set<string>):AppFile[]{
 if(!wiring||!usedTypes.size)return [];
 return wiring.componentTemplates(usedTypes);
}

/**
 * A and B's modules, when they are in the tree (they land as separate halves of the
 * converter). They are read at run time - not imported at the top of this file - so an app is
 * written from both halves or from neither, and this module compiles while one is missing.
 */
export async function loadStandaloneWiring():Promise<StandaloneWiring|null>{
 const componentsPath='./components/index.js',logicPath='./pageLogic.js';
 let components:Record<string,unknown>,logic:Record<string,unknown>;
 try{
  components=await import(componentsPath) as Record<string,unknown>;
  logic=await import(logicPath) as Record<string,unknown>;
 }catch{return null;}
 const pick=(module:Record<string,unknown>,name:string):unknown=>
  typeof module[name]==='function'?module[name]
   :typeof (module.default as Record<string,unknown>|undefined)?.[name]==='function'
    ?(module.default as Record<string,unknown>)[name]:undefined;
 const wiring:Partial<StandaloneWiring>={};
 // A's half: the component per type, the instance's class, its saved look as CSS.
 const wanted=['componentTemplates','renderComponent','layoutTree','themeCss',
  'componentClassName','pageLookCss'] as const;
 const server=['pageLogicSource','sharedServerSource'] as const;
 for(const name of wanted){
  const found=pick(components,name);
  if(!found)return null;
  (wiring as Record<string,unknown>)[name]=found;
 }
 for(const name of server){
  const found=pick(logic,name);
  if(!found)return null;
  (wiring as Record<string,unknown>)[name]=found;
 }

 return wiring as StandaloneWiring;
}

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
 /** A and B, when they are in the tree (see loadStandaloneWiring). */
 wiring?:StandaloneWiring|null;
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
 /**
  * One layout of one page: A and B's files when they are wired in, else the page pageFiles.ts
  * writes on its own. Its folder is one deeper when a page has several layouts.
  */
 const generate=(apiName:string,page:StandalonePageInput,deeper=false):StandalonePage|{
  files:Array<{path:string;content:string}>;issues:string[];navigates:boolean;
  serverEntries:Array<{key:string;code:string}>;helpers:Set<string>;objects:Set<string>}=>{
  const dataPath=deeper?'../../../data':'../../data';
  const folder=folderOf(apiName);
  const wiring=input.wiring;
  if(!wiring)
   return generateStandalonePage({pageApi:apiName,variant:page.variant,page:page.page,
    pageCode:page.pageCode,objects:input.objects,dataPath,modelsPath:deeper?'../../../models':'../../models'});
  const components=namedComponents((Array.isArray(page.page?.components)?page.page.components:[])
   .filter((component):component is PageComponentLike=>Boolean(component)&&typeof component==='object'));
  // One component file per type (Button, Table), however many components of it a page has.
  for(const component of components)usedTypes.add(String(component.type??''));
  // B is given the same names the page and its classes use: one name per component.
  const names=componentNames(components);
  const logic=wiring.pageLogicSource({page:apiName,components,pageCode:page.pageCode,names,
   models:models.index,objects:input.objects,dataPath});
  const wired:Array<{path:string;content:string}>=[]; 
  wired.push({path:'page.tsx',content:renderWiredPage({pageApi:apiName,pageClass:folder,
   components,wiring,bindings:logic.bindings,logic:logic.logic,dataPath})});
  wired.push({path:'page.logic.ts',content:logic.logic});
  // The page's stylesheet: the frame, then the components' own classes (A's saved looks).
  const classes=new Map<PageComponentLike,string>();
  for(const component of components){
   const id=String((component as {id?:unknown}).id??'');
   const name=names.get(id)??'';
   classes.set(component,wiring.componentClassName(name));
  }
  const looks=wiring.pageLookCss(components,classes);
  wired.push({path:'page.css',content:layoutCss(folder)+(looks.trim()?'\n'+looks:'')});
  return {files:wired,issues:[...(logic.issues??[])],navigates:false,
   serverEntries:logic.serverActions,helpers:new Set<string>(),objects:new Set<string>()};
 };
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
 const components=componentFiles(input.wiring??null,usedTypes);
 const theme=input.wiring?input.wiring.themeCss(input.tenantBrand??{}):'';
 files.unshift(...components);
 files.push({path:'models.ts',content:models.source});
 if(input.wiring)files.push({path:'server/runtime.ts',content:input.wiring.sharedServerSource()});
 files.unshift(...appFiles({appApi:input.appApi,title:input.title??input.appApi,pages,
  screenSwitcher,pairScreens,...(theme?{themeCss:theme}:{})}));
 if(components.length)notes.push('components written once, by type: '+components.length);
 return {files:cleanGeneratedFiles(files),issues,notes};
}

/**
 * The app, written from A and B when they are in the tree: the same app as
 * generateStandaloneApp, with the components and the page logic both halves own. Callers that
 * can wait (the build) use this one; the synchronous call stays for a single page.
 */
export async function generateStandaloneAppAsync(input:{appApi:string;title?:string;
 pages:StandalonePageInput[];objects?:ReadonlyArray<AppObject>;
 tenantBrand?:Record<string,string>;wiring?:StandaloneWiring|null}):Promise<StandaloneApp>{
 const wiring=input.wiring===undefined?await loadStandaloneWiring():input.wiring;
 return generateStandaloneApp({...input,wiring});
}
