import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {PageRuntime} from '../system-files/page-runtime.js';
import type {PageLayoutVariant} from '../system-files/page-layout-version-runtime.js';
import {isSharedWiringProperty} from '../system-files/page-layout-device-inheritance.js';

type Block={id:string;properties?:Record<string,unknown>};
type Page={draftRevision?:number;inheritsDesktop?:boolean;components?:Block[]};

/** A device layout (Tablet/Mobile/Custom) stores only its look; actions, data bindings and
 * formulas live on Desktop and every device inherits them. So an action changed while editing a
 * device layout (Page Builder Save or CSV) is written to Desktop too; otherwise the device save
 * drops it silently and the old action comes back. Only components that exist on Desktop are
 * shared. Returns the saved Desktop page, or null when nothing needed sharing. */
export async function shareWiringWithDesktop(db:SqlPersistence,pages:PageRuntime,tenant:string,pageapi:string,
 variant:PageLayoutVariant,edited:Page,actor:string):Promise<unknown|null>{
 if(variant==='Desktop'||!Array.isArray(edited?.components))return null;
 // A layout with its own design (e.g. Smart Till's Custom) keeps its own actions: nothing to share.
 if(edited.inheritsDesktop===false)return null;
 const desktop=await pages.editor(tenant,pageapi,'Desktop') as unknown as Page;
 if(!(desktop.draftRevision??0)||!Array.isArray(desktop.components))return null;
 const sharedRows=await db.query<{property_key:string}>(`SELECT property_key
   FROM md_builder_shared_properties WHERE tab IN ('Data','Actions') AND scope='component'`);
 const shared=new Set<string>(sharedRows.rows.map((row:{property_key:string})=>row.property_key));
 const byId=new Map(edited.components.map(component=>[component.id,component]));
 let changed=0;
 const components=desktop.components.map(component=>{
  const device=byId.get(component.id);
  if(!device)return component;
  const props={...(component.properties??{})} as Record<string,unknown>;
  for(const [key,value] of Object.entries(device.properties??{})){
   if(!isSharedWiringProperty(key,shared))continue;
   if(JSON.stringify(props[key])===JSON.stringify(value))continue;
   props[key]=value;changed++;
  }
  return {...component,properties:props};
 });
 if(!changed)return null;
 return await pages.saveLayoutDraft(tenant,pageapi,'Desktop',{...desktop,components},actor);
}
