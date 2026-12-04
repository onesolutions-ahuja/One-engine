import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Bug,Database,Save,X} from 'lucide-react';
import ScreenPicker from '../ScreenPicker';
import {placeScreenArgs,type ScreenPickerApps} from '../screenPickerTree';
import type {ScreenTarget} from '../actionArgumentSuggestions';
import {actionToCode,actionsOf,applyCodeChanges,componentNames,debugCode,eventsFor,generalCodeOf,mentionChoices,
 pageCodeHost,subName,GENERAL_ID,PAGE_ID,PAGE_LOAD,
 type CodeComponent,type CodeEvent,type CodeFlow,type CodeObject,type DebugIssue} from './codeEditorModel';
import './PageCodeEditor.css';

type EditorPage={apiName:string;label:string;pageType:string;status:string;components:readonly CodeComponent[]};
type EventDefinitions=(component:CodeComponent)=>ReadonlyArray<{apiName:string;label:string}>;
const DECLARATIONS='declarations';

/**
 * The Code Editor (like the VB6 code window): Page, Component and Event at the top; Save,
 * Debug, the page picker and the data picker below; then the code of that one event.
 * (Page) has Load (runs each time the page opens); (General) holds Subs every event can call.
 * Nothing is saved until Save. Save writes every event changed here on this page.
 */
export default function PageCodeEditor({page,pages,pageChoices,objects,flows,eventDefinitions,start,
 selectedComponentId,onSelectComponent,loadScreenTargets,screenApps,homePageOf,onSwitchPage,onSave,onClose}:{
 page:EditorPage;
 /** Every page (page picker, SCREEN checks). */
 pages:readonly {apiName:string;label:string;pageType:string;status:string}[];
 /** The pages the Page box lists (this app's pages, or just this page). */
 pageChoices:readonly {apiName:string;label:string}[];
 objects:readonly CodeObject[];
 flows:readonly CodeFlow[];
 eventDefinitions:EventDefinitions;
 start:{componentId:string;event?:string};
 /** The component picked in Page structure (left): the editor shows its code. */
 selectedComponentId?:string;
 /** A component picked in the Component box is also picked in Page structure. */
 onSelectComponent?:(id:string)=>void;
 loadScreenTargets?:(page:string)=>Promise<readonly ScreenTarget[]>;
 screenApps?:()=>ScreenPickerApps;
 homePageOf?:(app:string)=>string|undefined;
 onSwitchPage?:(apiName:string)=>void;
 /** Writes the page with the new code (the page's normal Save). */
 onSave:(components:CodeComponent[])=>Promise<boolean>;
 onClose:()=>void;
}){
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
  return list;
 },[page,eventDefinitions,names,host]);
 const [componentId,setComponentId]=useState(start.componentId);
 // Picking a component on the left (or double-clicking another one) shows its code here.
 useEffect(()=>{if(selectedComponentId&&page.components.some(item=>item.id===selectedComponentId)){setComponentId(selectedComponentId);setIssues(null);}},[selectedComponentId]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const component=id===PAGE_ID?host:page.components.find(item=>item.id===id);
  if(!component)return '';
  return actionToCode(actionsOf(component)[name],name,names.get(component.id)??'',{flows,homePageOf});
 };
 const key=(current?.id??'')+'|'+chosenEvent;
 const isGeneral=current?.id===GENERAL_ID;
 const code=drafts[key]??(current&&chosenEvent?savedCodeOf(current.id,chosenEvent):'');
 const dirtyKeys=Object.keys(drafts).filter(draftKey=>{
  const at=draftKey.indexOf('|');
  return drafts[draftKey]!==savedCodeOf(draftKey.slice(0,at),draftKey.slice(at+1));
 });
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
 const save=async()=>{
  if(saving||!dirtyKeys.length){setNote(dirtyKeys.length?'':'Nothing to save');return;}
  setSaving(true);
  try{
   const eventDrafts=Object.fromEntries(dirtyKeys.filter(draftKey=>!draftKey.startsWith(GENERAL_ID+'|')).map(draftKey=>[draftKey,drafts[draftKey]]));
   if(await onSave(applyCodeChanges(page,eventDrafts,generalDraft))){setDrafts({});setNote('Saved');}
  }finally{setSaving(false);}
 };
 const debug=()=>{
  if(!current)return;
  const found=debugCode(code,{page,componentId:current.id,event:chosenEvent,objects,pages,flows,general:generalDraft});
  setIssues(found);
  setNote(found.length?found.length+' problem'+(found.length>1?'s':''):'No problems found');
 };
 // @ typing help: ThisPage components, ThisTenant, Objects and fields.
 const [mention,setMention]=useState<{start:number;query:string}|null>(null);
 const [active,setActive]=useState(0);
 const componentList=useMemo(()=>[...names.values()],[names]);
 const mentionList=mention?mentionChoices(mention.query,objects,componentList):[];
 const findMention=(text:string,at:number)=>{
  const before=text.slice(0,at);
  const quotes=(before.split('\n').at(-1)?.match(/"/g)??[]).length;
  const found=quotes%2===0?/@([A-Za-z0-9_.]*)$/.exec(before):null;
  setMention(found?{start:at-found[1].length,query:found[1]}:null);setActive(0);
 };
 const pickMention=(text:string)=>{
  if(!mention)return;
  const end=mention.start+mention.query.length;
  const next=code.slice(0,mention.start)+text+code.slice(end);
  edit(next,mention.start+text.length);
  if(text.endsWith('.'))requestAnimationFrame(()=>findMention(next,mention.start+text.length));
  else setMention(null);
 };
 const keyDown=(e:KeyboardEvent<HTMLTextAreaElement>)=>{
  if(mention&&mentionList.length){
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive(at=>(at+(e.key==='ArrowDown'?1:mentionList.length-1))%mentionList.length);return;}
   if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();pickMention(mentionList[Math.min(active,mentionList.length-1)].text);return;}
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
     const id=event.target.value;setComponentId(id);setEvent('');setIssues(null);
     if(id!==PAGE_ID&&id!==GENERAL_ID)onSelectComponent?.(id);}}>
     {!choices.length&&<option value="">No components with events</option>}
     {choices.map(item=><option key={item.id} value={item.id}>
      {item.label+(item.events.some(e=>e.hasCode)?' ●':'')}</option>)}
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
    <span className="code-editor-note" role="status">{note}{dirtyKeys.length?(note?' · ':'')+dirtyKeys.length+' not saved':''}</span>
   </div>
   <div className="code-editor-sub">{!current?'Select a component':isGeneral?"' Shared code: Public Sub Name() … End Sub. Call it from any event by its name."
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
      placeholder={isGeneral?"Public Sub OpenPayment()\n  SCREEN(Payment)\nEnd Sub":"' Write the steps for this event, e.g.\nIf @ThisPage.Cart1.Total > 0 Then\n  SCREEN(Payment)\nEnd If"}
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
   {mentionList.map((item,index)=><button key={item.text} type="button" role="option" aria-selected={index===active}
    className={index===active?'is-active':''} onMouseDown={event=>{event.preventDefault();pickMention(item.text);}}
    ref={index===active?node=>node?.scrollIntoView({block:'nearest'}):undefined}>
    <span>@{item.text}</span>{item.label&&<small>{item.label}</small>}</button>)}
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
