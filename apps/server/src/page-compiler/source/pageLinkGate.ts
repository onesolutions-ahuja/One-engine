/**
 * Publish gate for page links: a formula that opens a page by name (SCREEN, PAIRDISPLAY, PRINT)
 * must name a page that exists, and an In-Screen page or Print Template can only be shown as a
 * popup, full screen, another window or the second screen: SCREEN(page) and SCREEN(page, current)
 * open App Pages only, so they fail on the device. Checked at publish, never at save.
 */
export type KnownPageType={apiName:string;pageType:string};
type Component={id?:string;label?:string;properties?:Record<string,unknown>};

const OPENERS=/(?<![A-Za-z0-9_])(SCREEN|PAIRDISPLAY|PRINT)\s*\(\s*["']?([A-Za-z][A-Za-z0-9_]*)["']?\s*(\)|,\s*["']?([A-Za-z][A-Za-z0-9_]*)["']?\s*(\)|,))?/g;
const POPUP_ONLY=new Set(['in-screen page','print template']);

function strings(value:unknown,out:string[]):string[]{
 if(typeof value==='string')out.push(value);
 else if(Array.isArray(value))for(const item of value)strings(item,out);
 else if(value&&typeof value==='object')for(const item of Object.values(value))strings(item,out);
 return out;
}

/** One message per problem: "<component> opens page "x", which does not exist". */
export function pageLinkIssues(components:readonly Component[],pages:readonly KnownPageType[]):string[]{
 const byName=new Map(pages.map(page=>[page.apiName.toLowerCase(),page]));
 const issues=new Set<string>();
 for(const component of components){
  const name=String(component.properties?.navigatorName||component.label||component.id||'Page');
  for(const text of strings(component.properties??{},[])){
   if(!/(SCREEN|PAIRDISPLAY|PRINT)\s*\(/i.test(text))continue;
   for(const match of text.matchAll(OPENERS)){
    const fn=match[1].toUpperCase(),target=match[2];
    // A word that is not a page name (a variable, @ThisPage...) cannot be checked here.
    if(/^(TRUE|FALSE|NULL)$/i.test(target))continue;
    const page=byName.get(target.toLowerCase());
    if(!page){issues.add(name+' › opens page "'+target+'", which does not exist');continue;}
    if(fn!=='SCREEN'||!POPUP_ONLY.has(page.pageType.toLowerCase()))continue;
    // SCREEN(page) or SCREEN(page, current): an App Page route only.
    const noArgs=match[3]===')';
    const currentOnly=(match[4]??'').toLowerCase()==='current'&&match[5]===')';
    if(noArgs||currentOnly)
     issues.add(name+' › opens '+page.pageType+' "'+page.apiName+'" in the current screen: use SCREEN('+page.apiName+', popup)');
   }
  }
 }
 return [...issues];
}
