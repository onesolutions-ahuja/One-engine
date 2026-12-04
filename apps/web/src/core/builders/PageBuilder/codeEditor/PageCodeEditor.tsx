import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Bug,Database,Pencil,Save,Sigma,Trash2,X} from 'lucide-react';
import {FORMULA_DICTIONARY} from '../../../../../../server/src/page-compiler/code/formulaDictionary.js';
import ScreenPicker from '../ScreenPicker';
import {placeScreenArgs,type ScreenPickerApps} from '../screenPickerTree';
import type {ScreenTarget} from '../actionArgumentSuggestions';
import {actionToCode,actionsOf,applyCodeChanges,codeHelpItems,codeSubs,componentNames,debugCode,dotChoices,eventsFor,generalCodeOf,mentionChoices,
 pageCodeHost,subName,GENERAL_ID,PAGE_ID,PAGE_LOAD,type CodeHelpItem,
 type CodeComponent,type CodeEvent,type CodeFlow,type CodeModule,type CodeObject,type DebugIssue} from './codeEditorModel';
import {appDraftFor,keepAppDraft} from '../editor/management/appDraftStore';
import type {LightningPageMetadata} from '../../../metadata/Definitions/metadata';
import './PageCodeEditor.css';

type EditorPage={apiName:string;label:string;pageType:string;status:string;components:readonly CodeComponent[]};
type EventDefinitions=(component:CodeComponent)=>ReadonlyArray<{apiName:string;label:string}>;
const DECLARATIONS='declarations';
/** App Modules in the Component box: "__module:<Name>" (like a VB6 project's .bas files). */
const MODULE_PREFIX='__module:';
const NEW_MODULE='__newmodule';
const isModuleId=(id:string)=>id.startsWith(MODULE_PREFIX);
const moduleNameOf=(id:string)=>id.slice(MODULE_PREFIX.length);
const MODULE_NAME=/^[A-Za-z][A-Za-z0-9_]{0,59}$/;
type SavedModule=CodeModule&{version:number};
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
const modulesPath=(app:string,name?:string)=>'/metadata/apps/'+encodeURIComponent(app)+'/code-modules'+(name?'/'+encodeURIComponent(name):'');

/**
 * The Code Editor (like the VB6 code window): Page, Component and Event at the top; Save,
 * Debug, the page picker and the data picker below; then the code of that one event.
 * (Page) has Load (runs each time the page opens); (General) holds Subs every event can call.
 * In an app, Module <Name> boxes hold Subs and Functions every page of the app can call.
 * Nothing is saved until Save. Save writes every event changed here on this page, and the modules
 * changed here; the app's other pages are then converted again (their code calls the modules).
 */
