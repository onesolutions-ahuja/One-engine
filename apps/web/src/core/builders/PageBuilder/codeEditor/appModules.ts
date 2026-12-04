import {useEffect,useRef,useState} from 'react';
import type {CodeModule} from './codeEditorModel';

/**
 * An app's modules (VB6: the .bas files under Modules in the Project window), shared by the Code
 * project tree on the left and the Code Editor: loaded once per app, kept here, and every change
 * (a new module, a rename, a delete, a save) is seen by both at once.
 */
export type SavedModule=CodeModule&{version:number};
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
export const MODULE_NAME=/^[A-Za-z][A-Za-z0-9_]{0,59}$/;
export const modulesPath=(app:string,name?:string)=>
 '/metadata/apps/'+encodeURIComponent(app)+'/code-modules'+(name?'/'+encodeURIComponent(name):'');

type Entry={modules:SavedModule[];error:string;loading?:Promise<void>};
const store=new Map<string,Entry>();
const listeners=new Set<()=>void>();
const changed=()=>{for(const listener of listeners)listener();};
const entry=(app:string):Entry=>store.get(app)??{modules:[],error:''};

export function setAppModules(app:string,update:(modules:SavedModule[])=>SavedModule[]):void{
 store.set(app,{...entry(app),modules:update(entry(app).modules)});
 changed();
}
async function load(app:string,request:Request):Promise<void>{
 const old=store.get(app);
 if(old?.loading)return old.loading;
 const loading=request<{modules:SavedModule[]}>(modulesPath(app))
  .then(result=>{store.set(app,{modules:result.modules??[],error:''});})
  .catch(error=>{store.set(app,{modules:entry(app).modules,error:'Modules did not load: '+(error instanceof Error?error.message:String(error))});})
  .finally(changed);
 store.set(app,{...entry(app),loading});
 return loading;
}

/** The app's modules (loaded on first use); the same list in every part of Page Builder. */
export function useAppModules(app:string|undefined,request:Request|undefined):{modules:SavedModule[];error:string}{
 const requestRef=useRef(request);
 requestRef.current=request;
 const [,setTick]=useState(0);
 useEffect(()=>{
  const listener=()=>setTick(tick=>tick+1);
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
 },[]);
 useEffect(()=>{
  if(app&&requestRef.current&&!store.has(app))void load(app,requestRef.current);
 },[app]);
 return app?entry(app):{modules:[],error:''};
}

/** + New module (VB6: Insert > Module): asks for a name; the module is saved with the first Save. */
export function addAppModule(app:string):string|null{
 const name=(window.prompt('Name of the new module (letters, digits and _), e.g. Payments')??'').trim();
 if(!name)return null;
 if(!MODULE_NAME.test(name)){window.alert('A module name starts with a letter and has only letters, digits and _');return null;}
 if(entry(app).modules.some(module=>module.name.toLowerCase()===name.toLowerCase())){window.alert('There is already a module called '+name);return null;}
 setAppModules(app,modules=>[...modules,{name,code:'',version:0}]);
 return name;
}
