import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Bug,Database,Pencil,Search,Trash2,X} from 'lucide-react';
import {CodeLine} from './vbHighlight';
import {codeEdit,findAll} from './codeKeys';
import ScreenPicker from '../ScreenPicker';
import {placeScreenArgs,type ScreenPickerApps} from '../screenPickerTree';
import type {ScreenTarget} from '../actionArgumentSuggestions';
import {applyCodeChanges,autoNumberPageCode,codeSubs,componentNames,debugCode,debugPageCode,dotChoices,eventStub,eventsFor,generalCodeOf,
 mentionChoices,pageCodeHost,pageCodeText,pageEvents,parsePageCode,savedEventCode,GENERAL_ID,PAGE_ID,
 type CodeComponent,type CodeFlow,type CodeModule,type CodeObject,type DebugIssue,type SubRename} from './codeEditorModel';
import {autoNumberDuplicateSubs,codeBlocks} from '../../../../../../server/src/expression-engine/VbCode.js';
import {MODULE_NAME,modulesPath,setAppModules,useAppModules,type SavedModule} from './appModules';
import {appDraftFor,keepAppDraft} from '../editor/management/appDraftStore';
import {clearCodeDraft,moduleDraftKey,pageDraftKey,readCodeDraft,registerCodeSave,writeCodeDraft} from './codeDraftStore';
import type {LightningPageMetadata} from '../../../metadata/Definitions/metadata';
import './PageCodeEditor.css';

type EditorPage={apiName:string;label:string;pageType:string;status:string;components:readonly CodeComponent[]};
type EventDefinitions=(component:CodeComponent)=>ReadonlyArray<{apiName:string;label:string}>;
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
/** A module opened from Code > Modules: "__module:<Name>". */
export const MODULE_PREFIX='__module:';
const isModuleId=(id:string)=>id.startsWith(MODULE_PREFIX);

/**
 * The Code Editor, like a VB6 code window: the WHOLE code of one page (its (General) Subs and
 * Functions, Page_Load and every event, each as `Private Sub Name_Event() … End Sub`) or of one App
 * Module. The Component and Event boxes jump to an event, or add it when it has no code yet.
 * Pages and modules are opened from the Code tree on the left. Nothing is saved until Save: Save
 * writes this page's events and the modules changed here; when a module changed, the app's other
 * pages are converted again (their code calls it).
 */
/** A value that follows `value` once it has stopped changing for `delay` ms (typing pauses). */
function useSettledValue<T>(value:T,delay:number):T{
 const [settled,setSettled]=useState(value);
 useEffect(()=>{
  if(Object.is(value,settled))return;
  // Clearing or loading (no draft) is shown at once; typing waits for a pause.
  if(value===undefined){setSettled(value);return;}
  const timer=setTimeout(()=>setSettled(value),delay);
  return ()=>clearTimeout(timer);
 },[value,delay]); // eslint-disable-line react-hooks/exhaustive-deps
 return settled;
}

