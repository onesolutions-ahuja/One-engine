/**
 * A page's data module (`<page-name>.data.ts`): what the page reads, and the one call that reads
 * it when the page opens.
 *
 * The reads are the ones the page compiler decided: the Objects its components draw (with the
 * criteria of their record sets, and the filter of each shared data source), and the totals
 * the server adds up (SUMIFS / COUNTIFS over a whole Object). Every page calls `usePageData()`
 * once; the rows go into data.ts's one store, so the data hooks of its components read them
 * with `useRows`, and a save elsewhere reads again only the Object that changed.
 */
import type {ModelIndex} from '../contract.js';

const q=(value:unknown)=>JSON.stringify(value);

export type ReadSourceLike={object:string;criteria?:Record<string,unknown>;
 parent?:{object:string;field:string}};
export type TotalSourceLike={kind:string;object:string;field:string;criteria:Record<string,unknown>};

/** The reads of a page, once: a read of a whole Object holds every narrower read of it. */
export function mergeSources(...lists:ReadonlyArray<readonly ReadSourceLike[]>):ReadSourceLike[]{
 const seen=new Set<string>();
 const all:ReadSourceLike[]=[];
 for(const list of lists)for(const source of list){
  const key=JSON.stringify([source.object,source.criteria??{},source.parent??null]);
  if(seen.has(key))continue;
  seen.add(key);
  all.push(source);
 }
 // A plain read of an Object (no criteria, no parent) already holds what a narrower one reads.
 const whole=new Set(all.filter(source=>!source.criteria&&!source.parent).map(source=>source.object));
 return all.filter(source=>(!source.criteria&&!source.parent)||!whole.has(source.object));
}

const identifier=(object:string,used:Set<string>):string=>{
 const clean=object.replace(/[^A-Za-z0-9]+(.)?/g,(_m,next:string|undefined)=>
  next?next.toUpperCase():'');
 const base=(/^[A-Za-z_]/.test(clean)?clean:'rows'+clean)||'rows';
 let name=base.charAt(0).toLowerCase()+base.slice(1)+'Rows',count=2;
 while(used.has(name))name=base.charAt(0).toLowerCase()+base.slice(1)+'Rows'+String(count++);
 used.add(name);
 return name;
};