export default function PageCodeEditor({page,pages,pageChoices,objects,flows,eventDefinitions,start,
 onSelectComponent,loadScreenTargets,screenApps,homePageOf,onSwitchPage,onSave,onClose,app,appModeId,request}:{
 page:EditorPage;
 /** Every page (page picker, SCREEN checks). */
 pages:readonly {apiName:string;label:string;pageType:string;status:string}[];
 /** The pages the Page box lists (this app's pages, or just this page). */
 pageChoices:readonly {apiName:string;label:string}[];
 objects:readonly CodeObject[];
 flows:readonly CodeFlow[];
 eventDefinitions:EventDefinitions;
 start:{componentId:string;event?:string};
 /** A component picked in the Component box is also picked in Page structure. */
 onSelectComponent?:(id:string)=>void;
 loadScreenTargets?:(page:string)=>Promise<readonly ScreenTarget[]>;
 screenApps?:()=>ScreenPickerApps;
 homePageOf?:(app:string)=>string|undefined;
 onSwitchPage?:(apiName:string)=>void;
 /** Writes the page with the new code (the page's normal Save). */
 onSave:(components:CodeComponent[])=>Promise<boolean>;
 onClose:()=>void;
 /** The app whose modules this page can use (App Builder); none: no modules. */
 app?:string;
 /** App Builder: unsaved pages of the app are kept here (their module code is updated there). */
 appModeId?:string;
 request?:Request;
}){
 // App Modules: loaded once per app; the code typed in them is in drafts until Save.
 const requestRef=useRef(request);
 requestRef.current=request;
 const [modules,setModules]=useState<SavedModule[]>([]);
 const [moduleError,setModuleError]=useState('');
 useEffect(()=>{
  const load=requestRef.current;
  if(!app||!load){setModules([]);return;}
  let live=true;
  load<{modules:SavedModule[]}>(modulesPath(app)).then(result=>{if(live)setModules(result.modules??[]);})
   .catch(error=>{if(live)setModuleError('Modules did not load: '+(error instanceof Error?error.message:String(error)));});
  return ()=>{live=false;};
 // Loaded once per app (the request function may be a new one on every render).
 },[app]); // eslint-disable-line react-hooks/exhaustive-deps
 const names=useMemo(()=>componentNames(page),[page]);
 const host=pageCodeHost(page);
 const choices=useMemo(()=>{
  const list:Array<{id:string;label:string;events:CodeEvent[]}>=[];
  if(host){
   list.push({id:PAGE_ID,label:'(Page)',events:[{key:PAGE_LOAD,label:'Load',hasCode:Boolean(actionsOf(host)[PAGE_LOAD])}]});
   list.push({id:GENERAL_ID,label:'(General)',events:[{key:DECLARATIONS,label:'(Declarations)',hasCode:Boolean(generalCodeOf(page).trim())}]});
  }
  for(const component of page.components){
   const events=eventsFor(component,eventDefinitions(component));
   if(events.length)list.push({id:component.id,label:names.get(component.id)??component.label??component.id,events});
  }
  for(const module of modules)list.push({id:MODULE_PREFIX+module.name,label:'Module '+module.name,
   events:[{key:DECLARATIONS,label:'(Declarations)',hasCode:Boolean(module.code.trim())}]});
  return list;
 },[page,eventDefinitions,names,host,modules]);
 const [componentId,setComponentId]=useState(start.componentId);
 // Double-clicking another component (canvas or left) shows its code here.
 useEffect(()=>{setComponentId(start.componentId);if(start.event)setEvent(start.event);},[start]); // eslint-disable-line react-hooks/exhaustive-deps
 const current=choices.find(item=>item.id===componentId)??choices.find(item=>item.id!==PAGE_ID&&item.id!==GENERAL_ID)??choices[0];
 const [event,setEvent]=useState(start.event??'');
 const events=current?.events??[];
 const chosenEvent=events.find(item=>item.key===event)?.key
  ??events.find(item=>item.hasCode)?.key??events[0]?.key??'';
 // Unsaved code per component and event (this page only).
 const [drafts,setDrafts]=useState<Record<string,string>>({});
 const [saving,setSaving]=useState(false);
 const [note,setNote]=useState('');
 const [issues,setIssues]=useState<DebugIssue[]|null>(null);
 const savedCodeOf=(id:string,name:string):string=>{
  if(id===GENERAL_ID)return generalCodeOf(page);
  if(isModuleId(id))return modules.find(module=>module.name===moduleNameOf(id))?.code??'';
  const component=id===PAGE_ID?host:page.components.find(item=>item.id===id);
  if(!component)return '';
  return actionToCode(actionsOf(component)[name],name,names.get(component.id)??'',{flows,homePageOf});
 };
 const key=(current?.id??'')+'|'+chosenEvent;
 const isModule=Boolean(current&&isModuleId(current.id));
 const isGeneral=current?.id===GENERAL_ID||isModule;
 /** The modules with what is typed in them now (Debug and conversion use these). */
 const typedModules:CodeModule[]=modules.map(module=>{
  const typed=drafts[MODULE_PREFIX+module.name+'|'+DECLARATIONS];
  return {name:module.name,code:typed??module.code};
 });
 const code=drafts[key]??(current&&chosenEvent?savedCodeOf(current.id,chosenEvent):'');
 const dirtyKeys=Object.keys(drafts).filter(draftKey=>{
  const at=draftKey.indexOf('|');
  return drafts[draftKey]!==savedCodeOf(draftKey.slice(0,at),draftKey.slice(at+1));
 });
 // The left panel asks before a single click leaves unsaved code.
 useEffect(()=>{document.body.dataset.codeUnsaved=dirtyKeys.length?'1':'';},[dirtyKeys.length]);
 useEffect(()=>()=>{delete document.body.dataset.codeUnsaved;},[]);
 // Another page: its own components (unsaved code here was confirmed away first).
 useEffect(()=>{setDrafts({});setIssues(null);setNote('');},[page.apiName]);
 useEffect(()=>{if(!choices.some(item=>item.id===componentId)&&current)setComponentId(current.id);},[choices,componentId,current]);

 // While the editor is open the canvas is hidden: its floating handles and data icons are hidden too.
 useEffect(()=>{document.body.classList.add('code-editor-open');return ()=>document.body.classList.remove('code-editor-open');},[]);
 const area=useRef<HTMLTextAreaElement>(null);
 const layer=useRef<HTMLPreElement>(null);
 const gutter=useRef<HTMLDivElement>(null);
 const [caret,setCaret]=useState(0);
 const edit=(next:string,at?:number)=>{
  setDrafts(old=>({...old,[key]:next}));
  setIssues(null);setNote('');
  if(at!==undefined)requestAnimationFrame(()=>{area.current?.focus();area.current?.setSelectionRange(at,at);setCaret(at);});
 };
 const insertAt=(text:string)=>{
  const at=Math.min(caret,code.length);
  edit(code.slice(0,at)+text+code.slice(at),at+text.length);
 };
 const confirmLeave=()=>!dirtyKeys.length||window.confirm('Code not saved. Leave without saving?');
 const close=()=>{if(confirmLeave())onClose();};
 const generalDraft=(GENERAL_ID+'|'+DECLARATIONS) in drafts?drafts[GENERAL_ID+'|'+DECLARATIONS]:undefined;
 /** The app's other pages: their code is converted again with the saved modules. A page kept
  * unsaved in this App Builder is updated there (its Save writes it); any other is saved as a draft. */
 const convertAppPages=async(next:readonly CodeModule[]):Promise<string[]>=>{
  if(!request)return [];
  const updated:string[]=[];
  for(const choice of pageChoices){
   if(choice.apiName===page.apiName)continue;
   const kept=appModeId?appDraftFor(appModeId,choice.apiName,'Desktop'):undefined;
   if(kept){
    const components=applyCodeChanges(kept.page as never,{},undefined,next);
    if(components.some((item,index)=>item!==kept.page.components[index])){
     keepAppDraft(appModeId!,{...kept.page,components:components as LightningPageMetadata['components']},kept.saved);
     updated.push(choice.label||choice.apiName);
    }
    continue;
   }
   const path='/metadata/pages/'+encodeURIComponent(choice.apiName)+'/layouts/Desktop/';
   const loaded=await request<{page:LightningPageMetadata}>(path+'editor').catch(()=>null);
   if(!loaded?.page?.components)continue;
   const components=applyCodeChanges(loaded.page as never,{},undefined,next);
   if(!components.some((item,index)=>item!==loaded.page.components[index]))continue;
   await request(path+'draft',{method:'PUT',body:JSON.stringify({...loaded.page,components})});
   updated.push(choice.label||choice.apiName);
  }
  return updated;
 };
 const save=async()=>{
  if(saving||!dirtyKeys.length){setNote(dirtyKeys.length?'':'Nothing to save');return;}
  setSaving(true);setModuleError('');
  try{
   // 1. Modules typed here (the server keeps each one's version: a newer one is never overwritten).
   const moduleKeys=dirtyKeys.filter(draftKey=>isModuleId(draftKey.slice(0,draftKey.indexOf('|'))));
   let next=modules;
   for(const draftKey of moduleKeys){
    const name=moduleNameOf(draftKey.slice(0,draftKey.indexOf('|')));
    const old=modules.find(module=>module.name===name);
    const {module}=await request!<{module:SavedModule}>(modulesPath(app!,name),{method:'PUT',
     body:JSON.stringify({code:drafts[draftKey],expectedVersion:old?.version??0})});
    next=next.map(item=>item.name===name?module:item);
   }
   if(moduleKeys.length)setModules(next);
   // 2. This page: its events, its (General) code, and every event that calls a module.
   const eventDrafts=Object.fromEntries(dirtyKeys.filter(draftKey=>!draftKey.startsWith(GENERAL_ID+'|')
    &&!isModuleId(draftKey.slice(0,draftKey.indexOf('|')))).map(draftKey=>[draftKey,drafts[draftKey]]));
   const components=applyCodeChanges(page,eventDrafts,generalDraft,next);
   const changed=components.some((item,index)=>item!==page.components[index]);
   const ok=changed?await onSave(components):true;
   // 3. The app's other pages (only when a module changed).
   const others=moduleKeys.length?await convertAppPages(next):[];
   if(ok){
    setDrafts({});
    setNote(others.length?'Saved · also updated '+others.join(', ')+' (Publish to make them live)':'Saved');
   }
  }catch(error){
   setModuleError(error instanceof Error?error.message:String(error));
  }finally{setSaving(false);}
 };
 /** + New module: like Project > Add Module in VB6. */
 const addModule=()=>{
  const name=(window.prompt('Name of the new module (letters, digits and _), e.g. Payments')??'').trim();
  if(!name)return;
  if(!MODULE_NAME.test(name)){setModuleError('A module name starts with a letter and has only letters, digits and _');return;}
  if(modules.some(module=>module.name.toLowerCase()===name.toLowerCase())){setModuleError('There is already a module called '+name);return;}
  setModules(old=>[...old,{name,code:'',version:0}]);
  setComponentId(MODULE_PREFIX+name);setEvent(DECLARATIONS);setModuleError('');
 };
 const renameModule=async()=>{
  if(!current||!isModuleId(current.id)||!request||!app)return;
  const name=moduleNameOf(current.id);
  const to=(window.prompt('New name for module '+name,name)??'').trim();
  if(!to||to===name)return;
  if(!MODULE_NAME.test(to)){setModuleError('A module name starts with a letter and has only letters, digits and _');return;}
  try{
   const saved=modules.find(module=>module.name===name);
   const renamed=saved&&saved.version>0
    ?(await request<{module:SavedModule}>(modulesPath(app,name),{method:'PUT',body:JSON.stringify({renameTo:to})})).module
    :{name:to,code:'',version:0};
   setModules(old=>old.map(module=>module.name===name?renamed:module));
   setDrafts(old=>Object.fromEntries(Object.entries(old).map(([draftKey,value])=>
    [draftKey.startsWith(MODULE_PREFIX+name+'|')?MODULE_PREFIX+to+draftKey.slice(MODULE_PREFIX.length+name.length):draftKey,value])));
   setComponentId(MODULE_PREFIX+to);
   setNote('Module renamed: code that writes '+name+'.Sub must now write '+to+'.Sub');
  }catch(error){setModuleError(error instanceof Error?error.message:String(error));}
 };
 const deleteModule=async()=>{
  if(!current||!isModuleId(current.id)||!request||!app)return;
  const name=moduleNameOf(current.id);
  if(!window.confirm('Delete module '+name+'? Pages that call its Subs will show a problem in Debug.'))return;
  try{
   if(modules.find(module=>module.name===name)?.version)await request(modulesPath(app,name),{method:'DELETE'});
   setModules(old=>old.filter(module=>module.name!==name));
   setDrafts(old=>Object.fromEntries(Object.entries(old).filter(([draftKey])=>!draftKey.startsWith(MODULE_PREFIX+name+'|'))));
   setComponentId(GENERAL_ID);setNote('Module '+name+' deleted');
  }catch(error){setModuleError(error instanceof Error?error.message:String(error));}
 };
 const debug=()=>{
  if(!current)return;
  const found=debugCode(code,{page,componentId:isModule?GENERAL_ID:current.id,event:chosenEvent,objects,pages,flows,general:generalDraft,
   modules:typedModules,...(isModule?{module:moduleNameOf(current.id)}:{})});
  setIssues(found);
  setNote(found.length?found.length+' problem'+(found.length>1?'s':''):'No problems found');
 };
 // Typing help: after @ (ThisPage components, Pages, ThisTenant, Objects and fields), and after a
 // plain name and a dot as in VB (Cart1. -> its properties, Payments. -> the module's Subs).
 type Mention={start:number;end:number;query:string;kind:'at'|'dot';name?:string};
 const [mention,setMention]=useState<Mention|null>(null);
 const [active,setActive]=useState(0);
 const componentList=useMemo(()=>[...names.values()],[names]);
 const allSubs=useMemo(()=>codeSubs(generalDraft??generalCodeOf(page),typedModules),
  [generalDraft,page,typedModules.map(module=>module.name+'\u0000'+module.code).join('\u0001')]); // eslint-disable-line react-hooks/exhaustive-deps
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
 const [helpOpen,setHelpOpen]=useState(false);
 const helpButton=useRef<HTMLButtonElement>(null);
 const helpItems=useMemo(()=>codeHelpItems(allSubs,FORMULA_DICTIONARY),[allSubs]);
 const keyDown=(e:KeyboardEvent<HTMLTextAreaElement>)=>{
  if(mention&&mentionList.length){
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive(at=>(at+(e.key==='ArrowDown'?1:mentionList.length-1))%mentionList.length);return;}
   if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();pickMention(mentionList[Math.min(active,mentionList.length-1)].insert);return;}
   if(e.key==='Escape'){e.preventDefault();setMention(null);return;}
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void save();return;}
  if(e.key==='Tab'&&!e.shiftKey){
   e.preventDefault();
   const start=e.currentTarget.selectionStart,end=e.currentTarget.selectionEnd;
   edit(code.slice(0,start)+'  '+code.slice(end),start+2);
  }
  if(e.key==='Escape'){e.preventDefault();close();}
 };
 const goTo=(line:number)=>{
  const at=code.split('\n').slice(0,line-1).reduce((sum,text)=>sum+text.length+1,0);
  requestAnimationFrame(()=>{area.current?.focus();area.current?.setSelectionRange(at,at);setCaret(at);});
 };
 const lines=code.split('\n');
 const byLine=new Map<number,DebugIssue[]>();
 for(const issue of issues??[])byLine.set(issue.line,[...(byLine.get(issue.line)??[]),issue]);
 const markLine=(text:string,line:number)=>{
  const found=byLine.get(line);
  if(!found)return text||' ';
  const mark=found.map(issue=>issue.mark).find(value=>value&&text.includes(value));
  if(!mark)return text||' ';
  const at=text.indexOf(mark);
  return <>{text.slice(0,at)}<mark>{mark}</mark>{text.slice(at+mark.length)}</>;
 };
 const scrolled=()=>{
  if(layer.current&&area.current){layer.current.scrollTop=area.current.scrollTop;layer.current.scrollLeft=area.current.scrollLeft;}
  if(gutter.current&&area.current)gutter.current.scrollTop=area.current.scrollTop;
 };
 const choosePage=(apiName:string)=>{
  if(apiName===page.apiName||!onSwitchPage)return;
  if(!confirmLeave())return;
  setDrafts({});onSwitchPage(apiName);
 };
 const [dataOpen,setDataOpen]=useState(false);
 const dataButton=useRef<HTMLButtonElement>(null);
 // Where the @ list shows: under the line being typed (monospace, 20px lines).
 const caretLine=code.slice(0,caret).split('\n');
 const listPlace=mention&&area.current?(()=>{
  const rect=area.current.getBoundingClientRect();
  return {top:rect.top+8+caretLine.length*20-area.current.scrollTop+2,
   left:Math.min(rect.left+12+(caretLine.at(-1)?.length??0)*7.8-area.current.scrollLeft,window.innerWidth-300)};
 })():null;

 return <div className="code-editor-host">
  <section className="code-editor" role="region" aria-label="Code editor">
   <header className="code-editor-title">
    <strong>Code</strong><span>{page.label||page.apiName}</span>
    <button type="button" className="code-editor-close" aria-label="Back to design" title="Back to design" onClick={close}><X size={16}/><span>Design</span></button>
   </header>
   <div className="code-editor-bar" role="group" aria-label="What to edit">
    <select aria-label="Page" value={page.apiName} disabled={!onSwitchPage||pageChoices.length<2}
     onChange={event=>choosePage(event.target.value)}>
     {(pageChoices.some(item=>item.apiName===page.apiName)?pageChoices:[{apiName:page.apiName,label:page.label},...pageChoices])
      .map(item=><option key={item.apiName} value={item.apiName}>{item.label||item.apiName}</option>)}
    </select>
    <select aria-label="Component" value={current?.id??''} onChange={event=>{
     const id=event.target.value;
     if(id===NEW_MODULE){addModule();return;}
     setComponentId(id);setEvent('');setIssues(null);
     if(id!==PAGE_ID&&id!==GENERAL_ID&&!isModuleId(id))onSelectComponent?.(id);}}>
     {!choices.length&&<option value="">No components with events</option>}
     {choices.map(item=><option key={item.id} value={item.id}>
      {item.label+(item.events.some(e=>e.hasCode)?' ●':'')}</option>)}
     {app&&request&&<option value={NEW_MODULE}>+ New module…</option>}
    </select>
    <select aria-label="Event" value={chosenEvent} disabled={!events.length} onChange={event=>{setEvent(event.target.value);setIssues(null);}}>
     {events.map(item=><option key={item.key} value={item.key}>{item.label+(item.hasCode?' ●':'')+
      (dirtyKeys.includes((current?.id??'')+'|'+item.key)?' *':'')}</option>)}
    </select>
   </div>
   <div className="code-editor-bar code-editor-tools" role="toolbar" aria-label="Code tools">
    <button type="button" onClick={()=>void save()} disabled={saving} title="Save (Ctrl+S)">
     <Save size={15}/><span>{saving?'Saving…':'Save'}</span></button>
    <button type="button" onClick={debug} disabled={!current} title="Check this code"><Bug size={15}/><span>Debug</span></button>
    <span className="code-editor-sep" aria-hidden="true"/>
    {loadScreenTargets&&<span className="code-editor-picker" title="Pick a page or MultiPage">
     <ScreenPicker pages={pages} apps={screenApps} loadTargets={loadScreenTargets} onPick={args=>{
      const at=Math.min(caret,code.length);
      // Inside SCREEN(…) the picked page fills it; anywhere else the page name goes in.
      if(/SCREEN\s*\([^()]*$/i.test(code.slice(0,at))){const placed=placeScreenArgs(code,at,args);edit(placed.text,placed.caret);}
      else insertAt(args);
     }} onClose={()=>requestAnimationFrame(()=>area.current?.focus())}/></span>}
    <button ref={dataButton} type="button" aria-expanded={dataOpen} onMouseDown={event=>event.preventDefault()}
     onClick={()=>setDataOpen(open=>!open)} title="Pick an Object or field"><Database size={15}/><span>Data</span></button>
    <button ref={helpButton} type="button" aria-expanded={helpOpen} onMouseDown={event=>event.preventDefault()}
     onClick={()=>setHelpOpen(open=>!open)} title="Pick a statement, function or Sub"><Sigma size={15}/><span>ƒx</span></button>
    {isModule&&<>
     <button type="button" onClick={()=>void renameModule()} title="Rename this module"><Pencil size={15}/><span>Rename</span></button>
     <button type="button" onClick={()=>void deleteModule()} title="Delete this module"><Trash2 size={15}/><span>Delete</span></button>
    </>}
    <span className="code-editor-note" role="status">{moduleError?<b className="code-editor-error">{moduleError}</b>:null}
     {note}{dirtyKeys.length?(note?' · ':'')+dirtyKeys.length+' not saved':''}</span>
   </div>
   <div className="code-editor-sub">{!current?'Select a component':isModule?"' Module "+moduleNameOf(current.id)+": Public Subs and Functions every page of this app can call (Name or "+moduleNameOf(current.id)+".Name). Private: only this module."
    :isGeneral?"' Shared code: Public Sub Name(inputs) … End Sub, Function Name(inputs) … Name = value … End Function. Other pages run a Public Sub with @Pages."+page.apiName+".Name."
    :subName(current.id===PAGE_ID?'':current.label,chosenEvent)}</div>
   <div className={'code-editor-body'+(issues?.length?' has-issues':'')}>
    <div ref={gutter} className="code-editor-gutter" aria-hidden="true">
     {lines.map((_,index)=><div key={index} className={byLine.has(index+1)?'is-error':''}>{index+1}</div>)}
    </div>
    <div className="code-editor-text">
     <pre ref={layer} className="code-editor-layer" aria-hidden="true">
      {lines.map((text,index)=><div key={index} className={byLine.has(index+1)?'is-error':''}
       title={byLine.get(index+1)?.map(issue=>issue.message).join('\n')}>{markLine(text,index+1)}</div>)}
     </pre>
     <textarea ref={area} value={code} spellCheck={false} autoComplete="off" wrap="off" aria-label="Code"
      disabled={!current||!chosenEvent}
      placeholder={isModule?"Public Sub OpenTill()\n  SCREEN(Till)\nEnd Sub\n\nPublic Function WithVat(amount)\n  WithVat = amount * 1.2\nEnd Function"
       :isGeneral?"Public Sub OpenPayment()\n  SCREEN(Payment)\nEnd Sub":"' Write the steps for this event, e.g.\nIf @ThisPage.Cart1.Total > 0 Then\n  SCREEN(Payment)\nEnd If"}
      onChange={event=>{edit(event.target.value);findMention(event.target.value,event.target.selectionStart);setCaret(event.target.selectionStart);}}
      onKeyDown={keyDown} onScroll={scrolled} onBlur={()=>setMention(null)}
      onSelect={event=>setCaret(event.currentTarget.selectionStart)} onClick={event=>{setCaret(event.currentTarget.selectionStart);setMention(null);}}/>
    </div>
   </div>
   {!isGeneral&&<div className="code-editor-sub">End Sub</div>}
   {issues&&issues.length>0&&<ul className="code-editor-problems" aria-label="Problems">
    {issues.map((issue,index)=><li key={index}><button type="button" onClick={()=>goTo(issue.line)}>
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
  {helpOpen&&createPortal(<FunctionPicker anchor={helpButton.current} items={helpItems}
   onPick={text=>{insertAt(text);setHelpOpen(false);}} onClose={()=>setHelpOpen(false)}/>,document.body)}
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

/** ƒx: statements, functions (with their help) and the Subs this code can call; a click puts it in. */
function FunctionPicker({anchor,items,onPick,onClose}:{anchor:HTMLElement|null;items:readonly CodeHelpItem[];
 onPick:(text:string)=>void;onClose:()=>void}){
 const [query,setQuery]=useState('');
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
 const shown=items.filter(item=>!q||(item.name+' '+item.help+' '+item.group).toLowerCase().includes(q)).slice(0,300);
 const groups=[...new Set(shown.map(item=>item.group))];
 return <div ref={panel} className="code-editor-data" role="dialog" aria-label="Pick a statement, function or Sub"
  style={{top:(rect?.bottom??80)+4,left:Math.max(6,Math.min(rect?.left??80,window.innerWidth-330))}}>
  <input autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search functions and Subs" aria-label="Search functions and Subs"/>
  <div className="code-editor-data-list">
   {groups.map(group=><div key={group} role="group" aria-label={group}>
    <div className="code-editor-data-object"><b>{group}</b></div>
    {shown.filter(item=>item.group===group).map(item=><button key={group+item.name} type="button" className="code-editor-data-field"
     title={item.help} onClick={()=>onPick(item.insert)}><span>{item.name}</span><small>{item.help}</small></button>)}
   </div>)}
   {!shown.length&&<div className="code-editor-data-empty">Nothing found</div>}
  </div>
 </div>;
}