export default function PageCodeEditor({page,pages,pageChoices,objects,flows,eventDefinitions,start,
 onSelectComponent,loadScreenTargets,screenApps,homePageOf,onSave,onClose,onApply,onOpen,app,appModeId,request}:{
 page:EditorPage;
 /** Every page (page picker, SCREEN and @Pages checks). */
 pages:readonly {apiName:string;label:string;pageType:string;status:string}[];
 /** This app's pages (converted again when a module changes). */
 pageChoices:readonly {apiName:string;label:string}[];
 objects:readonly CodeObject[];
 flows:readonly CodeFlow[];
 eventDefinitions:EventDefinitions;
 /** What to show: a component (its event, or its first one), (Page), (General) or __module:<Name>. */
 start:{componentId:string;event?:string};
 /** The component the caret is in is also picked in Page structure. */
 onSelectComponent?:(id:string)=>void;
 loadScreenTargets?:(page:string)=>Promise<readonly ScreenTarget[]>;
 screenApps?:()=>ScreenPickerApps;
 homePageOf?:(app:string)=>string|undefined;
 /** Writes the page with the new code (the page's normal Save). */
 /** Saves the page (design and code together); the saved page, or false. */
 onSave:(components:CodeComponent[])=>Promise<unknown>;
 onClose:()=>void;
 /** Puts typed code into the open page as an unsaved edit (no server write). */
 onApply?:(components:CodeComponent[])=>void;
 /** Show something else here (after a module is renamed or deleted). */
 onOpen?:(target:{componentId:string;event?:string})=>void;
 /** The app whose modules this page can use (App Builder); none: no modules. */
 app?:string;
 /** App Builder: unsaved pages of the app are kept here (their module code is updated there). */
 appModeId?:string;
 request?:Request;
}){
 const {modules,error:loadError}=useAppModules(app,request);
 const [moduleError,setModuleError]=useState('');
 const names=useMemo(()=>componentNames(page),[page]);
 const moduleName=isModuleId(start.componentId)?start.componentId.slice(MODULE_PREFIX.length):'';
 const module=moduleName?modules.find(item=>item.name===moduleName):undefined;
 const isModule=Boolean(moduleName);
 // Unsaved text: the page's whole code, and each module's.
 // Kept outside this window (codeDraftStore): Back to Design and opening Code again keep the text.
 const draftKey=pageDraftKey(app,page.apiName);
 const [pageDraft,setPageDraftState]=useState<string|undefined>(()=>readCodeDraft(draftKey));
 const setPageDraft=(next:string|undefined)=>{writeCodeDraft(draftKey,next);setPageDraftState(next);};
 const [moduleDrafts,setModuleDraftsState]=useState<Record<string,string>>({});
 const setModuleDrafts=(next:Record<string,string>|((old:Record<string,string>)=>Record<string,string>))=>setModuleDraftsState(old=>{
  const value=typeof next==='function'?next(old):next;
  for(const name of new Set([...Object.keys(old),...Object.keys(value)]))
   if(old[name]!==value[name])writeCodeDraft(moduleDraftKey(app,name),value[name]);
  return value;
 });
 const [saving,setSaving]=useState(false);
 const [note,setNote]=useState('');
 const [issues,setIssues]=useState<DebugIssue[]|null>(null);
 const options={flows,homePageOf};
 const savedPageText=useMemo(()=>pageCodeText(page,eventDefinitions,options),[page,eventDefinitions,flows]); // eslint-disable-line react-hooks/exhaustive-deps
 const pageText=pageDraft??savedPageText;
 const code=isModule?moduleDrafts[moduleName]??module?.code??'':pageText;
 /** The modules with what is typed in them now (Debug and conversion use these). */
 const typedModules:CodeModule[]=modules.map(item=>({name:item.name,code:moduleDrafts[item.name]??item.code}));
 const dirtyModules=modules.filter(item=>moduleDrafts[item.name]!==undefined&&moduleDrafts[item.name]!==item.code);
 // An empty event Sub (added by a double click, nothing typed yet) is not a change.
 const emptySubs=(text:string)=>text.replace(/^[ \t]*Private Sub \w+\(\)[ \t]*\n(?:[ \t]*\n)*[ \t]*End Sub[ \t]*(?:\n|$)/gim,'').replace(/\s+$/,'');
 // Checked 300 ms after typing stops (not on every key): a big page's code is 2,000+ lines.
 const deferredDraft=useSettledValue(pageDraft,300);
 const pageDirty=deferredDraft!==undefined&&emptySubs(deferredDraft)!==emptySubs(savedPageText);
 const dirtyCount=dirtyModules.length+(pageDirty?1:0);
 // The left panel asks before a click leaves unsaved code.
 useEffect(()=>{document.body.dataset.codeUnsaved=dirtyCount?'1':'';},[dirtyCount]);
 useEffect(()=>()=>{delete document.body.dataset.codeUnsaved;},[]);
 // Another page: its own code (unsaved code here was confirmed away first).
 useEffect(()=>{setPageDraftState(readCodeDraft(pageDraftKey(app,page.apiName)));setIssues(null);setNote('');},[page.apiName]); // eslint-disable-line react-hooks/exhaustive-deps
 // Modules typed earlier and not saved: shown again when the modules arrive.
 useEffect(()=>{
  const kept:Record<string,string>={};
  for(const item of modules){const text=readCodeDraft(moduleDraftKey(app,item.name));if(text!==undefined)kept[item.name]=text;}
  if(Object.keys(kept).length)setModuleDraftsState(old=>({...kept,...old}));
 },[modules,app]);
 // Typed back to exactly what is saved: nothing is kept as unsaved.
 useEffect(()=>{if(pageDraft!==undefined&&!pageDirty&&deferredDraft===pageDraft)clearCodeDraft(draftKey);},[pageDirty,deferredDraft]); // eslint-disable-line react-hooks/exhaustive-deps
 // While the editor is open the canvas is hidden: its floating handles and data icons are hidden too.
 useEffect(()=>{document.body.classList.add('code-editor-open');return ()=>document.body.classList.remove('code-editor-open');},[]);

 const area=useRef<HTMLTextAreaElement>(null);
 const layer=useRef<HTMLPreElement>(null);
 const gutter=useRef<HTMLDivElement>(null);
 const [caret,setCaret]=useState(0);
 // Line height and letter width as the browser draws them (zoom, fonts): the typing list and
 // scrolling use these, so nothing drifts when the page is zoomed.
 const [metrics,setMetrics]=useState({line:20,char:7.8});
 useEffect(()=>{
  const measure=()=>{
   const box=area.current;if(!box)return;
   const style=window.getComputedStyle(box);
   const context=document.createElement('canvas').getContext('2d');
   if(context)context.font=style.font||(style.fontSize+' '+style.fontFamily);
   const char=context?context.measureText('M'.repeat(50)).width/50:7.8;
   const line=Number.parseFloat(style.lineHeight)||20;
   setMetrics(old=>old.line===line&&Math.abs(old.char-char)<0.01?old:{line,char});
  };
  measure();
  window.addEventListener('resize',measure);
  return ()=>window.removeEventListener('resize',measure);
 },[]);
 const edit=(next:string,at?:number)=>{
  if(isModule)setModuleDrafts(old=>({...old,[moduleName]:next}));else setPageDraft(next);
  setIssues(null);setNote('');
  if(at!==undefined)requestAnimationFrame(()=>{area.current?.focus();area.current?.setSelectionRange(at,at);setCaret(at);});
 };
 const insertAt=(text:string)=>{
  const at=Math.min(caret,code.length);
  edit(code.slice(0,at)+text+code.slice(at),at+text.length);
 };
 const lineStart=(text:string,line:number)=>text.split('\n').slice(0,line-1).reduce((sum,item)=>sum+item.length+1,0);
 /** Put the caret on a line and scroll it near the top (VB6 jumps to the procedure). */
 const goTo=(line:number,text=code,column=0)=>{
  const at=lineStart(text,line)+column;
  requestAnimationFrame(()=>{
   const box=area.current;if(!box)return;
   box.focus();box.setSelectionRange(at,at);setCaret(at);
   box.scrollTop=Math.max(0,(line-3)*metrics.line);scrolled();
  });
 };

 // Where each event / Sub is in the page text, and which one the caret is in.
 // Read again a moment after typing stops (React's deferred value), not on every key.
 // The whole page is parsed 300 ms after typing stops, not after each key: parsing a 2,000-line page
 // on every key made typing lag 120–630 ms (audit F9).
 const deferredText=useSettledValue(pageText,300);
 const parsed=useMemo(()=>isModule?null:parsePageCode(deferredText,page,eventDefinitions),[isModule,deferredText,page,eventDefinitions]);
 const events=useMemo(()=>pageEvents(page,eventDefinitions),[page,eventDefinitions]);
 const caretLine=code.slice(0,caret).split('\n').length;
 const caretPlace=parsed?.places.find(place=>caretLine>=place.start&&caretLine<=place.end);
 // Duplicate Sub names are auto-numbered (MySub2), never an error, with a small notice.
 // Applied a moment after typing stops (complete blocks only), and again on Debug/Save, so
 // the code box itself always shows the real name. Calls are never rewritten.
 const renameNotice=(renames:readonly SubRename[])=>renames.map(rename=>
  'Renamed duplicate Sub '+rename.from+' to '+rename.to).join(' · ');
 const caretAfterRenames=(text:string,renames:readonly SubRename[])=>{
  let at=caret;
  for(const rename of renames)if(at>lineStart(text,rename.line))at+=rename.to.length-rename.from.length;
  return at;
 };
 useEffect(()=>{
  if(isModule||pageDraft===undefined||pageText!==deferredText||!parsed?.renames.length)return;
  const renamed=autoNumberPageCode(pageText,page,eventDefinitions);
  if(!renamed.renames.length)return;
  const at=caretAfterRenames(pageText,renamed.renames);
  setPageDraft(renamed.text);
  setNote(renameNotice(renamed.renames));
  requestAnimationFrame(()=>{area.current?.setSelectionRange(at,at);setCaret(at);});
 },[parsed,pageText,deferredText]); // eslint-disable-line react-hooks/exhaustive-deps
 const deferredCode=useSettledValue(code,300);
 useEffect(()=>{
  if(!isModule||moduleDrafts[moduleName]===undefined||code!==deferredCode)return;
  const renamed=autoNumberDuplicateSubs(code);
  if(!renamed.renames.length)return;
  const at=caretAfterRenames(code,renamed.renames);
  setModuleDrafts(old=>({...old,[moduleName]:renamed.code}));
  setNote(renameNotice(renamed.renames));
  requestAnimationFrame(()=>{area.current?.setSelectionRange(at,at);setCaret(at);});
 },[isModule,code,deferredCode,moduleName]); // eslint-disable-line react-hooks/exhaustive-deps
 /** Show one event: jump to its Sub, or add an empty one at the end (VB6 does the same). */
 const showEvent=(componentId:string,event?:string)=>{
  if(isModule)return;
  const text=pageText;
  // No event named (a double click, as in VB6): the component's default event, Click when it has one.
  const own=events.filter(item=>item.componentId===componentId);
  const wanted=(event?own.find(item=>item.event===event):own.find(item=>item.event==='click'))??own[0];
  if(!wanted)return;
  const places=parsePageCode(text,page,eventDefinitions).places;
  // Its default event when it has code, else any event of it that has code, else a new empty default.
  const found=places.find(place=>place.key===componentId+'|'+wanted.event)
   ??(event?undefined:places.find(place=>place.key.startsWith(componentId+'|')));
  if(found){goTo(found.start+1,text,2);return;}
  const base=text.replace(/\s+$/,'');
  const next=(base?base+'\n\n':'')+eventStub(wanted.name)+'\n';
  const line=next.split('\n').length-2;
  setPageDraft(next);
  goTo(line,next,2);
 };
 // Opened (or double-clicked again) on a component: go to its event.
 useEffect(()=>{
  if(isModule||start.componentId===GENERAL_ID||!start.componentId)return;
  showEvent(start.componentId,start.event);
 },[start,page.apiName]); // eslint-disable-line react-hooks/exhaustive-deps

 /** The page with the code typed here (events, (General)), as Save would write it; null when unchanged. */
 const typedPage=()=>{
  const pageChanged=pageDraft!==undefined&&emptySubs(pageDraft)!==emptySubs(savedPageText);
  if(!pageChanged)return null;
  const split=parsePageCode(pageText,page,eventDefinitions);
  if(split.loose.length)split.general=[split.general,...split.loose.map(item=>"' Not in a Sub (line "+item.line+'): '+item.text.trim())]
   .filter(Boolean).join('\n');
  const drafts:Record<string,string>={};
  for(const [key,text] of Object.entries(split.events)){
   const at=key.indexOf('|');
   if(text.trim()!==savedEventCode(page,key.slice(0,at),key.slice(at+1),options).trim())drafts[key]=text;
  }
  const general=split.general.trim()!==generalCodeOf(page).trim()?split.general:undefined;
  const typed=modules.map(item=>dirtyModules.includes(item)?{...item,code:moduleDrafts[item.name]}:item);
  return applyCodeChanges(page,drafts,general,typed);
 };
 // Back to Design: the typed code becomes an ordinary unsaved edit of the page (Undo, the ribbon's
 // Save and the unsaved-edits backup cover it), so nothing is asked and nothing is lost (audit F4/F5).
 // Typed modules stay as unsaved text (codeDraftStore) until Save.
 const close=()=>{
  try{
   const components=typedPage();
   if(components&&onApply){onApply(components);setPageDraft(undefined);}
  }catch(error){console.warn('[Code] could not apply the typed code; it stays unsaved here',error);}
  onClose();
 };

 /** The app's other pages: their code is converted again with the saved modules. A page kept
  * unsaved in this App Builder is updated there (its Save writes it); any other is saved as a draft. */
 const convertAppPages=async(next:readonly CodeModule[]):Promise<string[]>=>{
  if(!request)return [];
  const updated:string[]=[];
  // All the app's other pages at once (one after another made Save take seconds: audit F10).
  await Promise.all(pageChoices.map(async choice=>{
   if(choice.apiName===page.apiName)return;
   const kept=appModeId?appDraftFor(appModeId,choice.apiName,'Desktop'):undefined;
   if(kept){
    const components=applyCodeChanges(kept.page as never,{},undefined,next);
    if(components.some((item,index)=>item!==kept.page.components[index])){
     keepAppDraft(appModeId!,{...kept.page,components:components as LightningPageMetadata['components']},kept.saved);
     updated.push(choice.label||choice.apiName);
    }
    return;
   }
   const path='/metadata/pages/'+encodeURIComponent(choice.apiName)+'/layouts/Desktop/';
   const loaded=await request<{page:LightningPageMetadata}>(path+'editor').catch(()=>null);
   if(!loaded?.page?.components)return;
   const components=applyCodeChanges(loaded.page as never,{},undefined,next);
   if(!components.some((item,index)=>item!==loaded.page.components[index]))return;
   await request(path+'draft',{method:'PUT',body:JSON.stringify({...loaded.page,components})});
   updated.push(choice.label||choice.apiName);
  }));
  return updated;
 };
 const save=async():Promise<unknown>=>{
  if(saving)return false;
  // What is typed right now (not the value read a moment after typing).
  const pageChanged=pageDraft!==undefined&&emptySubs(pageDraft)!==emptySubs(savedPageText);
  if(!pageChanged&&!dirtyModules.length){setNote('Nothing to save');return true;}
  // Save always saves, red lines or not (Publish is what refuses real errors). A line outside
  // every Sub is not lost: it is kept in (General) as a comment, and shown as a problem.
  const split=pageChanged?parsePageCode(pageText,page,eventDefinitions):null;
  if(split?.issues.length)setIssues(split.issues.map(issue=>({line:issue.line,message:issue.message})));
  // Duplicate Subs are auto-numbered in what is saved (and shown in the note below).
  const renames:SubRename[]=[...(split?.renames??[])];
  const moduleCode=new Map(dirtyModules.map(item=>{
   const deduped=autoNumberDuplicateSubs(moduleDrafts[item.name]);
   renames.push(...deduped.renames);
   return [item.name,deduped.code] as const;
  }));
  if(renames.length&&dirtyModules.length)
   setModuleDrafts(old=>({...old,...Object.fromEntries(moduleCode)}));
  const kept=split?.loose.length??0;
  if(split&&kept)split.general=[split.general,...split.loose.map(item=>"' Not in a Sub (line "+item.line+'): '+item.text.trim())]
   .filter(Boolean).join('\n');
  setSaving(true);setModuleError('');
  try{
   // 1. This page first, converted with the modules as typed: when the page cannot be saved nothing
   //    else is written, so modules and page never end up out of step (audit F12).
   //    The events that changed (a deleted Sub removes its event), its (General) code,
   //    and every event that calls a module.
   const drafts:Record<string,string>={};
   let general:string|undefined;
   if(split){
    for(const [key,text] of Object.entries(split.events)){
     const at=key.indexOf('|');
     if(text.trim()!==savedEventCode(page,key.slice(0,at),key.slice(at+1),options).trim())drafts[key]=text;
    }
    if(split.general.trim()!==generalCodeOf(page).trim())general=split.general;
   }
   const typed=modules.map(item=>dirtyModules.includes(item)?{...item,code:moduleCode.get(item.name)??moduleDrafts[item.name]}:item);
   const components=applyCodeChanges(page,drafts,general,typed);
   const changed=components.some((item,index)=>item!==page.components[index]);
   const ok=changed?await onSave(components):true;
   if(!ok){setNote('Not saved: the page could not be saved (see the message at the top)');return false;}
   // 2. The modules typed here (the server keeps each one's version: a newer one is never overwritten).
   let next=modules;
   const failed:string[]=[];
   for(const item of dirtyModules){
    try{
     const {module:saved}=await request!<{module:SavedModule}>(modulesPath(app!,item.name),{method:'PUT',
      body:JSON.stringify({code:moduleCode.get(item.name)??moduleDrafts[item.name],expectedVersion:item.version})});
     next=next.map(old=>old.name===item.name?saved:old);
    }catch(error){failed.push(item.name+': '+(error instanceof Error?error.message:String(error)));}
   }
   if(dirtyModules.length)setAppModules(app!,()=>next);
   if(failed.length){
    // The page is saved; the modules that failed keep their typed text (still unsaved) to Save again.
    setModuleDrafts(old=>Object.fromEntries(Object.entries(old).filter(([name])=>failed.some(item=>item.startsWith(name+': ')))));
    setPageDraft(undefined);
    setModuleError('Page saved, but these modules were not: '+failed.join('; ')+'. Press Save again.');
    return ok;
   }
   // 3. The app's other pages (only when a module changed).
   const others=dirtyModules.length?await convertAppPages(next):[];
   {
    setPageDraft(undefined);setModuleDrafts({});
    setNote((others.length?'Saved · also updated '+others.join(', ')+' (Publish to make them live)':'Saved')
     +(renames.length?' · '+renameNotice(renames):'')
     +(kept?' · '+kept+' line'+(kept>1?'s':'')+' outside a Sub kept as comments in (General)':''));
   }
   return ok;
  }catch(error){
   setModuleError(error instanceof Error?error.message:String(error));
   return false;
  }finally{setSaving(false);}
 };
 // The ribbon's Save runs this first when code is typed and not saved: one Save for design and code.
 const saveRef=useRef(save);saveRef.current=save;
 // Worked out only when Save is pressed (never on each key).
 const dirtyRef=useRef<()=>boolean>(()=>false);
 dirtyRef.current=()=>dirtyModules.length>0||(pageDraft!==undefined&&emptySubs(pageDraft)!==emptySubs(savedPageText));
 useEffect(()=>registerCodeSave(()=>saveRef.current(),()=>dirtyRef.current()),[]);
 const renameModule=async()=>{
  if(!module||!request||!app)return;
  const to=(window.prompt('New name for module '+module.name,module.name)??'').trim();
  if(!to||to===module.name)return;
  if(!MODULE_NAME.test(to)){setModuleError('A module name starts with a letter and has only letters, digits and _');return;}
  try{
   const renamed=module.version>0
    ?(await request<{module:SavedModule}>(modulesPath(app,module.name),{method:'PUT',body:JSON.stringify({renameTo:to})})).module
    :{name:to,code:'',version:0};
   setAppModules(app,list=>list.map(item=>item.name===module.name?renamed:item));
   setModuleDrafts(old=>{const {[module.name]:typed,...rest}=old;return typed===undefined?rest:{...rest,[to]:typed};});
   onOpen?.({componentId:MODULE_PREFIX+to});
   setNote('Module renamed: code that writes '+module.name+'.Sub must now write '+to+'.Sub');
  }catch(error){setModuleError(error instanceof Error?error.message:String(error));}
 };
 const deleteModule=async()=>{
  if(!module||!request||!app)return;
  if(!window.confirm('Delete module '+module.name+'? Pages that call its Subs will show a problem in Debug.'))return;
  try{
   if(module.version)await request(modulesPath(app,module.name),{method:'DELETE'});
   setAppModules(app,list=>list.filter(item=>item.name!==module.name));
   setModuleDrafts(old=>{const {[module.name]:_gone,...rest}=old;return rest;});
   onOpen?.({componentId:GENERAL_ID});
   setNote('Module '+module.name+' deleted');
  }catch(error){setModuleError(error instanceof Error?error.message:String(error));}
 };
 const debug=()=>{
  // Auto-number duplicate Subs in the code box first, so Debug checks the real names and the
  // notice shows what changed (a notice is not a problem).
  let text=code;let renames:SubRename[]=[];
  if(isModule){
   const deduped=autoNumberDuplicateSubs(code);
   text=deduped.code;renames=deduped.renames;
   if(renames.length)setModuleDrafts(old=>({...old,[moduleName]:text}));
  }else{
   const deduped=autoNumberPageCode(code,page,eventDefinitions);
   text=deduped.text;renames=deduped.renames;
   if(renames.length)setPageDraft(text);
  }
  const modulesNow=typedModules.map(item=>item.name===moduleName?{...item,code:text}:item);
  const found=isModule
   ?debugCode(text,{page,componentId:GENERAL_ID,event:'',objects,pages,flows,modules:modulesNow,module:moduleName})
   :debugPageCode(text,{page,objects,pages,flows,modules:typedModules,definitions:eventDefinitions});
  setIssues(found);
  const problems=found.filter(issue=>issue.severity!=='notice').length;
  setNote((problems?problems+' problem'+(problems>1?'s':''):'No problems found')
   +(renames.length?' · '+renameNotice(renames):''));
 };

 // Typing help: after @ (ThisPage components, Pages, ThisTenant, Objects and fields), and after a
 // plain name and a dot as in VB (Cart1. -> its properties, Payments. -> the module's Subs).
 type Mention={start:number;end:number;query:string;kind:'at'|'dot';name?:string};
 const [mention,setMention]=useState<Mention|null>(null);
 const [active,setActive]=useState(0);
 const componentList=useMemo(()=>[...names.values()],[names]);
 const generalNow=parsed?parsed.general:generalCodeOf(page);
 const allSubs=useMemo(()=>codeSubs(isModule?'':generalNow,typedModules),
  [isModule,generalNow,typedModules.map(item=>item.name+'\u0000'+item.code).join('\u0001')]); // eslint-disable-line react-hooks/exhaustive-deps
 const mentionList:Array<{insert:string;shown:string;label:string}>=!mention?[]:mention.kind==='at'
  ?mentionChoices(mention.query,objects,componentList,pages).map(item=>({insert:item.text,shown:'@'+item.text,label:item.label}))
  :dotChoices(mention.name??'',mention.query,componentList,allSubs).map(item=>({insert:item.insert,shown:item.text,label:item.label}));
 const findMention=(text:string,at:number)=>{
  const before=text.slice(0,at);
  const quotes=(before.split('\n').at(-1)?.match(/"/g)??[]).length;
  setActive(0);
  if(quotes%2){setMention(null);return;}
  const found=/@([A-Za-z0-9_.]*)$/.exec(before);
  if(found){setMention({start:at-found[1].length,end:at,query:found[1],kind:'at'});return;}
  // A plain name (not after @, a dot or a letter) then a dot: a component or a module.
  const dot=/(?:^|[^A-Za-z0-9_@.$])([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z0-9_]*)$/.exec(before);
  if(dot&&(componentList.some(name=>name.toLowerCase()===dot[1].toLowerCase())
   ||allSubs.some(sub=>sub.module?.toLowerCase()===dot[1].toLowerCase()))){
   setMention({start:at-dot[1].length-1-dot[2].length,end:at,query:dot[2],kind:'dot',name:dot[1]});return;
  }
  setMention(null);
 };
 const pickMention=(text:string)=>{
  if(!mention)return;
  const next=code.slice(0,mention.start)+text+code.slice(mention.end);
  edit(next,mention.start+text.length);
  if(text.endsWith('.'))requestAnimationFrame(()=>findMention(next,mention.start+text.length));
  else setMention(null);
 };
 const keyDown=(e:KeyboardEvent<HTMLTextAreaElement>)=>{
  if(mention&&mentionList.length){
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive(at=>(at+(e.key==='ArrowDown'?1:mentionList.length-1))%mentionList.length);return;}
   if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();pickMention(mentionList[Math.min(active,mentionList.length-1)].insert);return;}
   if(e.key==='Escape'){e.preventDefault();setMention(null);return;}
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void save();return;}
  if((e.ctrlKey||e.metaKey)&&(e.key.toLowerCase()==='f'||e.key.toLowerCase()==='h')){
   e.preventDefault();
   const selected=code.slice(e.currentTarget.selectionStart,e.currentTarget.selectionEnd);
   setFind(old=>({...old,open:true,replaceOpen:old.replaceOpen||e.key.toLowerCase()==='h',
    text:selected&&!selected.includes('\n')?selected:old.text}));
   requestAnimationFrame(()=>findInput.current?.select());
   return;
  }
  // Enter keeps the indent and closes the block (End If, Next, Loop, End Sub); Tab / Shift+Tab
  // move the line (or every selected line) right or left.
  const change=codeEdit(code,e.currentTarget.selectionStart,e.currentTarget.selectionEnd,
   e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey?'enter':e.key==='Tab'?(e.shiftKey?'outdent':'indent'):null);
  if(change){
   e.preventDefault();
   edit(change.text,change.caret);
   if(change.selectEnd!==undefined)requestAnimationFrame(()=>area.current?.setSelectionRange(change.caret,change.selectEnd!));
   return;
  }
  // Esc never closes the code window (that is the Design button): it only closes Find.
  if(e.key==='Escape'&&find.open){e.preventDefault();setFind(old=>({...old,open:false}));}
 };
 const lines=code.split('\n');
 const byLine=new Map<number,DebugIssue[]>();
 // Notices (auto-numbered Subs) are not marked red.
 for(const issue of issues??[])if(issue.severity!=='notice')byLine.set(issue.line,[...(byLine.get(issue.line)??[]),issue]);
 const markOf=(text:string,line:number)=>byLine.get(line)?.map(issue=>issue.mark).find(value=>value&&text.includes(value));
 // Only the lines on screen are drawn (a page can have thousands), placed exactly where the text
 // box has scrolled to: read from the box after every change, so the colours never drift.
 const [view,setView]=useState({top:0,left:0,height:600});
 // Compare the text box with the last value set here, before calling setView. The state updater
 // runs later, against React's stored state, which can be older than the box (a pending scroll
 // update): reading the box inside the updater returned a new view object on every commit and
 // looped (React #185, "Maximum update depth exceeded") after goTo scrolled.
 const viewNow=useRef(view);viewNow.current=view;
 function scrolled(){
  const box=area.current;if(!box)return;
  const next={top:box.scrollTop,left:box.scrollLeft,height:box.clientHeight};
  const old=viewNow.current;
  if(old.top===next.top&&old.left===next.left&&old.height===next.height)return;
  viewNow.current=next;
  setView(next);
 }
 useLayoutEffect(scrolled);
 useEffect(()=>{
  const box=area.current;if(!box||typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(()=>scrolled());
  observer.observe(box);
  return ()=>observer.disconnect();
 },[]); // eslint-disable-line react-hooks/exhaustive-deps
 const firstLine=Math.max(0,Math.floor(view.top/metrics.line)-10);
 const lastLine=Math.min(lines.length,firstLine+Math.ceil(view.height/metrics.line)+20);
 const shift=firstLine*metrics.line-view.top;
 // Find / Replace (Ctrl+F, Ctrl+H), as in VB6's Edit menu.
 const [find,setFind]=useState({open:false,replaceOpen:false,text:'',with:''});
 const findInput=useRef<HTMLInputElement>(null);
 const matches=find.open&&find.text?findAll(code,find.text):[];
 const currentMatch=matches.findIndex(at=>at>=caret);
 const selectMatch=(at:number)=>{
  const line=code.slice(0,at).split('\n').length;
  requestAnimationFrame(()=>{
   const box=area.current;if(!box)return;
   box.setSelectionRange(at,at+find.text.length);setCaret(at);
   box.scrollTop=Math.max(0,(line-3)*metrics.line);scrolled();
  });
 };
 const findNext=(back=false)=>{
  if(!matches.length)return;
  const from=area.current?.selectionStart??caret;
  const at=back?[...matches].reverse().find(item=>item<from)??matches[matches.length-1]
   :matches.find(item=>item>from)??matches[0];
  selectMatch(at);
 };
 const replaceOne=()=>{
  const box=area.current;if(!box||!find.text)return;
  const start=box.selectionStart,end=box.selectionEnd;
  if(code.slice(start,end).toLowerCase()!==find.text.toLowerCase()){findNext();return;}
  const next=code.slice(0,start)+find.with+code.slice(end);
  edit(next,start+find.with.length);
 };
 const replaceAll=()=>{
  if(!matches.length)return;
  let next='',last=0;
  for(const at of matches){next+=code.slice(last,at)+find.with;last=at+find.text.length;}
  edit(next+code.slice(last));
  setNote(matches.length+' replaced');
 };
 const [dataOpen,setDataOpen]=useState(false);
 const dataButton=useRef<HTMLButtonElement>(null);
 // Where the typing list shows: under the line being typed (monospace, 20px lines).
 const caretLines=code.slice(0,caret).split('\n');
 const listPlace=mention&&area.current?(()=>{
  const rect=area.current.getBoundingClientRect();
  return {top:rect.top+8+caretLines.length*metrics.line-area.current.scrollTop+2,
   left:Math.min(rect.left+12+(caretLines.at(-1)?.length??0)*metrics.char-area.current.scrollLeft,window.innerWidth-300)};
 })():null;

 // The two boxes (VB6): Component and Event of the page, or the module's Subs.
 const host=pageCodeHost(page);
 const components=useMemo(()=>{
  const list:Array<{id:string;label:string}>=[{id:GENERAL_ID,label:'(General)'}];
  if(host)list.push({id:PAGE_ID,label:'(Page)'});
  // Components A–Z, as in VB6's Object box.
  const named=page.components.filter(component=>eventsFor(component,eventDefinitions(component)).length)
   .map(component=>({id:component.id,label:names.get(component.id)??component.label??component.id}))
   .sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true,sensitivity:'base'}));
  list.push(...named);
  return list;
 },[page,eventDefinitions,names,host]);
 const has=(key:string)=>Boolean(parsed?.places.some(place=>place.key===key));
 const [pickedComponent,setPickedComponent]=useState('');
 const caretComponent=caretPlace?caretPlace.key.slice(0,caretPlace.key.indexOf('|')):'';
 const shownComponent=pickedComponent||caretComponent||GENERAL_ID;
 useEffect(()=>{setPickedComponent('');},[caretComponent]);
 useEffect(()=>{if(caretComponent&&caretComponent!==GENERAL_ID&&caretComponent!==PAGE_ID)onSelectComponent?.(caretComponent);},[caretComponent]); // eslint-disable-line react-hooks/exhaustive-deps
 const procedures=useMemo(()=>isModule?codeBlocks(code).blocks:[],[isModule,code]);
 const generalProcedures=parsed?.places.filter(place=>place.key.startsWith(GENERAL_ID+'|'))??[];

 return <div className="code-editor-host">
  <section className="code-editor" role="region" aria-label="Code editor">
   <header className="code-editor-title">
    <strong>Code</strong><span>{isModule?'Module '+moduleName:page.label||page.apiName}</span>
    <button type="button" className="code-editor-close" aria-label="Back to design" title="Back to design" onClick={close}><X size={16}/><span>Design</span></button>
   </header>
   <div className="code-editor-bar" role="group" aria-label="Where in the code">
    {isModule?<>
     <select aria-label="Object" value="general" disabled><option value="general">(General)</option></select>
     <select aria-label="Procedure" value={procedures.find(item=>caretLine>=item.start&&caretLine<=item.end)?.name??''}
      onChange={event=>{const found=procedures.find(item=>item.name===event.target.value);if(found)goTo(found.start+1,code,2);}}>
      <option value="">(Declarations)</option>
      {procedures.map(item=><option key={item.name+item.start} value={item.name}>{item.name}</option>)}
     </select>
    </>:<>
     <select aria-label="Component" value={shownComponent} onChange={event=>{
      const id=event.target.value;
      setPickedComponent(id);setIssues(null);
      if(id!==GENERAL_ID)showEvent(id);
      else if(generalProcedures[0])goTo(generalProcedures[0].start,code);
     }}>
      {components.map(item=><option key={item.id} value={item.id}>
       {item.label+(parsed?.places.some(place=>place.key.startsWith(item.id+'|'))?' ●':'')}</option>)}
     </select>
     <select aria-label="Event" value={shownComponent===GENERAL_ID?(caretPlace?.key.slice(GENERAL_ID.length+1)??''):caretPlace?.key.slice(shownComponent.length+1)??''}
      onChange={event=>{
       const value=event.target.value;
       if(shownComponent===GENERAL_ID){const found=generalProcedures.find(place=>place.key===GENERAL_ID+'|'+value);if(found)goTo(found.start+1,code,2);return;}
       showEvent(shownComponent,value);
      }}>
      {shownComponent===GENERAL_ID
       ?<><option value="">(Declarations)</option>{generalProcedures.map(place=>{const name=place.key.slice(GENERAL_ID.length+1);
        return <option key={place.key+place.start} value={name}>{name}</option>;})}</>
       :<><option value="" disabled>Event…</option>{events.filter(item=>item.componentId===shownComponent).map(item=>
        <option key={item.event} value={item.event}>{item.label+(has(item.componentId+'|'+item.event)?' ●':'')}</option>)}</>}
     </select>
    </>}
   </div>
   <div className="code-editor-bar code-editor-tools" role="toolbar" aria-label="Code tools">
    {/* One Save: the ribbon's Save (or Ctrl+S here) saves design and code together (audit F4). */}
    <button type="button" onClick={debug} title="Check this code"><Bug size={15}/><span>Debug</span></button>
    <span className="code-editor-sep" aria-hidden="true"/>
    {loadScreenTargets&&<span className="code-editor-picker" title="Pick a page or MultiPage">
     <ScreenPicker pages={pages} apps={screenApps} loadTargets={loadScreenTargets} onPick={args=>{
      const at=Math.min(caret,code.length);
      // Inside SCREEN(…) the picked page fills it; anywhere else the page name goes in.
      if(/SCREEN\s*\([^()]*$/i.test(code.slice(0,at))){const placed=placeScreenArgs(code,at,args);edit(placed.text,placed.caret);}
      else insertAt(args);
     }} onClose={()=>requestAnimationFrame(()=>area.current?.focus())}/></span>}
    <button type="button" onClick={()=>{setFind(old=>({...old,open:true}));requestAnimationFrame(()=>findInput.current?.select());}}
     title="Find and replace (Ctrl+F, Ctrl+H)"><Search size={15}/><span>Find</span></button>
    <button ref={dataButton} type="button" aria-expanded={dataOpen} onMouseDown={event=>event.preventDefault()}
     onClick={()=>setDataOpen(open=>!open)} title="Pick an Object or field"><Database size={15}/><span>Data</span></button>
    {isModule&&module&&<>
     <button type="button" onClick={()=>void renameModule()} title="Rename this module"><Pencil size={15}/><span>Rename</span></button>
     <button type="button" onClick={()=>void deleteModule()} title="Delete this module"><Trash2 size={15}/><span>Delete</span></button>
    </>}
    <span className="code-editor-note" role="status">{moduleError||loadError?<b className="code-editor-error">{moduleError||loadError}</b>:null}
     {note}{dirtyCount?(note?' · ':'')+'not saved':''}</span>
   </div>
   {find.open&&<div className="code-editor-find" role="search" aria-label="Find and replace">
    <Search size={14} aria-hidden="true"/>
    <input ref={findInput} autoFocus value={find.text} placeholder="Find" aria-label="Find"
     onChange={event=>setFind(old=>({...old,text:event.target.value}))}
     onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();findNext(event.shiftKey);}
      if(event.key==='Escape'){event.preventDefault();setFind(old=>({...old,open:false}));area.current?.focus();}}}/>
    <span className="code-editor-find-count">{find.text?(matches.length?(currentMatch<0?matches.length:currentMatch+1)+' of '+matches.length:'No match'):''}</span>
    <button type="button" onClick={()=>findNext(true)} title="Previous (Shift+Enter)">↑</button>
    <button type="button" onClick={()=>findNext()} title="Next (Enter)">↓</button>
    <button type="button" onClick={()=>setFind(old=>({...old,replaceOpen:!old.replaceOpen}))} aria-expanded={find.replaceOpen}>Replace…</button>
    {find.replaceOpen&&<>
     <input value={find.with} placeholder="Replace with" aria-label="Replace with" onChange={event=>setFind(old=>({...old,with:event.target.value}))}
      onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();replaceOne();}}}/>
     <button type="button" onClick={replaceOne}>Replace</button>
     <button type="button" onClick={replaceAll}>Replace all</button>
    </>}
    <button type="button" className="code-editor-find-close" aria-label="Close find" onClick={()=>{setFind(old=>({...old,open:false}));area.current?.focus();}}><X size={14}/></button>
   </div>}
   <div className={'code-editor-body'+(issues?.length?' has-issues':'')}>
    <div ref={gutter} className="code-editor-gutter" aria-hidden="true">
     <div style={{transform:'translateY('+shift+'px)'}}>
      {lines.slice(firstLine,lastLine).map((_,offset)=>{const line=firstLine+offset+1;
       return <div key={line} className={byLine.has(line)?'is-error':''}>{line}</div>;})}
     </div>
    </div>
    <div className="code-editor-text">
     <pre ref={layer} className="code-editor-layer" aria-hidden="true">
      <div style={{transform:'translate('+(-view.left)+'px, '+shift+'px)'}}>
       {lines.slice(firstLine,lastLine).map((text,offset)=>{const line=firstLine+offset+1;
        return <CodeLine key={line} text={text} error={byLine.has(line)}
         title={byLine.get(line)?.map(issue=>issue.message).join('\n')} mark={markOf(text,line)}/>;})}
      </div>
     </pre>
     <textarea ref={area} value={code} spellCheck={false} autoComplete="off" wrap="off" aria-label="Code"
      disabled={isModule&&!module}
      placeholder={isModule?"Public Sub OpenTill()\n  SCREEN(Till)\nEnd Sub\n\nPublic Function WithVat(amount)\n  WithVat = amount * 1.2\nEnd Function"
       :"' Pick a component and an event above, or write:\nPrivate Sub PayButton_Click()\n  Payments.OpenTill\nEnd Sub"}
      onChange={event=>{edit(event.target.value);findMention(event.target.value,event.target.selectionStart);setCaret(event.target.selectionStart);}}
      onKeyDown={keyDown} onScroll={scrolled} onBlur={()=>setMention(null)}
      onSelect={event=>setCaret(event.currentTarget.selectionStart)} onClick={event=>{setCaret(event.currentTarget.selectionStart);setMention(null);}}/>
    </div>
   </div>
   {issues&&issues.length>0&&<ul className="code-editor-problems" aria-label="Problems">
    {issues.map((issue,index)=><li key={index} className={issue.severity==='notice'?'is-notice':''}>
     <button type="button" onClick={()=>goTo(issue.line)}>
     <b>Line {issue.line}</b> {issue.message}</button></li>)}
   </ul>}
  </section>
  {mention&&mentionList.length>0&&listPlace&&createPortal(<div className="code-editor-mentions" role="listbox" aria-label="Pick a value"
   style={{top:listPlace.top,left:listPlace.left}}>
   {mentionList.map((item,index)=><button key={item.shown} type="button" role="option" aria-selected={index===active}
    className={index===active?'is-active':''} onMouseDown={event=>{event.preventDefault();pickMention(item.insert);}}
    ref={index===active?node=>node?.scrollIntoView({block:'nearest'}):undefined}>
    <span>{item.shown}</span>{item.label&&<small>{item.label}</small>}</button>)}
  </div>,document.body)}
  {dataOpen&&createPortal(<DataPicker anchor={dataButton.current} objects={objects}
   onPick={text=>{insertAt(text);setDataOpen(false);}} onClose={()=>setDataOpen(false)}/>,document.body)}
 </div>;
}

