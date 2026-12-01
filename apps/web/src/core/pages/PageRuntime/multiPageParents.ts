import type {PageComponentMetadata} from '../../metadata/Definitions/metadata';
import {childrenOf,multiPageName,multiPageTabId,rawLayoutParentId} from '../TemplatePageRuntime/pageComponentLayout';
import type {ScreenTabRequests} from './multiPageScreens';

const MULTIPAGE='Custom:smart_multipage';

/**
 * SCREEN(page, Kitchen_mp, 2) where Kitchen_mp sits inside tab 10 of BillingPages: tab 10 of
 * BillingPages opens too (and its parents, any depth). Tabs are found by their own id, never by name.
 * A newer request the formula made for a parent MultiPage itself still wins.
 */
export function withParentTabs(components:readonly PageComponentMetadata[],tabs:ScreenTabRequests):ScreenTabRequests{
 const keys=Object.keys(tabs);
 if(!keys.length||!components.length)return tabs;
 const list=components as PageComponentMetadata[];
 const byId=new Map(list.map(item=>[item.id,item]));
 const out:Record<string,{tab:number;n:number}>={...tabs};
 let changed=false;
 for(const key of keys){
  const request=tabs[key];
  for(const multiPage of list.filter(item=>item.type===MULTIPAGE&&multiPageName(item).toLowerCase()===key)){
   const seen=new Set<string>();
   let inner:PageComponentMetadata|undefined=multiPage;
   while(inner&&!seen.has(inner.id)){
    seen.add(inner.id);
    const parentId=rawLayoutParentId(inner);
    const parent=parentId?byId.get(parentId):undefined;
    if(!parent)break;
    const hostId=rawLayoutParentId(parent);
    const host=hostId?byId.get(hostId):undefined;
    if(host?.type===MULTIPAGE){
     // `parent` is a tab of `host`: open it.
     const hostKey=multiPageName(host).toLowerCase();
     const tab=multiPageTabId(parent,childrenOf(list,host.id));
     const old=out[hostKey];
     if(!old||old.n<request.n&&old.tab!==tab){out[hostKey]={tab,n:request.n};changed=true;}
     inner=host;
    }else inner=parent;
   }
  }
 }
 return changed?out:tabs;
}
