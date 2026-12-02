import {Parser,type Expression} from '../../../../../server/src/expression-engine/FormulaParser.js';
import {tokenize} from '../../../../../server/src/expression-engine/FormulaTokenizer.js';

/**
 * Broken links: a component that opens a page which no longer exists (deleted or renamed).
 * Looks at every saved property of a component, at any depth: Navigate actions
 * (navigationPageApiName), SCREEN(page, ...), SIGNIN(user, pin, page), PAIRDISPLAY(page) in any
 * formula, and @navigate.page := "app/page".
 * Used to mark the component red on the canvas and to stop Publish until it is fixed.
 */
type Component={id:string;label?:string;properties:Readonly<Record<string,unknown>>};
type KnownPage={apiName:string};
export type BrokenLink={componentId:string;component:string;page:string;message:string};

const parsedTargets=new Map<string,readonly string[]>();
/** The argument of each page-opening function that names the page. */
const pageArgument:Readonly<Record<string,number>>={SCREEN:0,PAIRDISPLAY:0,SIGNIN:2};
/** Page names a formula opens with SCREEN / SIGNIN / PAIRDISPLAY (only fixed names: a computed one cannot be checked). */
export function screenTargetsIn(formula:string):readonly string[]{
 if(!/(?:SCREEN|SIGNIN|PAIRDISPLAY)\s*\(/i.test(formula))return [];
 const cached=parsedTargets.get(formula);
 if(cached)return cached;
 const found=new Set<string>();
 const visit=(node:Expression|undefined):void=>{
  if(!node)return;
  if(node.kind==='call'){
   const at=pageArgument[node.name.toUpperCase()];
   if(at!==undefined){
    const first=node.args[at];
    const name=first?.kind==='reference'||first?.kind==='literal'?String(first.value??''):'';
    if(/^[A-Za-z][A-Za-z0-9_]*$/.test(name))found.add(name);
   }
   node.args.forEach(visit);
  }else if(node.kind==='unary')visit(node.value);
  else if(node.kind==='binary'){visit(node.left);visit(node.right);}
 };
 try{visit(new Parser(tokenize(formula.trim().replace(/^=\s*/,''))).parse());}
 catch{
  // Action plans (several steps, := assignments) do not parse as one formula: read each SCREEN(name.
  // Only SCREEN itself: INFOSCREEN("No card reader…") / CLOSESCREEN() are not page links.
  for(const match of formula.matchAll(/(?<![A-Za-z0-9_])(?:SCREEN|PAIRDISPLAY)\s*\(\s*["']?([A-Za-z][A-Za-z0-9_]*)/gi))found.add(match[1]);
  // SIGNIN(user, pin, page): only simple arguments (no brackets) can be read this way.
  for(const match of formula.matchAll(/(?<![A-Za-z0-9_])SIGNIN\s*\([^(),]*,[^(),]*,\s*["']?([A-Za-z][A-Za-z0-9_]*)["']?\s*\)/gi))found.add(match[1]);
 }
 const result=[...found];
 if(parsedTargets.size>2000)parsedTargets.clear();
 parsedTargets.set(formula,result);
 return result;
}

/** Every page a component's saved properties open. */
export function linkedPages(properties:Readonly<Record<string,unknown>>):string[]{
 const found=new Set<string>();
 const seen=new WeakSet<object>();
 const visit=(value:unknown,depth:number):void=>{
  if(depth>8||value===null||value===undefined)return;
  if(typeof value==='string'){
   for(const name of screenTargetsIn(value))found.add(name);
   for(const match of value.matchAll(/@navigate\.page\s*:=\s*["']([^"'/]*)\/([A-Za-z][A-Za-z0-9_]*)["']/gi))found.add(match[2]);
   return;
  }
  if(typeof value!=='object'||seen.has(value))return;
  seen.add(value);
  if(Array.isArray(value)){for(const item of value)visit(item,depth+1);return;}
  const record=value as Record<string,unknown>;
  // Only a live "Open another page" action; a Formula/Flow that replaced it may still carry the old name.
  if((record.actionType===undefined||record.actionType==='Navigate')&&
   record.navigationTargetType==='App Page'&&typeof record.navigationPageApiName==='string'
   &&/^[A-Za-z][A-Za-z0-9_]*$/.test(record.navigationPageApiName))found.add(record.navigationPageApiName);
  for(const child of Object.values(record))visit(child,depth+1);
 };
 visit(properties,0);
 return [...found];
}

const prunedPages=new WeakMap<readonly KnownPage[],{key:string;list:readonly KnownPage[]}>();
/** The pages left once `removed` are gone (pages deleted with the page bar ×, not saved yet):
 * links to them count as broken. Same list back for the same input, so results stay cached. */
export function pagesExcept<T extends KnownPage>(pages:readonly T[],removed:ReadonlySet<string>):readonly T[]{
 if(!removed.size)return pages;
 const gone=new Set([...removed].map(name=>name.toLowerCase()));
 const key=[...gone].sort().join('|');
 const hit=prunedPages.get(pages);
 if(hit&&hit.key===key)return hit.list as readonly T[];
 const list=pages.filter(page=>!gone.has(page.apiName.toLowerCase()));
 prunedPages.set(pages,{key,list});
 return list;
}

const resultCache=new WeakMap<readonly Component[],{pages:readonly KnownPage[];links:BrokenLink[]}>();
/** Broken links of one page's components, given every page that exists. */
export function brokenPageLinks(components:readonly Component[],pages:readonly KnownPage[]):BrokenLink[]{
 const cached=resultCache.get(components);
 if(cached&&cached.pages===pages)return cached.links;
 const known=new Set(pages.map(page=>page.apiName.toLowerCase()));
 const links:BrokenLink[]=[];
 for(const component of components){
  const name=typeof component.properties?.navigatorName==='string'&&component.properties.navigatorName
   ?component.properties.navigatorName:component.label||component.id;
  for(const page of linkedPages(component.properties??{})){
   if(known.has(page.toLowerCase()))continue;
   links.push({componentId:component.id,component:String(name),page,
    message:'Opens page "'+page+'", which no longer exists'});
  }
 }
 resultCache.set(components,{pages,links});
 return links;
}

/** Component ids with a broken link (for the red mark on the canvas). */
export function brokenLinkIds(components:readonly Component[],pages:readonly KnownPage[]):Map<string,string>{
 const ids=new Map<string,string>();
 for(const link of brokenPageLinks(components,pages))
  ids.set(link.componentId,(ids.get(link.componentId)?ids.get(link.componentId)+'\n':'')+link.message);
 return ids;
}
