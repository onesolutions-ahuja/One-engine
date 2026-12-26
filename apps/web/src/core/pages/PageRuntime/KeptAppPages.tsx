import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {FlowDefinitionMetadata} from '../../metadata/Definitions/metadata';
import type {AppRoute} from '../../workspace/Navigation/appRouting';
import {currentSessionUserId} from '../../authentication/Client/authClient';
import {sessionValue} from '../PageCompiler/formulaText';
import {TabPage} from './keptTabs';

type LaunchFlow=(flowApiName:string,inputs?:Record<string,unknown>,context?:{requestId?:string})=>void;
type PageGiven={onStandaloneModeChange:(standalone:boolean)=>void;onNavigate:(route:AppRoute)=>void;onLaunchFlow:LaunchFlow;
 availableFlows:Array<Pick<FlowDefinitionMetadata,'id'|'apiName'|'label'|'flowType'|'status'|'startConfig'|'resources'>>};
type AppPageRoute={kind:'app-page'|'app-home';appId:string;pageApiName?:string};
/** Pages kept besides the open one. */
const KEPT_PAGES=3;
const keepsReady=()=>typeof window!=='undefined'&&(window as {__go?:{keepsReady?:boolean}}).__go?.keepsReady===true;
/** Who is signed in and who works here: another person never gets a page kept for the one before. */
const person=()=>{try{return (currentSessionUserId()??'')+'|'+String(sessionValue('user.staffId',{})??'');}catch{return '';}};

/**
 * The open page of an app. An app published with Publish GO keeps the pages opened before it as
 * they are (keptTabs.tsx: standing still, out of sight), so going back to the till from Vendors or
 * Settings, or unlocking it, shows it at once instead of building it again. Elsewhere: one page.
 */
export function KeptAppPages({route,onStandaloneModeChange,flows,onNavigate,onLaunchFlow,render}:{route:AppPageRoute;onStandaloneModeChange:(standalone:boolean)=>void;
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
 const [keeps]=useState(keepsReady);
 const kept=useRef<Array<{key:string;route:AppPageRoute;who:string}>>([]);
 const modes=useRef(new Map<string,boolean>());
 const setters=useRef(new Map<string,(standalone:boolean)=>void>());
 const who=keeps?person():'';
 const key=[route.kind,route.appId,route.pageApiName??'',who].join('|');
 const open=useRef(key);
 open.current=key;
 const tell=useRef(onStandaloneModeChange);
 tell.current=onStandaloneModeChange;
 // The page's own size and frame again when it is shown again.
 useEffect(()=>{const mode=modes.current.get(key);if(keeps&&mode!==undefined)tell.current(mode);},[key,keeps]);
 if(!keeps)return <>{render(route,given(onStandaloneModeChange))}</>;
 const list=kept.current.filter(item=>item.who===who&&item.key!==key).slice(-KEPT_PAGES);
 kept.current=[...list,{key,route,who}];
 for(const old of [...setters.current.keys()])if(!kept.current.some(item=>item.key===old)){setters.current.delete(old);modes.current.delete(old);}
 const setterOf=(of:string)=>{
  let setter=setters.current.get(of);
  if(!setter){setter=standalone=>{modes.current.set(of,standalone);if(open.current===of)tell.current(standalone);};setters.current.set(of,setter);}
  return setter;
 };
 // Always in the same order: React moves nothing.
 return <>{[...kept.current].sort((a,b)=>a.key<b.key?-1:1).map(item=>
  <TabPage key={item.key} data-page-hidden={item.key===key?undefined:'true'}>{render(item.route,given(setterOf(item.key)))}</TabPage>)}</>;
}
