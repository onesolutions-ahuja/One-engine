import type {ScreenTarget} from './actionArgumentSuggestions';

/** One MultiPage in the picker tree, with the MultiPages that sit inside each of its tabs. */
export type ScreenTreeMultiPage={name:string;tabs:{id:number;label:string;inside:ScreenTreeMultiPage[]}[]};
export const SCREEN_PICKER_MODES=['','current','popup','fullscreen','forced'] as const;
export type ScreenPickerMode=typeof SCREEN_PICKER_MODES[number];

/** Nest the MultiPages of a page: a MultiPage inside tab 10 of BillingPages shows under that tab. */
export function screenTree(targets:readonly ScreenTarget[]):ScreenTreeMultiPage[]{
 const byName=new Map(targets.map(target=>[target.name.toLowerCase(),target]));
 const build=(target:ScreenTarget,seen:Set<string>):ScreenTreeMultiPage=>{
  seen.add(target.name.toLowerCase());
  return {name:target.name,tabs:target.tabs.map(tab=>({...tab,inside:targets
   .filter(item=>item.parent&&item.parent.name.toLowerCase()===target.name.toLowerCase()&&item.parent.tab===tab.id
    &&!seen.has(item.name.toLowerCase()))
   .map(item=>build(item,seen))}))};
 };
 // Top level: no parent, or a parent this page no longer has.
 const seen=new Set<string>();
 return targets.filter(target=>!target.parent||!byName.has(target.parent.name.toLowerCase()))
  .map(target=>build(target,seen));
}

/** The arguments the picker writes: page, then the mode, then MultiPage and tab id (ids only, never tab names). */
export function screenArgs(page:string,mode:ScreenPickerMode,multiPage?:string,tab?:number):string{
 return [page,...(mode?[mode]:[]),...(multiPage!==undefined&&tab!==undefined?[multiPage,String(tab)]:[])].join(', ');
}

/** Where the caret's SCREEN( call keeps its arguments: [start, end) between "(" and its ")".
 * `closed` is false when the ")" is not typed yet. Null when the caret is not inside SCREEN(...). */
export function screenCallAt(text:string,caret:number):{start:number;end:number;closed:boolean}|null{
 let found:{start:number;end:number;closed:boolean}|null=null;
 const call=/\bSCREEN\s*\(/gi;
 let match:RegExpExecArray|null;
 while((match=call.exec(text))){
  const start=match.index+match[0].length;
  if(start>caret)break;
  let depth=1,quote=false,end=text.length,closed=false;
  for(let i=start;i<text.length;i++){
   const ch=text[i];
   if(ch==='"'){quote=!quote;continue;}
   if(quote)continue;
   if(ch==='(')depth++;
   else if(ch===')'&&--depth===0){end=i;closed=true;break;}
  }
  // The innermost call holding the caret wins.
  if(caret<=end)found={start,end,closed};
 }
 return found;
}

/** Put the picked SCREEN arguments into the formula: inside the caret's SCREEN(...), else a new SCREEN(...) at the caret. */
export function placeScreenArgs(text:string,caret:number,args:string):{text:string;caret:number}{
 const call=screenCallAt(text,caret);
 if(call){
  const next=text.slice(0,call.start)+args+(call.closed?'':')')+text.slice(call.end);
  return {text:next,caret:call.start+args.length+1};
 }
 const before=text.slice(0,caret),after=text.slice(caret);
 const lead=before.trim()===''?'=':'';
 const inserted=lead+'SCREEN('+args+')';
 return {text:before+inserted+after,caret:before.length+inserted.length};
}

/** Which app each page belongs to, for the picker (built only when the picker opens). */
export type ScreenPickerApps={current?:string;apps:readonly {apiName:string;label:string}[];pageApps:ReadonlyMap<string,readonly string[]>};
export type ScreenPickerGroup<P>={key:string;label:string;pages:P[]};

/** This app's pages first (open), then each other app, then pages in no app (both start closed). */
export function screenPickerGroups<P extends {apiName:string}>(pages:readonly P[],apps?:ScreenPickerApps):
 {current:ScreenPickerGroup<P>|null;others:ScreenPickerGroup<P>[]}{
 if(!apps)return {current:{key:'all',label:'Pages',pages:[...pages]},others:[]};
 const appsOf=(page:P)=>apps.pageApps.get(page.apiName)??[];
 const labelOf=(key:string)=>apps.apps.find(app=>app.apiName===key)?.label??key;
 const current=apps.current?{key:apps.current,label:labelOf(apps.current),pages:pages.filter(page=>appsOf(page).includes(apps.current!))}:null;
 const others=[...apps.apps].filter(app=>app.apiName!==apps.current)
  .sort((a,b)=>a.label.localeCompare(b.label))
  .map(app=>({key:app.apiName,label:app.label,pages:pages.filter(page=>appsOf(page).includes(app.apiName))}))
  .filter(group=>group.pages.length);
 const loose=pages.filter(page=>!appsOf(page).length);
 if(loose.length)others.push({key:'none',label:'No app',pages:loose});
 return {current,others};
}
