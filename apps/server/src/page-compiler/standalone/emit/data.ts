/**
 * A page's data module (`<page-name>.data.ts`): what the page reads, and the one call that reads
 * it when the page opens.
 *
 * The reads are the page's data sources, each with the filter the server can work out (the
 * rest is the component's hook's): the Objects its components draw, the records their lookups
 * name (read by Id), and the totals the server adds up. A source filtered on a page value is
 * read again when that value changes; a save elsewhere reads again only the records it changed;
 * a popup shows what its page already read instead of reading it twice.
 */
const q=(value:unknown)=>JSON.stringify(value);

export type ValueRefLike={$value:string};
export type ReadSourceLike={id:string;object:string;
 filters?:Array<{field:string;operator:string;value:string|ValueRefLike}>;
 criteria?:Record<string,unknown>;
 parent?:{object:string;field:string};linked?:{object:string;field:string};
 /** The tab (its folder) whose components read this source: it is read when that tab opens. */
 tab?:string};
export type TotalSourceLike={kind:string;object:string;field:string;criteria:Record<string,unknown>};

/** The page values (`"Cart.Value"`) a read filters on: when one changes, the read is made again. */
export function stateInputsOf(source:ReadSourceLike):string[]{
 const markers=[...Object.values(source.criteria??{}),...(source.filters??[]).map(filter=>filter.value)];
 return [...new Set(markers.flatMap(value=>{
  const marker=value&&typeof value==='object'&&'$value' in value?String((value as ValueRefLike).$value):'';
  return marker.startsWith('state:')?[marker.slice(6)]:[];
 }))];
}

/** The reads of a page, once each: the same Object with the same filters is one read. */
export function mergeSources(...lists:ReadonlyArray<readonly ReadSourceLike[]>):ReadSourceLike[]{
 const seen=new Set<string>();
 const all:ReadSourceLike[]=[];
 for(const list of lists)for(const source of list){
  const key=JSON.stringify([source.object,source.filters??[],source.criteria??{},source.parent??null,
   source.linked??null]);
  if(seen.has(key)||all.some(item=>item.id===source.id))continue;
  seen.add(key);
  all.push(source);
 }
 return all;
}

