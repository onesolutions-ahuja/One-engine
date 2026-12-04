import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Bug,Database,Save,X} from 'lucide-react';
import ScreenPicker from '../ScreenPicker';
import {placeScreenArgs,type ScreenPickerApps} from '../screenPickerTree';
import type {ScreenTarget} from '../actionArgumentSuggestions';
import {actionToCode,actionsOf,codeToAction,componentNames,debugCode,eventsFor,subName,
 type CodeComponent,type CodeFlow,type CodeObject,type DebugIssue} from './codeEditorModel';
import './PageCodeEditor.css';

type EditorPage={apiName:string;label:string;pageType:string;status:string;components:readonly CodeComponent[]};
type EventDefinitions=(component:CodeComponent)=>ReadonlyArray<{apiName:string;label:string}>;

/**
 * The Code Editor (like the VB6 code window): Page, Component and Event at the top; Save,
 * Debug, the page picker and the data picker below; then the code of that one event.
 * Nothing is saved until Save. Save writes every event changed here on this page.
 */
export default function PageCodeEditor({page,pages,pageChoices,objects,flows,eventDefinitions,start,
 loadScreenTargets,screenApps,homePageOf,onSwitchPage,onSave,onClose}:{
 page:EditorPage;
 /** Every page (page picker, SCREEN checks). */
 pages:readonly {apiName:string;label:string;pageType:string;status:string}[];
 /** The pages the Page box lists (this app's pages, or just this page). */
 pageChoices:readonly {apiName:string;label:string}[];
 objects:readonly CodeObject[];
 flows:readonly CodeFlow[];
 eventDefinitions:EventDefinitions;
 start:{componentId:string;event?:string};
 loadScreenTargets?:(page:string)=>Promise<readonly ScreenTarget[]>;
 screenApps?:()=>ScreenPickerApps;
 homePageOf?:(app:string)=>string|undefined;
 onSwitchPage?:(apiName:string)=>void;
 /** Writes the page with the new code (the page's normal Save). */
 onSave:(components:CodeComponent[])=>Promise<boolean>;
 onClose:()=>void;
}){
 const names=useMemo(()=>componentNames(page),[page]);
 const withEvents=useMemo(()=>page.components
  .map(component=>({component,events:eventsFor(component,eventDefinitions(component))}))
  .filter(item=>item.events.length),[page,eventDefinitions]);
 const [componentId,setComponentId]=useState(start.componentId);
 const current=withEvents.find(item=>item.component.id===componentId)??withEvents[0];
 const [event,setEvent]=useState(start.event??'');
 const events=current?.events??[];
 const chosenEvent=events.find(item=>item.key===event)?.key
  ??events.find(item=>item.hasCode)?.key??events[0]?.key??'';
 // Unsaved code per component and event (this page only).
 const [drafts,setDrafts]=useState<Record<string,string>>({});
 const [saving,setSaving]=useState(false);
 const [note,setNote]=useState('');
 const [issues,setIssues]=useState<DebugIssue[]|null>(null);
 const key=(current?.component.id??'')+'|'+chosenEvent;
 const ownerName=current?names.get(current.component.id)??'':'';
 const savedCode=current&&chosenEvent?actionToCode(actionsOf(current.component)[chosenEvent],chosenEvent,ownerName,{flows,homePageOf}):'';
 const code=drafts[key]??savedCode;
 const dirtyKeys=Object.keys(drafts).filter(draftKey=>{
  const [id,name]=draftKey.split('|');
  const component=page.components.find(item=>item.id===id);
  return component&&drafts[draftKey]!==actionToCode(actionsOf(component)[name],name,names.get(id)??'',{flows,homePageOf});
 });
 // Another page: its own components (unsaved code here was confirmed away first).
 useEffect(()=>{setDrafts({});setIssues(null);setNote('');},[page.apiName]);
 useEffect(()=>{if(!withEvents.some(item=>item.component.id===componentId)&&withEvents[0])setComponentId(withEvents[0].component.id);},
  [withEvents,componentId]);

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
 const save=async()=>{
  if(saving||!dirtyKeys.length){setNote(dirtyKeys.length?'':'Nothing to save');return;}
  setSaving(true);
  try{
   const components=page.components.map(component=>{
    const mine=dirtyKeys.filter(draftKey=>draftKey.startsWith(component.id+'|'));
    if(!mine.length)return component;
    const actions={...actionsOf(component)};
    for(const draftKey of mine){
     const name=draftKey.slice(component.id.length+1);
     const next=codeToAction(actions[name],drafts[draftKey],name);
     if(next)actions[name]=next;else delete actions[name];
    }
    return {...component,properties:{...component.properties,actionFlows:actions}};
   });
   if(await onSave(components)){setDrafts({});setNote('Saved');}
  }finally{setSaving(false);}
 };
 const debug=()=>{
  if(!current)return;
  const found=debugCode(code,{page,componentId:current.component.id,event:chosenEvent,objects,pages,flows});
  setIssues(found);
  setNote(found.length?found.length+' problem'+(found.length>1?'s':''):'No problems found');
 };
 const keyDown=(e:KeyboardEvent<HTMLTextAreaElement>)=>{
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

 return createPortal(<div className="code-editor-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)close();}}>
  <section className="code-editor" role="dialog" aria-modal="true" aria-label="Code editor">
   <header className="code-editor-title">
    <strong>Code</strong><span>{page.label||page.apiName}</span>
    <button type="button" className="code-editor-close" aria-label="Close code editor" onClick={close}><X size={16}/></button>
   </header>
   <div className="code-editor-bar" role="group" aria-label="What to edit">
    <select aria-label="Page" value={page.apiName} disabled={!onSwitchPage||pageChoices.length<2}
     onChange={event=>choosePage(event.target.value)}>
     {(pageChoices.some(item=>item.apiName===page.apiName)?pageChoices:[{apiName:page.apiName,label:page.label},...pageChoices])
      .map(item=><option key={item.apiName} value={item.apiName}>{item.label||item.apiName}</option>)}
    </select>
    <select aria-label="Component" value={current?.component.id??''} onChange={event=>{setComponentId(event.target.value);setEvent('');setIssues(null);}}>
     {!withEvents.length&&<option value="">No components with events</option>}
     {withEvents.map(item=><option key={item.component.id} value={item.component.id}>
      {(names.get(item.component.id)??item.component.label??item.component.id)+(item.events.some(e=>e.hasCode)?' ●':'')}</option>)}
    </select>
    <select aria-label="Event" value={chosenEvent} disabled={!events.length} onChange={event=>{setEvent(event.target.value);setIssues(null);}}>
     {events.map(item=><option key={item.key} value={item.key}>{item.label+(item.hasCode?' ●':'')+
      (dirtyKeys.includes((current?.component.id??'')+'|'+item.key)?' *':'')}</option>)}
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
   <div className="code-editor-sub">{current?subName(ownerName,chosenEvent):'Select a component'}</div>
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
      disabled={!current||!chosenEvent} placeholder={"' Write the steps for this event, e.g.\nIf @ThisPage.Cart1.Total > 0 Then\n  SCREEN(Payment)\nEnd If"}
      onChange={event=>edit(event.target.value)} onKeyDown={keyDown} onScroll={scrolled}
      onSelect={event=>setCaret(event.currentTarget.selectionStart)} onClick={event=>setCaret(event.currentTarget.selectionStart)}/>
    </div>
   </div>
   <div className="code-editor-sub">End Sub</div>
   {issues&&issues.length>0&&<ul className="code-editor-problems" aria-label="Problems">
    {issues.map((issue,index)=><li key={index}><button type="button" onClick={()=>goTo(issue.line)}>
     <b>Line {issue.line}</b> {issue.message}</button></li>)}
   </ul>}
  </section>
  {dataOpen&&<DataPicker anchor={dataButton.current} objects={objects}
   onPick={text=>{insertAt(text);setDataOpen(false);}} onClose={()=>setDataOpen(false)}/>}
 </div>,document.body);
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