export function emitPageData(input:{page:string;dataPath:string;
 sources:ReadonlyArray<ReadSourceLike>;totals:ReadonlyArray<TotalSourceLike>;
 models:ModelIndex}):string{
 const modelsPath=input.dataPath.replace(/data$/,'models');
 const objects=[...new Set(input.sources.map(source=>source.object))].sort();
 const used=new Set<string>(['sources','totals','status','totalValues','setTotalValues','setStatus']);
 const locals=objects.map(object=>({object,local:identifier(object,used),
  type:input.models.get(object)?.typeName}));
 const typeNames=[...new Set(locals.map(item=>item.type).filter((type):type is string=>Boolean(type)))];
 return [
  '/**',
  ' * The data of this page: what it reads when it opens. The rows go into the app\'s one store',
  ' * (data.ts), where the hooks of its components read them; the totals the server adds up',
  ' * come with the same request.',
  ' */',
  "import { useEffect, useState } from 'react';",
  'import { clientId, loadMore, loadRows, mergeRows, objectsWithMore, onTotals, subscribeLive, totalsNow'
   +(locals.length?', useRows':'')+' } from '+q(input.dataPath)+';',
  'import type { ReadSource, TotalSource'+(locals.some(item=>!item.type)?', Row':'')+' } from '+q(input.dataPath)+';',
  ...(typeNames.length?['import type { '+typeNames.join(', ')+' } from '+q(modelsPath)+';']:[]),
  '',
  '/** The reads of '+input.page+': its Objects, with the criteria of their record sets. */',
  'export const sources: ReadSource[] = ['+input.sources.map(source=>'\n  '+q(source)).join(',')
   +(input.sources.length?',\n':'')+'];',
  '',
  '/** The totals the server adds up with the rows (one request, no rows loaded for them). */',
  'export const totals: TotalSource[] = ['+input.totals.map(total=>'\n  '+q(total)).join(',')
   +(input.totals.length?',\n':'')+'];',
  '',
  '/** The reads of one Object, and of its parents (a child read needs its parent\'s rows). */',
  'function relatedSources(objects: string[]): ReadSource[] {',
  '  const parents = new Set<string>();',
  '  for (const source of sources)',
  '    if (objects.indexOf(source.object) >= 0 && source.parent) parents.add(source.parent.object);',
  '  return sources.filter((source) => objects.indexOf(source.object) >= 0 || parents.has(source.object));',
  '}',
  '',
  '/**',
  ' * Opens the page\'s data: reads every source once, keeps the rows current (a save elsewhere',
  ' * reads again only the Object that changed) and reads the next page of a list when the page',
  ' * is scrolled to its end. The rows are typed by the app\'s models.',
  ' */',
  'export function usePageData() {',
  ...locals.map(item=>'  const '+item.local+' = useRows<'+(item.type??'Row')+'>('+q(item.object)+');'),
  '  const [totalValues, setTotalValues] = useState<unknown[]>(() => totalsNow());',
  '  const [status, setStatus] = useState({ loading: sources.length > 0, error: \'\' });',
  '  useEffect(() => onTotals(setTotalValues), []);',
  '  useEffect(() => {',
  '    let live = true;',
  '    let waiting: string[] = [];',
  '    let timer: number | undefined;',
  '    const readNow = async (changed?: string[]) => {',
  '      const wanted = changed ? relatedSources(changed) : sources;',
  '      if (!wanted.length) return;',
  '      try {',
  '        const loaded = await loadRows(wanted, totals);',
  '        if (!live) return;',
  '        mergeRows(loaded, changed);',
  '        setStatus({ loading: false, error: \'\' });',
  '      } catch (error) {',
  '        if (live) setStatus({ loading: false, error: error instanceof Error ? error.message : String(error) });',
  '      }',
  '    };',
  '    // Other screens\' saves arrive in bursts: 300 ms after the last one, ONE read for all of them.',
  '    const later = (object: string) => {',
  '      waiting = [...new Set([...waiting, object])];',
  '      if (timer !== undefined) window.clearTimeout(timer);',
  '      timer = window.setTimeout(() => {',
  '        const changed = waiting;',
  '        waiting = [];',
  '        timer = undefined;',
  '        void readNow(changed);',
  '      }, 300);',
  '    };',
  '    void readNow();',
  '    const stopLive = subscribeLive((event) => {',
  '      if (!live) return;',
  '      // The stream was down: anything may have been saved meanwhile.',
  '      if (event.kind === \'resync\') { void readNow(); return; }',
  '      // This browser\'s own action already put its changes in the rows: no reload for it.',
  '      if (event.change.client && event.change.client === clientId()) return;',
  '      if (sources.some((source) => source.object === event.change.object)) later(event.change.object);',
  '    });',
  '    // Scrolling near the end of the page reads the next page of every list that has one.',
  '    const onScroll = () => {',
  '      if (window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 400) return;',
  '      for (const object of objectsWithMore()) void loadMore(object).catch(() => undefined);',
  '    };',
  '    document.addEventListener(\'scroll\', onScroll, true);',
  '    return () => {',
  '      live = false;',
  '      if (timer !== undefined) window.clearTimeout(timer);',
  '      stopLive();',
  '      document.removeEventListener(\'scroll\', onScroll, true);',
  '    };',
  '  }, []);',
  '  return {',
  '    rows: {'+locals.map(item=>'\n      '+q(item.object)+': '+item.local+',').join('')
   +(locals.length?'\n    ':'')+'},',
  '    totals: totalValues,',
  '    loading: status.loading,',
  '    error: status.error,',
  '  };',
  '}',''].join('\n');
}