/** Objects with their fields under them (folded), and a search box: a click puts @Object or @Object.Field in. */
function DataPicker({anchor,objects,onPick,onClose}:{anchor:HTMLElement|null;objects:readonly CodeObject[];
 onPick:(text:string)=>void;onClose:()=>void}){
 const [query,setQuery]=useState('');
 const [open,setOpen]=useState<Record<string,boolean>>({});
 const panel=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const outside=(event:MouseEvent)=>{const target=event.target as Node;
   if(!panel.current?.contains(target)&&!anchor?.contains(target))onClose();};
  const escape=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape'){event.stopPropagation();onClose();}};
  document.addEventListener('mousedown',outside);document.addEventListener('keydown',escape,true);
  return ()=>{document.removeEventListener('mousedown',outside);document.removeEventListener('keydown',escape,true);};
 },[anchor,onClose]);
 const rect=anchor?.getBoundingClientRect();
 const q=query.trim().toLowerCase();
 const rows=objects.map(object=>{
  const objectHit=!q||(object.apiName+' '+object.label).toLowerCase().includes(q);
  const fields=object.fields.filter(field=>objectHit||(field.apiName+' '+field.label).toLowerCase().includes(q));
  return {object,fields,show:objectHit||fields.length>0};
 }).filter(row=>row.show);
 return <div ref={panel} className="code-editor-data" role="dialog" aria-label="Pick an Object or field"
  style={{top:(rect?.bottom??80)+4,left:Math.max(6,Math.min(rect?.left??80,window.innerWidth-330))}}>
  <input autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search objects or fields" aria-label="Search objects or fields"/>
  <div className="code-editor-data-list">
   {rows.map(({object,fields})=>{
    const isOpen=Boolean(q)||open[object.apiName];
    return <div key={object.apiName} role="group" aria-label={object.label}>
     <div className="code-editor-data-object">
      <button type="button" className="code-editor-data-toggle" aria-label={(isOpen?'Hide':'Show')+' fields of '+object.label}
       onClick={()=>setOpen(old=>({...old,[object.apiName]:!old[object.apiName]}))}>{isOpen?'▾':'▸'}</button>
      <button type="button" className="code-editor-data-pick" onClick={()=>onPick('@'+object.apiName)}>
       <b>{object.apiName}</b><small>{object.label}</small></button>
     </div>
     {isOpen&&fields.map(field=><button key={field.apiName} type="button" className="code-editor-data-field"
      onClick={()=>onPick('@'+object.apiName+'.'+field.apiName)}>
      <span>{field.apiName}</span><small>{field.label}{field.dataType?' · '+field.dataType:''}</small></button>)}
    </div>;
   })}
   {!rows.length&&<div className="code-editor-data-empty">Nothing found</div>}
  </div>
 </div>;
}
