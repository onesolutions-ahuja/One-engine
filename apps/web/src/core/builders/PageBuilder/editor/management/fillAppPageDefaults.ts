import {resolvePageComponentProperties} from '../resolveSavedProperties';
import type {LightningPageMetadata} from '../../../../metadata/Definitions/metadata';
import type {PageLayoutSummary,PageLayoutVariantName} from '../../pageLayoutSummary';
import type {SharedRibbonCatalog} from '../../builderPropertyInventory';

type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Library=Parameters<typeof resolvePageComponentProperties>[2];

/** The layouts of a page that have their own saved design: Desktop, the layout the page opens in,
 * and every other layout saved on its own. Layouts that follow Desktop are left alone (they show
 * Desktop's components, which are filled with Desktop). */
export function ownPageLayouts(summary?:PageLayoutSummary|null):PageLayoutVariantName[]{
  const own=new Set<PageLayoutVariantName>(['Desktop']);
  if(summary?.primary)own.add(summary.primary);
  for(const item of summary?.layouts??[])if(item.authored)own.add(item.variant);
  return [...own];
}

/** Save and Publish: every property of every component on every page and layout of the app is stored
 * with its final value (see resolveSavedProperties), so the downloaded input file is complete.
 * Values typed in the builder are never changed; worked-out values are worked out again.
 * Only layouts whose values change are saved. `skip` holds "apiName/variant" keys that
 * are saved another way (the open layout, edits not yet saved). */
export async function fillAppPageDefaults(request:Request,names:readonly string[],
  summaries:ReadonlyMap<string,PageLayoutSummary>,libraryComponents:Library,
  ribbonCatalog?:SharedRibbonCatalog|null,skip:ReadonlySet<string>=new Set()){
  const saved:string[]=[];
  const failed:string[]=[];
  const path=(name:string,variant:string,end:string)=>
    `/metadata/pages/${encodeURIComponent(name)}/layouts/${variant}/${end}`;
  // One page at a time per worker, its layouts one after another with Desktop first: the other
  // layouts are built on Desktop, so saving Desktop changes their base. Each is read only after
  // Desktop is saved, otherwise the server refuses it ("Desktop parent changed").
  const queue=names.map(name=>ownPageLayouts(summaries.get(name)).filter(variant=>!skip.has(name+'/'+variant))
    .map(variant=>({name,variant}))).filter(jobs=>jobs.length);
  const pageCount=queue.length;
  const worker=async()=>{
    for(let jobs=queue.shift();jobs;jobs=queue.shift()){
      for(const job of jobs){
        try{
          const {page}=await request<{page:LightningPageMetadata}>(path(job.name,job.variant,'editor'));
          const components=resolvePageComponentProperties(page.components,job.variant,libraryComponents,ribbonCatalog);
          if(components.every((item,index)=>item===page.components[index]))continue;
          await request(path(job.name,job.variant,'draft'),
            {method:'PUT',body:JSON.stringify({...page,layoutVariant:job.variant,components})});
          saved.push(job.name+' ('+job.variant+')');
        }catch(error){
          failed.push(job.name+' ('+job.variant+'): '+(error instanceof Error?error.message:'error'));
        }
      }
    }
  };
  // Two pages at a time: an app can have many pages, and the server must stay responsive.
  await Promise.all(Array.from({length:Math.min(2,pageCount)},worker));
  return {saved,failed};
}
