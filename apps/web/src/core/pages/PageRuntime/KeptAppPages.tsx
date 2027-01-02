import {startTransition,useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {FlowDefinitionMetadata,LightningPageMetadata} from '../../metadata/Definitions/metadata';
import type {AppRoute} from '../../workspace/Navigation/appRouting';
import {currentSessionUserId} from '../../authentication/Client/authClient';
import {sessionValue} from '../PageCompiler/formulaText';
import {TabPage} from './keptTabs';
import {APP_LOCK_EVENT,buildAhead,keepsReady,markReady,nowNamed,openKept,someoneSignedIn,whenQuiet,type KeptPage} from './readyScreens';

type LaunchFlow=(flowApiName:string,inputs?:Record<string,unknown>,context?:{requestId?:string})=>void;
type PageGiven={onStandaloneModeChange:(standalone:boolean)=>void;onNavigate:(route:AppRoute)=>void;onLaunchFlow:LaunchFlow;
 /** Who the page is open for; `ahead`: built before it is opened, `onBuilt` says when it is. */
 person?:string;ahead?:boolean;waiting?:boolean;onBuilt?:()=>void;
 availableFlows:Array<Pick<FlowDefinitionMetadata,'id'|'apiName'|'label'|'flowType'|'status'|'startConfig'|'resources'>>};
type AppPageRoute={kind:'app-page'|'app-home';appId:string;pageApiName?:string};
/** Who is signed in and who works here: another person never gets a page the one before worked on. */
const person=()=>{try{return (currentSessionUserId()??'')+'|'+String(sessionValue('user.staffId',{})??'');}catch{return '';}};
const nameOf=(route:AppPageRoute,lock:number)=>[route.kind,route.appId,route.pageApiName??'',route.kind==='app-home'?lock:0].join('|');

/**
 * The open page of an app. An app that keeps its screens ready (readyScreens.ts) has all its pages ready, like a program
 * on the computer: each is built once, out of sight, while nobody uses the screen (keptTabs.tsx:
 * standing still), and only shown when it is opened. A page somebody worked on is theirs: the next
 * person gets an untouched one. Elsewhere: one page.
 */
export function KeptAppPages({route,pages,onStandaloneModeChange,flows,onNavigate,onLaunchFlow,render}:{route:AppPageRoute;
 pages:readonly LightningPageMetadata[];onStandaloneModeChange:(standalone:boolean)=>void;
 flows:readonly FlowDefinitionMetadata[];onNavigate:(route:AppRoute)=>void;onLaunchFlow:LaunchFlow;
 render:(route:AppPageRoute,given:PageGiven)=>ReactNode}){
 // The same list and functions while the shell around the page redraws: new ones made every part
 // of the page draw again each time.
 const availableFlows=useMemo(()=>flows.filter(item=>['Screen Flow','In-Screen Flow','Autolaunched Flow'].includes(item.flowType))
  .map(({id,apiName,label,flowType,status,startConfig,resources})=>({id,apiName,label,flowType,status,startConfig,resources})),[flows]);
 const now=useRef({onNavigate,onLaunchFlow});
 now.current={onNavigate,onLaunchFlow};
 const navigate=useCallback((to:AppRoute)=>now.current.onNavigate(to),[]);
 const launch=useCallback<LaunchFlow>((...given)=>void now.current.onLaunchFlow(...given),[]);
 const given=(setMode:(standalone:boolean)=>void):PageGiven=>({onStandaloneModeChange:setMode,availableFlows,onNavigate:navigate,onLaunchFlow:launch});
 const [keeps]=useState(()=>keepsReady(route.appId));
 useEffect(()=>keeps?markReady():undefined,[keeps]);
 const [kept,setKept]=useState<readonly KeptPage<AppPageRoute>[]>([]);
 const [lock,setLock]=useState(0);
 const modes=useRef(new Map<number,boolean>());
 const setters=useRef(new Map<number,(standalone:boolean)=>void>());
 const built=useRef(new Map<number,()=>void>());
 const who=keeps?person():'';
 const [startedAs]=useState(who);
 const name=nameOf(route,lock);
 const mine=nowNamed(kept,startedAs,who,someoneSignedIn());
 const shown=keeps?openKept(mine.filter(item=>item.route.kind!=='app-home'||item.name===nameOf(item.route,lock)),name,route,who):kept;
 const list=shown.length===kept.length&&shown.every((item,at)=>item===kept[at])?kept:shown;
 if(list!==kept)setKept(list);
 const open=list.find(item=>item.opened&&item.name===name)?.id??0;
 const openNow=useRef(open);
 openNow.current=open;
 const builtDone=(id:number)=>{built.current.get(id)?.();built.current.delete(id);};
 useEffect(()=>builtDone(open),[open]);
 const tell=useRef(onStandaloneModeChange);
 tell.current=onStandaloneModeChange;
 // The page's own size and frame again when it is shown again.
 useEffect(()=>{const mode=modes.current.get(open);if(keeps&&mode!==undefined)tell.current(mode);},[open,keeps]);
 // Nobody touched the app for as long as App Studio allows: its first page, started anew.
 useEffect(()=>{
  if(!keeps)return;
  const go=()=>{setLock(count=>count+1);now.current.onNavigate({kind:'app-home',appId:route.appId});};
  window.addEventListener(APP_LOCK_EVENT,go);
  return ()=>window.removeEventListener(APP_LOCK_EVENT,go);
 },[keeps,route.appId]);
 // Built next: a page of this app nobody opened yet, the ones its menu and this page name first; then,
 // at the lock or sign-in, an untouched copy of each page in use, for whoever signs in next.
 const wanted=useMemo<AppPageRoute[]>(()=>keeps?pages.filter(item=>item.pageType==='App Page'&&item.status==='Active'
   &&item.activationAssignments?.some(rule=>rule.appId===route.appId))
  .map(item=>({kind:'app-page',appId:route.appId,pageApiName:item.apiName})):[],[keeps,pages,route.appId]);
 const nextUp=wanted.find(item=>!list.some(page=>page.name===nameOf(item,0)))
  ??(route.kind==='app-home'?wanted.find(item=>list.every(page=>page.name!==nameOf(item,0)||page.opened)):undefined);
 const nextName=nextUp&&nameOf(nextUp,0),again=Boolean(nextUp&&list.some(page=>page.name===nextName));
 useEffect(()=>{
  if(!nextUp||!nextName)return;
  return whenQuiet(()=>new Promise<void>(done=>{
   startTransition(()=>setKept(pages=>{
    const next=buildAhead(pages,nextName,nextUp,person());
    const id=next.find(item=>item.name===nextName&&!item.opened)?.id;
    if(id)built.current.set(id,done);else done();
    return next;
   }));
  }),{order:again?4:2,quietMs:2500});
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[nextName,again]);
 if(!keeps)return <>{render(route,given(onStandaloneModeChange))}</>;
 const setterOf=(of:number)=>{
  let setter=setters.current.get(of);
  if(!setter){setter=standalone=>{modes.current.set(of,standalone);if(openNow.current===of)tell.current(standalone);};setters.current.set(of,setter);}
  return setter;
 };
 return <>{list.map(item=><TabPage key={item.id} data-page-hidden={item.id===open?undefined:'true'}>{render(item.route,{...given(setterOf(item.id)),
  person:item.builtAs??item.who,...(item.opened?{}:{ahead:true,onBuilt:()=>builtDone(item.id)})})}</TabPage>)}</>;
}
