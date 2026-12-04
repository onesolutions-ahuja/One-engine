import {useState} from 'react';
import {ChevronDown,ChevronRight,FileCode2,FileText,Folder,Plus} from 'lucide-react';

/**
 * Left panel > Code: the app's code as a tree, like VBA's Project window.
 *   Pages    each page of the app: a click opens that page's code (all its events)
 *   Modules  the app's shared Subs and Functions: a click opens the module; + New module
 */
export default function CodeProjectPanel({title,pages,modules,open,onOpenPage,onOpenModule,onAddModule}:{
 title:string;
 pages:readonly {apiName:string;label:string}[];
 /** Modules of the app (none outside an app: modules belong to an app). */
 modules?:readonly {name:string}[];
 /** What the Code Editor shows: "page:<apiName>" or "module:<Name>" ('' when it is closed). */
 open:string;
 onOpenPage:(apiName:string)=>void;
 onOpenModule?:(name:string)=>void;
 onAddModule?:()=>void;
}){
 const [shut,setShut]=useState<Record<string,boolean>>({});
 const folder=(key:string,label:string)=><button type="button" className="code-tree-folder" aria-expanded={!shut[key]}
  onClick={()=>setShut(old=>({...old,[key]:!old[key]}))}>
  {shut[key]?<ChevronRight size={14}/>:<ChevronDown size={14}/>}<Folder size={15}/><span>{label}</span></button>;
 return <div className="code-tree" role="tree" aria-label="Code">
  <div className="code-tree-title">Project – {title}</div>
  {folder('pages','Pages')}
  {!shut.pages&&<div role="group">
   {pages.map(item=><button key={item.apiName} type="button" role="treeitem" aria-selected={open==='page:'+item.apiName}
    className={'code-tree-item'+(open==='page:'+item.apiName?' is-open':'')} title={'Code of '+(item.label||item.apiName)}
    onClick={()=>onOpenPage(item.apiName)}><FileText size={15}/><span>{item.label||item.apiName}</span></button>)}
  </div>}
  {modules&&<>
   {folder('modules','Modules')}
   {!shut.modules&&<div role="group">
    {modules.map(item=><button key={item.name} type="button" role="treeitem" aria-selected={open==='module:'+item.name}
     className={'code-tree-item'+(open==='module:'+item.name?' is-open':'')} title={'Module '+item.name}
     onClick={()=>onOpenModule?.(item.name)}><FileCode2 size={15}/><span>{item.name}</span></button>)}
    {onAddModule&&<button type="button" className="code-tree-item code-tree-add" onClick={onAddModule}><Plus size={15}/><span>New module</span></button>}
   </div>}
  </>}
 </div>;
}
