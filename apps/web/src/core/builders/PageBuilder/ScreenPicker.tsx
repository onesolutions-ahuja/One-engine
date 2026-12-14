import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Network,FileText,LayoutPanelTop,AppWindow,X} from 'lucide-react';
import type {ScreenTarget} from './actionArgumentSuggestions';
import {SCREEN_PICKER_MODES,screenArgs,screenTree,screenPickerGroups,type ScreenPickerApps,type ScreenPickerGroup,
 type ScreenPickerMode,type ScreenTreeMultiPage} from './screenPickerTree';

type PickerPage={apiName:string;label:string;pageType:string;status:string};
const modeLabels:Record<ScreenPickerMode,string>={'':'Switch only',current:'Current',popup:'Popup',fullscreen:'Full screen',forced:'Popup (no close)'};

/** The tree icon in the Actions formula: app > page > MultiPage > tab (MultiPages inside tabs, any depth)
 * and the mode; it writes SCREEN(page, [mode], MultiPage, tabId). Tabs are written by id, never by name.
 * This app's pages come first and open; other apps and "No app" start closed. */
export default function ScreenPicker({pages,apps,loadTargets,onPick,onClose,disabled,openKey=0}:{
 pages:readonly PickerPage[];
 /** Which app each page is in; read only when the picker opens. */
 apps?:()=>ScreenPickerApps;
 loadTargets:(page:string)=>Promise<readonly ScreenTarget[]>;
 onPick:(args:string)=>void;
 /** Closed without a pick: 'cancel' (Esc, ×, the tree icon again) or 'outside' (a click elsewhere). */
 onClose?:(reason:'cancel'|'outside')=>void;
 disabled?:boolean;
 /** Opens the picker when it changes (the formula field bumps it when "SCREEN(" is typed). */
 openKey?:number;
}){
 const button=useRef<HTMLButtonElement>(null);
 const panel=useRef<HTMLDivElement>(null);
 const [open,setOpenState]=useState(false);
 const closeRef=useRef(onClose);closeRef.current=onClose;
 const close=(reason:'cancel'|'outside')=>{setOpenState(false);closeRef.current?.(reason);};
 const [place,setPlace]=useState<{top:number;left:number}|null>(null);
 const [query,setQuery]=useState('');
 const [mode,setMode]=useState<ScreenPickerMode>('');
 const [expanded,setExpanded]=useState<Record<string,boolean>>({});
 const [targets,setTargets]=useState<Record<string,readonly ScreenTarget[]|'loading'>>({});
 // Draft pages too: pages made in this edit session are saved and published together with this one.
 const screens=pages.filter(page=>page.status!=='Inactive'&&['App Page','In-Screen Page'].includes(page.pageType));
 useEffect(()=>{if(openKey>0&&!disabled)setOpenState(true);},[openKey]); // eslint-disable-line react-hooks/exhaustive-deps
 const groups=useMemo(()=>open?screenPickerGroups(screens,apps?.()):null,[open]); // eslint-disable-line react-hooks/exhaustive-deps
 useLayoutEffect(()=>{
  if(!open||!button.current)return;
  const rect=button.current.getBoundingClientRect();
  setPlace({top:Math.min(rect.bottom+4,window.innerHeight-380),left:Math.max(6,Math.min(rect.right-340,window.innerWidth-346))});
 },[open]);
 useEffect(()=>{
  if(!open)return;
  const outside=(event:MouseEvent)=>{
   const target=event.target as Node;
   if(!panel.current?.contains(target)&&!button.current?.contains(target))close('outside');
  };
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')close('cancel');};
  document.addEventListener('mousedown',outside);document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('mousedown',outside);document.removeEventListener('keydown',escape);};
 },[open]); // eslint-disable-line react-hooks/exhaustive-deps
 const load=(page:string)=>{
  const key=page.toLowerCase();
  if(targets[key])return;
  setTargets(old=>({...old,[key]:'loading'}));
  void loadTargets(page).then(found=>setTargets(old=>({...old,[key]:found})))
   .catch(()=>setTargets(old=>({...old,[key]:[]})));
 };
 // Searching opens every page so tabs can match too.
 useEffect(()=>{if(open&&query.trim())screens.forEach(page=>load(page.apiName));},[open,query]); // eslint-disable-line react-hooks/exhaustive-deps
 const pick=(page:PickerPage,multiPage?:string,tab?:number)=>{
  // An In-Screen Page only opens as a popup.
  const chosen:ScreenPickerMode=page.pageType==='In-Screen Page'&&mode!=='popup'&&mode!=='fullscreen'&&mode!=='forced'?'popup':mode;
  onPick(screenArgs(page.apiName,chosen,multiPage,tab));
  setOpenState(false);
 };
 const q=query.trim().toLowerCase();
 const tabMatches=(multiPage:ScreenTreeMultiPage):boolean=>multiPage.name.toLowerCase().includes(q)
  ||multiPage.tabs.some(tab=>(tab.id+' '+tab.label).toLowerCase().includes(q)||tab.inside.some(tabMatches));
 const multiPageRows=(page:PickerPage,multiPage:ScreenTreeMultiPage,depth:number):ReactNode=>
  <div key={multiPage.name} role="group" aria-label={multiPage.name}>
   <div className="screen-picker-row is-multipage" style={{paddingLeft:8+depth*16}}>
    <LayoutPanelTop size={14} aria-hidden="true"/><span>{multiPage.name}</span>
   </div>
   {multiPage.tabs.filter(tab=>!q||multiPage.name.toLowerCase().includes(q)||(tab.id+' '+tab.label).toLowerCase().includes(q)
     ||tab.inside.some(tabMatches)).map(tab=><div key={tab.id}>
    <button type="button" className="screen-picker-row is-tab" style={{paddingLeft:8+(depth+1)*16}}
     title={'SCREEN('+screenArgs(page.apiName,mode,multiPage.name,tab.id)+')'}
     onClick={()=>pick(page,multiPage.name,tab.id)}>
     <span className="screen-picker-id">{tab.id}</span><span>{tab.label}</span>
    </button>
    {tab.inside.map(inner=>multiPageRows(page,inner,depth+2))}
   </div>)}
  </div>;
 const pageRows=(page:PickerPage):ReactNode=>{
  const key=page.apiName.toLowerCase();
  const found=targets[key];
  const tree=Array.isArray(found)?screenTree(found):[];
  const pageHit=!q||(page.apiName+' '+page.label).toLowerCase().includes(q);
  const shownTree=q&&!pageHit?tree.filter(tabMatches):tree;
  if(q&&!pageHit&&!shownTree.length)return null;
  const isOpen=Boolean(q)||expanded[key];
  return <div key={page.apiName}>
   <div className="screen-picker-page">
    <button type="button" className="screen-picker-toggle" aria-label={(isOpen?'Hide':'Show')+' tabs of '+page.label}
     onClick={()=>{setExpanded(old=>({...old,[key]:!old[key]}));load(page.apiName);}}>{isOpen?'▾':'▸'}</button>
    <button type="button" className="screen-picker-row is-page" onClick={()=>pick(page)}
     title={'SCREEN('+screenArgs(page.apiName,mode)+')'}>
     <FileText size={14} aria-hidden="true"/><span>{page.apiName}</span>
     {page.pageType==='In-Screen Page'&&<small>popup</small>}{page.status!=='Active'&&<small>draft</small>}
    </button>
   </div>
   {isOpen&&(found==='loading'?<div className="screen-picker-note">Loading…</div>
    :shownTree.map(multiPage=>multiPageRows(page,multiPage,1)))}
  </div>;
 };
 // An app: its pages under it. This app starts open; others start closed (open while searching).
 const groupRows=(group:ScreenPickerGroup<PickerPage>,mine:boolean):ReactNode=>{
  const key='app:'+group.key;
  const isOpen=Boolean(q)||(mine?expanded[key]!==false:expanded[key]===true);
  const rows=isOpen?group.pages.map(pageRows).filter(Boolean):[];
  if(q&&!rows.length)return null;
  return <div key={key} className="screen-picker-app" role="group" aria-label={group.label}>
   <button type="button" className="screen-picker-app-head" aria-expanded={isOpen}
    onClick={()=>setExpanded(old=>({...old,[key]:!isOpen}))}>
    <span className="screen-picker-caret" aria-hidden="true">{isOpen?'▾':'▸'}</span>
    <AppWindow size={14} aria-hidden="true"/><strong>{group.label}</strong>
    {mine&&group.key!=='all'&&<small>this app</small>}<small className="screen-picker-count">{group.pages.length}</small>
   </button>
   {isOpen&&<div className="screen-picker-app-pages">
    {rows}{!group.pages.length&&<div className="screen-picker-note">No pages in this app</div>}
   </div>}
  </div>;
 };
 return <>
  <button ref={button} type="button" className="screen-picker-button" disabled={disabled}
   aria-label="Pick a page or tab for SCREEN" title="Pick a page or tab for SCREEN" aria-expanded={open}
   onMouseDown={event=>event.preventDefault()} onClick={()=>open?close('cancel'):setOpenState(true)}>
   <Network size={14} aria-hidden="true"/>
  </button>
  {open&&place&&createPortal(<div ref={panel} className="screen-picker" role="dialog" aria-label="Pick a page or tab"
    style={{position:'fixed',top:place.top,left:place.left,zIndex:6300}}>
   <div className="screen-picker-head">
    <input autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search pages or tabs" aria-label="Search pages or tabs"/>
    <button type="button" className="screen-picker-close" aria-label="Close" onClick={()=>close('cancel')}><X size={14}/></button>
   </div>
   <div className="screen-picker-modes" role="radiogroup" aria-label="Mode">
    {SCREEN_PICKER_MODES.map(item=><button key={item||'switch'} type="button" role="radio" aria-checked={mode===item}
     className={mode===item?'is-on':''} onClick={()=>setMode(item)}>{modeLabels[item]}</button>)}
   </div>
   <div className="screen-picker-tree">
    {groups?.current&&groupRows(groups.current,true)}
    {groups?.others.map(group=>groupRows(group,false))}
    {!screens.length&&<div className="screen-picker-note">No pages yet</div>}
   </div>
  </div>,document.body)}
 </>;
}