export function emitPageData(input:{page:string;dataPath:string;popup:boolean;
 sources:ReadonlyArray<ReadSourceLike>;totals:ReadonlyArray<TotalSourceLike>}):string{
 const inputs=[...new Set([...input.sources.flatMap(stateInputsOf),
  ...input.totals.flatMap(total=>stateInputsOf({id:'',object:'',criteria:total.criteria}))])].sort();
 const readsAgain=input.sources.filter(source=>stateInputsOf(source).length).map(source=>source.id);
 return [
  '/**',
  ' * The data of this page: what it reads when it opens, each read filtered by the server. The rows',
  ' * go into the app\'s one store (data/), where the hooks of its components read them by source.',
  ' */',
  "import { useEffect, useRef, useState } from 'react';",
  'import { clientId, loadMore, onTotals, readSources, refreshRecords, sourcesWithMore, subscribeLive, totalsNow } from '
   +q(input.dataPath)+';',
  'import type { PageValues, ReadSource, TotalSource } from '+q(input.dataPath)+';',
  '',
  '/** The reads of '+input.page+': its data sources, with the filters the server works out. */',
  'export const sources: ReadSource[] = ['+input.sources.map(source=>'\n  '+q(source)).join(',')
   +(input.sources.length?',\n':'')+'];',
  '',
  '/** The totals the server adds up with the rows (one request, no rows loaded for them). */',
  'export const totals: TotalSource[] = ['+input.totals.map(total=>'\n  '+q(total)).join(',')
   +(input.totals.length?',\n':'')+'];',
  '',
  '/** The page values a read filters on, and the reads made again when one of them changes. */',
  'const inputs: string[] = '+q(inputs)+';',
  'const readAgain = new Set<string>('+q(readsAgain)+');',
  '/** The reads made when the page opens: everything a tab reads is left to that tab. */',
  'const opening: ReadSource[] = sources.filter((source) => !source.tab);',
  '',
  '/**',
  ' * Opens the page\'s data: reads every source once, then only what changes - a source again',
  ' * when a value it filters on changes, a record again when it is saved elsewhere - and the',
  ' * next page of a list when the page is scrolled to its end.',
  ' */',
  'export function usePageData(values: PageValues = {}) {',
  '  const [totalValues, setTotalValues] = useState<unknown[]>(() => totalsNow());',
  "  const [status, setStatus] = useState({ loading: opening.length > 0 || totals.length > 0, error: '' });",
  '  const current = useRef(values);',
  '  current.current = values;',
  '  const opened = useRef(false);',
  '  // The read this page already started: a second mount (a strict development build) waits for',
  '  // it instead of reading again, and its loading flag clears with the first read.',
  '  const started = useRef<Promise<void> | null>(null);',
  '  const key = JSON.stringify(inputs.map((name) => values[name] ?? \'\'));',
  '  useEffect(() => onTotals(setTotalValues), []);',
  '  useEffect(() => {',
  '    let live = true;',
  '    const failed = (error: unknown) =>',
  "      setStatus({ loading: false, error: error instanceof Error ? error.message : String(error) });",
  '    // The first run reads the page itself; every later one only what a value it filters on',
  '    // changed. Running twice reads no source twice.',
  '    const first = !opened.current;',
  '    const wanted = first ? opening : opening.filter((source) => readAgain.has(source.id));',
  '    opened.current = true;',
  '    if (!wanted.length && !totals.length) {',
  '      const pending = first ? null : started.current;',
  '      if (!pending) {',
  "        setStatus({ loading: false, error: '' });",
  '        return undefined;',
  '      }',
  "      setStatus({ loading: true, error: '' });",
  '      pending.then(',
  "        () => { if (live) setStatus({ loading: false, error: '' }); },",
  '        (error: unknown) => { if (live) failed(error); },',
  '      );',
  '      return () => { live = false; };',
  '    }',
  "    setStatus({ loading: true, error: '' });",
  '    const run = readSources(wanted, totals, { values: current.current, pageApi: '+q(input.page)
   +(input.popup?', reuse: true':'')+' });',
  '    started.current = run;',
  '    run',
  "      .then(() => { if (live) setStatus({ loading: false, error: '' }); })",
  '      .catch((error: unknown) => {',
  '        if (live) failed(error);',
  '      })',
  '      .finally(() => { if (started.current === run) started.current = null; });',
  '    return () => { live = false; };',
  '  }, [key]);',
  '  useEffect(() => {',
  '    let live = true;',
  '    const objects = new Set(sources.map((source) => source.object));',
  '    const mine = new Set(sources.map((source) => source.id));',
  '    const read = (list: readonly ReadSource[]) =>',
  '      void readSources(list, totals, { values: current.current, pageApi: '+q(input.page)+' }).catch(() => undefined);',
  '    // Saves elsewhere arrive in bursts: 300 ms after the last one, the records they changed are read.',
  '    const waiting = new Map<string, { object: string; operation: string; ids: Set<string>; all: boolean }>();',
  '    let timer: number | undefined;',
  '    const flush = () => {',
  '      timer = undefined;',
  '      const batch = [...waiting.values()];',
  '      waiting.clear();',
  '      for (const item of batch) {',
  '        const again = () => read(sources.filter((source) => source.object === item.object));',
  '        if (item.all) { again(); continue; }',
  '        void refreshRecords(item.object, [...item.ids], item.operation)',
  '          .then((done) => { if (!done && live) again(); })',
  '          .catch(() => undefined);',
  '      }',
  '    };',
  '    const stopLive = subscribeLive((event) => {',
  '      if (!live) return;',
  '      // The stream was down: anything may have been saved meanwhile.',
  '      if (event.kind === \'resync\') { read(sources); return; }',
  '      const change = event.change;',
  '      // This window\'s own action already put its changes in the rows.',
  '      if (change.client && change.client === clientId()) return;',
  '      if (!objects.has(change.object)) return;',
  '      const name = change.object + \'|\' + change.operation;',
  '      const item = waiting.get(name) ?? { object: change.object, operation: change.operation, ids: new Set<string>(), all: false };',
  '      for (const id of change.ids) item.ids.add(id);',
  '      // The server names at most some of the Ids: the rest are read with the source.',
  '      if (!change.ids.length || change.count > change.ids.length) item.all = true;',
  '      waiting.set(name, item);',
  '      if (timer !== undefined) window.clearTimeout(timer);',
  '      timer = window.setTimeout(flush, 300);',
  '    });',
  '    // Scrolling near the end of the page reads the next page of every list that has one.',
  '    const onScroll = () => {',
  '      if (window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 400) return;',
  '      for (const source of sourcesWithMore()) if (mine.has(source)) void loadMore(source).catch(() => undefined);',
  '    };',
  '    document.addEventListener(\'scroll\', onScroll, true);',
  '    return () => {',
  '      live = false;',
  '      if (timer !== undefined) window.clearTimeout(timer);',
  '      stopLive();',
  '      document.removeEventListener(\'scroll\', onScroll, true);',
  '    };',
  '  }, []);',
  '  return { totals: totalValues, loading: status.loading, error: status.error };',
  '}',
  '',
  '/**',
  ' * A tab\'s data: its own sources are read when the tab is opened (and not before), so a page',
  ' * with many tabs reads only the one the person is looking at.',
  ' */',
  'export function useTabData(tab: string, values: PageValues = {}) {',
  "  const [status, setStatus] = useState({ loading: false, error: '' });",
  '  const current = useRef(values);',
  '  current.current = values;',
  '  useEffect(() => {',
  '    let live = true;',
  '    const mine = sources.filter((source) => source.tab === tab);',
  '    if (!mine.length) return undefined;',
  "    setStatus({ loading: true, error: '' });",
  '    readSources(mine, [], {',
  '      values: current.current,',
  '      pageApi: '+q(input.page)+',',
  '      reuse: true,',
  '    })',
  "      .then(() => { if (live) setStatus({ loading: false, error: '' }); })",
  '      .catch((error: unknown) => {',
  '        if (live)',
  '          setStatus({',
  '            loading: false,',
  '            error: error instanceof Error ? error.message : String(error),',
  '          });',
  '      });',
  '    return () => {',
  '      live = false;',
  '    };',
  '  }, [tab]);',
  '  return status;',
  '}',
  '',''].join('\n');
}
